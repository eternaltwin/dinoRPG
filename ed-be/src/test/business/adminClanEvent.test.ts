import { describe, it, expect, vi, beforeEach } from 'vitest';
import { makeRequest } from '../helpers/req.js';

vi.mock('../../utils/server/translate.js', () => ({ default: (k: string) => k }));
vi.mock('../../prisma.js', () => ({
	prisma: {
		$transaction: vi.fn(),
		$queryRaw: vi.fn(),
		$executeRaw: vi.fn(),
		clanEvent: { create: vi.fn(), findFirst: vi.fn() }
	}
}));
vi.mock('../../business/clanChampionshipService.js', () => ({ isClanInActiveChampionship: vi.fn() }));
vi.mock('../../dao/clansDao.js', () => ({ deleteClanRequest: vi.fn() }));
vi.mock('../../dao/playerDao.js', () => ({ auth: vi.fn() }));
vi.mock('../../business/clanWarClosureService.js', () => ({ scheduleClosureOfWarEvent: vi.fn() }));
vi.mock('../../dao/logDao.js', () => ({ createLog: vi.fn() }));
vi.mock('../../utils/tournamentManager.js', () => ({ default: { postponeNextTournamentCreation: vi.fn() } }));

import { prisma } from '../../prisma.js';
import { deleteClanRequest } from '../../dao/clansDao.js';
import { isClanInActiveChampionship } from '../../business/clanChampionshipService.js';
import { deleteClanAdmin, startClanWarEvent } from '../../business/adminService.js';
import { scheduleClosureOfWarEvent } from '../../business/clanWarClosureService.js';
import { Reward } from '@drpg/core/models/reward/RewardList';
import { placeList } from '@drpg/core/models/place/PlaceList';

const p = prisma as any;
const warPlace = Object.values(placeList).find(place => place.warPlace)!.placeId;
const otherPlace = Object.values(placeList).find(place => !place.warPlace)!.placeId;
const start = (body = {}) =>
	startClanWarEvent(makeRequest({ body: { start: '2050-01-07', duration: 4, places: [warPlace], ...body } as any }));
const storedConfig = () => JSON.parse(p.clanEvent.create.mock.calls[0][0].data.config);

beforeEach(() => {
	vi.resetAllMocks();
	p.$transaction.mockImplementation(async (fn: any) => fn(p));
	p.clanEvent.findFirst.mockResolvedValue(null);
});

describe('startClanWarEvent', () => {
	it('takes the advisory lock inside the transaction before the overlap check and the create', async () => {
		await start();
		const lock = p.$executeRaw.mock.invocationCallOrder[0];
		expect(p.$transaction.mock.invocationCallOrder[0]).toBeLessThan(lock);
		expect(lock).toBeLessThan(p.clanEvent.findFirst.mock.invocationCallOrder[0]);
		expect(lock).toBeLessThan(p.clanEvent.create.mock.invocationCallOrder[0]);
	});

	it('stores the known settings and rewards, and plans the closure', async () => {
		const created = { id: 'e1', endDate: new Date('2050-02-04') };
		p.clanEvent.create.mockResolvedValue(created);
		await start({
			places: [warPlace, otherPlace, 99999],
			winner: Reward.WAR1A,
			podium: null,
			settings: { warHours: 24, unknown: 5 }
		});
		expect(storedConfig()).toEqual({
			eventType: 'war',
			rewards: { winner: Reward.WAR1A, podium: null, participant: null },
			fight: { defenderActiveMax: 50 },
			warPlaces: [warPlace],
			settings: { warHours: 24 }
		});
		expect(scheduleClosureOfWarEvent).toHaveBeenCalledWith(created);
	});

	it.each([
		['noPlaces', { places: [] }],
		['noPlaces', { places: [otherPlace] }],
		['invalidDates', { start: 'nope' }],
		['invalidDates', { duration: 0 }],
		['invalidDates', { start: '2020-01-06' }],
		['invalidReward', { winner: Reward.PERLE }],
		['invalidReward', { participant: 123456 }],
		['invalidSetting', { settings: { warHours: 0 } }],
		['invalidSetting', { settings: { castleLife: '300' } }],
		['rebuildLifeTooHigh', { settings: { castleLife: 100, castleRebuildLife: 101 } }],
		['tooShort', { duration: 1, settings: { warHours: 168, preparationHours: 48 } }]
	])('refuses %s: %j', async (error, body) => {
		await expect(start(body)).rejects.toThrow(`clanWarEvent.${error}`);
		expect(p.clanEvent.create).not.toHaveBeenCalled();
	});
});

describe('deleteClanAdmin', () => {
	it('refuses to delete a clan registered in a championship', async () => {
		vi.mocked(isClanInActiveChampionship).mockResolvedValue(true);
		await expect(deleteClanAdmin(7, 'admin')).rejects.toThrow('clanChampionship.registeredNoDelete');
		expect(deleteClanRequest).not.toHaveBeenCalled();
	});
});
