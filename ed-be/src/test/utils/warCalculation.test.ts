import { describe, it, expect } from 'vitest';
import {
	applyRankingChange,
	computeCastleDestroyedResult,
	computeDamageShares,
	computeDefendedResult,
	computePLost,
	computeProspectorUpdate,
	computePWin,
	computeRefundIngredients,
	computeRepairTick,
	computeRepeatFactor,
	computeReputation,
	computeWarRefund,
	crossedCastleAlerts,
	getScoutCandidates,
	pickScoutedPlaces,
	splitAssaultDamage
} from '../../utils/warCalculation.js';
import { PROSPECTOR_DESTROYED_PENALTY_BASE, REPAIR_MAX_HP } from '@drpg/core/models/clan/clanWar';
import { Ingredient, ingredientList } from '@drpg/core/models/ingredient/ingredientList';

const fresh = { totalPWin: 0, totalPLost: 0, downtimeCount: 0, repelledAssaults: 0 };

describe('computePWin / computePLost', () => {
	it('returns 100 when both reputations are equal', () => {
		expect(computePWin(100, 100)).toBe(100);
		expect(computePLost(100, 100)).toBe(100);
	});

	it('clamps the upper bound to 300', () => {
		// A weak clan (rank 0) beating a strong one (rank 10000) would earn far more than 300.
		expect(computePWin(0, 10000)).toBe(300);
		expect(computePLost(10000, 0)).toBe(300);
	});

	it('clamps the lower bound to 10', () => {
		// A strong clan (rank 10000) beating a weak one (rank 0) would earn far less than 10.
		expect(computePWin(10000, 0)).toBe(10);
		expect(computePLost(0, 10000)).toBe(10);
	});
});

describe('computeReputation', () => {
	it('starts at 100 and follows the points', () => {
		expect(computeReputation(fresh)).toBe(100);
		expect(computeReputation({ ...fresh, totalPWin: 100 })).toBe(Math.round(100 * Math.pow(600 / 500, 0.8)));
	});
	it('adds one point per repelled assault and subtracts the repeated downtimes', () => {
		expect(computeReputation({ ...fresh, repelledAssaults: 7 })).toBe(107);
		expect(computeReputation({ ...fresh, downtimeCount: 3 })).toBe(97);
	});
	it('is never negative', () => {
		expect(computeReputation({ ...fresh, totalPLost: 100_000, downtimeCount: 40 })).toBe(0);
	});
	it('keeps the repelled assaults when points are added', () => {
		const update = applyRankingChange({ ...fresh, repelledAssaults: 5 }, { pWin: 50 });
		expect(update).toEqual({ ...fresh, totalPWin: 50, repelledAssaults: 5, reputation: 113 });
	});
});

describe('destroyed castle', () => {
	const attacker = (warId: string, share: number, repeatFactor = 1) => ({
		warId,
		reputation: 100,
		share,
		repeatFactor
	});

	it('shares the points by damage, with a bonus for the final blow', () => {
		const shares = computeDamageShares(
			[
				{ warId: 'a', damage: 180 },
				{ warId: 'b', damage: 120 },
				{ warId: 'c', damage: 0 }
			],
			'b'
		);
		expect([...shares.values()]).toEqual([0.6, 0.4, 0]);
		const { points, defenderLoss } = computeCastleDestroyedResult(
			100,
			[...shares].map(([warId, share]) => attacker(warId, share)),
			'b'
		);
		expect(Object.fromEntries(points)).toEqual({ a: 60, b: 60, c: 0 });
		// Lost once, not once per attacker
		expect(defenderLoss).toBe(100);
	});

	it('gives everything to the destroyer when no assault was recorded', () => {
		const wars = [
			{ warId: 'a', damage: 0 },
			{ warId: 'b', damage: 0 }
		];
		expect(Object.fromEntries(computeDamageShares(wars, 'a'))).toEqual({ a: 1, b: 0 });
	});

	it('reduces the points of repeated victories, not the loss', () => {
		expect([0, 1, 2, 3, 9].map(computeRepeatFactor)).toEqual([1, 0.5, 0.25, 0.25, 0.25]);
		const { points, defenderLoss } = computeCastleDestroyedResult(100, [attacker('a', 1, 0.25)], 'a');
		expect(points.get('a')).toBe(30);
		expect(defenderLoss).toBe(100);
	});

	it('refunds half of the cost under 10 % of the damage only', () => {
		expect(computeWarRefund(11_250, 0)).toBe(5_625);
		expect(computeWarRefund(11_250, 0.099)).toBe(5_625);
		expect(computeWarRefund(11_250, 0.1)).toBe(0);
	});
});

describe('computeRefundIngredients', () => {
	const worth = (ingredients: { ingredientId: number; quantity: number }[]) =>
		ingredients.reduce((sum, i) => sum + ingredientList[i.ingredientId as Ingredient].price * i.quantity, 0);

	it.each([0, 74, 75, 5_625, 12_375, 100_001])('approaches %i without exceeding it', value => {
		const refund = computeRefundIngredients(value);
		expect(worth(refund.ingredients)).toBe(refund.totalValue);
		expect(refund.totalValue).toBeLessThanOrEqual(value);
		expect(value - refund.totalValue).toBeLessThan(75);
		// Deterministic
		expect(computeRefundIngredients(value)).toEqual(refund);
	});
});

describe('defended castle', () => {
	const war = { attackerReputation: 100, defenderReputation: 100, hasAssaults: true, repeatFactor: 1 };
	it('gives the points lost by the attacker to the defender', () => {
		expect(computeDefendedResult(war)).toEqual({ attackerLoss: 100, defenderPoints: 100 });
		expect(computeDefendedResult({ ...war, repeatFactor: 0.5 })).toEqual({ attackerLoss: 100, defenderPoints: 50 });
	});
	it('gives nothing to a defender that was never attacked', () => {
		expect(computeDefendedResult({ ...war, hasAssaults: false })).toEqual({ attackerLoss: 100, defenderPoints: 0 });
	});
});

describe('computeProspectorUpdate', () => {
	const base = { ...fresh, downtimeCount: 3, repelledAssaults: 4, castleStandingStreak: 0, castleDownStreak: 0 };
	const standing = { standing: true, active: true, reward: 20 };

	it('gives a flat reward to a standing castle, whatever its streak', () => {
		const first = computeProspectorUpdate({ ...base, castleDownStreak: 4 }, standing);
		expect(first).toMatchObject({ castleStandingStreak: 1, castleDownStreak: 0, totalPWin: 20, totalPLost: 0 });
		expect(computeProspectorUpdate({ ...base, castleStandingStreak: 50 }, standing).totalPWin).toBe(20);
	});

	it('gives nothing to a clan that does not fight, but counts its streak', () => {
		const update = computeProspectorUpdate({ ...base, castleStandingStreak: 2 }, { ...standing, active: false });
		expect(update).toMatchObject({ castleStandingStreak: 3, totalPWin: 0, totalPLost: 0 });
	});

	it('penalises a destroyed castle more and more after a free visit, active or not', () => {
		const down = { standing: false, active: false, reward: 20 };
		expect(computeProspectorUpdate({ ...base, castleStandingStreak: 6 }, down)).toMatchObject({
			castleStandingStreak: 0,
			castleDownStreak: 1,
			totalPLost: 0
		});
		const update = computeProspectorUpdate({ ...base, castleDownStreak: 4 }, down);
		expect(update.castleDownStreak).toBe(5);
		expect(update.totalPLost).toBe(PROSPECTOR_DESTROYED_PENALTY_BASE * 4);
	});

	it('carries the downtimes and the repelled assaults, and counts them in the reputation', () => {
		const update = computeProspectorUpdate(base, standing);
		expect(update).toMatchObject({ downtimeCount: 3, repelledAssaults: 4 });
		expect(update.reputation).toBe(computeReputation(update));
	});
});

describe('splitAssaultDamage', () => {
	const survivors = [{ level: 60 }, { level: 60 }, { level: 1 }];
	it('gives each survivor its own damage', () => {
		expect(splitAssaultDamage(survivors, 21).map(s => s.damage)).toEqual([10, 10, 1]);
	});
	it('adds up to the damage really applied', () => {
		expect(splitAssaultDamage(survivors, 13).map(s => s.damage)).toEqual([10, 3]);
		expect(splitAssaultDamage(survivors, 0)).toEqual([]);
	});
});

describe('crossedCastleAlerts', () => {
	it('alerts when the life passes under a threshold, once', () => {
		expect(crossedCastleAlerts(160, 150, 300, [])).toEqual([]);
		expect(crossedCastleAlerts(160, 149, 300, [])).toEqual([50]);
		expect(crossedCastleAlerts(160, 149, 300, [50])).toEqual([]);
		expect(crossedCastleAlerts(140, 130, 300, [])).toEqual([]);
		expect(crossedCastleAlerts(300, 10, 300, [])).toEqual([50, 25]);
	});
});

describe('computeRepairTick', () => {
	const run = (repair: { hpPerTick: number; totalTicks: number; appliedTicks: number }, currentLife: number) => {
		const castle = { currentLife, maxLife: 300 };
		let healed = 0;
		let ticks = 0;
		for (;;) {
			const tick = computeRepairTick({ ...repair }, castle);
			healed += tick.heal;
			castle.currentLife += tick.heal;
			repair.appliedTicks = tick.appliedTicks;
			ticks++;
			if (tick.finished) return { healed, ticks, life: castle.currentLife };
		}
	};
	it('stops at the maximum life of a repair', () => {
		expect(run({ hpPerTick: 10, totalTicks: 15, appliedTicks: 0 }, 100)).toEqual({
			healed: REPAIR_MAX_HP,
			ticks: 8,
			life: 175
		});
	});
	it('resumes from the applied ticks', () => {
		expect(run({ hpPerTick: 10, totalTicks: 15, appliedTicks: 6 }, 100).healed).toBe(15);
		expect(run({ hpPerTick: 2, totalTicks: 10, appliedTicks: 7 }, 100)).toMatchObject({ healed: 6, ticks: 3 });
	});
	it('stops on a full or destroyed castle', () => {
		expect(run({ hpPerTick: 5, totalTicks: 15, appliedTicks: 0 }, 297)).toEqual({ healed: 3, ticks: 1, life: 300 });
		expect(run({ hpPerTick: 5, totalTicks: 15, appliedTicks: 0 }, 300).healed).toBe(0);
		expect(run({ hpPerTick: 5, totalTicks: 15, appliedTicks: 0 }, 0)).toEqual({ healed: 0, ticks: 1, life: 0 });
	});
});

describe('pickScoutedPlaces', () => {
	const places = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
	it('never rules out the castle and always leaves two candidates', () => {
		for (const castle of places) {
			for (let seed = 0; seed < 50; seed++) {
				let eliminated: number[] = [];
				const sizes = [];
				for (;;) {
					const found = pickScoutedPlaces(places, eliminated, castle);
					if (found.length === 0) break;
					sizes.push(found.length);
					eliminated = [...eliminated, ...found];
				}
				expect(sizes).toEqual([4, 4]);
				expect(new Set(eliminated).size).toBe(8);
				expect(eliminated).not.toContain(castle);
				expect(getScoutCandidates(places, eliminated)).toHaveLength(2);
			}
		}
	});
	it('leaves two candidates of a short list, repeated places included', () => {
		expect(pickScoutedPlaces([1, 2, 2, 3], [], 2)).toHaveLength(1);
		expect(pickScoutedPlaces([1, 2], [], 2)).toEqual([]);
	});
});
