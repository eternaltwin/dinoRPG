import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../context.js', () => ({
	GLOBAL: {
		config: {
			selfUrl: new URL('https://dinorpg.test/'),
			eternaltwin: { url: 'http://et/', clientRef: 'dinorpg_dev@clients', secret: 'secret' }
		}
	},
	LOGGER: { error: vi.fn(), log: vi.fn(), warn: vi.fn() }
}));
vi.mock('../../dao/trackingDao.js', () => ({ getTrackedPlayers: vi.fn(async () => []) }));
vi.mock('../../dao/newsDao.js', () => ({ applyNewsLikes: vi.fn(), getNewsLikeChanges: vi.fn() }));

const createdAt = new Date('2026-12-29T12:00:00.000Z');
const change = (id: number, liked: string[] = [], unliked: string[] = []) => ({
	id,
	likedBy: liked.map(playerId => ({ playerId, createdAt })),
	unlikedBy: unliked.map(playerId => ({ playerId }))
});

type LikesBody = { items: { key: string; liked: { user_id: string }[]; unliked: string[] }[] };
let calls: LikesBody[];
let likesStatus: number;
/** Who likes each news on Eternaltwin */
let nexus: Record<string, string[]>;

/** The state is kept in the module: load it again, as a restart does. */
async function start() {
	vi.resetModules();
	const dao = await import('../../dao/newsDao.js');
	const service = await import('../../business/eternaltwinActivityService.js');
	const { LOGGER } = await import('../../context.js');
	vi.mocked(dao.applyNewsLikes).mockReset();
	return { dao, LOGGER, ...service };
}

beforeEach(() => {
	vi.clearAllMocks();
	calls = [];
	likesStatus = 200;
	nexus = {};
	vi.stubGlobal('fetch', async (url: URL, init: { body: string }) => {
		if (!url.pathname.endsWith('/likes')) return new Response(null, { status: 204 });
		if (likesStatus !== 200) return new Response('{}', { status: likesStatus });
		const body: LikesBody = JSON.parse(init.body);
		calls.push(body);
		const items = body.items.map(({ key }) =>
			key in nexus ? { key, status: 'Ok', user_ids: nexus[key] } : { key, status: 'UnknownNews', user_ids: [] }
		);
		return Response.json({ items });
	});
});

describe('likes shared with Eternaltwin', () => {
	it('sends the changes and takes the likes of both sides', async () => {
		nexus = { 'news-2': ['alice', 'bob'] };
		const { dao, runActivitySync } = await start();
		vi.mocked(dao.getNewsLikeChanges).mockResolvedValue([change(2, ['alice'], ['carol'])]);
		await runActivitySync();
		expect(dao.getNewsLikeChanges).toHaveBeenLastCalledWith(undefined);
		expect(calls).toEqual([
			{
				items: [{ key: 'news-2', liked: [{ user_id: 'alice', at: createdAt.toISOString() }], unliked: ['carol'] }]
			}
		]);
		expect(dao.applyNewsLikes).toHaveBeenCalledWith(2, ['carol'], ['alice', 'bob']);
		await runActivitySync();
		expect(dao.getNewsLikeChanges).toHaveBeenLastCalledWith(10);
	});

	it('keeps the likes that Eternaltwin ignores, and does not send them each minute', async () => {
		nexus = { 'news-2': [] };
		const { dao, requestFullActivitySync, runActivitySync } = await start();
		vi.mocked(dao.getNewsLikeChanges).mockResolvedValue([change(2, ['stranger']), change(1, ['alice'])]);
		await runActivitySync();
		expect(dao.applyNewsLikes).toHaveBeenCalledTimes(1);
		await runActivitySync();
		expect(calls[1]).toEqual({ items: [{ key: 'news-2', liked: [], unliked: [] }] });
		// They may have signed in again since.
		requestFullActivitySync();
		await runActivitySync();
		expect(calls[2]).toEqual(calls[0]);
	});

	it('stays within the limits of a call', async () => {
		nexus = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`news-${i}`, []]));
		const { dao, runActivitySync } = await start();
		const players = Array.from({ length: 700 }, (_, i) => `p${i}`);
		vi.mocked(dao.getNewsLikeChanges).mockResolvedValue([
			change(0, players, ['x']),
			...Array.from({ length: 59 }, (_, i) => change(i + 1))
		]);
		await runActivitySync();
		for (const { items } of calls) {
			expect(items.length).toBeLessThanOrEqual(50);
			expect(new Set(items.map(({ key }) => key)).size).toBe(items.length);
			expect(items.reduce((sum, item) => sum + item.liked.length + item.unliked.length, 0)).toBeLessThanOrEqual(500);
		}
		const sent = calls.flatMap(({ items }) => items);
		expect(sent.flatMap(({ liked }) => liked.map(({ user_id }) => user_id))).toEqual(players);
		expect(sent.flatMap(({ unliked }) => unliked)).toEqual(['x']);
		expect(new Set(sent.map(({ key }) => key)).size).toBe(60);
	});

	it('complains once about an Eternaltwin too old for it', async () => {
		likesStatus = 404;
		const { dao, LOGGER, runActivitySync } = await start();
		vi.mocked(dao.getNewsLikeChanges).mockResolvedValue([change(2, ['alice'])]);
		await runActivitySync();
		await runActivitySync();
		expect(LOGGER.warn).toHaveBeenCalledTimes(1);
		expect(dao.applyNewsLikes).not.toHaveBeenCalled();
	});

	it('tries again when Eternaltwin is away', async () => {
		likesStatus = 503;
		const { dao, runActivitySync } = await start();
		vi.mocked(dao.getNewsLikeChanges).mockResolvedValue([change(2, ['alice'])]);
		await runActivitySync();
		likesStatus = 200;
		nexus = { 'news-2': ['alice'] };
		await runActivitySync();
		expect(dao.getNewsLikeChanges).toHaveBeenLastCalledWith(undefined);
		expect(dao.applyNewsLikes).toHaveBeenCalledWith(2, [], ['alice']);
	});
});
