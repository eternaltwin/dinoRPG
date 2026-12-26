import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ClanHistoryType } from '@drpg/core/models/enums/ClanHistoryType';
import { computeReputation } from '../../utils/warCalculation.js';

vi.mock('../../context.js', () => ({ LOGGER: { log: vi.fn(), error: vi.fn() } }));
vi.mock('../../dao/clanWarDao.js', () => ({
	WAR_TRANSACTION: {},
	countRecentVictories: vi.fn(),
	getLockedRankings: vi.fn(),
	lockCastles: vi.fn(),
	lockOpenWarsAgainst: vi.fn(),
	lockWar: vi.fn(),
	refundTreasure: vi.fn(),
	saveRanking: vi.fn()
}));
vi.mock('../../dao/notificationDao.js', () => ({ createNotification: vi.fn() }));
vi.mock('../../dao/logDao.js', () => ({ createLog: vi.fn() }));
const jobs = vi.hoisted(() => ({}) as Record<string, { cancel: () => void }>);
vi.mock('node-schedule', () => ({ scheduleJob: vi.fn(), scheduledJobs: jobs }));

const tx = vi.hoisted(() => ({
	clanWar: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
	clanCastle: { findUnique: vi.fn() },
	clanCastleRepair: { findMany: vi.fn(), updateMany: vi.fn() }
}));
vi.mock('../../prisma.js', () => ({
	prisma: {
		clanWar: { findMany: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() },
		clanHistory: { create: vi.fn() },
		$transaction: vi.fn((run: (client: unknown) => unknown) => run(tx))
	}
}));

import { scheduleJob } from 'node-schedule';
import { prisma } from '../../prisma.js';
import { createNotification } from '../../dao/notificationDao.js';
import { countRecentVictories, getLockedRankings, refundTreasure, saveRanking } from '../../dao/clanWarDao.js';
import {
	alertWarEnding,
	announceResolution,
	closeEventWars,
	resolveClanWar,
	resolveDestroyedCastle,
	scheduleWarJobs
} from '../../business/clanWarResolution.js';

const HOUR = 60 * 60 * 1000;
const clan = (id: number) => ({ id, name: `Clan${id}`, leaderId: `l${id}`, members: [{ playerId: `m${id}` }] });
/** War of a clan against the clan 1. */
const war = (attackerId: number, damages: number[], overrides = {}) => ({
	id: `w${attackerId}`,
	eventId: 'ev1',
	endsAt: new Date(Date.now() + HOUR),
	cost: 10_000,
	isCastleDestroyed: false,
	attacker: clan(attackerId),
	defender: clan(1),
	assaults: damages.map(damage => ({ damage })),
	...overrides
});
const ranking = (overrides = {}) => ({
	reputation: 100,
	totalPWin: 0,
	totalPLost: 0,
	downtimeCount: 2,
	repelledAssaults: 3,
	...overrides
});
/** Rankings and wars written, by clan and by war. */
const rankings = () => Object.fromEntries(vi.mocked(saveRanking).mock.calls.map(call => [call[1], call[3]]));
const writtenWars = () => Object.fromEntries(tx.clanWar.update.mock.calls.map(([arg]) => [arg.where.id, arg.data]));

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(countRecentVictories).mockResolvedValue(0);
	vi.mocked(getLockedRankings).mockImplementation(
		async (_tx, clanIds) => new Map(clanIds.map(id => [id, ranking()])) as never
	);
	tx.clanWar.findUnique.mockResolvedValue({ defenderClanId: 1 });
	tx.clanCastle.findUnique.mockResolvedValue({ id: 7 });
	tx.clanCastleRepair.findMany.mockResolvedValue([{ id: 11 }]);
});

describe('destroyed castle', () => {
	it('ends every war at once and shares the points', async () => {
		tx.clanWar.findMany.mockResolvedValue([war(2, [50, 130]), war(3, [105]), war(4, [15])]);
		const resolution = await resolveDestroyedCastle(tx as never, 'w3', 1);

		expect(writtenWars()).toMatchObject({
			w2: { winnerClanId: 1, endReason: 'stolen', attackerPoints: 60, isCastleDestroyed: false },
			w3: { winnerClanId: 3, endReason: 'castleDestroyed', attackerPoints: 55, isCastleDestroyed: true },
			w4: { winnerClanId: 1, endReason: 'stolen', attackerPoints: 5 }
		});
		const saved = rankings();
		expect([saved[2].totalPWin, saved[3].totalPWin, saved[4].totalPWin]).toEqual([60, 55, 5]);
		// The defender loses once
		expect(saved[1]).toMatchObject({ totalPLost: 100, totalPWin: 0, downtimeCount: 3 });
		for (const update of Object.values(saved)) expect(update.reputation).toBe(computeReputation(update));
		// Only the clan under 10 % of the damage is refunded, in ingredients, for half of its cost
		expect(refundTreasure).toHaveBeenCalledTimes(1);
		expect(refundTreasure).toHaveBeenCalledWith(tx, 4, expect.objectContaining({ totalValue: 5000 }));
		// The repairs stop
		expect(tx.clanCastleRepair.updateMany.mock.calls[0][0].data).toEqual({ finishedAt: expect.any(Date) });
		expect(resolution!.finishedRepairs).toEqual([11]);
	});

	it('reduces the points of a repeated victory', async () => {
		vi.mocked(countRecentVictories).mockResolvedValue(1);
		tx.clanWar.findMany.mockResolvedValue([war(2, [300])]);
		await resolveDestroyedCastle(tx as never, 'w2', 1);
		expect(writtenWars().w2.attackerPoints).toBe(60);
		expect(rankings()[1].totalPLost).toBe(100);
	});

	it('does nothing when the war is already over', async () => {
		tx.clanWar.findMany.mockResolvedValue([war(3, [10])]);
		expect(await resolveDestroyedCastle(tx as never, 'w2', 1)).toBeNull();
		expect(saveRanking).not.toHaveBeenCalled();
	});

	it('announces the shared points to the clan and a stolen war to its leader', async () => {
		tx.clanWar.findMany.mockResolvedValue([war(2, [150]), war(3, [150]), war(4, [])]);
		await announceResolution((await resolveDestroyedCastle(tx as never, 'w3', 1))!);
		const messages = Object.fromEntries(
			vi.mocked(createNotification).mock.calls.map(([player, message]) => [player, JSON.parse(message)])
		);
		expect(messages.m2).toEqual({
			clanEvent: ClanHistoryType.WAR_SHARED,
			defenderName: 'Clan1',
			destroyedBy: 'Clan3',
			points: 50
		});
		expect(messages.l4.clanEvent).toBe(ClanHistoryType.WAR_STOLEN);
		expect(messages.m3.clanEvent).toBe(ClanHistoryType.WAR_WON);
		expect(messages.m1.clanEvent).toBe(ClanHistoryType.WAR_LOSED);
	});
});

describe('defended castle', () => {
	it('rewards a defender that was attacked and resets its downtimes', async () => {
		tx.clanWar.findMany.mockResolvedValue([war(2, [0, 20])]);
		expect(await resolveClanWar('w2', 'expiration')).toBe(true);
		expect(writtenWars().w2).toMatchObject({ winnerClanId: 1, endReason: 'expiration', defenderPoints: 100 });
		expect(rankings()[1]).toMatchObject({ totalPWin: 100, downtimeCount: 0, repelledAssaults: 3 });
		expect(rankings()[2]).toMatchObject({ totalPLost: 100, downtimeCount: 2 });
	});

	it('gives nothing to the defender of a war without assault, the attacker still loses', async () => {
		tx.clanWar.findMany.mockResolvedValue([war(2, [])]);
		await resolveClanWar('w2', 'forfeit');
		expect(writtenWars().w2).toMatchObject({ endReason: 'forfeit', defenderPoints: 0 });
		// Its ranking is untouched, downtimes included
		expect(rankings()[1]).toBeUndefined();
		expect(rankings()[2]).toMatchObject({ totalPLost: 100 });
	});

	it('counts and announces nothing twice', async () => {
		tx.clanWar.findMany.mockResolvedValue([]);
		expect(await resolveClanWar('w2', 'expiration')).toBe(false);
		expect(saveRanking).not.toHaveBeenCalled();
		expect(createNotification).not.toHaveBeenCalled();
	});

	it('closes the wars of an event and cancels their jobs', async () => {
		const cancel = vi.fn();
		jobs.war_w2 = { cancel };
		jobs.war_ending_w2 = { cancel };
		vi.mocked(prisma.clanWar.findMany).mockResolvedValue([{ id: 'w2' }] as never);
		tx.clanWar.findMany.mockResolvedValue([war(2, [20])]);
		await closeEventWars('ev1');
		expect(writtenWars().w2.endReason).toBe('eventClosed');
		expect(cancel).toHaveBeenCalled();
		delete jobs.war_w2;
		delete jobs.war_ending_w2;
	});
});

describe('end of war alert', () => {
	it('is planned two hours before the end', () => {
		const endsAt = new Date(Date.now() + 10 * HOUR);
		scheduleWarJobs('w2', endsAt);
		expect(scheduleJob).toHaveBeenCalledWith('war_w2', endsAt, expect.any(Function));
		const alertAt = new Date(endsAt.getTime() - 2 * HOUR);
		expect(scheduleJob).toHaveBeenCalledWith('war_ending_w2', alertAt, expect.any(Function));
	});
	it('is sent once to both clans, with a link to the war', async () => {
		vi.mocked(prisma.clanWar.updateMany).mockResolvedValueOnce({ count: 1 } as never);
		vi.mocked(prisma.clanWar.findUnique).mockResolvedValue({
			endsAt: new Date(Date.now() + 2 * HOUR),
			attacker: clan(2),
			defender: clan(1)
		} as never);
		await alertWarEnding('w2');
		const sent = vi
			.mocked(createNotification)
			.mock.calls.map(([player, message, , link]) => [player, JSON.parse(message), link]);
		expect(sent).toEqual([
			['m2', { clanEvent: 'WAR_ENDING_SOON', hours: 2, targetClan: 'Clan1' }, '/clan/2/war/w2'],
			['m1', { clanEvent: 'WAR_ENDING_SOON', hours: 2, targetClan: 'Clan2' }, '/clan/1/war/w2']
		]);
		vi.mocked(prisma.clanWar.updateMany).mockResolvedValueOnce({ count: 0 } as never);
		await alertWarEnding('w2');
		expect(createNotification).toHaveBeenCalledTimes(2);
	});
});
