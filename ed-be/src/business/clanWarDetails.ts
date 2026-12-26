import { ClanMemberRight } from '@drpg/core/models/enums/ClanMemberRight';
import { SCOUT_MIN_CANDIDATES } from '@drpg/core/models/clan/clanWar';
import { computeTreasureCost } from '@drpg/core/models/clan/warCalculation';
import type { WarDetails, WarEndReason, WarScouting } from '@drpg/core/returnTypes/ClanWar';
import { ExpectedError } from '@drpg/core/utils/ExpectedError';
import { LogType } from '@drpg/prisma';
import { Request } from 'express';
import { playerHasRightRequest } from '../dao/clansDao.js';
import { consumeTreasure, lockCastles, lockClan, lockWar, WAR_TRANSACTION } from '../dao/clanWarDao.js';
import { createLog } from '../dao/logDao.js';
import { auth } from '../dao/playerDao.js';
import { prisma } from '../prisma.js';
import translate from '../utils/server/translate.js';
import { getScoutCandidates, pickScoutedPlaces } from '../utils/warCalculation.js';
import { CurrentWarEvent, currentWar, parseWarEvent } from './clanWarEvent.js';

const sideSelect = {
	select: { id: true, name: true, castle: { select: { currentLife: true, maxLife: true } } }
} as const;

/** Page of a war, readable by any player. Only the attacking clan gets what its scouts found. */
export async function getWarDetails(req: Request): Promise<WarDetails> {
	const authed = await auth(req);
	const war = await prisma.clanWar.findUnique({
		where: { id: req.params.warId },
		include: {
			event: { select: { id: true, endDate: true, config: true, closedAt: true } },
			attacker: sideSelect,
			defender: sideSelect,
			assaults: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }
		}
	});
	if (!war) {
		throw new ExpectedError(translate('clanWar.warNotFound', authed));
	}

	const archiveIds = war.assaults.map(assault => assault.archiveId).filter(id => id !== null);
	const archives = await prisma.fightArchive.findMany({ where: { id: { in: archiveIds } }, select: { id: true } });
	const existingArchives = new Set(archives.map(archive => archive.id));

	const isOver = war.winnerClanId !== null;
	const isOpen = !isOver && war.endsAt > new Date();
	const { attacker, defender } = war;
	// A fight shows where it took place: while the castle stands there, only the two clans can open it
	const isPlacePublic = !!war.event.closedAt || war.endReason === 'castleDestroyed' || war.endReason === 'stolen';
	const canOpenFights = isPlacePublic || authed.clanId === attacker.id || authed.clanId === defender.id;
	return {
		id: war.id,
		eventId: war.eventId,
		attacker: { id: attacker.id, name: attacker.name },
		defender: { id: defender.id, name: defender.name },
		attackerCastle: isOver ? null : attacker.castle,
		defenderCastle: isOver ? null : defender.castle,
		startedAt: war.startedAt,
		assaultsStartAt: war.assaultsStartAt,
		endsAt: war.endsAt,
		winnerClanId: war.winnerClanId,
		endReason: war.endReason as WarEndReason | null,
		attackerPoints: war.attackerPoints,
		defenderPoints: war.defenderPoints,
		assaults: war.assaults.map(assault => ({
			id: assault.id,
			playerId: assault.playerId,
			playerName: assault.playerName,
			victory: assault.victory,
			damage: assault.damage,
			castleLifeAfter: assault.castleLifeAfter,
			archiveId:
				canOpenFights && assault.archiveId && existingArchives.has(assault.archiveId) ? assault.archiveId : null,
			createdAt: assault.createdAt
		})),
		totalDamage: war.assaults.reduce((sum, assault) => sum + assault.damage, 0),
		...(isOpen &&
			authed.clanId === attacker.id && {
				scouting: await readScouting(parseWarEvent(war.event), attacker.id, authed.id, war.scoutedPlaces)
			})
	};
}

/** What the scouts of a clan found, and whether this member can send them again. */
async function readScouting(
	event: CurrentWarEvent,
	clanId: number,
	playerId: string,
	eliminated: number[]
): Promise<WarScouting> {
	const cost = event.settings.scoutCost;
	const candidates = getScoutCandidates(event.config.warPlaces, eliminated);
	const hasRight = await playerHasRightRequest(clanId, playerId, ClanMemberRight.WAR_OFFICER);
	const ingredients = await prisma.clanIngredient.findMany({
		where: { clanId },
		select: { ingredientId: true, quantity: true }
	});
	return {
		candidates,
		eliminated,
		cost,
		canScout: hasRight && candidates.length > SCOUT_MIN_CANDIDATES && computeTreasureCost(cost, ingredients).canAfford
	};
}

/** Sends scouts: some of the places where the enemy castle is not are ruled out. */
export async function scoutWar(req: Request): Promise<WarScouting> {
	const authed = await auth(req);
	const event = await currentWar(authed);
	const { warId } = req.params;

	if (!authed.clanId) {
		throw new ExpectedError(translate('noClan', authed));
	}
	const clanId = authed.clanId;
	if (!(await playerHasRightRequest(clanId, authed.id, ClanMemberRight.WAR_OFFICER))) {
		throw new ExpectedError(translate('noRight', authed));
	}

	const { eliminated, found } = await prisma.$transaction(async tx => {
		const target = await tx.clanWar.findUnique({ where: { id: warId }, select: { defenderClanId: true } });
		if (!target) {
			throw new ExpectedError(translate('clanWar.notWar', authed));
		}
		await lockCastles(tx, [target.defenderClanId]);
		await lockWar(tx, warId);
		const war = await tx.clanWar.findUnique({
			where: { id: warId, winnerClanId: null, endsAt: { gt: new Date() }, attackerClanId: clanId },
			select: { scoutedPlaces: true, defender: { select: { castle: { select: { placeId: true } } } } }
		});
		if (!war?.defender.castle) {
			throw new ExpectedError(translate('clanWar.notWar', authed));
		}

		const found = pickScoutedPlaces(event.config.warPlaces, war.scoutedPlaces, war.defender.castle.placeId);
		if (found.length === 0) {
			throw new ExpectedError(translate('clanWar.nothingToScout', authed));
		}

		await lockClan(tx, clanId);
		const ingredients = await tx.clanIngredient.findMany({
			where: { clanId },
			select: { ingredientId: true, quantity: true }
		});
		const cost = computeTreasureCost(event.settings.scoutCost, ingredients);
		if (!cost.canAfford || !(await consumeTreasure(tx, clanId, cost))) {
			throw new ExpectedError(translate('clanWar.notEnoughIngredientsForScout', authed, { cost: cost.trueValue }));
		}

		const eliminated = [...war.scoutedPlaces, ...found];
		await tx.clanWar.update({
			where: { id: warId },
			data: { scoutedPlaces: eliminated },
			select: { id: true }
		});
		return { eliminated, found };
	}, WAR_TRANSACTION);

	await createLog(LogType.ClanWarScouted, authed.id, undefined, warId, clanId, found.join(','));
	return readScouting(event, clanId, authed.id, eliminated);
}
