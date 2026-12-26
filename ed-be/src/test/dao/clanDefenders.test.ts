import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../prisma.js', () => ({
	prisma: {
		$transaction: vi.fn(),
		player: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
		clan: { findUnique: vi.fn(), delete: vi.fn() },
		clanMember: { findFirst: vi.fn(), findUnique: vi.fn(), delete: vi.fn(), deleteMany: vi.fn() },
		clanHistory: { create: vi.fn(), deleteMany: vi.fn() },
		clanMessage: { deleteMany: vi.fn() },
		clanPage: { deleteMany: vi.fn() },
		clanJoinRequest: { deleteMany: vi.fn() },
		clanIngredient: { deleteMany: vi.fn() },
		clanWar: { deleteMany: vi.fn() },
		clanCastle: { findMany: vi.fn(), update: vi.fn(), deleteMany: vi.fn() },
		dinoz: { findMany: vi.fn(), updateMany: vi.fn() },
		clanWarRanking: { findMany: vi.fn() }
	}
}));
vi.mock('../../context.js', () => ({ GLOBAL: { config: {} }, LOGGER: { log: vi.fn(), error: vi.fn() } }));
vi.mock('../../business/clanEventService.js', () => ({ findVisibleWarEvent: vi.fn() }));

import { findVisibleWarEvent } from '../../business/clanEventService.js';
import {
	deleteClanMember,
	deleteClanRequest,
	excludeClanMemberRequest,
	getClanRequestPrivate,
	getClanRequestPublic,
	getRankingWarClansRequest,
	leaveClanSelfRequest
} from '../../dao/clansDao.js';
import { prisma } from '../../prisma.js';

const p = prisma as any;
const FREED = { castleId: null, unavailableReason: null };

beforeEach(() => {
	vi.resetAllMocks();
	p.$transaction.mockImplementation(async (work: any) => (typeof work === 'function' ? work(p) : Promise.all(work)));
	p.player.findUnique.mockResolvedValue({ name: 'Officer' });
	p.clan.findUnique.mockResolvedValue({ id: 1, leaderId: 'leader' });
	const member = { id: 9, clanId: 1, playerId: 'p1', player: { name: 'Bob' } };
	p.clanMember.findFirst.mockResolvedValue(member);
	p.clanMember.findUnique.mockResolvedValue(member);
	p.clanMember.delete.mockResolvedValue(member);
	p.dinoz.findMany.mockResolvedValue([
		{ id: 10, castleId: 5 },
		{ id: 12, castleId: 5 }
	]);
	// Dinoz 12 is in the castle without being in the order
	p.clanCastle.findMany.mockResolvedValue([{ id: 5, defenseOrder: [10, 11] }]);
});

describe('defenders of a member who goes', () => {
	it.each([
		['leaves', () => leaveClanSelfRequest('p1')],
		['is excluded', () => excludeClanMemberRequest(9, 1, 'officer')],
		['is kicked by an admin', () => deleteClanMember('p1')]
	])('are removed from the castle when the member %s', async (_, exit) => {
		await exit();
		expect(p.clanMember.delete).toHaveBeenCalledTimes(1);
		expect(p.dinoz.findMany.mock.calls[0][0].where).toEqual({ playerId: 'p1', castleId: { not: null } });
		expect(p.clanCastle.update.mock.calls[0][0]).toMatchObject({
			where: { id: 5 },
			data: { defenseOrder: { set: [11] } }
		});
		expect(p.dinoz.updateMany).toHaveBeenCalledWith({ where: { id: { in: [10, 12] } }, data: FREED });
	});

	it('are freed through the castle relation when the clan is deleted, before the castle goes', async () => {
		await deleteClanRequest(1);
		expect(p.dinoz.updateMany).toHaveBeenCalledWith({ where: { castle: { clanId: 1 } }, data: FREED });
		expect(p.dinoz.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
			p.clanCastle.deleteMany.mock.invocationCallOrder[0]
		);
	});
});

describe('war ranking', () => {
	it('reads the visible event, in the order of the closure', async () => {
		vi.mocked(findVisibleWarEvent).mockResolvedValue({ id: 'e1' } as never);
		p.clanWarRanking.findMany.mockResolvedValue([{ reputation: 101.6, clan: { id: 1, castle: null } }]);
		expect(await getRankingWarClansRequest(1)).toEqual([
			{ id: 1, isCastleBuilt: false, clanWarRanking: [{ reputation: 102 }] }
		]);
		expect(p.clanWarRanking.findMany.mock.calls[0][0]).toMatchObject({
			where: { eventId: 'e1' },
			orderBy: [{ reputation: 'desc' }, { totalPWin: 'desc' }, { clanId: 'asc' }]
		});
	});

	it('is empty without visible event', async () => {
		vi.mocked(findVisibleWarEvent).mockResolvedValue(null);
		expect(await getRankingWarClansRequest(1)).toEqual([]);
	});

	it.each([getClanRequestPublic, getClanRequestPrivate])('%o keeps the visible event only', async getClan => {
		vi.mocked(findVisibleWarEvent).mockResolvedValue({ id: 'e1' } as never);
		await getClan(1);
		vi.mocked(findVisibleWarEvent).mockResolvedValue(null);
		await getClan(1);
		const [open, none] = p.clan.findUnique.mock.calls.map((c: any) => c[0].select);
		expect(open.clanWarRanking.where).toEqual({ eventId: { in: ['e1'] } });
		expect(none.clanWarRanking.where).toEqual({ eventId: { in: [] } });
		expect(open.attackingWars).toEqual({ omit: { scoutedPlaces: true } });
	});
});
