import { Item, itemList } from '../item/ItemList.mjs';

/**
 * Generic rank reward grid, usable by any ranked event (clan championship, seasonal events, ...). Each tier covers
 * the ranks [fromRank, toRank]; `toRank: null` means "and every rank below". Tiers are exclusive: a rank gets the
 * rewards of the single tier containing it (the 1st does not get the rewards of the other places), a rank outside
 * every tier gets nothing.
 */
export type RankRewardItem = { item: Item; quantity: number };

export type RankRewardTier = {
	fromRank: number;
	/** Last rank of the tier, null for an open tier (every rank from `fromRank` on) */
	toRank: number | null;
	rewards: RankRewardItem[];
};

/** Upper bounds of the grid, to keep a typo from paying millions of items. */
export const RANK_REWARD_LIMITS = { maxTiers: 50, maxItemsPerTier: 30, maxQuantity: 100_000 };

export type RankRewardError =
	| 'tooManyTiers'
	| 'invalidRange'
	| 'overlap'
	| 'tooManyItems'
	| 'unknownItem'
	| 'invalidQuantity'
	| 'duplicateItem';

export class RankRewardValidationError extends Error {
	constructor(
		public readonly code: RankRewardError,
		public readonly tierIndex: number | null = null
	) {
		super(`Invalid rank reward grid: ${code}${tierIndex === null ? '' : ` (tier ${tierIndex + 1})`}`);
	}
}

const isPositiveInt = (value: unknown): value is number =>
	typeof value === 'number' && Number.isInteger(value) && value >= 1;

/** True when `rank` is in the tier. */
export function tierContains(tier: Pick<RankRewardTier, 'fromRank' | 'toRank'>, rank: number): boolean {
	return rank >= tier.fromRank && (tier.toRank === null || rank <= tier.toRank);
}

/** The tier of `rank`, if any. */
export function findRankTier<T extends Pick<RankRewardTier, 'fromRank' | 'toRank'>>(
	tiers: T[],
	rank: number
): T | undefined {
	return tiers.find(tier => tierContains(tier, rank));
}

/** Rewards of `rank` (empty outside every tier). */
export function rewardsForRank(tiers: RankRewardTier[], rank: number): RankRewardItem[] {
	return findRankTier(tiers, rank)?.rewards ?? [];
}

/**
 * Checks and normalises a grid coming from an admin form or the database: integer ranks from 1, `toRank` null or
 * >= `fromRank`, no overlapping tiers, known items, integer quantities from 1, each item once per tier. Returns
 * the tiers sorted by `fromRank`; throws a RankRewardValidationError otherwise.
 */
export function validateRankRewardTiers(value: unknown): RankRewardTier[] {
	if (!Array.isArray(value)) throw new RankRewardValidationError('invalidRange');
	if (value.length > RANK_REWARD_LIMITS.maxTiers) throw new RankRewardValidationError('tooManyTiers');

	const tiers = value.map((raw: unknown, index): RankRewardTier => {
		const tier = (raw ?? {}) as Record<string, unknown>;
		const toRank = tier.toRank === undefined || tier.toRank === '' ? null : tier.toRank;
		if (!isPositiveInt(tier.fromRank) || (toRank !== null && (!isPositiveInt(toRank) || toRank < tier.fromRank))) {
			throw new RankRewardValidationError('invalidRange', index);
		}
		const rewards = Array.isArray(tier.rewards) ? tier.rewards : [];
		if (rewards.length > RANK_REWARD_LIMITS.maxItemsPerTier) throw new RankRewardValidationError('tooManyItems', index);
		const seen = new Set<number>();
		return {
			fromRank: tier.fromRank,
			toRank,
			rewards: rewards.map((r: unknown) => {
				const { item, quantity } = (r ?? {}) as Record<string, unknown>;
				if (typeof item !== 'number' || !itemList[item as Item])
					throw new RankRewardValidationError('unknownItem', index);
				if (!isPositiveInt(quantity) || quantity > RANK_REWARD_LIMITS.maxQuantity) {
					throw new RankRewardValidationError('invalidQuantity', index);
				}
				if (seen.has(item)) throw new RankRewardValidationError('duplicateItem', index);
				seen.add(item);
				return { item: item as Item, quantity };
			})
		};
	});

	const sorted = [...tiers].sort((a, b) => a.fromRank - b.fromRank);
	for (let i = 1; i < sorted.length; i++) {
		const previous = sorted[i - 1];
		if (previous.toRank === null || previous.toRank >= sorted[i].fromRank) {
			throw new RankRewardValidationError('overlap', tiers.indexOf(sorted[i]));
		}
	}
	return sorted;
}
