import { readSessionCredentials } from '../utils/server/session.js';
import { type CastleSpell, ClanShopItem, ELEMENT_SPELLS } from '@drpg/core/models/clan/clanShop';
import { DinozStatusId } from '@drpg/core/models/dinoz/StatusList';
import { ConditionEnum } from '@drpg/core/models/enums/Parser';
import { PlaceEnum } from '@drpg/core/models/enums/PlaceEnum';
import { StatTracking } from '@drpg/core/models/enums/statTracking';
import { currentEvents, EventDetails, GameEvent, getEventSeason } from '@drpg/core/models/event/Events';
import { bossList } from '@drpg/core/models/fight/BossList';
import {
	DinozToGetFighter,
	FightConfiguration,
	FightRules,
	MONSTER_FIGHT_RULES
} from '@drpg/core/models/fight/FightConfiguration';
import {
	FighterRecap,
	FightOutcome,
	FightProcessResult,
	FightReplay,
	FightResult
} from '@drpg/core/models/fight/FightResult';
import { MonsterFiche } from '@drpg/core/models/fight/MonsterFiche';
import { Monster, monsterList } from '@drpg/core/models/fight/MonsterList';
import { groupXpMultiplier } from '@drpg/core/constants';
import { Item, itemList } from '@drpg/core/models/item/ItemList';
import { placeList, SWAMP_FOG_DAYS } from '@drpg/core/models/place/PlaceList';
import { ExpectedError } from '@drpg/core/utils/ExpectedError';
import { getActualStep } from '@drpg/core/utils/MissionUtils';
import { calculatePvExp, calculateXPBonus, getMaxXp, isAlive } from '@drpg/core/utils/DinozUtils';
import { Dinoz, DinozSkill, DinozStatus, LogType, Player } from '@drpg/prisma';
import { LOGGER } from '../context.js';
import { claimDinozActions, getDinozFightDataRequest, updateDinoz } from '../dao/dinozDao.js';
import { addStatusToDinoz, removeStatusFromDinoz } from '../dao/dinozStatusDao.js';
import { createLog } from '../dao/logDao.js';
import { addMoney, auth, removeMoney } from '../dao/playerDao.js';
import generateFight from '../utils/fight/generateFight.js';
import getFighters, { type MutedElements } from '../utils/fight/getFighters.js';
import { generateString, getRandomInteger, getRandomNumber } from '../utils/index.js';
import { checkMissionFight, DinozToCheckMissionFight } from './missionsService.js';
import { addItemToDinoz, removeItemFromDinoz } from '../dao/dinozItemDao.js';
import { decreaseItemQuantity } from '../dao/playerItemDao.js';
import { createCatch, removeCatch, updateCatch } from '../dao/dinozCatchDao.js';
import weightedRandom from '../utils/fight/weightedRandom.js';
import { setSpecificStat } from '../dao/trackingDao.js';
import { movementListener } from './specialService.js';
import translate from '../utils/server/translate.js';
import { increaseItemQuantity } from '../dao/playerItemDao.js';
import { scenarioChecker } from '../utils/scenarioChecker.js';
import { Request } from 'express';
import dayjs from 'dayjs';
import seedrandom from 'seedrandom';
import { FighterType } from '@drpg/core/models/fight/DetailedFighter';
import { DinozItems } from '@drpg/core/models/item/DinozItems';
import {
	getPlayerEventProgression,
	increaseClanEventContribution,
	increasePlayerEventProgression
} from '../dao/eventsDao.js';
import { ItemType } from '@drpg/core/models/enums/ItemType';
import { getArchivedFightRequest, viewFight } from '../dao/archiveDao.js';
import { assertCanReadArchive, isClanChampionshipArchive } from '../utils/archiveAccess.js';
import { FightStep } from '@drpg/core/models/fight/FightStep';
import { gameConfig } from '../utils/gameConfig.js';

/** Chance (in %) that an event monster killed during Christmas drops a Christmas ticket */
export const CHRISTMAS_TICKET_DROP_PERCENT = 5;

/**
 * @summary Process a fight
 * @param req
 * @return FightResult
 */
export async function processFight(req: Request) {
	// Date
	const currentDate = dayjs();
	const dayOfWeek = currentDate.day();
	const authed = await auth(req);

	const dinozId: number = +req.body.dinozId;

	// Get Dinoz info
	const player = await getDinozFightDataRequest(dinozId, authed.id);
	if (!player) {
		throw new ExpectedError(translate('playerNotFound', authed, { id: authed.id }));
	}
	const dinozData = player.dinoz.find(d => d.id === dinozId);
	if (!dinozData) {
		throw new ExpectedError(`Dinoz ${dinozId} doesn't exist.`);
	}

	// Marais Collant - No fight days
	if (SWAMP_FOG_DAYS.includes(dayOfWeek) && dinozData.placeId === PlaceEnum.MARAIS_COLLANT) {
		if (!dinozData.status.some(s => s.statusId === DinozStatusId.WEIRD_SWAMP_SEEN)) {
			await addStatusToDinoz(dinozData.id, DinozStatusId.WEIRD_SWAMP_SEEN);
		}
		throw new ExpectedError(translate(`noFight`, authed));
	}

	if (dinozData.canChangeName) {
		throw new ExpectedError(`Dinoz has to be named.`);
	}

	if (dinozData.unavailableReason !== null) {
		throw new ExpectedError(`Dinoz is not able to fight.`);
	}

	let team = player.dinoz;

	if (team.some(d => d.life <= 0 || d.unavailableReason !== null)) {
		throw new ExpectedError(translate('error.teamNotAvailable', authed));
	}

	if (dinozData.concentration) {
		throw new ExpectedError(translate(`concentration`, authed));
	}

	if (team.some(d => !d.fight)) {
		throw new ExpectedError(translate(`missingIrma`, authed));
	}

	if (!isAlive(dinozData)) {
		throw new ExpectedError(translate(`dead`, authed));
	}

	// Spend the fight action of the whole team before any reward: a concurrent request finds it spent
	if (
		!(await claimDinozActions(
			team.map(d => d.id),
			authed.id,
			'fight'
		))
	) {
		throw new ExpectedError(translate(`missingIrma`, authed));
	}

	// Look for a special action that happens on the fight.
	let fight = await movementListener(player, team, dinozData.placeId, dinozId);

	// If no fight happened, trigger a regular fight.
	if (!fight) {
		fight = await fightMonstersAtPlace(team, dinozData.placeId, player);
	}

	// Update player stats
	await setSpecificStat(
		StatTracking.KILL_M,
		player.id,
		fight?.fighters.filter(f => f.type === FighterType.MONSTER).length ?? 0
	);

	return fight;
}

/**
 * @summary Calculates a fight against monsters at a given place, award
 *
 * This method generates the list of monsters encountered by the group.
 * The group of Dinoz will earn experience and gold.
 * The monsters are considered the defending team and in case of draw, the monsters (defenders) are considered as winners.
 *
 * @returns FightProcessResult
 **/
export async function fightMonstersAtPlace(
	team: (DinozToGetFighter & DinozToRewardFight & DinozToCheckMissionFight)[],
	placeId: PlaceEnum,
	player: Pick<Player, 'id' | 'teacher' | 'cooker' | 'autoReequipItems'> & {
		items: { itemId: number; quantity: number }[];
	}
) {
	const dayOfWeek = dayjs().day();
	let monsters = await generateMonsterList(team, placeId);

	// Marais Collant - No fights days.
	if (SWAMP_FOG_DAYS.includes(dayOfWeek) && placeId === PlaceEnum.MARAIS_COLLANT) {
		monsters = [];
		for (const dinoz of team) {
			if (!dinoz.status.some(s => s.statusId === DinozStatusId.WEIRD_SWAMP_SEEN)) {
				await addStatusToDinoz(dinoz.id, DinozStatusId.WEIRD_SWAMP_SEEN);
			}
		}
	}
	const fightResult = calculateFightVsMonsters(team, player, placeId, monsters);
	const result = await rewardFightVsMonsters(team, monsters, fightResult, placeId, player);

	// If any dinoz is on a mission, check if the fight result progress the mission
	for (const dinoz of team) {
		if (dinoz.missions.some(mission => !mission.isFinished)) {
			const dinozAtFuturePlace = structuredClone(dinoz);
			dinozAtFuturePlace.placeId = placeId;
			await checkMissionFight(dinozAtFuturePlace, result);
		}
	}
	return result;
}

/**
 * @summary Calculates a fight against monsters
 * If a seed is provided, the fight will be played using said seed. If not a seed will be generated.
 * Rules are:
 * - capture is authorized
 * - stats are disabled
 *
 * The monsters are considered the defending team and in case of draw, the monsters (defenders) are considered as winners.
 *
 * @returns FightProcessResult
 **/
export function calculateFightVsMonsters(
	team: DinozToGetFighter[],
	player: Pick<Player, 'cooker'>,
	place: PlaceEnum,
	monsters?: MonsterFiche[],
	seed?: string
): FightProcessResult {
	const rng_seed = seed ?? generateString(20);
	const rng = seedrandom(rng_seed);

	const fighters = getFighters(
		{
			dinozList: team,
			monsterList: []
		},
		{
			dinozList: [],
			monsterList: monsters ?? []
		},
		place,
		rng
	);

	const fightConfiguration: FightConfiguration = {
		seed: rng_seed,

		// Flags
		rules: MONSTER_FIGHT_RULES,

		// Teams
		attackerHasCook: player.cooker,
		defenderHasCook: false,

		// Fighters
		initialDinozList: team,
		fighters,

		// Place
		place
	};

	return generateFight(fightConfiguration, place, rng);
}

/**
 * @summary Calculates a fight between two teams
 * If a seed is provided, the fight will be played using said seed. If not a seed will be generated.
 * Rules are:
 * - capture is not authorized
 * - stats are enabled
 *
 * The monsters are considered the defending team and in case of draw, the monsters (defenders) are considered as winners.
 *
 * @returns FightProcessResult
 **/
export function calculateFightBetweenPlayers(
	rules: FightRules,
	teamA: DinozToGetFighter[],
	cookerA: boolean,
	teamB: DinozToGetFighter[],
	cookerB: boolean,
	place: PlaceEnum,
	timeout?: number,
	seed?: string,
	castleSpells: readonly CastleSpell[] = []
): FightProcessResult {
	const rng_seed = seed ?? generateString(20);
	const rng = seedrandom(rng_seed);
	const summoned = castleSpells.includes(ClanShopItem.MONSTER) ? [getCastleMonster(teamA)] : [];
	// Without any defender there is no fight, and these spells are kept for the next assault
	const defended = teamB.length + summoned.length > 0;
	const muted: MutedElements = Object.fromEntries(
		ELEMENT_SPELLS.map(({ spell, element }) => [element, defended && castleSpells.includes(spell)])
	);

	const fighters = getFighters(
		{
			dinozList: teamA,
			monsterList: []
		},
		{
			dinozList: teamB,
			monsterList: summoned
		},
		place,
		rng,
		muted
	);

	const initialDinozList = [...teamA, ...teamB];

	const fightConfiguration: FightConfiguration = {
		seed: rng_seed,

		// Timeout
		timeout: timeout ?? 1000,

		// Flags
		rules,

		// Teams
		attackerHasCook: cookerA,
		defenderHasCook: cookerB,

		// Fighters
		initialDinozList,
		fighters,

		// Place
		place,

		castleSpells
	};

	return generateFight(fightConfiguration, place, rng);
}

/** Monsters of the Horrible Invocation, by level. */
const CASTLE_MONSTERS = [
	Monster.GREEN_GIANT,
	Monster.COBRA,
	Monster.BORG,
	Monster.GROMSTER,
	Monster.PINK_GROMSTER,
	Monster.SNOW_GROMSTER,
	Monster.CHIMCHEREE
].map(id => monsterList[id]);

/** The strongest monster that does not exceed the level of the best attacker. */
export function getCastleMonster(attackers: { level: number }[]): MonsterFiche {
	const level = Math.max(...attackers.map(d => d.level));
	const monster = [...CASTLE_MONSTERS].reverse().find(m => m.level <= level) ?? CASTLE_MONSTERS[0];
	return { ...monster, canBeCaptured: false };
}

export type DinozToRewardFight = Parameters<typeof rewardFightVsMonsters>[0][number];
export async function rewardFightVsMonsters(
	team: (Pick<Dinoz, 'id' | 'level' | 'experience' | 'life' | 'placeId'> & {
		status: Pick<DinozStatus, 'statusId'>[];
		skills: Pick<DinozSkill, 'skillId'>[];
		items: Pick<DinozItems, 'itemId'>[];
	})[],
	monsters: MonsterFiche[],
	fightResult: FightProcessResult,
	place: PlaceEnum,
	player: Pick<Player, 'id' | 'teacher' | 'autoReequipItems'> & { items: { itemId: number; quantity: number }[] }
): Promise<FightResult> {
	if (!team.length) {
		throw new ExpectedError('No player found');
	}

	// Victory and rewards against monsters are granted only by defeating them. Tie counts as defeat.

	const victory = fightResult.outcome === FightOutcome.AttackerWin;

	const playerId = player.id;

	const XP_NEWB_BONUS = [15, 10, 6.6, 4.3, 2.5];

	// let teamLevel = 0;
	// teamLevel += dinozData.level;

	const goldFactor = 1.0;
	let totalWinXP = 0;

	const teamLevel = team.reduce((acc, dinoz) => acc + dinoz.level, 0);

	let fgold = 0;
	let levelup = false;
	let gold = 0;

	// each Dinoz keeps a smaller share of the monsters' xp, but can add up to more than 100%
	const xpShareMultiplier = groupXpMultiplier(team.length);

	for (const d of team) {
		// TODO ignore on escape

		let xp = 0;
		const share = d.level / teamLevel;
		const cur = share * xpShareMultiplier;

		/** Restrict the use of low level dinoz in order to make easy money **/
		let gfact = 1.0;
		if (d.experience >= getMaxXp(d, gameConfig()) && d.level < gameConfig().dinoz.maxLevel) gfact = 0.1;
		/** Dinoz with malediction not generating gold **/
		if (d.status.some(status => status.statusId === DinozStatusId.CURSED)) {
			gfact = 0.0;
		}

		for (const f of monsters) {
			const factor = f.level >= d.level ? 1 : 4 / (4 + (d.level - f.level));
			let monsterXp = (f.xp ?? 10) * factor * cur;
			fgold += (f.gold ?? 1.0) * factor * share * gfact;
			// Newbie bonus
			if (d.level <= 5) monsterXp += XP_NEWB_BONUS[d.level - 1] * cur;
			// Award bonus xp from monster (if any) to Dinoz within 5 level of them
			if (Math.abs(f.level - d.level) <= 5 && f.xpBonus) monsterXp += f.xpBonus;
			xp += monsterXp;
		}

		xp = calculatePvExp(xp, d.level, gameConfig().dinoz.maxLevel, gameConfig().dinoz.maxLevel);

		// Apply player & Dinoz XP amplifiers
		xp = calculateXPBonus(d, xp, player);
		const max = getMaxXp(d, gameConfig());
		if (d.experience >= max) {
			// No xp if the dinoz was already at max
			levelup = true;
			xp = 0;
		} else if (d.experience + xp >= max) {
			// Else, allow xp overflow (should happen only once) and raise levelup flag
			levelup = true;
		}
		totalWinXP += xp;

		// Don't show level up if Dinoz is at max level.
		if (d.level === gameConfig().dinoz.maxLevel) levelup = false;

		const attacker = fightResult.attackers.find(a => a.dinozId === d.id);
		if (!attacker) {
			throw new ExpectedError(`Attacker ${d.id} doesn't exist.`);
		}

		await updateDinoz(d.id, {
			life: {
				decrement: attacker.hpLost
			},
			experience: {
				increment: victory ? xp : 0
			}
		});
		await createLog(LogType.XPEarned, playerId, d.id, victory ? xp : 0);
		await createLog(LogType.HPLost, playerId, d.id, attacker.hpLost);

		// Log death if dinoz is dead
		if (attacker.hpLost >= d.life) {
			await createLog(LogType.Death, playerId, d.id);
		}

		// Add statuses
		for (const status of attacker.statusGained) {
			if (d.status.some(s => s.statusId === status)) continue;

			await addStatusToDinoz(d.id, status);
		}

		// Handle dinoz statuses
		for (const dinozStatus of d.status) {
			if (dinozStatus.statusId === DinozStatusId.FIRE_CHARM || dinozStatus.statusId === DinozStatusId.WATER_CHARM) {
				// 1/11 chance to remove charm
				if (getRandomInteger(0, 10) === 0) {
					await removeStatusFromDinoz(d.id, dinozStatus.statusId);
				}
			}
		}

		gold += (getRandomNumber(0, 36) + 33) * 10; // Gold base average: 510
	}

	const fprob = getRandomNumber(0, 100);

	let goldMultiplier = 1;
	if (fprob < 1) goldMultiplier = 10;
	else if (fprob < 11) goldMultiplier = 3;

	// Gold multiplier average: 1.29
	// Gold base * multiplier: 510 * 1.29 = 657.9

	// Malus based on size of team starting size 2
	// Size 2: 0.5 - Size 3: 0.45 - Size 4: 0.445 - Size 5: 0.4445 etc.
	let teamSizeMalus = 1;
	for (let i = 2; i <= team.length; i++) {
		teamSizeMalus -= 0.5 * Math.pow(0.1, i - 2);
	}
	// Apply malus only if fgold is above or equal to 1.
	const malus = fgold >= 1 ? fgold * teamSizeMalus : fgold;
	gold = Math.round(gold * goldMultiplier * goldFactor * malus);

	const goldLost = fightResult.attackers.reduce((partialSum, a) => partialSum + a.goldLost, 0);
	gold -= goldLost;
	if (monsters.length === 0) {
		gold = 0;
	}

	// Check events monsters
	const eventMonsters = monsters.filter(m => m.events && m.events.length > 0);
	let itemWon = undefined;
	// Event monsters killed per event, credited to the player's clan once per fight below
	const clanEventPoints = new Map<GameEvent, number>();

	for (const m of eventMonsters) {
		if (m.events && m.events.length > 0 && victory) {
			await increasePlayerEventProgression(playerId, m.events[0], getEventSeason(m.events[0]));
			clanEventPoints.set(m.events[0], (clanEventPoints.get(m.events[0]) ?? 0) + 1);
			switch (m.events[0]) {
				case GameEvent.CHRISTMAS:
					if (Math.floor(Math.random() * 100) < CHRISTMAS_TICKET_DROP_PERCENT) {
						itemWon = Item.CHRISTMAS_TICKET;
						await increaseItemQuantity(playerId, Item.CHRISTMAS_TICKET, 1);
						await createLog(LogType.ItemFound, playerId, fightResult.attackers[0].dinozId, Item.CHRISTMAS_TICKET);
					}
					break;
				case GameEvent.VALENTINE:
					if (Math.floor(Math.random() * 100) <= 15) {
						// itemsWon = Item.CHRISTMAS_TICKET;
						// await increaseItemQuantity(playerId, Item.CHRISTMAS_TICKET, 1);
					}
					break;
				default:
					break;
			}
		}
	}
	for (const [event, points] of clanEventPoints) {
		await increaseClanEventContribution(playerId, event, getEventSeason(event), points);
	}

	// If attackers won
	if (victory) {
		await addMoney(playerId, gold);
	} else if (goldLost) {
		await removeMoney(playerId, goldLost);
	}

	// Items used
	const merguezPerPlayer: Record<string, number> = {};
	const autoReequippedItems: Record<number, number> = {};
	const missingReequipItems: Record<number, number> = {};
	for (const fighter of [...fightResult.attackers, ...fightResult.defenders]) {
		for (const itemUsed of fighter.itemsUsed) {
			await removeItemFromDinoz(fighter.dinozId, itemUsed);

			if (player.autoReequipItems && fighter.playerId === player.id) {
				const inventoryItem = player.items.find(i => i.itemId === itemUsed);
				if (inventoryItem && inventoryItem.quantity > 0) {
					inventoryItem.quantity--;
					await decreaseItemQuantity(player.id, itemUsed, 1);
					await addItemToDinoz(fighter.dinozId, itemUsed);
					autoReequippedItems[itemUsed] = (autoReequippedItems[itemUsed] || 0) + 1;
				} else {
					missingReequipItems[itemUsed] = (missingReequipItems[itemUsed] || 0) + 1;
				}
			}

			if (fighter.playerId && itemUsed === Item.GOBLIN_MERGUEZ) {
				if (!merguezPerPlayer[fighter.playerId]) {
					merguezPerPlayer[fighter.playerId] = 0;
				}
				merguezPerPlayer[fighter.playerId]++;
			}
		}
	}

	// Handle goblin merguez
	for (const [playerId, merguezUsed] of Object.entries(merguezPerPlayer)) {
		await setSpecificStat(StatTracking.MERGUEZ, playerId, merguezUsed);
	}

	scenarioChecker(playerId, fightResult, monsters);

	// Catches
	for (const dinozCatch of fightResult.catches) {
		if (!dinozCatch.id) {
			// New catch

			// Ignore dead catch
			if (dinozCatch.hp <= 0) continue;

			// Create catch
			await createCatch(dinozCatch.dinozId, dinozCatch.monsterId, dinozCatch.hp);
		} else {
			// Existing catch

			// Delete catch if dead
			if (dinozCatch.hp <= 0) {
				await removeCatch(dinozCatch.id);
				continue;
			}

			// Update catch
			await updateCatch(dinozCatch.id, dinozCatch.hp);
		}
	}

	await createLog(
		LogType.Fight,
		playerId,
		undefined,
		victory ? gold : -goldLost,
		victory ? totalWinXP : 0,
		fightResult.attackers.reduce((partialSum, a) => partialSum + a.hpLost, 0)
	);

	const fighters = fightResult.fighters.map(f => {
		return {
			id: f.id,
			type: f.type,
			name: f.name,
			level: f.level,
			survived: f.survived,
			display: f.display,
			attacker: f.attacker,
			maxHp: f.maxHp,
			startingHp: f.startingHp,
			currentHp: f.startingHp,
			energy: f.energy,
			maxEnergy: f.maxEnergy,
			energyRecovery: f.energyRecovery,
			costume: f.costume,
			dark: f.dark,
			size: f.size,
			entrance: f.entrance
		};
	});
	return {
		fighters: fighters,
		goldEarned: victory ? gold : -goldLost,
		xpEarned: victory ? totalWinXP : 0,
		levelUp: victory ? levelup : false,
		totalHpLost: fightResult.attackers.reduce((partialSum, a) => partialSum + a.hpLost, 0),
		result: victory,
		history: fightResult.steps,
		hpLost: fightResult.attackers.map(a => ({
			id: a.dinozId,
			hpLost: a.hpLost
		})),
		itemsUsed: fightResult.attackers.map(a => ({
			id: a.dinozId,
			itemsUsed: a.itemsUsed
		})),
		place: place,
		itemWon: itemWon,
		autoReequipped: Object.entries(autoReequippedItems).map(([id, count]) => ({ itemId: Number(id), count })),
		missingReequip: Object.entries(missingReequipItems).map(([id, count]) => ({ itemId: Number(id), count }))
	};
}

/**
 * Calculate the probability of a monster to appear
 * @param dinozLevel Level of the dinoz
 * @param p Probability of the monster to appear
 * @param monsterLvl Level of the monster
 * @returns The probability of the monster to appear
 */
function monsterLevelProba(dinozLevel: number, p: number, monsterLvl: number): number {
	let delta = dinozLevel - monsterLvl;
	// If monster level is higher than dinoz level
	if (delta < 0) {
		// If monster is too high level p = 0
		if (delta < -3) return 0;
		delta = -delta * 3;
	}
	delta = Math.pow(delta, 1.5);
	return Math.round((p * 1000) / (3 + delta));
}

function eventMonsterProba(
	dinozLevel: number,
	p: number,
	monsterLvl: number,
	event: EventDetails,
	eventMonsterKilled: number
) {
	let eventFactor = 1;
	if (eventMonsterKilled > event.softCap) {
		eventFactor = 0.3 * Math.exp(-0.069 * (eventMonsterKilled - event.softCap));
	}
	let delta = dinozLevel - monsterLvl;
	// If monster level is higher than dinoz level
	if (delta < 0) {
		// If monster is too high level p = 0
		if (delta < -3) return 0;
		delta = -delta * 3;
	}
	delta = Math.pow(delta, 1.5);
	delta = Math.round((p * 1000) / (3 + delta));
	return Math.round(delta * eventFactor);
}

/**
 * @summary Return a list of monsters to fight
 * @param team List of dinoz
 * @param placeOfFight Place of the fight
 * @returns List of monsters to fight
 */
export async function generateMonsterList(
	team: (Pick<Dinoz, 'level' | 'placeId'> & DinozToCheckMissionFight)[],
	placeOfFight: PlaceEnum
): Promise<MonsterFiche[]> {
	let teamPowerLevel = 0;
	let greatestFighterLevel = 0;
	for (const dinoz of team) {
		teamPowerLevel += dinoz.level;
		if (dinoz.level > greatestFighterLevel) greatestFighterLevel = dinoz.level;
	}

	// Set to one to not have a debuff on ennemy team
	const diff = 1; //(team.length + 2) / (team.length * 2 + 1);
	teamPowerLevel = Math.round(teamPowerLevel * diff);

	const place = Object.values(placeList).find(place => place.placeId === placeOfFight);
	if (!place) {
		throw new ExpectedError(`This place doesn't exist.`);
	}
	const events = currentEvents();
	let eventMonsterKilled = 0;
	if (events.length > 0) {
		const playerEvent = await getPlayerEventProgression(team[0].playerId, events[0].name, events[0].season);
		eventMonsterKilled = playerEvent?.dailyProgression ?? 0;
	}
	const monsters = Object.values(monsterList)
		// Filter the possible monsters to fight
		.filter(m => {
			// Filter monsters by place if defined
			if (m.places && !m.places.includes(place.placeId)) return false;
			// Filter event monsters
			if (m.events && m.events.length > 0) {
				if (events.length === 0) return false;
				if (!m.events.some(event => events.map(e => e.name).includes(event))) return false;
			}
			// Filter monsters by zones
			return m.zones.includes(place.map);
		})
		// Calculate the probability of each monster to appear
		.map(m => {
			// 1 - If monster is a mission target, boost its probability
			for (const dinoz of team) {
				const actualStep = getActualStep(dinoz);
				if (
					actualStep &&
					actualStep.requirement.actionType === ConditionEnum.KILL &&
					actualStep.requirement.target.includes(m.name)
				) {
					return {
						monster: m,
						p: monsterLevelProba(greatestFighterLevel, m.odds * 10, m.level)
					};
				}
			}
			// 2 - If monster is special, check if it appears
			if (m.special) {
				const specialProb = getRandomNumber(0, 100);
				const display = m.odds < specialProb;
				return {
					monster: m,
					p: monsterLevelProba(greatestFighterLevel, display ? 100 : 0, m.level)
				};
				// 3 - Event monsters (already filtered previously
			} else if (m.events) {
				return {
					monster: m,
					p: eventMonsterProba(greatestFighterLevel, m.odds, m.level, events[0], eventMonsterKilled)
				};
				// 4 - Default case
			} else {
				return {
					monster: m,
					p: monsterLevelProba(greatestFighterLevel, m.odds, m.level)
				};
			}
		})
		// Keep only monsters with a probability greater than 0
		.filter(m => m.p > 0);

	let monsterLevel = 0;
	const monsterArray: MonsterFiche[] = [];
	let total = 0;
	for (const monsterArrayElement of monsters) {
		if (monsterArrayElement.p === null) {
			monsterLevel += monsterArrayElement.monster.level;
			monsterArray.push(monsterArrayElement.monster);
			monsters.shift();
		} else {
			total += monsterArrayElement.p;
		}
	}

	if (monsterArray.length === 0 && total === 0) {
		for (const monsterArrayElement of monsters) {
			monsterArrayElement.p = 100;
		}
	}

	const mdelta = Math.max(Math.round(teamPowerLevel / 6), 2);
	const ml = monsters.map(a => {
		return { monster: a.monster, odds: a.p };
	});
	while (monsterLevel < teamPowerLevel) {
		// Already calculted before
		// const total = ml.reduce((acc, item) => acc + item.odds, 0);
		const m = weightedRandom(ml).monster;
		let count = 1;
		if (m.groups) {
			const weightedGroup = weightedRandom(m.groups).quantity;
			count += weightedGroup;
		}
		for (let i = 0; i < count; i++) {
			monsterLevel += m.level;
			monsterArray.push(m);
			if (m.groups && count > 1 && monsterLevel >= teamPowerLevel) {
				break;
			}
		}
		if (m.special) {
			// TODO: Rework this part to avoid using delete
			// eslint-disable-next-line @typescript-eslint/no-dynamic-delete
			// delete monsters[randomIndex];
			break;
		}
		monsterLevel += mdelta;
	}

	return monsterArray;
}

export async function replayFight(req: Request): Promise<FightReplay> {
	const archiveId = req.params.archiveId;
	const fight = await getArchivedFightRequest(archiveId);
	if (!fight) {
		throw new ExpectedError('No replay found.');
	}

	const metadata = fight.metadata ? JSON.parse(fight.metadata) : undefined;

	// Clan championship fights are only visible to their participants.
	// Every failure gives the same answer as a missing archive, so existence is not revealed.
	let viewerId: string | null = null;
	if (isClanChampionshipArchive(fight.metadata)) {
		let playerId: string;
		try {
			playerId = (await auth(req)).id;
		} catch (err) {
			if (!(err instanceof ExpectedError)) {
				LOGGER.error('Unexpected failure while authenticating a clan championship replay', err);
			}
			throw new ExpectedError('No replay found.');
		}
		await assertCanReadArchive(fight.metadata, archiveId, playerId);
		viewerId = playerId;
	} else if (readSessionCredentials(req)) {
		// Other replays stay public: a logged-in viewer is only needed to mark the fight as watched
		try {
			viewerId = (await auth(req)).id;
		} catch (err) {
			if (!(err instanceof ExpectedError)) {
				LOGGER.error('Unexpected failure while authenticating a replay viewer', err);
			}
		}
	}
	// Watching a tournament fight reveals the next round, as the former dojo share page did
	if (viewerId) {
		await viewFight(viewerId, archiveId);
	}

	const replay: FightReplay = {
		id: archiveId,
		fighters: JSON.parse(fight.fighters) as FighterRecap[],
		result: fight.result,
		history: JSON.parse(fight.steps) as FightStep[],
		seed: fight.seed,
		leftPlayer: fight.leftPlayer,
		rightPlayer: fight.rightPlayer,
		metadata
	};

	return replay;
}
