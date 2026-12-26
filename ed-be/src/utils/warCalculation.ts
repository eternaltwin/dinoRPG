import {
	CASTLE_ALERT_THRESHOLDS,
	FINAL_BLOW_BONUS,
	PROSPECTOR_DESTROYED_GRACE_VISITS,
	PROSPECTOR_DESTROYED_PENALTY_BASE,
	REFUND_COST_FACTOR,
	REFUND_DAMAGE_SHARE,
	REPAIR_MAX_HP,
	REPEAT_WAR_FACTORS,
	SCOUT_ELIMINATED_PLACES,
	SCOUT_MIN_CANDIDATES
} from '@drpg/core/models/clan/clanWar';
import type { treasureIngredient } from '@drpg/core/models/clan/clan';
import { ingredientList } from '@drpg/core/models/ingredient/ingredientList';

// ---------------------------------------------------------------- Reputation

/** Everything the reputation of a clan is computed from. */
export type RankingTotals = {
	totalPWin: number;
	totalPLost: number;
	downtimeCount: number;
	repelledAssaults: number;
};

export type RankingUpdate = RankingTotals & { reputation: number };

/** Reputation of a clan without a ranking yet. */
export const INITIAL_REPUTATION = 100;

/** The only formula of the reputation: every writer of a ranking must store its result. */
export function computeReputation({ totalPWin, totalPLost, downtimeCount, repelledAssaults }: RankingTotals): number {
	const winLossRatio = (500 + totalPWin) / (500 + totalPLost);
	const downtimePenalty = (downtimeCount * (downtimeCount - 1)) / 2;
	// Never negative: the reputation feeds the cost of a war, a wrecked clan would declare wars more cheaply
	return Math.max(0, Math.round(100 * Math.pow(winLossRatio, 0.8) - downtimePenalty) + repelledAssaults);
}

/** Adds points to the totals of a ranking and recomputes its reputation. */
export function applyRankingChange(
	ranking: RankingTotals,
	change: { pWin?: number; pLost?: number; downtimeCount?: number; repelled?: number }
): RankingUpdate {
	const totals: RankingTotals = {
		totalPWin: ranking.totalPWin + (change.pWin ?? 0),
		totalPLost: ranking.totalPLost + (change.pLost ?? 0),
		downtimeCount: change.downtimeCount ?? ranking.downtimeCount,
		repelledAssaults: ranking.repelledAssaults + (change.repelled ?? 0)
	};
	return { ...totals, reputation: computeReputation(totals) };
}

export function computePWin(yourRank: number, enemyRank: number): number {
	const raw = (100 * (100 + enemyRank)) / (100 + yourRank);
	return clamp(raw, 10, 300);
}

export function computePLost(yourRank: number, enemyRank: number): number {
	const raw = (100 * (100 + yourRank)) / (100 + enemyRank);
	return clamp(raw, 10, 300);
}

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

// ---------------------------------------------------------------- End of a war

/** Reduction of the points of a victory, from the number of recent ones over the same clan. */
export function computeRepeatFactor(previousVictories: number): number {
	return REPEAT_WAR_FACTORS[Math.min(previousVictories, REPEAT_WAR_FACTORS.length - 1)];
}

/** Share of the damage (0 to 1) of each war against a castle that was just destroyed. */
export function computeDamageShares(
	wars: { warId: string; damage: number }[],
	destroyerWarId: string
): Map<string, number> {
	const totalDamage = wars.reduce((sum, war) => sum + war.damage, 0);
	return new Map(
		wars.map(({ warId, damage }) => {
			// Without any recorded assault (war older than their recording), the destroyer did everything
			if (totalDamage <= 0) return [warId, warId === destroyerWarId ? 1 : 0];
			return [warId, damage / totalDamage];
		})
	);
}

/** Treasure value given back to an attacker that did not destroy the castle and hardly fought. */
export function computeWarRefund(cost: number, share: number): number {
	return share < REFUND_DAMAGE_SHARE ? Math.floor(cost * REFUND_COST_FACTOR) : 0;
}

/**
 * Points of a destroyed castle: each attacker gets the points of a victory in proportion to its damage, the one that
 * destroyed it a bonus. The defender loses once, the points of a victory of the destroyer.
 */
export function computeCastleDestroyedResult(
	defenderReputation: number,
	attackers: { warId: string; reputation: number; share: number; repeatFactor: number }[],
	destroyerWarId: string
): { points: Map<string, number>; defenderLoss: number } {
	let defenderLoss = 0;
	const points = new Map<string, number>();
	for (const { warId, reputation, share, repeatFactor } of attackers) {
		const isDestroyer = warId === destroyerWarId;
		const pWin = computePWin(reputation, defenderReputation);
		if (isDestroyer) defenderLoss = Math.round(pWin);
		points.set(warId, Math.round((share + (isDestroyer ? FINAL_BLOW_BONUS : 0)) * pWin * repeatFactor));
	}
	return { points, defenderLoss };
}

/** Points of a war whose castle still stands. The defender only wins some if it had to defend. */
export function computeDefendedResult(params: {
	attackerReputation: number;
	defenderReputation: number;
	hasAssaults: boolean;
	repeatFactor: number;
}): { attackerLoss: number; defenderPoints: number } {
	const points = computePLost(params.attackerReputation, params.defenderReputation);
	return {
		attackerLoss: Math.round(points),
		defenderPoints: params.hasAssaults ? Math.round(points * params.repeatFactor) : 0
	};
}

/** Ingredients worth as much as possible without exceeding `value`, the most expensive first. */
export function computeRefundIngredients(value: number): { ingredients: treasureIngredient[]; totalValue: number } {
	const sorted = Object.values(ingredientList).sort((a, b) => b.price - a.price || a.ingredientId - b.ingredientId);
	const ingredients: treasureIngredient[] = [];
	let remaining = value;
	for (const { ingredientId, price } of sorted) {
		const quantity = Math.floor(remaining / price);
		if (quantity <= 0) continue;
		ingredients.push({ ingredientId, quantity });
		remaining -= quantity * price;
	}
	return { ingredients, totalValue: value - remaining };
}

// ---------------------------------------------------------------- Prospector

export type ProspectorUpdate = RankingUpdate & {
	castleStandingStreak: number;
	castleDownStreak: number;
};

/**
 * Applies one Prospector visit to a ranking. A standing castle brings `reward` points if its clan fought recently,
 * nothing otherwise. A destroyed one costs more and more points, after a few free visits to rebuild it. The streaks
 * are counted in both cases. `downtimeCount` and `repelledAssaults` are carried through untouched.
 */
export function computeProspectorUpdate(
	ranking: RankingTotals & { castleStandingStreak: number; castleDownStreak: number },
	visit: { standing: boolean; active: boolean; reward: number }
): ProspectorUpdate {
	if (visit.standing) {
		return {
			...applyRankingChange(ranking, { pWin: visit.active ? visit.reward : 0 }),
			castleStandingStreak: ranking.castleStandingStreak + 1,
			castleDownStreak: 0
		};
	}
	const castleDownStreak = ranking.castleDownStreak + 1;
	const steps = Math.max(0, castleDownStreak - PROSPECTOR_DESTROYED_GRACE_VISITS);
	return {
		...applyRankingChange(ranking, { pLost: PROSPECTOR_DESTROYED_PENALTY_BASE * steps }),
		castleStandingStreak: 0,
		castleDownStreak
	};
}

// ---------------------------------------------------------------- Castle

/** Splits the damage applied to the castle between the survivors, each within what it can deal. */
export function splitAssaultDamage<T extends { level: number }>(
	survivors: T[],
	totalDamage: number
): { survivor: T; damage: number }[] {
	let remaining = totalDamage;
	const split: { survivor: T; damage: number }[] = [];
	for (const survivor of survivors) {
		const damage = Math.min(remaining, Math.max(1, Math.ceil(survivor.level / 6)));
		if (damage <= 0) break;
		split.push({ survivor, damage });
		remaining -= damage;
	}
	return split;
}

/** Thresholds (percent) the life of a castle just passed under and that its clan was not told about. */
export function crossedCastleAlerts(before: number, after: number, maxLife: number, alertsSent: number[]): number[] {
	return CASTLE_ALERT_THRESHOLDS.filter(
		percent => before * 100 >= percent * maxLife && after * 100 < percent * maxLife && !alertsSent.includes(percent)
	);
}

/** One tick of a repair: the life it restores, and whether the repair is over. */
export function computeRepairTick(
	repair: { hpPerTick: number; totalTicks: number; appliedTicks: number },
	castle: { currentLife: number; maxLife: number }
): { heal: number; appliedTicks: number; finished: boolean } {
	const { hpPerTick, totalTicks, appliedTicks } = repair;
	const capLeft = REPAIR_MAX_HP - appliedTicks * hpPerTick;
	const missingLife = castle.maxLife - castle.currentLife;
	if (castle.currentLife <= 0 || missingLife <= 0 || capLeft <= 0 || appliedTicks >= totalTicks) {
		return { heal: 0, appliedTicks, finished: true };
	}
	const heal = Math.min(hpPerTick, capLeft, missingLife);
	const nextTicks = appliedTicks + 1;
	return {
		heal,
		appliedTicks: nextTicks,
		finished: nextTicks >= totalTicks || nextTicks * hpPerTick >= REPAIR_MAX_HP || heal >= missingLife
	};
}

// ---------------------------------------------------------------- Scouts

/** Places of the event that may still hold the castle, for the attacker. */
export function getScoutCandidates(warPlaces: number[], eliminated: number[]): number[] {
	return [...new Set(warPlaces)].filter(place => !eliminated.includes(place));
}

/** Wrong places ruled out by a scouting. Never the one of the castle, and enough places are left to search. */
export function pickScoutedPlaces(
	warPlaces: number[],
	eliminated: number[],
	castlePlace: number,
	random: () => number = Math.random
): number[] {
	const candidates = getScoutCandidates(warPlaces, eliminated);
	const wrongPlaces = candidates.filter(place => place !== castlePlace);
	const count = Math.max(0, Math.min(SCOUT_ELIMINATED_PLACES, candidates.length - SCOUT_MIN_CANDIDATES));
	const picked: number[] = [];
	while (picked.length < count && wrongPlaces.length > 0) {
		picked.push(...wrongPlaces.splice(Math.floor(random() * wrongPlaces.length), 1));
	}
	return picked;
}
