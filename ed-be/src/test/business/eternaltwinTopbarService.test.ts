import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../context.js', () => ({
	GLOBAL: { config: { eternaltwin: { url: 'http://et/', app: 'dinorpg' } } },
	LOGGER: { error: vi.fn(), log: vi.fn() }
}));

import { getGames } from '../../business/eternaltwinTopbarService.js';

const game = (key: string, url = `https://${key}.eternaltwin.org/`) => ({
	key,
	name: key,
	description: null,
	url,
	favicon: `https://${key}.eternaltwin.org/favicon.ico`
});
const fetchMock = vi.fn();
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.resetAllMocks();
	vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
	vi.useRealTimers();
});

describe('getGames', () => {
	it('leaves out DinoRPG and the addresses that are not of the web', async () => {
		fetchMock.mockResolvedValue(answer([game('brute'), game('dinorpg'), game('bad', 'javascript:alert(1)')]));
		expect(await getGames('fr')).toEqual([game('brute')]);
	});

	it('asks once for several pages, then again after 5 minutes', async () => {
		fetchMock.mockImplementation(async () => answer([game('brute')]));
		await Promise.all([getGames('en'), getGames('en')]);
		expect(fetchMock).toHaveBeenCalledTimes(1);
		vi.advanceTimersByTime(5 * 60_000);
		await getGames('en');
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('keeps the last list when Eternaltwin fails, and tries again a minute later', async () => {
		fetchMock.mockResolvedValueOnce(answer([game('brute')]));
		await getGames('de');
		vi.advanceTimersByTime(5 * 60_000);
		fetchMock.mockResolvedValueOnce(answer({ error: 'internal error' }, 500));
		expect(await getGames('de')).toEqual([game('brute')]);
		await getGames('de');
		expect(fetchMock).toHaveBeenCalledTimes(2);
		vi.advanceTimersByTime(60_000);
		fetchMock.mockResolvedValueOnce(answer([game('emush')]));
		expect(await getGames('de')).toEqual([game('emush')]);
	});

	it('is empty when Eternaltwin never answered', async () => {
		fetchMock.mockRejectedValue(new TypeError('fetch failed'));
		expect(await getGames('es')).toEqual([]);
	});
});
