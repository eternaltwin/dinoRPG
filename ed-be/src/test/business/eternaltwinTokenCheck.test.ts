import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../context.js', () => ({
	GLOBAL: { config: { eternaltwin: { url: 'http://et/', tokenCheckIntervalMinutes: 30 } } },
	LOGGER: { error: vi.fn(), log: vi.fn(), warn: vi.fn() }
}));
vi.mock('../../dao/eternaltwinTokenDao.js', () => ({
	claimTokenCheck: vi.fn(),
	revokeSessionForRejectedToken: vi.fn()
}));
vi.mock('../../business/serverEventService.js', () => ({ kickPlayerFromWsChannels: vi.fn() }));

import { GLOBAL, LOGGER } from '../../context.js';
import { claimTokenCheck, revokeSessionForRejectedToken } from '../../dao/eternaltwinTokenDao.js';
import { kickPlayerFromWsChannels } from '../../business/serverEventService.js';
import { checkEternaltwinToken, isTokenCheckDue, probeEternaltwinToken } from '../../business/eternaltwinTokenCheck.js';

function jsonResponse(body: unknown, status = 200) {
	return {
		ok: status >= 200 && status < 300,
		status,
		json: async () => body
	} as never;
}

const fetchMock = vi.fn();
const config = GLOBAL.config.eternaltwin as { tokenCheckIntervalMinutes: number };

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

beforeEach(() => {
	vi.clearAllMocks();
	vi.stubGlobal('fetch', fetchMock);
	config.tokenCheckIntervalMinutes = 30;
	vi.mocked(claimTokenCheck).mockResolvedValue('et-token');
	vi.mocked(revokeSessionForRejectedToken).mockResolvedValue(true);
});

describe('isTokenCheckDue', () => {
	const now = new Date('2026-12-04T12:00:00Z');

	it('checks a token that was never checked', () => {
		expect(isTokenCheckDue(null, 30, now)).toBe(true);
	});

	it('waits for the interval between two checks', () => {
		expect(isTokenCheckDue(new Date('2026-12-04T11:31:00Z'), 30, now)).toBe(false);
		expect(isTokenCheckDue(new Date('2026-12-04T11:30:00Z'), 30, now)).toBe(true);
	});

	it('never checks when disabled', () => {
		expect(isTokenCheckDue(null, 0, now)).toBe(false);
	});
});

describe('probeEternaltwinToken', () => {
	it('asks auth/self with the bearer token', async () => {
		fetchMock.mockResolvedValue(jsonResponse({ type: 'AccessToken' }));
		expect(await probeEternaltwinToken('tok')).toBe('valid');

		const [uri, init] = fetchMock.mock.calls[0];
		expect(String(uri)).toBe('http://et/api/v1/auth/self');
		expect(init.headers.Authorization).toBe('Bearer tok');
		expect(init.signal).toBeInstanceOf(AbortSignal);
	});

	it('reports a token rejected with 401 as revoked', async () => {
		fetchMock.mockResolvedValue(jsonResponse({ error: 'Unauthorized' }, 401));
		expect(await probeEternaltwinToken('tok')).toBe('revoked');
	});

	it('reports a token answered as a guest as revoked', async () => {
		fetchMock.mockResolvedValue(jsonResponse({ type: 'Guest' }));
		expect(await probeEternaltwinToken('tok')).toBe('revoked');
	});

	it.each([500, 502, 503, 403, 429])('fails open on HTTP %i', async status => {
		fetchMock.mockResolvedValue(jsonResponse({}, status));
		expect(await probeEternaltwinToken('tok')).toBe('unknown');
		expect(LOGGER.warn).toHaveBeenCalled();
	});

	it('fails open on a network error or a timeout', async () => {
		fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
		expect(await probeEternaltwinToken('tok')).toBe('unknown');
		fetchMock.mockRejectedValueOnce(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
		expect(await probeEternaltwinToken('tok')).toBe('unknown');
		expect(LOGGER.warn).toHaveBeenCalledTimes(2);
	});
});

describe('checkEternaltwinToken', () => {
	it('skips a player without a stored token', async () => {
		await checkEternaltwinToken('p1', null);
		expect(claimTokenCheck).not.toHaveBeenCalled();
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('does not ask Eternaltwin before the interval', async () => {
		await checkEternaltwinToken('p1', { checkedAt: minutesAgo(5) });
		expect(claimTokenCheck).not.toHaveBeenCalled();
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('does nothing when the check is disabled', async () => {
		config.tokenCheckIntervalMinutes = 0;
		await checkEternaltwinToken('p1', { checkedAt: null });
		expect(claimTokenCheck).not.toHaveBeenCalled();
	});

	it('lets a concurrent request that lost the claim go on without asking Eternaltwin', async () => {
		vi.mocked(claimTokenCheck).mockResolvedValue(null);
		await checkEternaltwinToken('p1', { checkedAt: minutesAgo(31) });
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('claims checks older than the interval', async () => {
		fetchMock.mockResolvedValue(jsonResponse({ type: 'AccessToken' }));
		await checkEternaltwinToken('p1', { checkedAt: minutesAgo(31) });
		const [playerId, checkedBefore] = vi.mocked(claimTokenCheck).mock.calls[0];
		expect(playerId).toBe('p1');
		expect(Math.abs(checkedBefore.getTime() - minutesAgo(30).getTime())).toBeLessThan(1000);
	});

	it('keeps the session of a player whose token is valid', async () => {
		fetchMock.mockResolvedValue(jsonResponse({ type: 'AccessToken' }));
		await expect(checkEternaltwinToken('p1', { checkedAt: null })).resolves.toBeUndefined();
		expect(revokeSessionForRejectedToken).not.toHaveBeenCalled();
	});

	it('keeps the session when Eternaltwin is unreachable', async () => {
		fetchMock.mockRejectedValue(new TypeError('fetch failed'));
		await expect(checkEternaltwinToken('p1', { checkedAt: null })).resolves.toBeUndefined();
		expect(revokeSessionForRejectedToken).not.toHaveBeenCalled();
	});

	it('revokes the sessions, closes the sockets and fails the request when the token was revoked', async () => {
		fetchMock.mockResolvedValue(jsonResponse({}, 401));
		await expect(checkEternaltwinToken('p1', { checkedAt: null })).rejects.toThrow('Invalid user token');
		expect(revokeSessionForRejectedToken).toHaveBeenCalledWith('p1', 'et-token');
		expect(kickPlayerFromWsChannels).toHaveBeenCalledWith('p1', ['WsClanForum.']);
	});

	it('leaves the session alone when the player logged in again with a new token meanwhile', async () => {
		fetchMock.mockResolvedValue(jsonResponse({}, 401));
		vi.mocked(revokeSessionForRejectedToken).mockResolvedValue(false);
		await expect(checkEternaltwinToken('p1', { checkedAt: null })).resolves.toBeUndefined();
		expect(kickPlayerFromWsChannels).not.toHaveBeenCalled();
	});
});
