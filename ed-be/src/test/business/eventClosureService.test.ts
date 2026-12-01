import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

const tx = {
	$executeRaw: vi.fn(),
	$queryRaw: vi.fn(),
	clanMember: { findMany: vi.fn() },
	events: { findMany: vi.fn() },
	eventClanRanking: { createMany: vi.fn() },
	log: { createMany: vi.fn() },
	notification: { createManyAndReturn: vi.fn() },
	news: { create: vi.fn() }
};

vi.mock('../../prisma.js', () => ({
	prisma: {
		$transaction: vi.fn((fn: (client: unknown) => unknown) => fn(tx)),
		eventClosure: { findMany: vi.fn() }
	}
}));
vi.mock('../../context.js', () => ({
	LOGGER: { log: vi.fn(), error: vi.fn() },
	DISCORD: { sendNewsNotification: vi.fn().mockResolvedValue(undefined) }
}));
vi.mock('../../business/serverEventService.js', () => ({
	sendSseMessageToUserInChannel: vi.fn().mockResolvedValue(undefined)
}));
vi.mock('../../utils/rewarder.js', () => ({
	describeRewards: (rewards: { value: number; quantity: number }[]) =>
		rewards.map(r => `${r.quantity}x${r.value}`).join(', ')
}));

import { GameEvent } from '@drpg/core/models/event/Events';
import { CHRISTMAS_SMOG_EGG, EVENT_REWARDS } from '@drpg/core/models/event/eventRewards';
import { Item } from '@drpg/core/models/item/ItemList';
import { Lang, LogType, NewsType, NotificationSeverity } from '@drpg/prisma';
import { prisma } from '../../prisma.js';
import { DISCORD } from '../../context.js';
import i18next from '../../i18n.js';
import { buildEventClosureNews, closeEndedEvents, closeEventOccurrence } from '../../business/eventClosureService.js';

const p = prisma as never as {
	$transaction: ReturnType<typeof vi.fn>;
	eventClosure: { findMany: ReturnType<typeof vi.fn> };
};

/** SQL text of the n-th tagged-template raw call. */
const rawSql = (fn: ReturnType<typeof vi.fn>, n: number) =>
	(fn.mock.calls[n][0] as TemplateStringsArray).join('?').replace(/\s+/g, ' ');

beforeEach(() => {
	vi.clearAllMocks();
	tx.$executeRaw.mockResolvedValue(1);
	tx.$queryRaw.mockResolvedValue([
		{ clanId: 1, clanName: 'Alpha', score: 4000n },
		{ clanId: 2, clanName: 'Beta', score: 900n }
	]);
	tx.clanMember.findMany.mockResolvedValue([
		{ playerId: 'a1', clanId: 1 },
		{ playerId: 'b1', clanId: 2 }
	]);
	tx.events.findMany.mockResolvedValue([
		{ playerId: 'a1', totalProgression: 3000 },
		{ playerId: 'solo', totalProgression: 600 }
	]);
	tx.notification.createManyAndReturn.mockImplementation(({ data }: { data: object[] }) =>
		data.map((d, i) => ({ id: `n${i}`, ...d }))
	);
	tx.news.create.mockResolvedValue({ id: 42, frenchTitle: 'T', frenchText: 'X' });
	p.eventClosure.findMany.mockResolvedValue([]);
});

describe('closeEventOccurrence', () => {
	it('records the closure first, archives the ranking and pays every reward in the same transaction', async () => {
		const result = await closeEventOccurrence(GameEvent.CHRISTMAS, 2026);
		expect(result).toEqual({ event: GameEvent.CHRISTMAS, season: 2026, clans: 2, rewardedPlayers: 3, newsId: 42 });
		expect(p.$transaction).toHaveBeenCalledTimes(1);

		expect(rawSql(tx.$executeRaw, 0)).toContain('INSERT INTO "EventClosure" (event, season)');
		expect(rawSql(tx.$executeRaw, 0)).toContain('ON CONFLICT (event, season) DO NOTHING');

		expect(tx.eventClanRanking.createMany).toHaveBeenCalledWith({
			data: [
				{ event: GameEvent.CHRISTMAS, season: 2026, clanId: 1, clanName: 'Alpha', rank: 1, score: 4000 },
				{ event: GameEvent.CHRISTMAS, season: 2026, clanId: 2, clanName: 'Beta', rank: 2, score: 900 }
			]
		});
		expect(tx.clanMember.findMany).toHaveBeenCalledWith({
			where: { clanId: { in: [1, 2] } },
			select: { playerId: true, clanId: true }
		});
		// Lowest individual tier
		expect(tx.events.findMany.mock.calls[0][0].where).toEqual({
			event: GameEvent.CHRISTMAS,
			season: 2026,
			totalProgression: { gte: 500 }
		});

		// One upsert row per (player, item), all sources added up
		expect(rawSql(tx.$executeRaw, 1)).toContain('INSERT INTO player_item');
		expect(rawSql(tx.$executeRaw, 1)).toContain('ON CONFLICT ("itemId", "playerId")');
		const [, playerIds, itemIds, quantities] = tx.$executeRaw.mock.calls[1] as [unknown, string[], number[], number[]];
		const grants = playerIds.map((playerId, i) => `${playerId}:${itemIds[i]}:${quantities[i]}`);
		expect(new Set(playerIds.map((id, i) => `${id}:${itemIds[i]}`)).size).toBe(playerIds.length);
		expect(grants).toContain(`a1:${Item.TREASURE_COUPON}:250`);
		expect(grants).toContain(`a1:${Item.MAHAMUTI_EGG}:1`);
		expect(grants).toContain(`a1:${Item.SANTAZ_EGG_RARE}:1`);
		expect(grants).toContain(`b1:${CHRISTMAS_SMOG_EGG}:1`);
		expect(grants).toContain(`b1:${Item.TREASURE_COUPON}:150`);
		expect(grants).not.toContain(`b1:${Item.MAHAMUTI_EGG}:1`);
		expect(grants).toEqual(expect.arrayContaining([`solo:${Item.TREASURE_COUPON}:50`]));

		// Each grant is logged
		const logs = tx.log.createMany.mock.calls.flatMap(c => c[0].data);
		expect(logs).toHaveLength(playerIds.length);
		expect(logs[0]).toMatchObject({
			type: LogType.ItemFound,
			values: [expect.any(String), expect.any(String), 'CHRISTMAS_2026']
		});

		// Each rewarded player gets one reward notification listing his items
		const notifications = tx.notification.createManyAndReturn.mock.calls[0][0].data;
		expect(notifications.map((n: { playerId: string }) => n.playerId)).toEqual(['a1', 'b1', 'solo']);
		expect(notifications[2]).toEqual({
			playerId: 'solo',
			severity: NotificationSeverity.reward,
			message: JSON.stringify([{ rewardType: 'item', value: Item.TREASURE_COUPON, quantity: 50 }])
		});

		expect(tx.news.create.mock.calls[0][0].data).toMatchObject({
			title: 'event_christmas_2026',
			type: NewsType.event_christmas
		});
		expect(DISCORD.sendNewsNotification).toHaveBeenCalledWith('T', 'X', undefined);
	});

	it('does nothing when the occurrence is already closed', async () => {
		tx.$executeRaw.mockResolvedValueOnce(0);
		expect(await closeEventOccurrence(GameEvent.CHRISTMAS, 2026)).toBeNull();
		expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
		expect(tx.$queryRaw).not.toHaveBeenCalled();
		expect(tx.eventClanRanking.createMany).not.toHaveBeenCalled();
		expect(tx.log.createMany).not.toHaveBeenCalled();
		expect(tx.notification.createManyAndReturn).not.toHaveBeenCalled();
		expect(tx.news.create).not.toHaveBeenCalled();
		expect(DISCORD.sendNewsNotification).not.toHaveBeenCalled();
	});

	it('only archives the ranking for Valentine (empty grid)', async () => {
		const result = await closeEventOccurrence(GameEvent.VALENTINE, 2027);
		expect(result?.rewardedPlayers).toBe(0);
		expect(tx.eventClanRanking.createMany).toHaveBeenCalled();
		expect(tx.clanMember.findMany).not.toHaveBeenCalled();
		expect(tx.events.findMany).not.toHaveBeenCalled();
		// Only the closure insert: no inventory write
		expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
		expect(tx.notification.createManyAndReturn).not.toHaveBeenCalled();
		expect(tx.news.create).toHaveBeenCalled();
	});
});

describe('closeEndedEvents', () => {
	it('closes nothing before December 27', async () => {
		expect(await closeEndedEvents(new Date(2026, 11, 26, 23, 59))).toEqual([]);
		expect(p.$transaction).not.toHaveBeenCalled();
	});

	it('never closes Christmas 2025 retroactively', async () => {
		expect(await closeEndedEvents(new Date(2026, 0, 15))).toEqual([]);
		expect(await closeEndedEvents(new Date(2026, 11, 1))).toEqual([]);
		expect(p.$transaction).not.toHaveBeenCalled();
	});

	it('closes Christmas 2026 from December 27, then does nothing on the next runs', async () => {
		const closed = await closeEndedEvents(new Date(2026, 11, 27, 0, 5));
		expect(closed.map(c => [c.event, c.season])).toEqual([[GameEvent.CHRISTMAS, 2026]]);

		vi.clearAllMocks();
		p.eventClosure.findMany.mockResolvedValue([{ season: 2026 }]);
		expect(await closeEndedEvents(new Date(2026, 11, 28))).toEqual([]);
		expect(p.$transaction).not.toHaveBeenCalled();
	});

	it('pays nothing twice when another run closed it meanwhile', async () => {
		tx.$executeRaw.mockResolvedValueOnce(0);
		expect(await closeEndedEvents(new Date(2026, 11, 27, 0, 5))).toEqual([]);
		expect(tx.notification.createManyAndReturn).not.toHaveBeenCalled();
	});
});

describe('buildEventClosureNews', () => {
	beforeAll(async () => {
		// The translations are loaded asynchronously from ed-be/i18n
		await i18next.loadLanguages(Object.values(Lang));
	});

	it('lists the top 5 clans with their scores (ties share a rank) and the reward rules', () => {
		const ranking = [
			{ rank: 1, clanName: 'Alpha', score: 12000 },
			{ rank: 2, clanName: 'Beta', score: 900 },
			{ rank: 2, clanName: 'Gamma', score: 900 },
			{ rank: 4, clanName: 'Delta', score: 50 },
			{ rank: 5, clanName: 'Eps', score: 40 },
			{ rank: 6, clanName: 'Zeta', score: 30 }
		];
		const news = buildEventClosureNews(GameEvent.CHRISTMAS, 2026, ranking, EVENT_REWARDS[GameEvent.CHRISTMAS]);
		expect(Object.keys(news).sort()).toEqual(Object.values(Lang).sort());
		const fr = news[Lang.fr];
		expect(fr.title).toBe("Fin de l'événement de Noël 2026");
		expect(fr.text).toContain('**#1** Alpha : 12.000 points');
		expect(fr.text).toContain('**#2** Gamma : 900 points');
		expect(fr.text).toContain('**#5** Eps');
		expect(fr.text).not.toContain('Zeta');
		expect(fr.text).toContain(`- Clans classés #4 à #5 : 1x${Item.FEROSS_EGG_CHRISTMAS}`);
		expect(fr.text).toContain(`au moins 1.000 points`);
		expect(fr.text).toContain(`- À partir de 3.000 points : 1x${Item.RARE_MAHAMUTI_EGG}, 1x${Item.SANTAZ_EGG_RARE}`);
		expect(fr.text).toContain(`- De 2.000 à 2.999 points : 1x${Item.RARE_MAHAMUTI_EGG}`);
		expect(fr.text).toContain(`- De 500 à 1.999 points : 50x${Item.TREASURE_COUPON}`);
		expect(news[Lang.en].title).toBe('End of the Christmas event 2026');
		expect(news[Lang.en].text).toContain('**#1** Alpha: 12.000 points');
	});

	it('escapes the clan names', () => {
		const news = buildEventClosureNews(
			GameEvent.CHRISTMAS,
			2026,
			[{ rank: 1, clanName: '<b>x</b>', score: 1 }],
			EVENT_REWARDS[GameEvent.CHRISTMAS]
		);
		expect(news[Lang.en].text).not.toContain('<b>');
	});
});
