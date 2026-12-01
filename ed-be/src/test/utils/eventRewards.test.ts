import { describe, it, expect } from 'vitest';
import { GameEvent, getEventClosureDate } from '@drpg/core/models/event/Events';
import {
	CHRISTMAS_SMOG_EGG,
	closableEventSeasons,
	computeEventRewards,
	EVENT_REWARDS,
	EventPlayerRewards,
	rankEventClans
} from '@drpg/core/models/event/eventRewards';
import { Item, itemList } from '@drpg/core/models/item/ItemList';

const christmas = EVENT_REWARDS[GameEvent.CHRISTMAS];
const itemsOf = (rewards: EventPlayerRewards[], playerId: string) =>
	Object.fromEntries((rewards.find(r => r.playerId === playerId)?.items ?? []).map(i => [i.item, i.quantity]));

describe('rankEventClans', () => {
	it('uses the competition ranking: tied clans share a rank, the next one is skipped', () => {
		expect(
			rankEventClans([
				{ clanId: 4, score: 50 },
				{ clanId: 1, score: 100 },
				{ clanId: 3, score: 80 },
				{ clanId: 2, score: 80 },
				{ clanId: 5, score: 0 }
			])
		).toEqual([
			{ clanId: 1, score: 100, rank: 1 },
			{ clanId: 2, score: 80, rank: 2 },
			{ clanId: 3, score: 80, rank: 2 },
			{ clanId: 4, score: 50, rank: 4 }
		]);
	});

	it('ranks all tied leaders first', () => {
		expect(
			rankEventClans([
				{ clanId: 2, score: 10 },
				{ clanId: 1, score: 10 }
			]).map(c => c.rank)
		).toEqual([1, 1]);
	});
});

describe('computeEventRewards (Christmas)', () => {
	const ranking = rankEventClans([
		{ clanId: 1, score: 5000 },
		{ clanId: 2, score: 3000 },
		{ clanId: 3, score: 2000 },
		{ clanId: 4, score: 1000 },
		{ clanId: 5, score: 999 },
		{ clanId: 6, score: 999 },
		{ clanId: 7, score: 10 }
	]);
	const members = [1, 2, 3, 4, 5, 6, 7].map(clanId => ({ playerId: `m${clanId}`, clanId }));

	it('gives each member the reward of his clan rank, plus the participation reward from 1000 points', () => {
		const rewards = computeEventRewards(christmas, ranking, members, []);
		expect(itemsOf(rewards, 'm1')).toEqual({
			[Item.FEROSS_EGG_CHRISTMAS]: 1,
			[CHRISTMAS_SMOG_EGG]: 1,
			[Item.TRICERAGNON_EGG_BABY]: 1,
			[Item.CHRISTMAS_EGG]: 2,
			[Item.GOLDEN_NAPODINO]: 1,
			[Item.TREASURE_COUPON]: 250,
			[Item.MAHAMUTI_EGG]: 1
		});
		expect(itemsOf(rewards, 'm2')).toEqual({
			[Item.FEROSS_EGG_CHRISTMAS]: 1,
			[CHRISTMAS_SMOG_EGG]: 1,
			[Item.TRICERAGNON_BABY]: 1,
			[Item.CHRISTMAS_EGG]: 1,
			[Item.GOLDEN_NAPODINO]: 1,
			[Item.TREASURE_COUPON]: 200,
			[Item.MAHAMUTI_EGG]: 1
		});
		expect(itemsOf(rewards, 'm3')).toEqual({
			[Item.FEROSS_EGG_CHRISTMAS]: 1,
			[CHRISTMAS_SMOG_EGG]: 1,
			[Item.CHRISTMAS_EGG]: 1,
			[Item.GOLDEN_NAPODINO]: 1,
			[Item.TREASURE_COUPON]: 150,
			[Item.MAHAMUTI_EGG]: 1
		});
		// Rank 4 with exactly 1000 points: rank reward + participation
		expect(itemsOf(rewards, 'm4')).toEqual({
			[Item.FEROSS_EGG_CHRISTMAS]: 1,
			[CHRISTMAS_SMOG_EGG]: 1,
			[Item.GOLDEN_NAPODINO]: 1,
			[Item.TREASURE_COUPON]: 100,
			[Item.MAHAMUTI_EGG]: 1
		});
		// Two clans tied at rank 5 with 999 points: both get the rank 5 reward, no participation
		const rank5 = {
			[Item.FEROSS_EGG_CHRISTMAS]: 1,
			[CHRISTMAS_SMOG_EGG]: 1,
			[Item.GOLDEN_NAPODINO]: 1,
			[Item.TREASURE_COUPON]: 50
		};
		expect(itemsOf(rewards, 'm5')).toEqual(rank5);
		expect(itemsOf(rewards, 'm6')).toEqual(rank5);
		// Rank 7, below 1000 points: nothing
		expect(rewards.some(r => r.playerId === 'm7')).toBe(false);
	});

	it('gives nothing beyond rank 5 except the participation reward', () => {
		const ranking = rankEventClans([1, 2, 3, 4, 5, 6].map(clanId => ({ clanId, score: 10000 - clanId })));
		const rewards = computeEventRewards(christmas, ranking, [{ playerId: 'p', clanId: 6 }], []);
		expect(itemsOf(rewards, 'p')).toEqual({ [Item.MAHAMUTI_EGG]: 1, [Item.TREASURE_COUPON]: 50 });
	});

	it('gives the highest individual tier reached, at the exact thresholds', () => {
		const progressions = [499, 500, 1999, 2000, 2999, 3000].map(total => ({
			playerId: `p${total}`,
			totalProgression: total
		}));
		const rewards = computeEventRewards(christmas, [], [], progressions);
		expect(rewards.some(r => r.playerId === 'p499')).toBe(false);
		expect(itemsOf(rewards, 'p500')).toEqual({ [Item.TREASURE_COUPON]: 50 });
		expect(itemsOf(rewards, 'p1999')).toEqual({ [Item.TREASURE_COUPON]: 50 });
		expect(itemsOf(rewards, 'p2000')).toEqual({ [Item.RARE_MAHAMUTI_EGG]: 1 });
		expect(itemsOf(rewards, 'p2999')).toEqual({ [Item.RARE_MAHAMUTI_EGG]: 1 });
		expect(itemsOf(rewards, 'p3000')).toEqual({ [Item.RARE_MAHAMUTI_EGG]: 1, [Item.SANTAZ_EGG_RARE]: 1 });
	});

	it('adds up clan, participation and individual rewards into one line per item', () => {
		const rewards = computeEventRewards(
			christmas,
			ranking,
			[{ playerId: 'p', clanId: 1 }],
			[{ playerId: 'p', totalProgression: 1500 }]
		);
		expect(rewards).toHaveLength(1);
		const items = rewards[0].items;
		expect(new Set(items.map(i => i.item)).size).toBe(items.length);
		expect(itemsOf(rewards, 'p')[Item.TREASURE_COUPON]).toBe(200 + 50 + 50);
	});

	it('rewards clanless players on their personal total only', () => {
		const rewards = computeEventRewards(christmas, ranking, members, [{ playerId: 'loner', totalProgression: 3200 }]);
		expect(itemsOf(rewards, 'loner')).toEqual({ [Item.RARE_MAHAMUTI_EGG]: 1, [Item.SANTAZ_EGG_RARE]: 1 });
	});
});

describe('Valentine grid', () => {
	it('is empty: the closure only archives the ranking', () => {
		const grid = EVENT_REWARDS[GameEvent.VALENTINE];
		expect(grid).toEqual({ clanRanks: [], clanParticipation: null, individualTiers: [] });
		expect(
			computeEventRewards(
				grid,
				rankEventClans([{ clanId: 1, score: 5000 }]),
				[{ playerId: 'p', clanId: 1 }],
				[{ playerId: 'p', totalProgression: 5000 }]
			)
		).toEqual([]);
	});
});

describe('reward items', () => {
	it('are known items whose enum value is the item id', () => {
		const items = Object.values(EVENT_REWARDS).flatMap(grid => [
			...grid.clanRanks.flatMap(r => r.rewards),
			...(grid.clanParticipation?.rewards ?? []),
			...grid.individualTiers.flatMap(t => t.rewards)
		]);
		for (const { item } of items) {
			expect(itemList[item].itemId).toBe(item);
		}
		expect(CHRISTMAS_SMOG_EGG).toBe(Item.SMOG_EGG_CHRISTMAS_GREEN);
	});
});

describe('closableEventSeasons', () => {
	it('closes Christmas from December 27 at midnight, server time', () => {
		expect(getEventClosureDate(GameEvent.CHRISTMAS, 2026)).toEqual(new Date(2026, 11, 27));
		expect(closableEventSeasons(GameEvent.CHRISTMAS, new Date(2026, 11, 26, 23, 59, 59))).toEqual([]);
		expect(closableEventSeasons(GameEvent.CHRISTMAS, new Date(2026, 11, 27, 0, 0, 0))).toEqual([2026]);
		expect(closableEventSeasons(GameEvent.CHRISTMAS, new Date(2027, 0, 3))).toEqual([2026]);
	});

	it('never closes a season before the first automatic one (Christmas 2025 was paid by hand)', () => {
		expect(closableEventSeasons(GameEvent.CHRISTMAS, new Date(2026, 5, 1))).toEqual([]);
		expect(closableEventSeasons(GameEvent.CHRISTMAS, new Date(2025, 11, 30))).toEqual([]);
		expect(closableEventSeasons(GameEvent.VALENTINE, new Date(2026, 11, 1))).toEqual([]);
		expect(closableEventSeasons(GameEvent.VALENTINE, new Date(2027, 1, 15, 23))).toEqual([]);
		expect(closableEventSeasons(GameEvent.VALENTINE, new Date(2027, 1, 16))).toEqual([2027]);
	});

	it('lists every finished season still to close after a long downtime', () => {
		expect(closableEventSeasons(GameEvent.CHRISTMAS, new Date(2028, 11, 28))).toEqual([2026, 2027, 2028]);
	});
});
