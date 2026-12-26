import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../context.js', () => ({ LOGGER: { log: vi.fn(), error: vi.fn() } }));
vi.mock('../../dao/clanWarDao.js', () => ({
	WAR_TRANSACTION: {},
	getClansAtWarSince: vi.fn(),
	getProspectorRankings: vi.fn(),
	saveRanking: vi.fn()
}));
vi.mock('../../business/serverEventService.js', () => ({ sendSseMessageToUserInChannel: vi.fn() }));
vi.mock('node-schedule', () => ({ scheduleJob: vi.fn(), scheduledJobs: {} }));
vi.mock('../../prisma.js', () => ({
	prisma: {
		clanEvent: { findFirst: vi.fn() },
		serverState: { upsert: vi.fn() },
		$transaction: vi.fn((run: (client: unknown) => unknown) => run({}))
	}
}));

import { scheduleJob } from 'node-schedule';
import { prisma } from '../../prisma.js';
import { getClansAtWarSince, getProspectorRankings, saveRanking } from '../../dao/clanWarDao.js';
import { sendSseMessageToUserInChannel } from '../../business/serverEventService.js';
import { prospector } from '../../cron/clanWarProspector.js';

const ranking = (clanId: number, currentLife: number | null) => ({
	clanId,
	totalPWin: 0,
	totalPLost: 0,
	downtimeCount: 0,
	repelledAssaults: 2,
	castleStandingStreak: 0,
	castleDownStreak: 3,
	clan: { castle: currentLife === null ? null : { currentLife }, members: [{ playerId: `m${clanId}` }] }
});

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(prisma.clanEvent.findFirst).mockResolvedValue({
		id: 'ev1',
		endDate: new Date(Date.now() + 1e9),
		config: JSON.stringify({ settings: { prospectorReward: 30, prospectorActivityHours: 24 } })
	} as never);
});

describe('prospector', () => {
	it('rewards the standing castles of the clans that fight, with the settings of the event', async () => {
		vi.mocked(getProspectorRankings).mockResolvedValue([ranking(1, 10), ranking(2, 300), ranking(3, 0)] as never);
		vi.mocked(getClansAtWarSince).mockResolvedValue(new Set([1, 3]));
		await prospector();
		const saved = Object.fromEntries(vi.mocked(saveRanking).mock.calls.map(call => [call[1], call[3]]));
		expect(saved[1]).toMatchObject({ totalPWin: 30, castleStandingStreak: 1, repelledAssaults: 2 });
		expect(saved[2]).toMatchObject({ totalPWin: 0, castleStandingStreak: 1, reputation: 102 });
		expect(saved[3]).toMatchObject({ totalPWin: 0, totalPLost: 9, castleDownStreak: 4 });
		const since = vi.mocked(getClansAtWarSince).mock.calls[0][2];
		expect(Math.round((Date.now() - since.getTime()) / 3_600_000)).toBe(24);
		expect(sendSseMessageToUserInChannel).toHaveBeenCalledTimes(3);
	});
	it('visits nobody without an active event, but plans the next visit', async () => {
		vi.mocked(prisma.clanEvent.findFirst).mockResolvedValue(null as never);
		await prospector();
		expect(getProspectorRankings).not.toHaveBeenCalled();
		expect(scheduleJob).toHaveBeenCalledWith('prospector', expect.any(Date), expect.any(Function));
	});
});
