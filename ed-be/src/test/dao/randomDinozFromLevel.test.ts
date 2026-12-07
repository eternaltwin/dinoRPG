import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../prisma.js', () => ({
	prisma: { dinoz: { aggregate: vi.fn(), findFirst: vi.fn(), count: vi.fn() } }
}));
vi.mock('../../context.js', () => ({ GLOBAL: {} }));
vi.mock('../../dao/logDao.js', () => ({ createLog: vi.fn(), createLogForMultipleDinoz: vi.fn() }));
vi.mock('../../utils/tournamentManager.js', () => ({ default: {} }));
vi.mock('../../utils/tournament.cache.js', () => ({ getActiveTeamsCached: vi.fn() }));
vi.mock('../../utils/server/tracing.js', () => ({ withSpan: (_name: string, fn: () => unknown) => fn() }));

import { prisma } from '../../prisma.js';
import { getRandomDinozFromLevel, levelsByWidening } from '../../dao/dinozDao.js';

type FindFirstArgs = { where: { level: number; playerId: unknown; id: Record<string, unknown> }; orderBy: unknown };
const findFirstCalls = () =>
	vi.mocked(prisma.dinoz.findFirst).mock.calls.map(([args]) => args as never as FindFirstArgs);

/** Bounds of the ids of each level, `null` for an empty level. */
function levelBounds(bounds: Record<number, [number, number] | null>) {
	vi.mocked(prisma.dinoz.aggregate).mockImplementation((async ({ where }: { where: { level: number } }) => {
		const b = bounds[where.level] ?? null;
		return { _min: { id: b?.[0] ?? null }, _max: { id: b?.[1] ?? null } };
	}) as never);
}

describe('levelsByWidening', () => {
	it('tries level ± 1 first, then the two levels each widening adds, up to ± 5', () => {
		expect(levelsByWidening(10)).toEqual([
			[9, 10, 11],
			[8, 12],
			[7, 13],
			[6, 14],
			[5, 15]
		]);
	});
});

describe('getRandomDinozFromLevel', () => {
	beforeEach(() => vi.clearAllMocks());

	it('never counts nor skips rows', async () => {
		levelBounds({ 9: [1, 100], 10: [1, 100], 11: [1, 100] });
		vi.mocked(prisma.dinoz.findFirst).mockResolvedValue({ id: 42 } as never);

		await getRandomDinozFromLevel(10, [], 'p1');

		expect(prisma.dinoz.count).not.toHaveBeenCalled();
		for (const args of findFirstCalls()) expect(args).not.toHaveProperty('skip');
	});

	it('takes the first dinoz of another player from a random id of the level, out of the team', async () => {
		levelBounds({ 9: [1, 100], 10: [1, 100], 11: [1, 100] });
		vi.mocked(prisma.dinoz.findFirst).mockResolvedValue({ id: 42, display: 'd', name: 'n', level: 10 } as never);

		const pick = await getRandomDinozFromLevel(10, [7, 8], 'p1');

		expect(pick).toEqual({ id: 42, display: 'd', name: 'n', level: 10 });
		const [args] = findFirstCalls();
		expect([9, 10, 11]).toContain(args.where.level);
		expect(args.where.playerId).toEqual({ not: 'p1' });
		expect(args.where.id.notIn).toEqual([7, 8]);
		expect(args.where.id.gte).toBeGreaterThanOrEqual(1);
		expect(args.where.id.gte).toBeLessThanOrEqual(100);
		expect(args.orderBy).toEqual({ id: 'asc' });
	});

	it('wraps around to the ids below the random one when none fits above it', async () => {
		levelBounds({ 9: [5, 5], 10: [5, 5], 11: [5, 5] });
		vi.mocked(prisma.dinoz.findFirst)
			.mockResolvedValueOnce(null)
			.mockResolvedValueOnce({ id: 3 } as never);

		expect(await getRandomDinozFromLevel(10, [], 'p1')).toEqual({ id: 3 });
		const [above, below] = findFirstCalls();
		expect(above.where.id.gte).toBe(5);
		expect(below.where.id.lt).toBe(5);
		expect(below.where.level).toBe(above.where.level);
	});

	it('skips empty levels without reading dinoz, and widens the level window', async () => {
		levelBounds({ 13: [50, 60] });
		vi.mocked(prisma.dinoz.findFirst).mockResolvedValue({ id: 55 } as never);

		expect(await getRandomDinozFromLevel(10, [], 'p1')).toEqual({ id: 55 });
		expect(findFirstCalls().every(args => args.where.level === 13)).toBe(true);
	});

	it('returns null when no level within ± 5 has a fitting dinoz', async () => {
		levelBounds({ 10: [1, 10], 15: [20, 30] });
		vi.mocked(prisma.dinoz.findFirst).mockResolvedValue(null);

		expect(await getRandomDinozFromLevel(10, [], 'p1')).toBeNull();
		expect(prisma.dinoz.aggregate).toHaveBeenCalledTimes(11);
		// Both halves of the two non empty levels
		expect(prisma.dinoz.findFirst).toHaveBeenCalledTimes(4);
	});
});
