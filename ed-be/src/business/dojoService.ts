import { Skill } from '@drpg/core/models/dinoz/SkillList';
import { Challenge, challengeRanges, ChallengeType, parseChallenge } from '@drpg/core/models/dojo/challenge';
import { TournamentPhase } from '@drpg/core/models/dojo/tournament';
import { ItemType } from '@drpg/core/models/enums/ItemType';
import { RewardEnum } from '@drpg/core/models/enums/Parser';
import { PlaceEnum } from '@drpg/core/models/enums/PlaceEnum';
import { DOJO_CHALLENGE_RULES } from '@drpg/core/models/fight/FightConfiguration';
import { FighterRecap, FightOutcome } from '@drpg/core/models/fight/FightResult';
import { FightStep } from '@drpg/core/models/fight/FightStep';
import { Item, itemList } from '@drpg/core/models/item/ItemList';
import {
	DOJO_FIGHT_COST,
	DOJO_FIGHT_FRIENDS_DINOZ_COST,
	DOJO_MAX_DAILY_CHALLENGE,
	DOJO_MAX_PER_RACE,
	DOJO_MAX_SERIES,
	DOJO_MIN_RACES,
	DOJO_OPPONENT_IN_SERIE
} from '@drpg/core/utils/dojoConstants';
import { computeQualifGain, QualifGain } from '@drpg/core/utils/dojoQualif';
import { ExpectedError } from '@drpg/core/utils/ExpectedError';
import { Dojo, NotificationSeverity, UnavailableReason } from '@drpg/prisma';
import { Request } from 'express';
import dayjs from 'dayjs';
import { archiveFight, getAllArchivedFightRequest, getArchivedFightRequest, viewFight } from '../dao/archiveDao.js';
import {
	getDinozForDojoFight,
	getRandomDinozFromLevel,
	getRandomDinozOfRaceFromLevel,
	getRandomPoolDinoz
} from '../dao/dinozDao.js';
import {
	addOpponent,
	cleanCurrentOpponentTeam,
	createMyDojo,
	getMyDojoDao,
	getMyTeamDao,
	getRecentTournamentIds,
	incrementDailyReset,
	replaceMyTeamDao,
	upsertQualifPool
} from '../dao/dojoDao.js';
import {
	auth,
	getDojoChallengePreparationRequest,
	getDojoDataForRanking,
	getDojoFightPreparationRequest,
	getDojoFriendData,
	getPlayerDinozInformationForTeam,
	spendMoney
} from '../dao/playerDao.js';
import { getPlayerPositionDojoDAO } from '../dao/rankingDao.js';
import { prisma } from '../prisma.js';
import { LOGGER } from '../context.js';
import TournamentManager from '../utils/tournamentManager.js';
import translate from '../utils/server/translate.js';
import { assertCanReadArchive } from '../utils/archiveAccess.js';
import { calculateFightBetweenPlayers } from './fightService.js';
import { DojoFightResume } from '@drpg/core/models/dojo/dojoFightResume';
import { FullFightStats } from '@drpg/core/models/fight/FightResult';
import { getLatestTournament, incrementCashPrice } from '../dao/tournamentDao.js';
import { DinozDojoFiche } from '@drpg/core/models/dinoz/DinozFiche';
import { rewarder } from '../utils/rewarder.js';

export async function getDojo(req: Request) {
	const authed = await auth(req);

	let myDojo = await getMyDojoDao(authed.id);

	if (!myDojo) {
		myDojo = await createMyDojo(authed.id, generateRandomChallenge());
	}

	const rank = await getPlayerPositionDojoDAO(authed.id);

	const tournament = await TournamentManager.getCurrentTournamentState(prisma);
	return { dojo: myDojo, rank: rank, tournament };
}

export async function createMyTeam(req: Request) {
	const authed = await auth(req);
	const teamIds = [...new Set(req.body.team as number[])];

	const tournament = await TournamentManager.getCurrentTournamentState(prisma);

	if (!tournament || tournament.phase !== TournamentPhase.QUALIFICATION) {
		throw new ExpectedError(translate('dojo.qualificationOver', authed));
	}

	let myDojo = await getMyDojoDao(authed.id);

	if (!myDojo) {
		myDojo = await createMyDojo(authed.id, generateRandomChallenge());
	}

	if (teamIds.length < 5 || teamIds.length > 10) {
		throw new ExpectedError(translate('dojo.wrongDinozInTeam', authed));
	}

	// A new team comes with new opponents and resets the fights of the wave: it is refused once the waves of
	// the day are over, and a team selected today cannot be replaced before the day is over
	if (myDojo.dailyReset >= DOJO_MAX_SERIES) {
		throw new ExpectedError(translate('dojo.dailySeriesOver', authed));
	}

	const playerDinoz = await getPlayerDinozInformationForTeam(authed.id);

	if (!teamIds.every(id => playerDinoz.dinoz.map(d => d.id).includes(id))) {
		throw new ExpectedError(translate('dojo.dinozNotPlayer', authed));
	}

	// Fill DOJO_OPPONENT_IN_SERIE (5) opponents
	const team = playerDinoz.dinoz.filter(d => teamIds.includes(d.id));

	// A demon shares the raceId of its race, so it counts as that race
	if (new Set(team.map(d => d.raceId)).size < DOJO_MIN_RACES) {
		throw new ExpectedError(translate('dojo.qualif.notEnoughRaces', authed, { qty: DOJO_MIN_RACES }));
	}

	// Without a cap, the races of the minimum would only pass the check while a single race fights every opponent
	const perRace = new Map<number, number>();
	for (const dinoz of team) perRace.set(dinoz.raceId, (perRace.get(dinoz.raceId) ?? 0) + 1);
	if ([...perRace.values()].some(count => count > DOJO_MAX_PER_RACE)) {
		throw new ExpectedError(translate('dojo.qualif.tooManyOfRace', authed, { max: DOJO_MAX_PER_RACE }));
	}

	if (team.some(d => d.level < 10)) {
		throw new ExpectedError(translate('dojo.dinozTooLowLevel', authed));
	}
	const opponentIds = await pickOpponentIds(team, myDojo.playerId);

	const replaced = await replaceMyTeamDao(
		teamIds,
		opponentIds,
		myDojo.id,
		DOJO_MAX_SERIES,
		dayjs().startOf('day').toDate()
	);
	if (!replaced) {
		throw new ExpectedError(translate('dojo.teamAlreadyChanged', authed));
	}

	// The team feeds the pool where the opponents of the current and next qualifications are drawn
	// The team is already saved: a failure here only loses these dinoz from the pool, the player must not see an error
	try {
		await upsertQualifPool(
			tournament.id,
			team.map(d => ({ id: d.id, raceId: d.raceId, level: d.level }))
		);
	} catch (error) {
		LOGGER.error(`Error while adding the team of ${authed.id} to the qualification pool`, error);
	}

	return replaced;
}

export async function getMyTeam(req: Request) {
	const authed = await auth(req);

	const myDojo = await getMyTeamDao(authed.id);

	if (!myDojo) {
		throw new ExpectedError(translate('dojo.inexistantDojo', authed));
	}

	if (myDojo.team.length == 0) {
		return myDojo;
	}

	if (
		(myDojo.DojoOpponents.length == 0 || myDojo.DojoOpponents.every(d => d.achieved)) &&
		myDojo.dailyReset < DOJO_MAX_SERIES
	) {
		myDojo.team = await cleanCurrentOpponentTeam(myDojo.id);
		myDojo.DojoOpponents = await createOpponentTeam(
			myDojo.team.map(d => {
				return {
					id: d.dinoz.id,
					level: d.dinoz.level,
					raceId: d.dinoz.raceId
				};
			}),
			myDojo
		);
	}

	return myDojo;
}

export async function fightFriend(req: Request): Promise<{ fight: DojoFightResume; stats: FullFightStats }> {
	const left = [...new Set(req.body.left as number[])];
	const right = [...new Set(req.body.right as number[])];
	const rightId = req.body.rightId as string;
	const fightCost = (left.length + right.length) * DOJO_FIGHT_FRIENDS_DINOZ_COST;

	const authed = await auth(req);
	const leftPlayer = await getDojoFightPreparationRequest(authed.id);
	if (!leftPlayer || !left.every(id => availableDinozIds(leftPlayer.dinoz).includes(id))) {
		throw new ExpectedError(translate('dojo.dinozNotPlayer', authed));
	}
	const rightPlayer = await getDojoFightPreparationRequest(rightId);
	if (!rightPlayer) {
		throw new ExpectedError(translate('playerNotFound', authed));
	}
	if (authed.clanId !== rightPlayer.clanId) {
		throw new ExpectedError(translate('error.notInYourClan', authed));
	}
	if (!right.every(id => availableDinozIds(rightPlayer.dinoz).includes(id))) {
		throw new ExpectedError(translate('dojo.dinozNotPlayer', authed));
	}

	if (leftPlayer.money < fightCost) {
		throw new ExpectedError(translate('dojo.notEnoughGold', authed));
	}

	const rightTeam = await getDinozForDojoFight(right);
	const leftTeam = await getDinozForDojoFight(left);

	// Keep only magic items from dinoz for the fight and set life to maxLife
	rightTeam.map(d => {
		d.items = d.items.filter(i =>
			Object.values(itemList).find(item => item.itemId === i.itemId && item.itemType === ItemType.MAGICAL)
		);
		d.life = d.maxLife;
	});
	leftTeam.map(d => {
		d.items = d.items.filter(i =>
			Object.values(itemList).find(item => item.itemId === i.itemId && item.itemType === ItemType.MAGICAL)
		);
		d.life = d.maxLife;
	});
	let maxId = Math.max(...leftTeam.concat(rightTeam).map(d => d.id));
	for (const dinoz of rightTeam) {
		if (leftTeam.some(d => d.id === dinoz.id)) {
			dinoz.id = maxId + 1; // New id to avoid collision
			maxId++;
		}
	}

	const fightResult = calculateFightBetweenPlayers(
		DOJO_CHALLENGE_RULES,
		leftTeam,
		leftPlayer.cooker,
		rightTeam,
		rightPlayer.cooker,
		PlaceEnum.DOJO
	);

	// Pay the fees once the fight is computed, so a failure before this point costs nothing
	if (!(await spendMoney(authed.id, fightCost))) {
		throw new ExpectedError(translate('dojo.notEnoughGold', authed));
	}
	// Add the fees to the tournament cash price if one is ongoing
	const tournament = await getLatestTournament();
	if (tournament) {
		await incrementCashPrice(tournament.id, fightCost);
	}

	const fightArchive = await archiveFight(
		fightResult,
		fightResult.outcome === FightOutcome.AttackerWin, // Save if one or the other win, the detail is not important
		authed.id,
		rightId
	);
	return { fight: fightArchive, stats: fightResult.stats };
}

export async function getFriendDinoz(req: Request): Promise<DinozDojoFiche[]> {
	const authed = await auth(req);
	const friendId = req.params.id;

	const friend = await getDojoFriendData(friendId);

	if (!friend) {
		throw new ExpectedError(translate('playerNotFound', authed));
	}

	if (authed.clanId !== friend.clanId) {
		throw new ExpectedError(translate('error.notInYourClan', authed));
	}

	return friend.dinoz.filter(d => !d.unavailableReason || !FIGHT_BLOCKING_REASONS.includes(d.unavailableReason));
}

export async function getArchivedFight(req: Request): Promise<DojoFightResume> {
	const authed = await auth(req);
	const fightId = req.params.id;
	const fight = await getArchivedFightRequest(fightId);

	if (!fight) {
		throw new ExpectedError(translate('dojo.archiveNotFound', authed));
	}

	await assertCanReadArchive(fight.metadata, fightId, authed.id);
	await viewFight(authed.id, fightId);

	return {
		id: fightId,
		fighters: JSON.parse(fight.fighters) as FighterRecap[],
		result: fight.result,
		history: JSON.parse(fight.steps) as FightStep[],
		seed: fight.seed,
		leftPlayer: fight.leftPlayer,
		rightPlayer: fight.rightPlayer
	};
}

export async function getAllArchivedFight(req: Request) {
	const page = +req.params.page;
	const authed = await auth(req);
	const { archive, totalArchive } = await getAllArchivedFightRequest(authed.id, page);

	if (!archive) {
		throw new ExpectedError(translate('dojo.archiveNotFound', authed));
	}
	const fights = archive
		.filter(f => {
			if (f.metadata) {
				const metadata = JSON.parse(f.metadata);
				return metadata.kind !== 'clanChampionship' && metadata.placeId === PlaceEnum.DOJO;
			} else {
				return true;
			}
		})
		.map(f => {
			return {
				fighters: JSON.parse(f.fighters) as FighterRecap[],
				id: f.id
			};
		});

	return { archive: fights, quantity: totalArchive };
}

/**
 * Generate a random challenge
 * @returns {Challenge}
 */
function generateRandomChallenge(): Challenge {
	// Get all challenge types from the enum
	const challengeTypes = Object.values(ChallengeType); // Filter out reverse mappings

	// Select a random challenge type
	const randomType = challengeTypes[Math.floor(Math.random() * challengeTypes.length)] as ChallengeType;

	// Get the range for this challenge type
	const [min, max] = challengeRanges[randomType];

	// Generate a random number within the range (inclusive)
	const randomGoal = Math.floor(Math.random() * (max - min + 1)) + min;

	return {
		type: randomType,
		goal: randomGoal
	};
}

export async function fightChallenge(req: Request): Promise<{
	fight: DojoFightResume;
	stats: FullFightStats;
	challengeWon: boolean;
	victory: boolean;
	gain: QualifGain;
}> {
	const myDinozId = +req.body.myDinoz;
	const opponentId = +req.body.opponent;

	const authed = await auth(req);

	const tournament = await TournamentManager.getCurrentTournamentState(prisma);

	if (!tournament || tournament.phase !== TournamentPhase.QUALIFICATION) {
		throw new ExpectedError(translate('dojo.qualificationOver', authed));
	}

	const player = await getDojoChallengePreparationRequest(authed.id);

	if (!player.Dojo) {
		throw new ExpectedError(translate('dojo.inexistantDojo', authed));
	}
	if (player.money < DOJO_FIGHT_COST) {
		throw new ExpectedError(translate('dojo.notEnoughGold', authed));
	}
	const myDinoz = player.Dojo.team.find(d => d.dinozId === myDinozId);
	const opponent = player.Dojo.DojoOpponents.find(d => d.dinozId === opponentId);
	if (!myDinoz || !opponent) {
		throw new ExpectedError(translate('dojo.dinozNotPlayer', authed));
	}

	if (myDinoz.fighted || opponent.achieved) {
		throw new ExpectedError(translate('dojo.alreadyFighted', authed));
	}

	const leftTeam = await getDinozForDojoFight([myDinozId]);
	const rightTeam = await getDinozForDojoFight([opponentId]);

	// Remove items from dinoz for the fight and set life to maxLife
	rightTeam.map(d => {
		d.items = [];
		d.life = d.maxLife;
		// Remove Trou noir, Sylphides and Hypnose
		d.skills = d.skills.filter(
			s => s.skillId !== Skill.TROU_NOIR && s.skillId !== Skill.HYPNOSE && s.skillId !== Skill.SYLPHIDES
		);
	});
	leftTeam.map(d => {
		d.items = [];
		d.life = d.maxLife;
		// Remove Trou noir, Sylphides and Hypnose
		d.skills = d.skills.filter(
			s => s.skillId !== Skill.TROU_NOIR && s.skillId !== Skill.HYPNOSE && s.skillId !== Skill.SYLPHIDES
		);
	});

	const fightResult = calculateFightBetweenPlayers(
		DOJO_CHALLENGE_RULES,
		leftTeam,
		false,
		rightTeam,
		false,
		PlaceEnum.DOJO,
		100
	);

	let victory = false;

	// Only defeating the opponent or having more % hp left on timeout give a victory. Defeat, having less % hp on timeout and tie give a defeat.

	// The winner and loser will be calculated based on the remaining hp (%) in case of timeout
	// That is, the loser will be the one with lowest endingHp / startingHp
	// To avoid comparing non-integer numbers, instead of comparing
	// "attack.endingHp / attack.startingHp" with "defense.endingHp / defense.startingHp"
	// Compare: "attack.endingHp * defense.startingHp' with "defense.endingHp * attack.startingHp"
	const left = fightResult.stats.attack.endingHp * fightResult.stats.defense.startingHp;
	const right = fightResult.stats.defense.endingHp * fightResult.stats.attack.startingHp;
	if (
		fightResult.outcome === FightOutcome.AttackerWin ||
		(fightResult.outcome === FightOutcome.Timeout && left > right)
	) {
		victory = true;
	}

	const fightArchive = await archiveFight(
		fightResult,
		victory,
		authed.id,
		rightTeam.length > 0 ? rightTeam[0].playerId : null,
		JSON.stringify({ placeId: PlaceEnum.DOJO })
	);

	const activeChallenge = player.Dojo.activeChallenge as Challenge;
	const challengeWon = parseChallenge(activeChallenge, fightResult.stats) <= 0 && victory;
	const gain = computeQualifGain({
		victory,
		challengeWon,
		attackerLevel: leftTeam[0].level,
		attackerRaceId: leftTeam[0].raceId,
		targetLevel: rightTeam[0].level,
		targetRaceId: rightTeam[0].raceId,
		featuredRace: tournament.featuredRace ?? null
	});

	const newChallenge = generateRandomChallenge();
	await prisma.$transaction(async tx => {
		const dojo = await tx.dojo.findUniqueOrThrow({
			where: { playerId: authed.id },
			include: { DojoChallengeHistory: true }
		});

		// Atomic charge: fails if the money dropped below the cost since the initial check
		const charged = await tx.player.updateMany({
			where: {
				id: authed.id,
				money: { gte: DOJO_FIGHT_COST }
			},
			data: {
				money: {
					decrement: DOJO_FIGHT_COST
				}
			}
		});
		if (charged.count === 0) {
			throw new ExpectedError(translate('dojo.notEnoughGold', authed));
		}
		await tx.tournament.update({
			where: {
				id: tournament.id
			},
			data: {
				cashPrice: {
					increment: DOJO_FIGHT_COST
				}
			}
		});
		await tx.dojoTeam.update({
			where: {
				dojoId_dinozId: {
					dojoId: dojo.id,
					dinozId: myDinozId
				}
			},
			data: {
				fighted: true
			}
		});
		await tx.dojoOpponents.update({
			where: {
				dojoId_dinozId: {
					dinozId: opponentId,
					dojoId: dojo.id
				}
			},
			data: {
				fighted: true,
				achieved: fightArchive.result
			}
		});

		const addedReputation = gain.total;
		const newReputation = dojo.reputation + addedReputation;
		const totalCombats = dojo.DojoChallengeHistory.length + 1;
		const totalVictoires = dojo.DojoChallengeHistory.filter(h => h.victory).length + (victory ? 1 : 0);
		const worth = totalVictoires / totalCombats;
		const newDojoPoints = Math.round(worth * newReputation);

		await tx.dojo.update({
			where: { id: dojo.id },
			data: {
				reputation: { increment: addedReputation },
				activeChallenge: newChallenge,
				DojoChallengeHistory: {
					create: {
						myDinozId,
						opponentId,
						challenge: JSON.stringify(activeChallenge),
						victory: fightArchive.result,
						achieved: challengeWon
					}
				}
			}
		});
		await tx.ranking.update({
			where: { playerId: authed.id },
			data: { dojo: newDojoPoints }
		});
	});

	// Grant the rewards only once the fight has been paid and recorded
	const promises = [];

	if (fightArchive.result && player.Dojo.DojoOpponents.filter(o => o.achieved).length + 1 === DOJO_OPPONENT_IN_SERIE) {
		promises.push(
			rewarder(
				[
					{
						rewardType: RewardEnum.ITEM,
						value: Item.TREASURE_COUPON,
						quantity: 1
					}
				],
				[],
				authed.id
			)
		);
		promises.push(incrementDailyReset(player.Dojo.id));
	}

	if (challengeWon && player.Dojo.DojoChallengeHistory.filter(c => c.achieved).length < DOJO_MAX_DAILY_CHALLENGE) {
		promises.push(
			rewarder(
				[
					{
						rewardType: RewardEnum.ITEM,
						value: Item.TREASURE_COUPON,
						quantity: 1
					}
				],
				[],
				authed.id
			)
		);
	}

	await Promise.all(promises);

	return { fight: fightArchive, stats: fightResult.stats, challengeWon: challengeWon, victory, gain };
}

export async function skipOpponent(req: Request) {
	const opponentId = +req.body.opponent;

	const authed = await auth(req);
	const tournament = await TournamentManager.getCurrentTournamentState(prisma);

	if (!tournament || tournament.phase !== TournamentPhase.QUALIFICATION) {
		throw new ExpectedError(translate('dojo.qualificationOver', authed));
	}

	const player = await getDojoChallengePreparationRequest(authed.id);

	if (!player.Dojo) {
		throw new ExpectedError(translate('dojo.inexistantDojo', authed));
	}
	if (player.money < DOJO_FIGHT_COST) {
		throw new ExpectedError(translate('dojo.notEnoughGold', authed));
	}

	const myDojo = player.Dojo;
	const opponent = myDojo.DojoOpponents.find(d => d.dinozId === opponentId);
	if (!opponent) {
		throw new ExpectedError(translate('dojo.inexistantOpponent', authed));
	}

	if (!opponent.fighted) {
		throw new ExpectedError(translate('dojo.notFightedOpponent', authed));
	}

	if (opponent.achieved) {
		throw new ExpectedError(translate('dojo.alreadyFighted', authed));
	}

	const ranking = await getDojoDataForRanking(authed.id);
	const victory = ranking.DojoChallengeHistory.filter(h => h.victory).length;
	const worth = victory / (ranking.DojoChallengeHistory.length + 1);

	await prisma.$transaction(async tx => {
		// Atomic charge: fails if the money dropped below the cost since the initial check
		const charged = await tx.player.updateMany({
			where: {
				id: authed.id,
				money: { gte: DOJO_FIGHT_COST }
			},
			data: {
				money: { decrement: DOJO_FIGHT_COST }
			}
		});
		if (charged.count === 0) {
			throw new ExpectedError(translate('dojo.notEnoughGold', authed));
		}
		await tx.tournament.update({
			where: { id: tournament.id },
			data: { cashPrice: { increment: DOJO_FIGHT_COST } }
		});
		await tx.dojoOpponents.update({
			where: {
				dojoId_dinozId: {
					dinozId: opponentId,
					dojoId: myDojo.id
				}
			},
			data: {
				fighted: true,
				achieved: true
			}
		});
		await tx.dojoChallengeHistory.create({
			data: {
				myDinozId: 0, // A skip involves none of the player's dinoz
				opponentId,
				challenge: JSON.stringify(myDojo.activeChallenge),
				victory: false,
				achieved: false,
				dojo: { connect: { id: myDojo.id } }
			}
		});
		await tx.ranking.update({
			where: { playerId: authed.id },
			data: { dojo: Math.round(worth * ranking.reputation) }
		});
	});

	// If skip generate new batch of opponent
	if (myDojo.DojoOpponents.filter(d => d.achieved).length + 1 === DOJO_OPPONENT_IN_SERIE) {
		await rewarder(
			[
				{
					rewardType: RewardEnum.ITEM,
					value: Item.TREASURE_COUPON,
					quantity: 1
				}
			],
			[],
			authed.id
		);
		await incrementDailyReset(myDojo.id);
	}
}

type QualifTeamDinoz = { id: number; level: number; raceId: number };

/**
 * @summary One slot per race of the team, held by its highest dinoz (DOJO_OPPONENT_IN_SERIE races drawn at random when
 * there are more). A team with fewer races, selected before the race minimum, fills the remaining slots with its
 * highest dinoz left.
 */
function pickOpponentSlots(team: QualifTeamDinoz[]): QualifTeamDinoz[] {
	const byLevel = [...team].sort((a, b) => b.level - a.level);
	const bestOfRace = new Map<number, QualifTeamDinoz>();
	for (const dinoz of byLevel) {
		if (!bestOfRace.has(dinoz.raceId)) bestOfRace.set(dinoz.raceId, dinoz);
	}
	const races = [...bestOfRace.values()];
	for (let i = races.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[races[i], races[j]] = [races[j], races[i]];
	}
	const slots = races.slice(0, DOJO_OPPONENT_IN_SERIE);
	for (const dinoz of byLevel) {
		if (slots.length >= DOJO_OPPONENT_IN_SERIE) break;
		if (!slots.includes(dinoz)) slots.push(dinoz);
	}
	return slots.sort((a, b) => b.level - a.level);
}

async function pickOpponentIds(team: QualifTeamDinoz[], playerId: string): Promise<number[]> {
	const slots = pickOpponentSlots(team);
	const tournamentIds = await getRecentTournamentIds();
	const opponentIds: number[] = [];
	const excluded = team.map(d => d.id);
	for (const dinoz of slots) {
		// Same race from the qualification pool, then same race in the whole game, then any race
		const ennemi =
			(await getRandomPoolDinoz(dinoz.raceId, dinoz.level, excluded, playerId, tournamentIds)) ??
			(await getRandomDinozOfRaceFromLevel(dinoz.raceId, dinoz.level, excluded, playerId)) ??
			(await getRandomDinozFromLevel(dinoz.level, excluded, playerId));
		if (ennemi === null) {
			// Incomplete opponent teams won't be created
			return [];
		}
		// Prevent a picked to opponent to be picked again
		excluded.push(ennemi.id);
		opponentIds.push(ennemi.id);
	}

	return opponentIds;
}

async function createOpponentTeam(team: QualifTeamDinoz[], myDojo: Pick<Dojo, 'id' | 'playerId'>) {
	const opponentIds = await pickOpponentIds(team, myDojo.playerId);

	const opponents = [];
	for (const opponentId of opponentIds) {
		opponents.push(await addOpponent(opponentId, myDojo.id));
	}

	return opponents;
}

// Friendly fights leave the dinoz untouched, so a dinoz on the clan championship board can still take part
const FIGHT_BLOCKING_REASONS: UnavailableReason[] = [
	UnavailableReason.frozen,
	UnavailableReason.sacrificed,
	UnavailableReason.unsacrificing,
	UnavailableReason.selling,
	UnavailableReason.unfreezing
];

function availableDinozIds(dinoz: { id: number; unavailableReason: UnavailableReason | null }[]): number[] {
	return dinoz
		.filter(d => !d.unavailableReason || !FIGHT_BLOCKING_REASONS.includes(d.unavailableReason))
		.map(d => d.id);
}
