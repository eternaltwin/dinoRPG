import { Item } from '../item/ItemList.mjs';
import { GameEvent, getEventClosureDate } from './Events.mjs';
import { findRankTier } from '../reward/rankRewards.mjs';

/** Christmas Smog egg handed out by the Christmas clan ranking: switch to `Item.SMOG_EGG_CHRISTMAS_BLUE` if needed. */
export const CHRISTMAS_SMOG_EGG: Item = Item.SMOG_EGG_CHRISTMAS_GREEN;

/**
 * First season each event is closed (ranking archived, rewards paid) automatically. Older occurrences are
 * never closed retroactively: the Christmas 2025 rewards were handed out by hand.
 */
export const EVENT_CLOSURE_FIRST_SEASON: Record<GameEvent, number> = {
	[GameEvent.CHRISTMAS]: 2026,
	[GameEvent.VALENTINE]: 2027
};

export type EventRewardItem = { item: Item; quantity: number };

export type EventRewardGrid = {
	/**
	 * Given to each member (at closure time) of the clans whose rank is in [fromRank, toRank]. Ranks follow the
	 * competition ranking (1, 2, 2, 4): tied clans share the best rank and get the same reward.
	 */
	clanRanks: { fromRank: number; toRank: number; rewards: EventRewardItem[] }[];
	/** Given to each member of every clan scoring at least `minScore`, on top of its rank reward. */
	clanParticipation: { minScore: number; rewards: EventRewardItem[] } | null;
	/**
	 * Personal tiers on the player's own event total (clan or not), on top of the clan rewards. Only the highest
	 * tier reached is given. Sorted by `minProgression` descending.
	 */
	individualTiers: { minProgression: number; rewards: EventRewardItem[] }[];
};

const rewards = (...items: [Item, number][]): EventRewardItem[] =>
	items.map(([item, quantity]) => ({ item, quantity }));

export const EVENT_REWARDS: Record<GameEvent, EventRewardGrid> = {
	[GameEvent.CHRISTMAS]: {
		clanRanks: [
			{
				fromRank: 1,
				toRank: 1,
				rewards: rewards(
					[Item.FEROSS_EGG_CHRISTMAS, 1],
					[CHRISTMAS_SMOG_EGG, 1],
					[Item.TRICERAGNON_EGG_BABY, 1],
					[Item.CHRISTMAS_EGG, 2],
					[Item.GOLDEN_NAPODINO, 1],
					[Item.TREASURE_COUPON, 200]
				)
			},
			{
				fromRank: 2,
				toRank: 2,
				rewards: rewards(
					[Item.FEROSS_EGG_CHRISTMAS, 1],
					[CHRISTMAS_SMOG_EGG, 1],
					[Item.TRICERAGNON_BABY, 1],
					[Item.CHRISTMAS_EGG, 1],
					[Item.GOLDEN_NAPODINO, 1],
					[Item.TREASURE_COUPON, 150]
				)
			},
			{
				fromRank: 3,
				toRank: 3,
				rewards: rewards(
					[Item.FEROSS_EGG_CHRISTMAS, 1],
					[CHRISTMAS_SMOG_EGG, 1],
					[Item.CHRISTMAS_EGG, 1],
					[Item.GOLDEN_NAPODINO, 1],
					[Item.TREASURE_COUPON, 100]
				)
			},
			{
				fromRank: 4,
				toRank: 5,
				rewards: rewards(
					[Item.FEROSS_EGG_CHRISTMAS, 1],
					[CHRISTMAS_SMOG_EGG, 1],
					[Item.GOLDEN_NAPODINO, 1],
					[Item.TREASURE_COUPON, 50]
				)
			}
		],
		clanParticipation: {
			minScore: 1000,
			rewards: rewards([Item.MAHAMUTI_EGG, 1], [Item.TREASURE_COUPON, 50])
		},
		individualTiers: [
			{ minProgression: 3000, rewards: rewards([Item.RARE_MAHAMUTI_EGG, 1], [Item.SANTAZ_EGG_RARE, 1]) },
			{ minProgression: 2000, rewards: rewards([Item.RARE_MAHAMUTI_EGG, 1]) },
			{ minProgression: 500, rewards: rewards([Item.TREASURE_COUPON, 50]) }
		]
	},
	// Closed (ranking archived) without rewards
	[GameEvent.VALENTINE]: {
		clanRanks: [],
		clanParticipation: null,
		individualTiers: []
	}
};

export type EventClanScore = { clanId: number; score: number };
export type RankedEventClan = EventClanScore & { rank: number };

/**
 * Final clan ranking, by score descending, with the competition ranking (1, 2, 2, 4): a clan's rank is 1 + the
 * number of clans with a strictly higher score, so tied clans share a rank and the next rank is skipped.
 * Clans without points are left out. Tied clans are listed by id, only to keep the order stable.
 */
export function rankEventClans(scores: EventClanScore[]): RankedEventClan[] {
	const sorted = scores.filter(c => c.score > 0).sort((a, b) => b.score - a.score || a.clanId - b.clanId);
	const ranked: RankedEventClan[] = [];
	sorted.forEach((clan, index) => {
		const rank = index > 0 && sorted[index - 1].score === clan.score ? ranked[index - 1].rank : index + 1;
		ranked.push({ ...clan, rank });
	});
	return ranked;
}

export type EventPlayerRewards = { playerId: string; items: EventRewardItem[] };

/**
 * Rewards of every player at the closure of an event occurrence, all sources added up per item: the clan rank
 * reward and the participation reward go to each current member of the clan, the individual tier to every
 * player from his own total. Players without any reward are left out.
 */
export function computeEventRewards(
	grid: EventRewardGrid,
	ranking: RankedEventClan[],
	members: { playerId: string; clanId: number }[],
	progressions: { playerId: string; totalProgression: number }[]
): EventPlayerRewards[] {
	const byPlayer = new Map<string, Map<Item, number>>();
	const give = (playerId: string, items: EventRewardItem[]) => {
		if (items.length === 0) return;
		let owned = byPlayer.get(playerId);
		if (!owned) {
			owned = new Map();
			byPlayer.set(playerId, owned);
		}
		for (const { item, quantity } of items) {
			owned.set(item, (owned.get(item) ?? 0) + quantity);
		}
	};

	const clanRewards = new Map<number, EventRewardItem[]>();
	for (const clan of ranking) {
		const rankReward = findRankTier(grid.clanRanks, clan.rank)?.rewards ?? [];
		const participation =
			grid.clanParticipation && clan.score >= grid.clanParticipation.minScore ? grid.clanParticipation.rewards : [];
		clanRewards.set(clan.clanId, [...rankReward, ...participation]);
	}
	for (const member of members) {
		give(member.playerId, clanRewards.get(member.clanId) ?? []);
	}

	for (const { playerId, totalProgression } of progressions) {
		const tier = grid.individualTiers.find(t => totalProgression >= t.minProgression);
		if (tier) give(playerId, tier.rewards);
	}

	return [...byPlayer.entries()]
		.map(([playerId, items]) => ({
			playerId,
			items: [...items.entries()]
				.filter(([, quantity]) => quantity > 0)
				.map(([item, quantity]) => ({ item, quantity }))
				.sort((a, b) => a.item - b.item)
		}))
		.filter(player => player.items.length > 0)
		.sort((a, b) => (a.playerId < b.playerId ? -1 : a.playerId > b.playerId ? 1 : 0));
}

/**
 * Seasons of `event` that are over at `now` and may be closed: from `EVENT_CLOSURE_FIRST_SEASON` on, those
 * whose closure date (the day after the last day of the window, server local time) is reached.
 */
export function closableEventSeasons(event: GameEvent, now: Date = new Date()): number[] {
	const seasons: number[] = [];
	for (let season = EVENT_CLOSURE_FIRST_SEASON[event]; season <= now.getFullYear(); season++) {
		if (getEventClosureDate(event, season) <= now) seasons.push(season);
	}
	return seasons;
}
