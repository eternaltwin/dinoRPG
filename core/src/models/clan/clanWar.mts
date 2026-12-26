import { treasureIngredient } from './clan.mjs';

export const WAR_BASE_VALUE = 11_250;
export const WAR_SCALE_PER_100_POINTS = 2_250;
export const REPAIR_MAX_TICKS = 15;
export const REPAIR_MAX_STACK = 2;
export const REPAIR_BASE_VALUE = 500;
export const REPAIR_SCALE_FACTOR = 1.2;
export const REPAIR_MAX_HP = 75;
export const RESTING_ATTACK_TIMER = 1_000 * 60 * 10;

/** Wars a castle can undergo at the same time */
export const MAX_SIMULTANEOUS_ATTACKERS = 3;
/** Factor of the points won by the 1st, 2nd and later victories over the same clan within REPEAT_WAR_DAYS */
export const REPEAT_WAR_FACTORS = [1, 0.5, 0.25];
export const REPEAT_WAR_DAYS = 7;
/** Extra share of the points for the clan that destroys the castle (0.2 = 20 % of the points of the victory) */
export const FINAL_BLOW_BONUS = 0.2;
/** Below this share of the damage, an attacker that did not destroy the castle gets half of its cost back */
export const REFUND_DAMAGE_SHARE = 0.1;
export const REFUND_COST_FACTOR = 0.5;
/** Part of the xp the beaten defenders still get */
export const DEFEATED_DEFENDER_XP_FACTOR = 0.5;
/** Repelled assaults giving a reputation point, per war */
export const MAX_REPELLED_POINTS_PER_WAR = 10;
/** Castle life thresholds (percent) that notify its clan */
export const CASTLE_ALERT_THRESHOLDS = [50, 25];
/** Hours before the end of a war at which both clans are notified */
export const WAR_ENDING_ALERT_HOURS = 2;
/** Wrong places ruled out by one scouting, and places always left to search */
export const SCOUT_ELIMINATED_PLACES = 4;
export const SCOUT_MIN_CANDIDATES = 2;

/** `clanEvent` of the clanWar notifications that are not a ClanHistoryType. */
export enum ClanWarAlert {
	/** { targetClan } */
	FIRST_ASSAULT = 'WAR_FIRST_ASSAULT',
	/** { targetClan, percent, life } */
	CASTLE_LIFE = 'WAR_CASTLE_LIFE',
	/** { targetClan, hours } */
	ENDING_SOON = 'WAR_ENDING_SOON'
}

/** Ready-made repairs, from the cheapest to the fastest. Each restores REPAIR_MAX_HP. */
export const REPAIR_PRESETS = {
	slow: { hpPerTick: 5, frequency: 30, ticks: 15 },
	normal: { hpPerTick: 5, frequency: 15, ticks: 15 },
	urgent: { hpPerTick: 5, frequency: 5, ticks: 15 }
} as const;

/** Damage of a won assault: each survivor deals a sixth of its level, within the limit of the event. */
export function computeAssaultDamage(survivorLevels: number[], maxAssaultDamage: number, castleLife: number): number {
	const raw = survivorLevels.reduce((sum, level) => sum + Math.max(1, Math.ceil(level / 6)), 0);
	return Math.max(0, Math.min(raw, maxAssaultDamage, castleLife));
}

/** Ticks a repair really needs: those past REPAIR_MAX_HP restore nothing and are not billed. */
export function usefulRepairTicks(hpPerTick: number, ticks: number): number {
	return Math.min(ticks, Math.ceil(REPAIR_MAX_HP / hpPerTick));
}

export const PROSPECTOR_DESTROYED_PENALTY_BASE = 3;
export const PROSPECTOR_DESTROYED_GRACE_VISITS = 1;
// Visit windows (local server time, 24h). One random visit per window per day.
export const PROSPECTOR_MORNING_WINDOW = { startHour: 6, endHour: 11 };
export const PROSPECTOR_EVENING_WINDOW = { startHour: 18, endHour: 23 };

export type WarCost = {
	ingredients: treasureIngredient[];
	trueValue: number;
	totalValue: number;
	canAfford: boolean;
	totalHp?: number;
};

export enum RepairFrequency {
	ONE_MIN = 1,
	FIVE_MIN = 5,
	FIFTEEN_MIN = 15,
	THIRTY_MIN = 30
}

export type RepairCostIngredient = {
	ingredientId: number;
	quantity: number;
};

export type RepairCost = {
	ingredients: RepairCostIngredient[];
	totalValue: number;
	canAfford: boolean;
};

export type WAR_NOTIFICATION = {
	attacker: string;
	hpLost: number;
};

export type PROSPECTOR_NOTIFICATION = {
	standing: boolean;
	reputation: number;
};
