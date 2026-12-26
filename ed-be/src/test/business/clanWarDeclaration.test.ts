import { describe, it, expect, vi, beforeEach } from 'vitest';
import { makeRequest } from '../helpers/req.js';

vi.mock('../../context.js', () => ({ LOGGER: { log: vi.fn(), error: vi.fn() } }));
vi.mock('../../dao/clansDao.js', () => ({ playerHasRightRequest: vi.fn() }));
vi.mock('../../dao/clanWarDao.js', () => ({
	WAR_TRANSACTION: {},
	consumeTreasure: vi.fn(),
	countRecentVictories: vi.fn(),
	ensureWarRankings: vi.fn(),
	getRankingOrDefault: vi.fn(),
	lockCastles: vi.fn(),
	lockClan: vi.fn()
}));
vi.mock('../../business/clanWarResolution.js', () => ({
	addClanHistory: vi.fn(),
	notifyMembers: vi.fn(),
	repeatWarSince: () => new Date(0),
	scheduleWarJobs: vi.fn()
}));
vi.mock('../../dao/playerDao.js', () => ({ auth: vi.fn() }));
vi.mock('../../dao/logDao.js', () => ({ createLog: vi.fn() }));
vi.mock('../../utils/server/translate.js', () => ({ default: (k: string) => k }));
// The same clans are read by the preview and, under the locks, by the declaration
vi.mock('../../prisma.js', () => {
	const client = {
		clanEvent: { findFirst: vi.fn() },
		clan: { findUnique: vi.fn() },
		clanCastle: { update: vi.fn() },
		clanWar: { create: vi.fn() }
	};
	return { prisma: { ...client, $transaction: vi.fn((run: (tx: unknown) => unknown) => run(client)) } };
});

import { prisma } from '../../prisma.js';
import { auth } from '../../dao/playerDao.js';
import { playerHasRightRequest } from '../../dao/clansDao.js';
import { consumeTreasure, countRecentVictories, ensureWarRankings, getRankingOrDefault } from '../../dao/clanWarDao.js';
import { scheduleWarJobs } from '../../business/clanWarResolution.js';
import { declareWar, previewWar } from '../../business/clanWarDeclaration.js';
import type { DeclareWarBlocker } from '@drpg/core/returnTypes/ClanWar';

const HOUR = 60 * 60 * 1000;
const inHours = (hours: number) => new Date(Date.now() + hours * HOUR);
const castle = (overrides = {}) => ({ id: 7, currentLife: 300, protectedUntil: null, ...overrides });
const request = (clanId = '2') => makeRequest({ params: { clanId } });

const attacker = (overrides = {}) => ({
	id: 1,
	name: 'Us',
	castle: castle({ id: 6 }),
	members: [],
	ingredients: [{ ingredientId: 1, quantity: 1000 }],
	_count: { attackingWars: 0 },
	...overrides
});
const defender = (overrides = {}) => ({
	id: 2,
	name: 'Foes',
	castle: castle(),
	members: [],
	_count: { defendingWars: 2 },
	...overrides
});

function given({ us = attacker(), them = defender() as unknown, endsIn = 1000 } = {}) {
	vi.mocked(prisma.clanEvent.findFirst).mockResolvedValue({
		id: 'ev1',
		endDate: inHours(endsIn),
		config: '{}'
	} as never);
	vi.mocked(prisma.clan.findUnique).mockImplementation((({ where }: { where: { id: number } }) =>
		Promise.resolve(where.id === 1 ? us : them)) as never);
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(auth).mockResolvedValue({ id: 'p1', name: 'Bob', clanId: 1 } as never);
	vi.mocked(playerHasRightRequest).mockResolvedValue(true as never);
	vi.mocked(consumeTreasure).mockResolvedValue(true);
	vi.mocked(countRecentVictories).mockResolvedValue(0);
	vi.mocked(getRankingOrDefault).mockResolvedValue({
		reputation: 100,
		totalPWin: 0,
		totalPLost: 0,
		downtimeCount: 0,
		repelledAssaults: 0
	});
	vi.mocked(prisma.clanWar.create).mockResolvedValue({ id: 'w1', endsAt: inHours(54) } as never);
	given();
});

describe('declareWar', () => {
	it('declares a war, with its preparation and its cost', async () => {
		await declareWar(request());
		const { data } = vi.mocked(prisma.clanWar.create).mock.calls[0][0];
		expect(data).toMatchObject({ attackerClanId: 1, defenderClanId: 2, eventId: 'ev1', cost: 13_500 });
		expect(Math.round(((data.assaultsStartAt as Date).getTime() - Date.now()) / HOUR)).toBe(6);
		expect(Math.round(((data.endsAt as Date).getTime() - Date.now()) / HOUR)).toBe(54);
		expect(ensureWarRankings).toHaveBeenCalledWith(expect.anything(), [1, 2], 'ev1');
		expect(scheduleWarJobs).toHaveBeenCalledWith('w1', expect.any(Date));
	});
	it('gives up the truce of the attacker', async () => {
		await declareWar(request());
		expect(vi.mocked(prisma.clanCastle.update).mock.calls[0][0]).toMatchObject({
			where: { id: 6 },
			data: { protectedUntil: null }
		});
	});
	it('stops when the treasure was spent meanwhile', async () => {
		vi.mocked(consumeTreasure).mockResolvedValue(false);
		await expect(declareWar(request())).rejects.toThrow('notEnoughIngredients');
		expect(prisma.clanWar.create).not.toHaveBeenCalled();
	});
});

describe('blockers, the same for the preview and the declaration', () => {
	const cases: [DeclareWarBlocker, () => void, string?][] = [
		['noEvent', () => vi.mocked(prisma.clanEvent.findFirst).mockResolvedValue(null as never)],
		['noClan', () => vi.mocked(auth).mockResolvedValue({ id: 'p1', clanId: null } as never)],
		['sameClan', () => {}, '1'],
		['noRight', () => vi.mocked(playerHasRightRequest).mockResolvedValue(false as never)],
		['tooLate', () => given({ endsIn: 53 })],
		['noCastle', () => given({ us: attacker({ castle: castle({ currentLife: 0 }) }) })],
		['alreadyAtWar', () => given({ us: attacker({ _count: { attackingWars: 1 } }) })],
		['noCastleOpponent', () => given({ them: defender({ castle: null }) })],
		['noCastleOpponent', () => given({ them: null })],
		['truce', () => given({ them: defender({ castle: castle({ protectedUntil: inHours(3) }) }) })],
		['defenderAlreadyUnderAttack', () => given({ them: defender({ _count: { defendingWars: 3 } }) })],
		['notEnoughIngredients', () => given({ us: attacker({ ingredients: [] }) })]
	];
	it.each(cases)('%s', async (blocker, setup, target = '2') => {
		setup();
		expect((await previewWar(request(target))).blocker).toBe(blocker);
		await expect(declareWar(request(target))).rejects.toThrow(new RegExp(`^(clanWar\\.)?${blocker}$`));
		expect(prisma.clanWar.create).not.toHaveBeenCalled();
	});
});

describe('previewWar', () => {
	it('gives the cost and the stakes', async () => {
		expect(await previewWar(request())).toEqual({
			blocker: null,
			cost: 13_500,
			ingredients: [{ ingredientId: 1, quantity: 135 }],
			// 120 points won, final blow included, or 100 lost
			reputationIfWon: Math.round(100 * Math.pow(620 / 500, 0.8)) - 100,
			reputationIfLost: Math.round(100 * Math.pow(500 / 600, 0.8)) - 100,
			repeatFactor: 1,
			truceUntil: null
		});
	});
	it('announces the reduction of a repeated war and the truce', async () => {
		vi.mocked(countRecentVictories).mockResolvedValue(1);
		const protectedUntil = inHours(3);
		given({ them: defender({ castle: castle({ protectedUntil }) }) });
		expect(await previewWar(request())).toMatchObject({
			repeatFactor: 0.5,
			truceUntil: protectedUntil,
			reputationIfWon: Math.round(100 * Math.pow(560 / 500, 0.8)) - 100
		});
	});
});
