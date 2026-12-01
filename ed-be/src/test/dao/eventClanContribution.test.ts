import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../prisma.js', () => ({
	prisma: {
		$executeRaw: vi.fn(),
		$queryRaw: vi.fn(),
		clanMember: { findMany: vi.fn() }
	}
}));
vi.mock('../../context.js', () => ({ GLOBAL: { config: {} }, LOGGER: { log: vi.fn(), error: vi.fn() } }));

import { GameEvent } from '@drpg/core/models/event/Events';
import { prisma } from '../../prisma.js';
import { increaseClanEventContribution } from '../../dao/eventsDao.js';
import { getClanMembersListRequest, getEventRankingClansRequest } from '../../dao/clansDao.js';

const p = prisma as never as {
	$executeRaw: ReturnType<typeof vi.fn>;
	$queryRaw: ReturnType<typeof vi.fn>;
	clanMember: { findMany: ReturnType<typeof vi.fn> };
};

/** SQL text of a tagged-template raw call, with its interpolated values. */
function rawCall(fn: ReturnType<typeof vi.fn>) {
	const [strings, ...values] = fn.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
	return { sql: strings.join('?').replace(/\s+/g, ' '), values };
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.useRealTimers();
});

describe('increaseClanEventContribution', () => {
	it('upserts the points on the clan the player belongs to, membership read in the same statement', async () => {
		p.$executeRaw.mockResolvedValue(1);
		expect(await increaseClanEventContribution('p1', GameEvent.CHRISTMAS, 2026, 2)).toBe(1);
		const { sql, values } = rawCall(p.$executeRaw);
		expect(sql).toContain('INSERT INTO "EventClanContribution"');
		expect(sql).toContain('FROM "ClanMember" cm WHERE cm."playerId" = ?::uuid');
		expect(sql).toContain('ON CONFLICT (event, season, "clanId", "playerId")');
		expect(sql).toContain('points = "EventClanContribution".points + EXCLUDED.points');
		expect(values).toEqual([GameEvent.CHRISTMAS, 2026, 2, 'p1']);
	});

	it('writes nothing for a clanless player', async () => {
		// The INSERT ... SELECT finds no ClanMember row, so no row is written
		p.$executeRaw.mockResolvedValue(0);
		expect(await increaseClanEventContribution('loner', GameEvent.CHRISTMAS, 2026, 1)).toBe(0);
	});

	it('skips the query when there is nothing to credit', async () => {
		expect(await increaseClanEventContribution('p1', GameEvent.CHRISTMAS, 2026, 0)).toBe(0);
		expect(p.$executeRaw).not.toHaveBeenCalled();
	});
});

describe('getEventRankingClansRequest', () => {
	it('sums the points scored for each clan, not the members personal totals', async () => {
		p.$queryRaw.mockResolvedValue([
			{ id: 1, name: 'A', treasureValue: 10, langs: ['fr'], totalScore: 42n },
			{ id: 2, name: 'B', treasureValue: 0, langs: ['en'], totalScore: 7n }
		]);
		expect(await getEventRankingClansRequest(2, GameEvent.CHRISTMAS, 2026)).toEqual([
			{ id: 1, name: 'A', treasureValue: 10, langs: ['fr'], totalScore: 42 },
			{ id: 2, name: 'B', treasureValue: 0, langs: ['en'], totalScore: 7 }
		]);
		const { sql, values } = rawCall(p.$queryRaw);
		expect(sql).toContain('SUM(ecc.points) as "totalScore"');
		expect(sql).toContain('INNER JOIN "EventClanContribution" ecc ON c.id = ecc."clanId"');
		expect(sql).not.toContain('"Events"');
		expect(sql).not.toContain('"ClanMember"');
		expect(values).toEqual([GameEvent.CHRISTMAS, 2026, 20]);
	});
});

describe('getClanMembersListRequest', () => {
	it('selects the points each member gave to this clan in the current season', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date(2026, 11, 10, 12));
		p.clanMember.findMany.mockResolvedValue([]);
		await getClanMembersListRequest(5);
		const args = p.clanMember.findMany.mock.calls[0][0] as {
			select: { player: { select: Record<string, unknown> } };
		};
		expect(args.select.player.select.Events).toBeUndefined();
		expect(args.select.player.select.eventClanContributions).toEqual({
			select: { points: true },
			where: { clanId: 5, event: GameEvent.CHRISTMAS, season: 2026 }
		});
	});
});
