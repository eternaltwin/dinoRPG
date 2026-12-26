import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../prisma.js', () => ({ prisma: { $transaction: vi.fn(), clanEvent: { findMany: vi.fn() } } }));
vi.mock('../../context.js', () => ({
	LOGGER: { log: vi.fn(), error: vi.fn() },
	DISCORD: { sendError: vi.fn() }
}));
vi.mock('../../dao/clansDao.js', () => ({ WAR_RANKING_ORDER: [] }));
vi.mock('../../dao/playerDao.js', () => ({ auth: vi.fn() }));
vi.mock('../../business/clanWar.js', () => ({ closeEventWars: vi.fn() }));
vi.mock('../../utils/server/announcer.js', () => ({ checkAnnounce: vi.fn() }));
vi.mock('../../utils/server/safeSchedule.js', () => ({ scheduleJob: vi.fn() }));
vi.mock('../../business/serverEventService.js', () => ({
	sendSseMessageToUserInChannel: vi.fn(async () => undefined)
}));

import { Reward } from '@drpg/core/models/reward/RewardList';
import { ClanEventType, LogType } from '@drpg/prisma';
import { closeEventWars } from '../../business/clanWar.js';
import { closeEndedWarEvents, closeWarEvent, scheduleWarEventClosure } from '../../business/clanWarClosureService.js';
import { sendSseMessageToUserInChannel } from '../../business/serverEventService.js';
import { DISCORD } from '../../context.js';
import { prisma } from '../../prisma.js';
import { scheduleJob } from '../../utils/server/safeSchedule.js';

const p = prisma as any;
const DAY = 24 * 60 * 60 * 1000;

type StoredEvent = { id: string; endDate: Date; closedAt: Date | null; config: string; results: string | null };
let event: StoredEvent;

const tx = {
	$queryRaw: vi.fn(),
	$executeRaw: vi.fn(),
	clanEvent: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
	clanWar: { count: vi.fn(), findMany: vi.fn() },
	clanWarAssault: { findMany: vi.fn() },
	clanWarRanking: { findMany: vi.fn() },
	clanMember: { findMany: vi.fn() },
	playerReward: { findMany: vi.fn(), createMany: vi.fn() },
	notification: { createManyAndReturn: vi.fn() },
	dinoz: { updateMany: vi.fn() },
	clanCastle: { deleteMany: vi.fn() },
	log: { create: vi.fn() }
};

const setRewards = (rewards: object) => {
	event.config = JSON.stringify({ eventType: ClanEventType.war, rewards });
};
const granted = () => tx.playerReward.createMany.mock.calls.flatMap((c: any) => c[0].data);

beforeEach(() => {
	vi.resetAllMocks();
	event = { id: 'e1', endDate: new Date(Date.now() - 1000), closedAt: null, config: '', results: null };
	setRewards({ winner: Reward.WAR1A, podium: Reward.WAR1B, participant: Reward.WAR2A });

	// The row lock makes the transactions on the event run one after the other
	let queue: Promise<unknown> = Promise.resolve();
	p.$transaction.mockImplementation((work: any) => {
		const run = queue.then(() => work(tx));
		queue = run.catch(() => undefined);
		return run;
	});
	p.clanEvent.findMany.mockImplementation(async () => (event.closedAt ? [] : [{ ...event }]));
	tx.clanEvent.findUnique.mockImplementation(async () => ({ ...event }));
	tx.clanEvent.findUniqueOrThrow.mockImplementation(async () => ({ ...event }));
	tx.clanEvent.findFirst.mockResolvedValue(null);
	tx.clanEvent.update.mockImplementation(async ({ data }: any) => Object.assign(event, data));
	tx.clanWar.count.mockResolvedValue(0);
	tx.clanWar.findMany.mockResolvedValue([]);
	tx.clanWarAssault.findMany.mockResolvedValue([]);
	tx.clanWarRanking.findMany.mockResolvedValue(
		[11, 12, 13, 14].map((clanId, i) => ({ clanId, reputation: 200 - i, clan: { name: `Clan ${clanId}` } }))
	);
	tx.clanMember.findMany.mockImplementation(async ({ where }: any) =>
		[11, 12, 13, 14].filter(c => where.clanId.in.includes(c)).map(c => ({ playerId: `p${c}`, clanId: c }))
	);
	tx.playerReward.findMany.mockResolvedValue([]);
	tx.notification.createManyAndReturn.mockImplementation(async ({ data }: any) => data);
	vi.mocked(sendSseMessageToUserInChannel).mockResolvedValue(undefined as never);
});

describe('closeWarEvent', () => {
	it('ends the wars, then pays each tier exclusively and saves the results', async () => {
		expect(await closeWarEvent('e1')).toBe(true);
		expect(vi.mocked(closeEventWars).mock.invocationCallOrder[0]).toBeLessThan(
			p.$transaction.mock.invocationCallOrder[0]
		);
		expect(granted()).toEqual([
			{ playerId: 'p11', rewardId: Reward.WAR1A },
			{ playerId: 'p12', rewardId: Reward.WAR1B },
			{ playerId: 'p13', rewardId: Reward.WAR1B },
			{ playerId: 'p14', rewardId: Reward.WAR2A }
		]);
		expect(event.closedAt).toBeInstanceOf(Date);
		expect(JSON.parse(event.results!).ranking).toHaveLength(4);
		expect(tx.log.create.mock.calls[0][0].data).toMatchObject({
			type: LogType.ClanWarEventClosed,
			playerOldId: '',
			values: ['e1', '4', '0', '4', 'Clan 11']
		});
		expect(sendSseMessageToUserInChannel).toHaveBeenCalledTimes(4);
	});

	it('gives nothing for a null reward, nor a reward already owned', async () => {
		setRewards({ winner: Reward.WAR1A, podium: Reward.WAR1B, participant: null });
		tx.playerReward.findMany.mockResolvedValue([{ playerId: 'p12', rewardId: Reward.WAR1B }]);
		await closeWarEvent('e1');
		expect(tx.clanMember.findMany.mock.calls[0][0].where).toEqual({ clanId: { in: [11, 12, 13] } });
		expect(granted().map((g: any) => g.playerId)).toEqual(['p11', 'p13']);
		const notified = tx.notification.createManyAndReturn.mock.calls[0][0].data.map((n: any) => n.playerId);
		expect(notified).toEqual(['p11', 'p13']);
	});

	it('frees the defenders before deleting the castles', async () => {
		await closeWarEvent('e1');
		expect(tx.dinoz.updateMany).toHaveBeenCalledWith({
			where: { unavailableReason: 'defending' },
			data: { unavailableReason: null }
		});
		expect(tx.dinoz.updateMany.mock.invocationCallOrder[1]).toBeLessThan(
			tx.clanCastle.deleteMany.mock.invocationCallOrder[0]
		);
	});

	it('keeps the castles of an event that has begun since', async () => {
		tx.clanEvent.findFirst.mockResolvedValue({ id: 'e2' });
		expect(await closeWarEvent('e1')).toBe(true);
		expect(tx.clanCastle.deleteMany).not.toHaveBeenCalled();
		expect(tx.dinoz.updateMany).not.toHaveBeenCalled();
	});

	it('never pays an event already closed, nor one still in progress', async () => {
		event.closedAt = new Date();
		expect(await closeWarEvent('e1')).toBe(false);
		event.closedAt = null;
		event.endDate = new Date(Date.now() + DAY);
		expect(await closeWarEvent('e1')).toBe(false);
		expect(tx.playerReward.createMany).not.toHaveBeenCalled();
		expect(tx.clanCastle.deleteMany).not.toHaveBeenCalled();
		expect(tx.clanEvent.update).not.toHaveBeenCalled();
	});

	it('pays once when two closures run together', async () => {
		const results = await Promise.all([closeWarEvent('e1'), closeWarEvent('e1')]);
		expect(results.sort()).toEqual([false, true]);
		expect(granted()).toHaveLength(4);
		expect(tx.log.create).toHaveBeenCalledTimes(1);
	});

	it('refuses to pay while a war is still open', async () => {
		tx.clanWar.count.mockResolvedValue(1);
		await expect(closeWarEvent('e1')).rejects.toThrow('still open');
		expect(tx.playerReward.createMany).not.toHaveBeenCalled();
	});
});

describe('closeEndedWarEvents', () => {
	it('looks for the war events over and not closed', async () => {
		await closeEndedWarEvents();
		expect(p.clanEvent.findMany.mock.calls[0][0].where).toEqual({
			eventType: { in: [ClanEventType.war, ClanEventType.mana_war] },
			endDate: { lte: expect.any(Date) },
			closedAt: null
		});
		expect(event.closedAt).not.toBeNull();
		expect(scheduleJob).not.toHaveBeenCalled();
	});

	it('reports a failure without throwing, and tries again in 10 minutes', async () => {
		vi.mocked(closeEventWars).mockRejectedValueOnce(new Error('boom'));
		await expect(closeEndedWarEvents()).resolves.toBeUndefined();
		expect(event.closedAt).toBeNull();
		expect(DISCORD.sendError).toHaveBeenCalledTimes(1);

		const [name, date, retry] = vi.mocked(scheduleJob).mock.calls[0];
		expect(name).toBe('war_event_closure_retry');
		expect((date as Date).getTime() - Date.now()).toBeGreaterThan(9 * 60 * 1000);
		await retry();
		expect(event.closedAt).not.toBeNull();
	});

	it('tries again when the database does not answer', async () => {
		p.clanEvent.findMany.mockRejectedValueOnce(new Error('down'));
		await expect(closeEndedWarEvents()).resolves.toBeUndefined();
		expect(scheduleJob).toHaveBeenCalledTimes(1);
	});
});

describe('scheduleWarEventClosure', () => {
	it('closes the late events and plans the others just after their end', async () => {
		const endDate = new Date(Date.now() + DAY);
		p.clanEvent.findMany.mockResolvedValueOnce([{ id: 'e1' }]).mockResolvedValueOnce([{ id: 'e2', endDate }]);
		await scheduleWarEventClosure();
		expect(event.closedAt).not.toBeNull();
		expect(scheduleJob).toHaveBeenCalledTimes(1);
		expect(scheduleJob).toHaveBeenCalledWith(
			'war_event_closure_e2',
			new Date(endDate.getTime() + 1000),
			expect.any(Function)
		);
	});
});
