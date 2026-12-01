import { describe, expect, it } from 'vitest';
import {
	computeChampionshipRewards,
	DEFAULT_CHAMPIONSHIP_ITEM_TIERS,
	sanitizeEpicRewards
} from '@drpg/core/models/clan/clanChampionshipRewards';
import { validateRankRewardTiers } from '@drpg/core/models/reward/rankRewards';
import { Item } from '@drpg/core/models/item/ItemList';
import { Reward } from '@drpg/core/models/reward/RewardList';

const standings = (...rows: [number | null, number][]) => rows.map(([clanId, rank]) => ({ clanId, rank }));
const epics = { winner: Reward.CH1X1A, top5: Reward.CH1X1B, participant: Reward.CH1X2A };

const tiers = DEFAULT_CHAMPIONSHIP_ITEM_TIERS;
const itemsOfRank = (rank: number) =>
	tiers.find(t => rank >= t.fromRank && (t.toRank === null || rank <= t.toRank))!.rewards;

describe('DEFAULT_CHAMPIONSHIP_ITEM_TIERS', () => {
	it('is a valid grid: 1st to 5th, then every other clan', () => {
		expect(validateRankRewardTiers(tiers)).toEqual(tiers);
		expect(tiers.map(t => [t.fromRank, t.toRank])).toEqual([
			[1, 1],
			[2, 2],
			[3, 3],
			[4, 4],
			[5, 5],
			[6, null]
		]);
		expect(tiers[0].rewards).toContainEqual({ item: Item.GOLDEN_NAPODINO, quantity: 3 });
		expect(tiers[0].rewards).toContainEqual({ item: Item.TREASURE_COUPON, quantity: 300 });
	});
});

describe('computeChampionshipRewards', () => {
	it('gives each clan only the items of the tier of its rank', () => {
		const ranked = computeChampionshipRewards(
			standings([1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6], [7, 7]),
			[1, 2, 3, 4, 5, 6, 7],
			tiers
		);
		expect(ranked.map(c => c.items)).toEqual([1, 2, 3, 4, 5, 6, 7].map(itemsOfRank));
	});

	it('gives nothing to a rank outside the grid', () => {
		const ranked = computeChampionshipRewards(standings([1, 1], [2, 2]), [1, 2], [tiers[0]]);
		expect(ranked[1].items).toEqual([]);
	});

	it('adds up the epic rewards: winner + top 5 + participant', () => {
		const ranked = computeChampionshipRewards(standings([1, 1], [2, 2], [6, 6]), [1, 2, 6], tiers, epics);
		expect(ranked.map(c => c.epics)).toEqual([
			[Reward.CH1X1A, Reward.CH1X1B, Reward.CH1X2A],
			[Reward.CH1X1B, Reward.CH1X2A],
			[Reward.CH1X2A]
		]);
	});

	it('skips the epic rewards left empty', () => {
		const ranked = computeChampionshipRewards(standings([1, 1]), [1], tiers, {
			winner: null,
			top5: Reward.CH1X1B,
			participant: null
		});
		expect(ranked[0].epics).toEqual([Reward.CH1X1B]);
	});

	it('gives tied clans the same best rank', () => {
		const ranked = computeChampionshipRewards(standings([1, 1], [2, 1], [3, 3]), [1, 2, 3], tiers, epics);
		expect(ranked[1].rank).toBe(1);
		expect(ranked[1].items).toEqual(itemsOfRank(1));
		expect(ranked[1].epics).toContain(Reward.CH1X1A);
	});

	it('rewards only the participants still existing, a participant without standing as last', () => {
		const ranked = computeChampionshipRewards(standings([null, 1], [2, 2]), [2, 9], tiers, epics);
		expect(ranked.map(c => [c.clanId, c.rank])).toEqual([
			[2, 2],
			[9, 3]
		]);
	});
});

describe('sanitizeEpicRewards', () => {
	it('keeps the existing rewards and nulls the rest', () => {
		expect(sanitizeEpicRewards({ winner: Reward.CH1X1A, top5: 999999, participant: 'x' })).toEqual({
			winner: Reward.CH1X1A,
			top5: null,
			participant: null
		});
		expect(sanitizeEpicRewards(undefined)).toEqual({ winner: null, top5: null, participant: null });
	});
});
