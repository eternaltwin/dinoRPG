import {
	addStatus,
	applyStrategy,
	checkDeaths,
	createStatus,
	OVERTIME_ID,
	getLimitedRandomOpponent,
	hasStatus,
	heal,
	playFighterTurn,
	pushFighterTimes,
	stepFighter,
	updateStat,
	hasItem,
	hasSkill,
	loseHp,
	useCastleSpell
} from './fightMethods.js';
import { initializeMonster } from './getFighters.js';
import { CYCLE, FIGHT_INFINITE, OVERTIME_THRESHOLD, TIME_FACTOR } from '@drpg/core/utils/fightConstants';
import { type CastleSpell, ClanShopItem } from '@drpg/core/models/clan/clanShop';
import { Skill } from '@drpg/core/models/dinoz/SkillList';
import { ElementType } from '@drpg/core/models/enums/ElementType';
import { PlaceEnum } from '@drpg/core/models/enums/PlaceEnum';
import {
	DetailedFighter,
	FighterResultFiche,
	FighterType,
	FightStatus,
	FightStatusLength
} from '@drpg/core/models/fight/DetailedFighter';
import { DinozToGetFighter, FightConfiguration, FightRules } from '@drpg/core/models/fight/FightConfiguration';
import { FightOutcome, FightProcessResult, FightStats } from '@drpg/core/models/fight/FightResult';
import { FightStep, NotifyStep, PrepareStep } from '@drpg/core/models/fight/FightStep';
import { Item } from '@drpg/core/models/item/ItemList';
import { DinozStatusId } from '@drpg/core/models/dinoz/StatusList';
import { Monster, monsterList } from '@drpg/core/models/fight/MonsterList';
import { LifeEffect, NotificationList } from '@drpg/core/models/fight/transpiler';
import { ItemType } from '@drpg/core/models/enums/ItemType';
import seedrandom from 'seedrandom';
import { LOGGER } from '../../context.js';
import { getRandomArrayElement, getRandomInteger } from '../tools.js';
import { powerOf } from './getDamage.js';

export type DetailedFight = {
	// Seeded random number generator, rng() generates a float between 0 and 1. Other methods exist to generate other types of numbers.
	rng: seedrandom.PRNG;
	place: PlaceEnum;
	outcome: FightOutcome | null;
	steps: FightStep[];
	timeout?: number;
	initialDinozList: DinozToGetFighter[];
	fighters: DetailedFighter[];
	protectedFighters: number[];
	deads: number[];
	// Moving time in the fight
	time: number;
	isOvertime: boolean;
	// Time left until the next status activates (poison, dot, or end of a status)
	nextStatusTrigger: number;
	// Time left until the next cycle activates (hypnosis, locked)
	nextCycleTrigger: number;
	lastFighterId: number | undefined;
	environment?: {
		type: Skill;
		caster: DetailedFighter;
		turnsLeft: number;
		timeout: number;
	};
	attackerData: {
		hasCook: boolean;
	};
	defenderData: {
		hasCook: boolean;
	};
	rules: FightRules;
	timeManipulatorUsed?: boolean;
	temporalStabilityUsed?: boolean;
	/** Spells of the attacked castle, and those that had an effect. Each works once. */
	castleSpells: readonly CastleSpell[];
	castleSpellsUsed: CastleSpell[];
	stats: {
		attack: FightStats;
		defense: FightStats;
	};
	/**
	 * Tracker for passives that need to only be shown once
	 * Format: {fighter}:{skillId}
	 */
	passivesTracker: Partial<Record<string, boolean>>;
	/**
	 * Last `fighterTimes` step sent: fight time and, for each fighter still in the fight, its time and speed
	 */
	fighterTimesSent: { time: number; fighters: Map<number, { time: number; speed: number }> };
};

const orderFighters = (fightData: DetailedFight) => {
	fightData.fighters = fightData.fighters.sort((a, b) => {
		// Last if hp <= 0 or escaped
		if (a.hp <= 0 || a.escaped) return 1;
		if (b.hp <= 0 || b.escaped) return -1;

		// Random if times are equal
		if (a.time === b.time) {
			return fightData.rng() > 0.5 ? 1 : -1;
		}
		// Lowest time first
		return a.time - b.time;
	});
};

/**
 * @summary Generate a fight.
 *
 * It is up to the caller to set up properly the teams that will face each other and the rules of the fight.
 *
 * @returns FightProcessResult
 **/
const generateFight = (config: FightConfiguration, place: PlaceEnum, rng: seedrandom.PRNG): FightProcessResult => {
	let timeout = config.timeout;
	// Adjust the timeout with the time factor
	if (timeout) {
		timeout = timeout * TIME_FACTOR;
	}

	// Initialize fight data using the provided configuration.
	const fightData: DetailedFight = {
		rng,
		outcome: null,
		steps: [] as FightStep[],
		timeout: timeout,
		initialDinozList: [...config.initialDinozList],
		fighters: config.fighters,
		deads: [] as number[],
		attackerData: {
			hasCook: config.attackerHasCook
		},
		defenderData: {
			hasCook: config.defenderHasCook
		},
		rules: config.rules,
		protectedFighters: [],
		time: 0,
		isOvertime: false,
		nextStatusTrigger: FIGHT_INFINITE,
		nextCycleTrigger: FIGHT_INFINITE,
		lastFighterId: undefined,
		place: config.place,
		castleSpells: config.castleSpells ?? [],
		castleSpellsUsed: [],
		stats: {
			attack: {
				startingHp: 0,
				endingHp: 0,
				hpLost: 0,
				hpHealed: 0,
				attacks: 0,
				times_attacked: 0,
				multiHits: 0,
				assaults: 0,
				criticalHits: 0,
				times_assaulted: 0,
				evasions: 0,
				counters: 0,
				poisoned: 0,
				poison_damage: 0,
				times_poisoned: 0,
				burn_damage: 0,
				petrified: 0,
				reinforcements: 0,
				elements: {
					[ElementType.FIRE]: {
						damage_dealt: 0,
						attacks: 0,
						damage_received: 0,
						defenses: 0
					},
					[ElementType.WOOD]: {
						damage_dealt: 0,
						attacks: 0,
						damage_received: 0,
						defenses: 0
					},
					[ElementType.WATER]: {
						damage_dealt: 0,
						attacks: 0,
						damage_received: 0,
						defenses: 0
					},
					[ElementType.LIGHTNING]: {
						damage_dealt: 0,
						attacks: 0,
						damage_received: 0,
						defenses: 0
					},
					[ElementType.AIR]: {
						damage_dealt: 0,
						attacks: 0,
						damage_received: 0,
						defenses: 0
					},
					[ElementType.VOID]: {
						damage_dealt: 0,
						attacks: 0,
						damage_received: 0,
						defenses: 0
					}
				}
			},
			defense: {
				startingHp: 0,
				endingHp: 0,
				hpLost: 0,
				hpHealed: 0,
				attacks: 0,
				times_attacked: 0,
				multiHits: 0,
				assaults: 0,
				criticalHits: 0,
				times_assaulted: 0,
				evasions: 0,
				counters: 0,
				poisoned: 0,
				poison_damage: 0,
				times_poisoned: 0,
				burn_damage: 0,
				petrified: 0,
				reinforcements: 0,
				elements: {
					[ElementType.FIRE]: {
						damage_dealt: 0,
						attacks: 0,
						damage_received: 0,
						defenses: 0
					},
					[ElementType.WOOD]: {
						damage_dealt: 0,
						attacks: 0,
						damage_received: 0,
						defenses: 0
					},
					[ElementType.WATER]: {
						damage_dealt: 0,
						attacks: 0,
						damage_received: 0,
						defenses: 0
					},
					[ElementType.LIGHTNING]: {
						damage_dealt: 0,
						attacks: 0,
						damage_received: 0,
						defenses: 0
					},
					[ElementType.AIR]: {
						damage_dealt: 0,
						attacks: 0,
						damage_received: 0,
						defenses: 0
					},
					[ElementType.VOID]: {
						damage_dealt: 0,
						attacks: 0,
						damage_received: 0,
						defenses: 0
					}
				}
			}
		},
		passivesTracker: {},
		fighterTimesSent: { time: -1, fighters: new Map() }
	};

	// If a timeout is present, display it.
	if (fightData.timeout) {
		fightData.steps.push({
			action: 'timeLimit',
			time: fightData.timeout
		});
	}

	// Prepare the fight: fighters arrive, some special skills and items are handled *before* the start of the fight
	prepareFight(fightData);

	announceCastleSpells(fightData);

	// Start the fight: handle skills and items that trigger at the beginning of the fight
	startFight(fightData);

	// Order a first time fighters by initiative (random if equal)
	orderFighters(fightData);

	// Do not start the fight if one side has no fighter
	if (fightData.fighters.filter(f => !f.attacker).length === 0) {
		fightData.outcome = FightOutcome.AttackerWin;
		// One less to attack the castle
		frightenAttacker(fightData);
	} else if (fightData.fighters.filter(f => f.attacker).length === 0) {
		fightData.outcome = FightOutcome.DefenderWin;
	} else {
		// Update time of all fighters relatively to the first fighter (with the lowest time) so the first fighter starts at time 0.
		const minTime = fightData.fighters[0].time;
		fightData.fighters.map(fighter => {
			fighter.time -= minTime;
			if (fighter.time < 0) {
				LOGGER.error('`Fighter time cannot be negative at init: ${time}`.', {
					fightData: fightData,
					time: fighter.time
				});
			}

			if (fighter.energy !== fighter.maxEnergy) {
				LOGGER.error('`Fighter energy not properly initialized: ${energy} != ${maxEnergy}`.', {
					fightData: fightData,
					energy: fighter.energy,
					maxEnergy: fighter.maxEnergy
				});
			}
		});

		// Once the times are set, and before they are sent: the one that flees must not be among them
		frightenAttacker(fightData);

		// Send the starting time and speed of every fighter
		pushFighterTimes(fightData);
	}

	let turn = 0;
	let overtimePoisonDamage = 1;

	// Fight loop
	while (fightData.outcome === null) {
		// Order fighters by initiative (random if equal)
		orderFighters(fightData);

		// If fight is getting too long, deal overtime damage to all fighters.
		if (fightData.time > OVERTIME_THRESHOLD && !fightData.isOvertime) {
			fightData.isOvertime = true;
			fightData.steps.push({
				action: 'announce',
				fid: fightData.fighters[0].id,
				txt: 'overtime'
			});
		}

		if (fightData.isOvertime) {
			fightData.fighters.forEach(fighter => {
				if (fighter.escaped) return;
				loseHp(fightData, fighter, overtimePoisonDamage, LifeEffect.Acid);
			});

			// Increase overtime damage by 1 for each turn elapsed since overtime started.
			overtimePoisonDamage += 1;
			checkDeaths(fightData);
		}

		if (turn > 1200) {
			// Too many turns
			LOGGER.error('Too many turns, this should never happen timing out.', { fightData: fightData });
			fightData.outcome = FightOutcome.Timeout;
			break;
		}

		// Play fighter turn
		playFighterTurn(fightData);

		// Check deaths
		checkDeaths(fightData);

		turn += 1;
	}

	const baoExists = fightData.fighters.some(
		fighter => fighter.type === FighterType.MONSTER && fighter.name === monsterList[Monster.BAOBOB].name
	);

	// Total end of fight hp (before end of fight regeneration)
	fightData.fighters.forEach(fighter => {
		// Ignore reinforcements
		if (fighter.master) {
			return;
		}
		updateStat(fightData, fighter, 'endingHp', fighter.hp);
	});

	// After fight regeneration
	fightData.fighters.forEach(fighter => {
		// No heal if dead
		if (fighter.hp <= 0) return;

		if (fighter.skills.some(skill => skill.id === Skill.PREMIERS_SOINS)) {
			// Heal 1HP
			heal(fightData, fighter, 1, undefined, LifeEffect.Heal);
		}

		if (fighter.skills.some(skill => skill.id === Skill.MEDECINE)) {
			// Heal beteen 0 and 3HP
			heal(fightData, fighter, getRandomInteger(0, 3, fightData.rng), undefined, LifeEffect.Heal);
		}

		if (fighter.skills.some(skill => skill.id === Skill.BRANCARDIER)) {
			// Get allies that lost HP
			const allies = fightData.fighters.filter(
				f => f.id !== fighter.id && f.attacker === fighter.attacker && f.hp < f.startingHp
			);

			if (allies.length) {
				// Get random ally
				const ally = allies[Math.floor(fightData.rng() * allies.length)];

				// Heal 1-5HP
				heal(fightData, ally, getRandomInteger(1, 5, fightData.rng), undefined, LifeEffect.Heal);
			}
		}

		if (baoExists && fighter.attacker) {
			// Regen to starting HP
			heal(fightData, fighter, fighter.startingHp - fighter.hp);
		}
	});

	if (fightData.outcome === FightOutcome.AttackerWin) {
		// Curse if any M_CURSED_WAND
		if (fightData.fighters.some(fighter => fighter.skills.some(skill => skill.id === Skill.M_CURSED_WAND))) {
			fightData.fighters.forEach(f => {
				if (!f.attacker || f.initiallyCursed) return;
				if (hasStatus(f, FightStatus.NO_CURSE)) return;

				f.permanentStatusGained.push(DinozStatusId.CURSED);

				// Add cursed step
				fightData.steps.push({
					action: 'cursed',
					fighter: stepFighter(f)
				});
			});
		}
	}

	// Place hypnotized fighters in the right teams
	fightData.fighters.map(f => {
		if (f.hypnotized && f.hypnotized > 0) {
			f.attacker = !f.attacker;
		}
	});

	// Get dinoz results
	const attackersResults: FighterResultFiche[] = fightData.fighters
		.filter(fighter => fighter.attacker && fighter.type === FighterType.DINOZ)
		.map(dinoz => ({
			playerId: dinoz.playerId,
			dinozId: dinoz.id,
			hpLost: dinoz.startingHp - Math.max(dinoz.hp, 0),
			itemsUsed: dinoz.itemsUsed,
			goldLost: fightData.fighters
				.filter(fighter => !fighter.attacker && fighter.goldStolen?.[dinoz.id])
				.reduce((acc, fighter) => acc + (fighter.goldStolen?.[dinoz.id] ?? 0), 0),
			statusGained: dinoz.permanentStatusGained,
			escaped: dinoz.escaped ?? false
		}));

	const defendersResults: FighterResultFiche[] = fightData.fighters
		.filter(fighter => !fighter.attacker && fighter.type === FighterType.DINOZ)
		.map(dinoz => ({
			playerId: dinoz.playerId,
			dinozId: dinoz.id,
			hpLost: dinoz.startingHp - Math.max(dinoz.hp, 0),
			itemsUsed: dinoz.itemsUsed,
			goldLost: 0,
			statusGained: dinoz.permanentStatusGained,
			escaped: dinoz.escaped ?? false
		}));

	// Get catches data
	const catches = fightData.fighters
		.filter(fighter => fighter.catcher)
		.map(fighter => ({
			dinozId: fighter.catcher ?? 0,
			monsterId: (Object.values(monsterList).find(monster => monster.name === fighter.name)?.id ?? 0) as Monster,
			hp: fighter.hp,
			id: fighter.catchId
		}));

	return {
		seed: config.seed,
		outcome: fightData.outcome,
		attackers: attackersResults,
		defenders: defendersResults,
		catches,
		steps: fightData.steps,
		stats: fightData.stats,
		place: place,
		castleSpellsUsed: fightData.castleSpellsUsed,
		fighters: config.fighters.map(f => {
			return {
				id: f.id,
				type: f.type,
				name: f.name,
				display: f.display,
				level: f.level,
				survived: f.hp > 0,
				escaped: f.escaped ?? false,
				costume: f.costume?.skin,
				dark: f.dark,
				size: f.size,
				entrance: f.entrance,
				attacker: f.attacker,
				maxHp: f.maxHp,
				startingHp: f.startingHp,
				// Start energy is the same as the max
				energy: f.stats.special.energy,
				maxEnergy: f.stats.special.energy,
				energyRecovery: f.stats.special.energyRecovery
			};
		})
	};
};

/**
 * @summary Prepare the fight: go through each fighter and process all skills, status, and items that happen before the scene is revealed to the player.
 * This may include some passive special effect that don't have a visual.
 * Note: This method updates the provided fight data.
 **/
const prepareFight = (fightData: DetailedFight) => {
	let prepareStep = {
		action: 'prepare',
		dinozList: [],
		monsterList: []
	} as PrepareStep;

	// Count monsters
	const monsterCount = fightData.fighters.filter(f => f.type !== FighterType.DINOZ).length;
	// Count monsters with M_RENFORT
	const renfortApplied = fightData.fighters.filter(f => f.skills.some(skill => skill.id === Skill.M_RENFORTS)).length;
	// Count monsters with M_WORM_CALL
	const wormCalls = fightData.fighters.filter(f => f.skills.some(skill => skill.id === Skill.M_WORM_CALL)).length;

	const reinforcementData = { existingMonsters: monsterCount, renfortApplied, wormCalls };

	// Use for loop to process elements that could be added while processing the loop
	for (let i = 0; i < fightData.fighters.length; i++) {
		const fighter = fightData.fighters[i];
		// Total the starting HP of all fighters
		updateStat(fightData, fighter, 'startingHp', fighter.startingHp);

		// Skills

		if (hasSkill(fighter, Skill.STRATEGIE)) {
			applyStrategy(fightData, fighter);
		}

		if (hasSkill(fighter, Skill.SPECIALISTE)) {
			// Remove the lowest element (at this point elements have been ordered)
			fighter.elements.pop();
		}

		if (hasSkill(fighter, Skill.FORME_ETHERALE)) {
			addStatus(fightData, fighter, FightStatus.INTANGIBLE, FightStatusLength.INFINITE, false);
		}

		// TODO refine
		// M_INITIATIVE_RESET
		const initiativeResetInTeam = fightData.fighters.some(
			f => f.attacker === fighter.attacker && f.skills.some(skill => skill.id === Skill.M_INITIATIVE_RESET)
		);
		if (initiativeResetInTeam) {
			fighter.time = 1;
		}
		const initiativeResetInOpponents = fightData.fighters.some(
			f => f.attacker !== fighter.attacker && f.skills.some(skill => skill.id === Skill.M_INITIATIVE_RESET)
		);
		if (initiativeResetInOpponents) {
			fighter.time = 0;
		}

		// Items

		if (hasItem(fighter, Item.BAMBOO_FRIEND)) {
			// Add the bamboo friend as reinforcement. This reinforcement cannot be blocked.
			const bamboo = initializeMonster(
				reinforcementData,
				null,
				fighter.attacker ? 0 : 1,
				monsterList[Monster.BAMBOOZ_SPROUTING],
				fightData.place,
				true,
				fightData.rng
			);
			bamboo.master = fighter.id;
			// Just add the fighter to the fight data. It should be processed at the end of the loop.
			fightData.fighters.push(bamboo);
		}

		// Costumes
		if (hasItem(fighter, Item.VEGETOX_COSTUME)) {
			fighter.costume = {
				skin: monsterList.VEGETOX_GUARD,
				breakable: true,
				item: Item.VEGETOX_COSTUME
			};
		} else if (hasItem(fighter, Item.GOBLIN_COSTUME)) {
			fighter.costume = {
				skin: monsterList.GOBLIN,
				breakable: true,
				item: Item.GOBLIN_COSTUME
			};
		}

		// Add the step
		if (fighter.type === FighterType.DINOZ || fighter.type === FighterType.REINFORCEMENT) {
			prepareStep.dinozList.push({
				fid: fighter.id,
				statusList: fighter.status.map(s => s.type),
				costume: fighter.costume?.skin.id
			});
		} else if (fighter.type === FighterType.MONSTER || fighter.type === FighterType.BOSS) {
			prepareStep.monsterList.push({
				fid: fighter.id,
				statusList: fighter.status.map(s => s.type),
				costume: fighter.costume?.skin.id
			});
		}
		// Clones are not expected
		// What about monsters for capture glove?
	}

	// Finally push prepare step to history
	fightData.steps.push(prepareStep);
};

/**
 * @summary Start of the the fight, process all skills, status and items that happen at the beginning of the fight.
 * Magic / permanent items are processed first.
 * Then skills.
 * Then consumable items.
 * Note: This method updates the provided fight data.
 **/
const startFight = (fightData: DetailedFight) => {
	// Process all magic items
	if (fightData.rules.canUseEquipment) {
		fightData.fighters.forEach(fighter => {
			// Insert use step for all magic items with passive effects - visual only
			fighter.items.forEach(item => {
				if (item.itemType === ItemType.MAGICAL && item.passiveEffects) {
					fightData.steps.push({
						action: 'itemUse',
						fighter: stepFighter(fighter),
						itemId: item.itemId
					});
				}
			});

			// Temporal reduction - effect already applied at this point
			if (fighter.items.some(item => item.itemId === Item.TEMPORAL_REDUCTION)) {
				fightData.steps.push({
					action: 'itemUse',
					fighter: stepFighter(fighter),
					itemId: Item.TEMPORAL_REDUCTION
				});
			}

			// Curse locker
			if (fighter.items.some(item => item.itemId === Item.CURSE_LOCKER)) {
				const opponent = getLimitedRandomOpponent(fightData, fighter, [FighterType.DINOZ]);

				if (opponent) {
					fightData.steps.push({
						action: 'itemUse',
						fighter: stepFighter(fighter),
						itemId: Item.CURSE_LOCKER
					});

					// Weakest element is the last in the array
					opponent.element = opponent.elements[opponent.elements.length - 1];
					// Lock opponent for 4 cycles on that element
					opponent.locked = 4 * CYCLE;

					// Add fx for locked
					fightData.steps.push({
						action: 'notify',
						fids: [opponent.id],
						notification: NotificationList.MonoElt
					});
					addStatus(fightData, opponent, FightStatus.LOCKED);
				}
			}
		});
	}

	// Then process all skills
	fightData.fighters.forEach(fighter => {
		const allOtherFighters = fightData.fighters.filter(f => f.id !== fighter.id);
		// Cleptomania
		if (hasSkill(fighter, Skill.CLEPTOMANE)) {
			const opponent = getLimitedRandomOpponent(fightData, fighter, [FighterType.DINOZ]);

			if (opponent) {
				// Keep only magic items
				opponent.items = opponent.items.filter(item => item.itemType === ItemType.MAGICAL);

				// Add skill step
				fightData.steps.push({
					action: 'skillAnnounce',
					fid: fighter.id,
					skill: Skill.CLEPTOMANE
				});

				// Add disabled items step
				fightData.steps.push({
					action: 'notify',
					fids: [opponent.id],
					notification: NotificationList.NoUse
				});
			}
		}

		// JOKER
		if (hasSkill(fighter, Skill.JOKER)) {
			// 50% chance to get 25% / -25% speed
			fighter.stats.special.speed *= fightData.rng() > 0.5 ? 1.25 : 0.75;

			// Add skill step
			fightData.steps.push({
				action: 'skillAnnounce',
				fid: fighter.id,
				skill: Skill.JOKER
			});
		}

		if (hasSkill(fighter, Skill.DOUBLE_FACE)) {
			// 50% chance to get positive / negative time
			fighter.time += (fightData.rng() > 0.5 ? 10 : -10) * TIME_FACTOR;

			// Add skill step
			fightData.steps.push({
				action: 'skillAnnounce',
				fid: fighter.id,
				skill: Skill.DOUBLE_FACE
			});
		}

		// Reduce init of all other fighters
		if (hasSkill(fighter, Skill.BRAVE)) {
			fightData.steps.push({
				action: 'skillAnnounce',
				fid: fighter.id,
				skill: Skill.BRAVE
			});
			const init_up_notify = {
				action: 'notify',
				fids: [fighter.id],
				notification: NotificationList.InitUp
			} as NotifyStep;
			fighter.time -= powerOf(fightData.rng, fighter, [[ElementType.FIRE, 2]]) * TIME_FACTOR;
			fightData.steps.push(init_up_notify);
		}
	});

	// Finally process all consumables items used only at start of the fight
	if (fightData.rules.canUseEquipment && !fightData.rules.canUsePermanentEquipmentOnly) {
		fightData.fighters.forEach(fighter => {
			// Insert use step for all items with passive effects and consume them - visual only.
			fighter.items.forEach((item, index) => {
				if (item.itemType === ItemType.CLASSIC && item.passiveEffects) {
					fightData.steps.push({
						action: 'itemUse',
						fighter: stepFighter(fighter),
						itemId: item.itemId
					});
					// Add to items used
					fighter.itemsUsed.push(item.itemId);
					// Remove from items
					fighter.items.splice(index, 1);
				}
			});
			// TODO check items in MT's code
		});
	}
};

/** The spells applied when the fighters were created. */
const announceCastleSpells = (fightData: DetailedFight) => {
	const defender = fightData.fighters.find(f => !f.attacker);
	if (!defender) return;
	useCastleSpell(fightData, ClanShopItem.DROUGHT, defender);
	useCastleSpell(fightData, ClanShopItem.SURGE, defender);
	const monster = fightData.fighters.find(f => !f.attacker && f.type === FighterType.MONSTER);
	if (monster) useCastleSpell(fightData, ClanShopItem.MONSTER, monster);
};

/** Blue Fear: one of the attacking dinoz flees, unless it is alone. */
const frightenAttacker = (fightData: DetailedFight) => {
	const attackers = fightData.fighters.filter(f => f.attacker && f.type === FighterType.DINOZ && f.hp > 0);
	if (attackers.length <= 1 || !useCastleSpell(fightData, ClanShopItem.FEAR, attackers[0])) return;

	const coward = getRandomArrayElement(attackers, fightData.rng);
	fightData.steps.push({ action: 'leave', fighter: stepFighter(coward) });
	coward.escaped = true;
};

export default generateFight;
