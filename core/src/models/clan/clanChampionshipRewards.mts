import { Item } from '../item/ItemList.mjs';
import { Reward, rewardList } from '../reward/RewardList.mjs';
import type { ClanChampionshipStandingDTO } from './clanChampionship.mjs';
import { RankRewardItem, RankRewardTier, rewardsForRank } from '../reward/rankRewards.mjs';

/**
 * Epic rewards an admin attaches to a championship (config `epicRewards`). They add up: the winner gets the three,
 * the 2nd to 5th get `top5` and `participant`, every other participating clan `participant`.
 */
export type ChampionshipEpicRewards = {
	winner: Reward | null;
	top5: Reward | null;
	participant: Reward | null;
};

export const NO_CHAMPIONSHIP_EPIC_REWARDS: ChampionshipEpicRewards = { winner: null, top5: null, participant: null };

/** Keeps only the epic rewards that exist (the config and the admin form are free JSON). */
export function sanitizeEpicRewards(
	value: Partial<Record<keyof ChampionshipEpicRewards, unknown>> | null | undefined
): ChampionshipEpicRewards {
	const check = (id: unknown): Reward | null =>
		typeof id === 'number' && Number.isInteger(id) && rewardList[id as Reward] ? (id as Reward) : null;
	return { winner: check(value?.winner), top5: check(value?.top5), participant: check(value?.participant) };
}

/** Ranks getting the `top5` epic reward. */
export const CHAMPIONSHIP_EPIC_TOP_RANKS = 5;

const rewards = (...items: [Item, number][]): RankRewardItem[] => items.map(([item, quantity]) => ({ item, quantity }));

/**
 * Item grid given to a new championship, then editable by the admins for each championship (stored in database).
 * Exclusive tiers: each clan gets the rewards of its rank only.
 */
export const DEFAULT_CHAMPIONSHIP_ITEM_TIERS: RankRewardTier[] = [
	{
		fromRank: 1,
		toRank: 1,
		rewards: rewards(
			[Item.RARE_KABUKI_EGG, 1],
			[Item.SOUFFLET_EGG_RARE, 1],
			[Item.TRICERAGNON_EGG_BABY, 1],
			[Item.QUETZU_EGG_RARE, 1],
			[Item.GOLDEN_NAPODINO, 3],
			[Item.TREASURE_COUPON, 300]
		)
	},
	{
		fromRank: 2,
		toRank: 2,
		rewards: rewards(
			[Item.KABUKI_EGG, 1],
			[Item.SOUFFLET_EGG, 1],
			[Item.TRICERAGNON_EGG_BABY, 1],
			[Item.QUETZU_EGG_RARE, 1],
			[Item.GOLDEN_NAPODINO, 2],
			[Item.TREASURE_COUPON, 250]
		)
	},
	{
		fromRank: 3,
		toRank: 3,
		rewards: rewards(
			[Item.KABUKI_EGG, 1],
			[Item.SOUFFLET_EGG, 1],
			[Item.TRICERAGNON_BABY, 1],
			[Item.QUETZU_EGG_RARE, 1],
			[Item.GOLDEN_NAPODINO, 2],
			[Item.TREASURE_COUPON, 200]
		)
	},
	{
		fromRank: 4,
		toRank: 4,
		rewards: rewards(
			[Item.SOUFFLET_EGG, 1],
			[Item.TRICERAGNON_BABY, 1],
			[Item.QUETZU_EGG_RARE, 1],
			[Item.GOLDEN_NAPODINO, 2],
			[Item.TREASURE_COUPON, 150]
		)
	},
	{
		fromRank: 5,
		toRank: 5,
		rewards: rewards(
			[Item.SOUFFLET_EGG, 1],
			[Item.TRICERAGNON_BABY, 1],
			[Item.QUETZU_EGG, 1],
			[Item.GOLDEN_NAPODINO, 2],
			[Item.TREASURE_COUPON, 100]
		)
	},
	{
		fromRank: 6,
		toRank: null,
		rewards: rewards([Item.QUETZU_EGG, 1], [Item.GOLDEN_NAPODINO, 1], [Item.TREASURE_COUPON, 50])
	}
];

export type ChampionshipClanRewards = {
	clanId: number;
	rank: number;
	items: RankRewardItem[];
	epics: Reward[];
};

/**
 * Rewards of every participating clan from the final standings: the items of the tier of its rank (exclusive
 * tiers) and the epic rewards (added up). Only clans still existing (non-null id) among `participants` are
 * rewarded; a participant missing from the standings (never played) is ranked last.
 */
export function computeChampionshipRewards(
	standings: Pick<ClanChampionshipStandingDTO, 'clanId' | 'rank'>[],
	participants: number[],
	itemTiers: RankRewardTier[],
	epicRewards: ChampionshipEpicRewards = NO_CHAMPIONSHIP_EPIC_REWARDS
): ChampionshipClanRewards[] {
	const ranks = new Map<number, number>();
	for (const row of standings) if (row.clanId !== null && !ranks.has(row.clanId)) ranks.set(row.clanId, row.rank);
	const lastRank = Math.max(0, ...standings.map(s => s.rank)) + 1;

	return [...new Set(participants)].map(clanId => {
		const rank = ranks.get(clanId) ?? lastRank;
		const epics: Reward[] = [];
		if (rank === 1 && epicRewards.winner !== null) epics.push(epicRewards.winner);
		if (rank <= CHAMPIONSHIP_EPIC_TOP_RANKS && epicRewards.top5 !== null) epics.push(epicRewards.top5);
		if (epicRewards.participant !== null) epics.push(epicRewards.participant);
		return { clanId, rank, items: rewardsForRank(itemTiers, rank), epics: [...new Set(epics)] };
	});
}
