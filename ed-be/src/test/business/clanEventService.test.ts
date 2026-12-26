import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ClanEventType } from '@drpg/prisma';

vi.mock('../../utils/server/translate.js', () => ({ default: (k: string) => k }));
vi.mock('../../prisma.js', () => ({
	prisma: { clanEvent: { findFirst: vi.fn() }, clanWarRanking: { findUnique: vi.fn() } }
}));

import { prisma } from '../../prisma.js';
import {
	assertNoClanEventOverlap,
	findActiveChampionshipEvent,
	findActiveWarEvent,
	findVisibleWarEvent,
	isClanRosterLockedByWar,
	parseEventConfig,
	WAR_EVENT_TYPES
} from '../../business/clanEventService.js';

const findFirst = prisma.clanEvent.findFirst as unknown as ReturnType<typeof vi.fn>;
const findRanking = prisma.clanWarRanking.findUnique as unknown as ReturnType<typeof vi.fn>;
const championship = (phase: string, endDate = new Date('2020-01-01')) => ({
	id: 'c1',
	eventType: ClanEventType.championship,
	startDate: new Date('2019-12-01'),
	endDate,
	config: JSON.stringify({ eventType: 'championship', places: [], registrationEnd: '2020-01-01', phase })
});

describe('clanEventService', () => {
	beforeEach(() => vi.resetAllMocks());

	it('WAR_EVENT_TYPES contains war and mana_war', () => {
		expect(WAR_EVENT_TYPES).toEqual([ClanEventType.war, ClanEventType.mana_war]);
	});

	it('findActiveWarEvent filters on war types and dates', async () => {
		findFirst.mockResolvedValue(null);
		await findActiveWarEvent();
		const where = findFirst.mock.calls[0][0].where;
		expect(JSON.stringify(where)).toContain('"in":["war","mana_war"]');
		expect(where.AND).toBeDefined();
		expect(where.closedAt).toBeNull();
	});

	it('findVisibleWarEvent prefers the active event, else the last one closed within 7 days', async () => {
		findFirst.mockResolvedValueOnce({ id: 'active' });
		expect(await findVisibleWarEvent()).toEqual({ id: 'active' });
		expect(findFirst).toHaveBeenCalledTimes(1);

		findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'closed' });
		expect(await findVisibleWarEvent()).toEqual({ id: 'closed' });
		const { where, orderBy } = findFirst.mock.calls[2][0];
		expect(where.closedAt).toEqual({ not: null });
		expect(Date.now() - where.endDate.gt.getTime()).toBeCloseTo(7 * 24 * 60 * 60 * 1000, -4);
		expect(orderBy).toEqual({ endDate: 'desc' });
	});

	describe('isClanRosterLockedByWar', () => {
		const DAY = 24 * 60 * 60 * 1000;
		const war = (daysLeft: number, settings?: object) => ({
			id: 'w1',
			endDate: new Date(Date.now() + daysLeft * DAY),
			config: JSON.stringify({ eventType: 'war', settings })
		});

		it('locks a ranked clan during the last days only', async () => {
			findRanking.mockResolvedValue({ id: 1 });
			findFirst.mockResolvedValue(war(7.1));
			expect(await isClanRosterLockedByWar(3)).toBe(false);
			findFirst.mockResolvedValue(war(6.9));
			expect(await isClanRosterLockedByWar(3)).toBe(true);
			expect(findRanking.mock.calls[0][0].where).toEqual({ clanId_eventId: { clanId: 3, eventId: 'w1' } });
		});

		it('follows the settings of the event', async () => {
			findRanking.mockResolvedValue({ id: 1 });
			findFirst.mockResolvedValue(war(3, { rosterLockDays: 2 }));
			expect(await isClanRosterLockedByWar(3)).toBe(false);
			findFirst.mockResolvedValue(war(-0.1, { rosterLockDays: 0 }));
			expect(await isClanRosterLockedByWar(3)).toBe(false);
		});

		it('holds between the end of the event and its closure', async () => {
			findRanking.mockResolvedValue({ id: 1 });
			findFirst.mockResolvedValue(war(-0.01));
			expect(await isClanRosterLockedByWar(3)).toBe(true);
			expect(findFirst.mock.calls[0][0].where.closedAt).toBeNull();
		});

		it('ignores a clan without ranking, and the absence of event', async () => {
			findFirst.mockResolvedValue(war(1));
			findRanking.mockResolvedValue(null);
			expect(await isClanRosterLockedByWar(3)).toBe(false);
			findFirst.mockResolvedValue(null);
			expect(await isClanRosterLockedByWar(3)).toBe(false);
		});
	});

	it('parseEventConfig parses JSON', () => {
		expect(parseEventConfig({ config: '{"phase":"running"}' })).toEqual({ phase: 'running' });
	});

	it('findActiveChampionshipEvent returns the latest championship in registration/running', async () => {
		findFirst.mockResolvedValue(championship('running'));
		expect(await findActiveChampionshipEvent()).not.toBeNull();
		expect(findFirst.mock.calls[0][0]).toMatchObject({
			where: { eventType: ClanEventType.championship },
			orderBy: { startDate: 'desc' }
		});
	});

	it('findActiveChampionshipEvent ignores finished/cancelled', async () => {
		findFirst.mockResolvedValue(championship('finished'));
		expect(await findActiveChampionshipEvent()).toBeNull();
	});

	it('assertNoClanEventOverlap throws when an event ends after start', async () => {
		findFirst.mockResolvedValueOnce({ id: 'e' });
		await expect(assertNoClanEventOverlap(new Date())).rejects.toThrow('clanEvent.overlap');
		expect(findFirst.mock.calls[0][0].where).toEqual({ endDate: { gt: expect.any(Date) } });
	});

	it('assertNoClanEventOverlap throws for a championship still in registration with past endDate', async () => {
		findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(championship('registration'));
		await expect(assertNoClanEventOverlap(new Date())).rejects.toThrow('clanEvent.overlap');
	});

	it('assertNoClanEventOverlap passes otherwise', async () => {
		findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(championship('finished'));
		await expect(assertNoClanEventOverlap(new Date())).resolves.toBeUndefined();
	});
});
