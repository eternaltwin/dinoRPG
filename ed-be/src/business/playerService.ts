import { PlayerCommonData } from '@drpg/core/models/player/PlayerCommonData';
import { PlayerInfo } from '@drpg/core/models/player/PlayerInfo';
import { Reward } from '@drpg/core/models/reward/RewardList';
import { orderDinozList, toDinozFiche, toDinozFicheLite, toDinozPublicFiche } from '@drpg/core/utils/DinozUtils';
import { ExpectedError } from '@drpg/core/utils/ExpectedError';
import { isUuid } from '@drpg/core/utils/isUuid';
import { convertToPlayerStats } from '@drpg/core/utils/twinoidGoals';
import { LogType, OfferStatus } from '@drpg/prisma';
import { createLog } from '../dao/logDao.js';
import { Request, Response } from 'express';
import sanitizeHtml from 'sanitize-html';
import { getAllDinozFicheLite } from '../dao/dinozDao.js';
import {
	auth,
	checkBeforeDeletion,
	getCanCreateClanRequest,
	getCanJoinClanRequest,
	getCommonDataRequest,
	getPlayerArchivedSiteId,
	getPlayerExportData,
	getPlayerDataRequest,
	getPlayerRewardsRequest,
	getToolTipInfos,
	isPlayerLeaderOfClanRequest,
	resetUser,
	searchPlayersByNameOrId,
	setPlayer
} from '../dao/playerDao.js';
import { deleteSession, renewSession } from '../dao/sessionDao.js';
import { readSessionCredentials, setSessionCookies } from '../utils/server/session.js';
import translate from '../utils/server/translate.js';
import { getAvailableActions } from './dinozService.js';
import { getLatestTournament } from '../dao/tournamentDao.js';
import fetch from 'node-fetch';
import { ArchivedPlayerStats } from '@drpg/core/models/player/ArchivedPlayerStats';
import { PlayerStats } from '@drpg/core/models/player/PlayerStats';
import { ETUser } from '@drpg/core/models/player/ETUser';
import { ArchivedPlayer } from '@drpg/core/models/player/ArchivedPlayer';
import { GLOBAL } from '../context.js';
import { eventState } from './clanWar.js';
import { gameConfig } from '../utils/gameConfig.js';

/**
 * @summary Get data from player on login
 * @param req
 * @return Player
 */
export async function getCommonData(req: Request) {
	// tosByPass: the frontend needs this data to know whether to redirect to the ToS page
	const authed = await auth(req, false, true);
	const playerCommonData = await getCommonDataRequest(authed.id);
	if (!playerCommonData) {
		throw new ExpectedError(translate('playerNotFound', authed, { id: authed.id }));
	}

	const dinoz = playerCommonData.dinoz.map(d => {
		return { ...toDinozFiche(playerCommonData, d.id, null, gameConfig()) };
	});
	for (const d of dinoz) {
		d.actions = await getAvailableActions(d, playerCommonData);
	}

	const commonData: PlayerCommonData = {
		money: playerCommonData.money,
		dinoz: dinoz,
		id: playerCommonData.id,
		name: playerCommonData.name,
		clanId: playerCommonData.ClanMember?.clanId,
		playerOptions: {
			hasPDA: playerCommonData.rewards.some(reward => reward.rewardId === Reward.PDA),
			hasPMI: playerCommonData.rewards.some(reward => reward.rewardId === Reward.PMI),
			hasPAC: playerCommonData.rewards.some(reward => reward.rewardId === Reward.PAC),
			skipFight: playerCommonData.skipFight,
			skipLevel: playerCommonData.skipLevel,
			autoReequipItems: playerCommonData.autoReequipItems,
			bypassGatheringGrid: playerCommonData.bypassGatheringGrid,
			archivedSiteId: playerCommonData.archivedSiteId,
			shareArchivedData: playerCommonData.shareArchivedData,
			displayedNotifications: playerCommonData.displayedNotifications
		},
		role: playerCommonData.role,
		priest: playerCommonData.priest,
		shopkeeper: playerCommonData.shopKeeper,
		notifications: playerCommonData.notifications,
		discoveredSkills: playerCommonData.discoveredSkills,
		tosAccepted: playerCommonData.tosAccepted
	};

	// Order dinoz
	commonData.dinoz = orderDinozList(commonData.dinoz);

	const clanEvent = await eventState();
	commonData.clanEvent = clanEvent;

	return commonData;
}

/**
 * @summary Accept the terms of service for the player doing the request
 * @param req
 */
export async function acceptTos(req: Request) {
	// tosByPass: this is the endpoint used to accept the ToS in the first place
	const authed = await auth(req, false, true);
	await setPlayer(authed.id, { tosAccepted: true });
}

/** The session lasts as long as the player keeps coming: pushes back its expiry, in database and in the browser. */
export async function keepSessionAlive(req: Request, res: Response) {
	const credentials = readSessionCredentials(req);
	const expiresAt = credentials && (await renewSession(credentials));
	if (expiresAt) setSessionCookies(res, credentials, expiresAt);
}

/**
 * @summary Log out: closes the session of this browser. The other devices of the player stay logged in.
 * Nothing is checked: a banned player, or one whose session is already closed, can log out too.
 */
export async function logout(req: Request) {
	const credentials = readSessionCredentials(req);
	if (credentials && isUuid(credentials.playerId)) {
		await deleteSession(credentials);
	}
}

/**
 * @summary Get data from an account
 * @param req
 * @param req.params.id {string} PlayerId
 * @return PlayerInfo
 */
export async function getAccountData(req: Request) {
	const authed = await auth(req);

	const playerId = req.params.id;
	const playerInfo = await getPlayerDataRequest(playerId);
	if (!playerInfo) {
		throw new ExpectedError(`Player ${playerId} doesn't exist.`);
	}

	// Clan TODO
	const clan:
		| {
				id: number;
				name: string;
		  }
		| undefined = playerInfo.ClanMember?.clan;

	if (!playerInfo.ranking) {
		throw new ExpectedError(`Player ${playerId} doesn't have a ranking.`);
	}

	let archivedData: PlayerStats[] = [];
	if ((authed.id === playerId || playerInfo.shareArchivedData) && playerInfo.archivedSiteId) {
		archivedData = await getArchivedData(req);
	}

	const infoToSend: PlayerInfo = {
		dinozCount: playerInfo.ranking.dinozCount,
		pointCount: playerInfo.ranking.points,
		subscribedAt: playerInfo.createdDate.toISOString(),
		clan: clan,
		name: playerInfo.name,
		id: playerInfo.id,
		epicRewards: playerInfo.rewards.map(reward => reward.rewardId).sort((a, b) => a - b),
		dinoz: playerInfo.dinoz.map(dinoz => {
			return toDinozPublicFiche({
				...dinoz
			});
		}),
		customText: playerInfo.customText,
		completion: playerInfo.ranking.completion,
		stats: convertToPlayerStats(playerInfo.playerTracking),
		archivedData
	};

	return infoToSend;
}

export async function getArchivedData(req: Request) {
	const playerId = req.params.id;

	const response = await fetch(`${GLOBAL.config.eternaltwin.url}api/v1/users/${playerId}`);
	const etUser = (await response.json()) as ETUser;
	const player = await getPlayerArchivedSiteId(playerId);
	if (etUser.links?.twinoid.current?.user.id && player?.archivedSiteId) {
		const archivedStats = await getArchivedStats(etUser.links.twinoid.current.user.id, player.archivedSiteId);
		return archivedStats.map(toPlayerStats);
	} else {
		return [];
	}
}

async function getArchivedStats(archivedTwinoidId: string, siteId: number) {
	const response = await fetch(
		`${GLOBAL.config.eternaltwin.url}api/v1/archive/twinoid/users/${archivedTwinoidId}/rewards/${siteId}`
	);
	const archivedPlayer = (await response.json()) as ArchivedPlayer;
	return archivedPlayer.stats;
}

function toPlayerStats(archivedStats: ArchivedPlayerStats): PlayerStats {
	return {
		stat: archivedStats.stat_key,
		quantity: archivedStats.score
	};
}

/**
 * @summary Set custom text for a player
 * @param req
 * @param req.body.message {string} Message to set as custom text
 * @return void
 */
export async function setCustomText(req: Request) {
	const authed = await auth(req);

	const playerProfile = await getPlayerRewardsRequest(authed.id);
	if (!playerProfile) {
		throw new ExpectedError(translate('playerNotFound', authed, { id: authed.id }));
	}
	//Check if user can edit
	if (!playerProfile.rewards.some(reward => reward.rewardId === Reward.PLUME)) {
		throw new ExpectedError(`Player ${authed.id} cannot edit this field`);
	}

	const sanatized = sanitizeHtml(req.body.message, {
		allowedTags: ['b', 'i', 'em', 'strong', 'a'],
		allowedAttributes: {
			a: ['href']
		}
	});

	if (sanatized.length <= 2) {
		throw new ExpectedError(translate('tooShortMessage', authed));
	}

	await setPlayer(authed.id, { customText: sanatized });
}

/**
 * @summary Fetch a list of player based on a string
 * @param req
 * @param req.params.search {string}
 * @return Array<Player>
 */
export async function searchPlayers(req: Request) {
	const playerList = await searchPlayersByNameOrId(req.params.search);

	return playerList;
}

export async function getDinozList(req: Request) {
	const authed = await auth(req);

	const playerId: string = authed.id;
	const dinozActive = await getAllDinozFicheLite(playerId);
	if (!dinozActive) {
		throw new ExpectedError(`Player ${playerId} doesn't exist.`);
	}

	return dinozActive.map(dinoz => toDinozFicheLite(dinoz, gameConfig()));
}

/**
 * @summary Get if player fills conditions to create a new clan
 * @param req
 * @return boolean
 */
export async function canCreateClan(req: Request) {
	const authed = await auth(req);

	const canCreateClan = await getCanCreateClanRequest(authed.id);
	return canCreateClan;
}

/**
 * @summary Get if player fills conditions to create a new clan
 * @param req
 * @return boolean
 */
export async function canJoinClan(req: Request) {
	const authed = await auth(req);

	const canJoinClan = await getCanJoinClanRequest(authed.id);
	return canJoinClan;
}

/**
 * @summary Get if player fills conditions to create a new clan
 * @param req.auth.playerId player id
 * @param req.params.id clan id
 * @return boolean
 */
export async function isPlayerLeaderOfClan(req: Request) {
	const authed = await auth(req);

	const isPlayerLeaderOfClan = await isPlayerLeaderOfClanRequest(authed.id, Number(req.params.id));
	return isPlayerLeaderOfClan;
}

export async function playerToolTip(req: Request) {
	const player = await getToolTipInfos(req.params.id);

	if (!player) {
		throw new ExpectedError(`Missing player.`);
	}
	return player;
}

export async function resetAccount(req: Request) {
	const authed = await auth(req);

	const latestTournament = await getLatestTournament();
	const playerToDelete = await checkBeforeDeletion(authed.id, latestTournament?.id);

	if (!playerToDelete) {
		throw new Error('No player found.');
	}

	// Check the account is less than 1 day old
	let oneDayAfterCreation = playerToDelete.createdDate.getTime() + 24 * 60 * 60 * 1000;
	if (oneDayAfterCreation > new Date().getTime()) {
		throw new ExpectedError(translate('error.playerTooYoung', authed, { id: authed.id }));
	}

	// Check if sell of bids are ongoing
	if (
		playerToDelete.bids.length > 0 ||
		playerToDelete.offers.filter(b => b.status === OfferStatus.ONGOING).length > 0
	) {
		throw new ExpectedError(translate(`bidsOngoing`, authed));
	}

	// Check if part of a clan
	if (playerToDelete.ClanMember) {
		throw new ExpectedError(translate(`inClan`, authed));
	}

	// Check if the player has pending ban requests
	if (playerToDelete.targetedCases.length > 0) {
		throw new ExpectedError(translate(`banPending`, authed));
	}

	// Check if the player qualified for the latest ongoing tournament
	if (
		latestTournament !== null &&
		playerToDelete.LeftFightArchives.length + playerToDelete.RightFightArchives.length > 0
	) {
		throw new ExpectedError(translate(`ongoingDojoTournament`, authed));
	}

	await resetUser(authed.id);
}

/**
 * Export of the data of the authenticated player (right of access and portability): only their own data,
 * read by their id, never another player's.
 */
export async function exportPlayerData(req: Request) {
	const authed = await auth(req);
	const data = await getPlayerExportData(authed.id);
	if (!data) {
		throw new ExpectedError(translate('playerNotFound', authed, { id: authed.id }));
	}
	return { exportedAt: new Date().toISOString(), player: data };
}

export async function updatePlayerSettings(req: Request) {
	const authed = await auth(req);
	if (req.params.setting === 'skipLevel') {
		await setPlayer(authed.id, { skipLevel: req.body.setting });
	}
	if (req.params.setting === 'skipFight') {
		await setPlayer(authed.id, { skipFight: req.body.setting });
	}
	if (req.params.setting === 'autoReequipItems') {
		await setPlayer(authed.id, { autoReequipItems: req.body.setting });
	}
	if (req.params.setting === 'bypassGatheringGrid') {
		await setPlayer(authed.id, { bypassGatheringGrid: req.body.setting });
		if (typeof req.body.setting === 'boolean') {
			await createLog(LogType.BypassGatheringGridUpdated, authed.id, undefined, String(req.body.setting));
		}
	}
	if (req.params.setting === 'archivedSiteId') {
		await setPlayer(authed.id, { archivedSiteId: req.body.setting });
	}
	if (req.params.setting === 'shareArchivedData') {
		await setPlayer(authed.id, { shareArchivedData: req.body.setting });
	}
	if (req.params.setting === 'displayedNotifications') {
		if (typeof req.body.setting !== 'number' || req.body.setting < 1) {
			throw new ExpectedError('Invalid number of displayed notifications');
		}

		await setPlayer(authed.id, { displayedNotifications: req.body.setting });
	}
}
