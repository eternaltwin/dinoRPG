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
vi.mock('../../dao/newsDao.js', () => ({ applyNewsLikes: vi.fn(), getNewsLikeChanges: vi.fn(async () => []) }));
vi.mock('../../dao/trackingDao.js', () => ({ getTrackedPlayers: vi.fn() }));

const fetchMock = vi.fn();
/** Totals of the players in the database */
let database: Record<string, Record<string, number>>;

/** The state is kept in the modules: load them again, as a restart does. */
async function start() {
	vi.resetModules();
	const { LOGGER } = await import('../../context.js');
	const dao = await import('../../dao/trackingDao.js');
	vi.mocked(dao.getTrackedPlayers).mockImplementation(async query => {
		const ids = Object.keys(database).sort();
		const found =
			'ids' in query
				? ids.filter(id => query.ids.includes(id))
				: ids.filter(id => query.after === null || id > query.after).slice(0, query.take);
		return found.map(id => ({
			id,
			playerTracking: Object.entries(database[id]).map(([stat, quantity]) => ({ stat, quantity }))
		}));
	});
	const queue = await import('../../utils/server/activityQueue.js');
	const service = await import('../../business/eternaltwinActivityService.js');
	return { LOGGER, queue, ...service };
}

const answer = (status: number) => new Response(status === 204 ? null : '{}', { status });
/** The requests since the previous call, without the catalog. */
function requests() {
	const calls = fetchMock.mock.calls.map(([url, init]) => [
		`${init.method} ${new URL(url).pathname.replace('/api/v1/activity/', '')}`,
		init.body === undefined ? undefined : JSON.parse(init.body)
	]);
	fetchMock.mockClear();
	return calls.filter(([what]) => what !== 'PUT catalog');
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.stubGlobal('fetch', fetchMock);
	fetchMock.mockImplementation(async () => answer(200));
	database = { alice: { lvlup: 10, unknown: 3 }, bob: { moves: 5 } };
});

describe('runActivitySync', () => {
	it('sends the catalog, then everybody silently', async () => {
		const { runActivitySync } = await start();
		await runActivitySync();
		const [url, init] = fetchMock.mock.calls[0];
		expect(String(url)).toBe('http://et/api/v1/activity/catalog');
		expect(init.method).toBe('PUT');
		expect(init.headers.Authorization).toBe(`Basic ${btoa('dinorpg_dev@clients:secret')}`);
		const items = [
			{ user_id: 'alice', stats: { lvlup: 10 } },
			{ user_id: 'bob', stats: { moves: 5 } }
		];
		expect(requests()).toEqual([['POST stats', { silent: true, items }]]);
		await runActivitySync();
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('sends the totals of the players who changed, once their transaction is over', async () => {
		const { queue, runActivitySync } = await start();
		await runActivitySync();
		requests();
		queue.markPlayerStats('alice');
		queue.markPlayerStats('alice', 'perle');
		await runActivitySync();
		expect(requests()).toEqual([]);
		database.alice.lvlup = 11;
		await runActivitySync();
		expect(requests()).toEqual([['POST stats', { items: [{ user_id: 'alice', stats: { perle: 0, lvlup: 11 } }] }]]);
		await runActivitySync();
		expect(requests()).toEqual([]);
	});

	it('splits the large sendings', async () => {
		database = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`p${1000 + i}`, { moves: i }]));
		const { runActivitySync } = await start();
		await runActivitySync();
		expect(requests().map(([, body]) => body.items.length)).toEqual([100, 100, 50]);
	});

	it('keeps everything while Eternaltwin is away, and complains once', async () => {
		const { LOGGER, queue, runActivitySync } = await start();
		await runActivitySync();
		queue.markPlayerStats('bob');
		queue.markPlayerForgotten('carol');
		queue.queueActivityNews({ key: 'a', user_id: 'bob', text: { 'en-US': 'won' } });
		fetchMock.mockRejectedValue(new Error('ECONNREFUSED'));
		await runActivitySync();
		fetchMock.mockImplementation(async () => answer(503));
		await runActivitySync();
		await runActivitySync();
		expect(LOGGER.warn).toHaveBeenCalledTimes(1);
		expect(LOGGER.error).not.toHaveBeenCalled();
		requests();
		fetchMock.mockImplementation(async () => answer(204));
		await runActivitySync();
		await runActivitySync();
		expect(requests().map(([what]) => what)).toEqual(['DELETE users/carol', 'POST news', 'POST stats']);
	});

	it('resumes an interrupted full synchronisation', async () => {
		database = Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`p${1000 + i}`, { moves: i }]));
		const { runActivitySync } = await start();
		fetchMock.mockImplementationOnce(async () => answer(204)).mockImplementationOnce(async () => answer(200));
		fetchMock.mockImplementationOnce(async () => answer(502));
		await runActivitySync();
		requests();
		await runActivitySync();
		expect(requests().map(([, body]) => body.items.length)).toEqual([50]);
	});

	it('sends nothing to an Eternaltwin that does not know the activity', async () => {
		const { LOGGER, queue, runActivitySync } = await start();
		fetchMock.mockImplementation(async () => answer(404));
		vi.useFakeTimers();
		queue.queueActivityNews({ key: 'old', text: { 'en-US': 'won' } });
		await runActivitySync();
		await runActivitySync();
		expect(requests()).toEqual([]);
		expect(LOGGER.warn).toHaveBeenCalledTimes(1);

		// Updated the day after: the old news is not told.
		vi.advanceTimersByTime(24 * 60 * 60 * 1000);
		queue.queueActivityNews({ key: 'new', text: { 'en-US': 'won' } });
		fetchMock.mockImplementation(async () => answer(200));
		await runActivitySync();
		vi.useRealTimers();
		expect(requests().map(([what, body]) => body.key ?? what)).toEqual(['POST stats', 'new']);
	});

	it('drops what is refused', async () => {
		const { queue, runActivitySync } = await start();
		await runActivitySync();
		requests();
		queue.queueActivityNews({ key: 'a', text: { 'en-US': 'won' } });
		fetchMock.mockImplementation(async () => answer(422));
		await runActivitySync();
		await runActivitySync();
		expect(requests().map(([what]) => what)).toEqual(['POST news']);
	});

	it('withdraws a news, even while it is being sent', async () => {
		const { queue, runActivitySync } = await start();
		await runActivitySync();
		requests();
		queue.queueActivityNews({ key: 'waiting', text: { 'en-US': 'new' } });
		queue.queueActivityNewsWithdrawal('waiting');
		queue.queueActivityNews({ key: 'sending', text: { 'en-US': 'new' } });
		fetchMock.mockImplementationOnce(async () => {
			queue.queueActivityNewsWithdrawal('sending');
			return answer(201);
		});
		await runActivitySync();
		await runActivitySync();
		expect(requests().map(([what, body]) => body?.key ?? what)).toEqual([
			'sending',
			'DELETE news/waiting',
			'DELETE news/sending'
		]);
	});

	it('withdraws a news later when Eternaltwin is away', async () => {
		const { queue, runActivitySync } = await start();
		await runActivitySync();
		queue.queueActivityNewsWithdrawal('a');
		fetchMock.mockImplementation(async () => answer(503));
		await runActivitySync();
		requests();
		fetchMock.mockImplementation(async () => answer(204));
		await runActivitySync();
		expect(requests().map(([what]) => what)).toEqual(['DELETE news/a']);
	});

	it('sends everybody again each night', async () => {
		const { requestFullActivitySync, runActivitySync } = await start();
		await runActivitySync();
		requests();
		requestFullActivitySync();
		await runActivitySync();
		expect(requests().map(([what, body]) => [what, body.silent])).toEqual([['POST stats', true]]);
	});
});
