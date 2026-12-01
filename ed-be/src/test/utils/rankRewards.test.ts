import { describe, expect, it } from 'vitest';
import { Item } from '@drpg/core/models/item/ItemList';
import {
	findRankTier,
	RankRewardValidationError,
	rewardsForRank,
	validateRankRewardTiers
} from '@drpg/core/models/reward/rankRewards';

const tier = (fromRank: number, toRank: number | null, item = Item.GOLDEN_NAPODINO, quantity = 1) => ({
	fromRank,
	toRank,
	rewards: [{ item, quantity }]
});
// 1st, 2nd, 3rd, 4th-5th, 6th-10th, 11th-20th, every other
const grid = [
	tier(1, 1, Item.GOLDEN_NAPODINO, 3),
	tier(2, 2),
	tier(3, 3),
	tier(4, 5),
	tier(6, 10),
	tier(11, 20),
	tier(21, null)
];

const codeOf = (value: unknown) => {
	try {
		validateRankRewardTiers(value);
		return null;
	} catch (error) {
		return error instanceof RankRewardValidationError ? [error.code, error.tierIndex] : error;
	}
};

describe('findRankTier / rewardsForRank', () => {
	it('finds the single tier of a rank, ranges and open tier included', () => {
		expect(findRankTier(grid, 1)).toBe(grid[0]);
		expect(findRankTier(grid, 5)).toBe(grid[3]);
		expect(findRankTier(grid, 6)).toBe(grid[4]);
		expect(findRankTier(grid, 20)).toBe(grid[5]);
		expect(findRankTier(grid, 21)).toBe(grid[6]);
		expect(findRankTier(grid, 999)).toBe(grid[6]);
	});

	it('is exclusive: the 1st gets only its own tier', () => {
		expect(rewardsForRank(grid, 1)).toEqual([{ item: Item.GOLDEN_NAPODINO, quantity: 3 }]);
	});

	it('gives nothing to a rank outside every tier', () => {
		expect(rewardsForRank([tier(1, 3)], 4)).toEqual([]);
		expect(rewardsForRank([], 1)).toEqual([]);
	});
});

describe('validateRankRewardTiers', () => {
	it('accepts a grid of places and ranges and sorts it', () => {
		expect(validateRankRewardTiers([...grid].reverse())).toEqual(grid);
	});

	it('reads an empty last rank as an open tier', () => {
		expect(validateRankRewardTiers([{ fromRank: 6, toRank: '', rewards: [] }])).toEqual([
			{ fromRank: 6, toRank: null, rewards: [] }
		]);
	});

	it('rejects invalid ranges', () => {
		expect(codeOf([tier(0, 1)])).toEqual(['invalidRange', 0]);
		expect(codeOf([tier(1, 1), tier(5, 4)])).toEqual(['invalidRange', 1]);
		expect(codeOf([{ fromRank: 1.5, toRank: 2, rewards: [] }])).toEqual(['invalidRange', 0]);
		expect(codeOf('nope')).toEqual(['invalidRange', null]);
	});

	it('rejects overlapping tiers, an open tier included', () => {
		expect(codeOf([tier(1, 3), tier(3, 5)])).toEqual(['overlap', 1]);
		expect(codeOf([tier(6, null), tier(10, 12)])).toEqual(['overlap', 1]);
		expect(codeOf([tier(1, 1), tier(3, 5)])).toBeNull();
	});

	it('rejects unknown items, bad quantities and duplicates', () => {
		expect(codeOf([tier(1, 1, 999999 as Item)])).toEqual(['unknownItem', 0]);
		expect(codeOf([tier(1, 1, Item.GOLDEN_NAPODINO, 0)])).toEqual(['invalidQuantity', 0]);
		expect(codeOf([tier(1, 1, Item.GOLDEN_NAPODINO, 1_000_000)])).toEqual(['invalidQuantity', 0]);
		expect(
			codeOf([
				{
					fromRank: 1,
					toRank: 1,
					rewards: [
						{ item: Item.GOLDEN_NAPODINO, quantity: 1 },
						{ item: Item.GOLDEN_NAPODINO, quantity: 2 }
					]
				}
			])
		).toEqual(['duplicateItem', 0]);
	});

	it('caps the number of tiers', () => {
		expect(codeOf(Array.from({ length: 51 }, (_, i) => tier(i + 1, i + 1)))).toEqual(['tooManyTiers', null]);
	});
});
