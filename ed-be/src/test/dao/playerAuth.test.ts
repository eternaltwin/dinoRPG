import { describe, it, expect, vi, beforeEach } from 'vitest';
import { VERSION } from '@drpg/core/version';

vi.mock('../../prisma.js', () => ({
	prisma: { playerSession: { findUnique: vi.fn() }, player: { update: vi.fn() } }
}));
vi.mock('../../business/eternaltwinTokenCheck.js', () => ({ checkEternaltwinToken: vi.fn() }));

import { prisma } from '../../prisma.js';
import { checkEternaltwinToken } from '../../business/eternaltwinTokenCheck.js';
import { auth, authSession, noStrictAuth } from '../../dao/playerDao.js';
import { hashSessionSecret } from '../../utils/server/session.js';
import { makeRequest } from '../helpers/req.js';

const playerId = '7d2c1a3e-0b1f-4c35-9a3e-2b8e0f6a1c11';
const checkedAt = new Date('2026-12-04T10:00:00Z');

function storeSession(player: object = {}, expiresAt = new Date(Date.now() + 60_000)) {
	vi.mocked(prisma.playerSession.findUnique).mockResolvedValue({
		id: 's1',
		expiresAt,
		player: {
			id: playerId,
			banCase: null,
			tosAccepted: true,
			lastLogin: new Date(),
			lastVersionSeen: VERSION,
			eternaltwinToken: { checkedAt },
			...player
		}
	} as never);
}

const request = (cookie?: string) => makeRequest({ headers: { cookie } });
const loggedIn = () => request(`other=1; drpg-session=${playerId}.secret`);

beforeEach(() => {
	vi.resetAllMocks();
	storeSession();
});

describe('auth', () => {
	it('looks the session up by the hash of its secret, never by the secret', async () => {
		const user = await auth(loggedIn());
		expect(vi.mocked(prisma.playerSession.findUnique).mock.calls[0][0].where).toEqual({
			playerId,
			secretHash: hashSessionSecret('secret')
		});
		expect(user).toMatchObject({ id: playerId, sessionId: 's1' });
	});

	it('refuses a request without a session cookie', async () => {
		await expect(auth(request())).rejects.toThrow('You are not logged in');
		await expect(auth(request('other=1'))).rejects.toThrow('You are not logged in');
	});

	it('ignores the former Authorization header', async () => {
		const authorization = `Basic ${btoa(`${playerId}:secret`)}`;
		await expect(auth(makeRequest({ headers: { authorization } }))).rejects.toThrow('You are not logged in');
	});

	it('refuses a closed, expired or malformed session', async () => {
		vi.mocked(prisma.playerSession.findUnique).mockResolvedValueOnce(null);
		await expect(auth(loggedIn())).rejects.toThrow('Invalid user token');
		storeSession({}, new Date(Date.now() - 1));
		await expect(auth(loggedIn())).rejects.toThrow('Invalid user token');
		await expect(auth(request('drpg-session=nope.secret'))).rejects.toThrow('Invalid user token');
		expect(checkEternaltwinToken).not.toHaveBeenCalled();
	});

	it('refuses banned players and unaccepted terms unless bypassed', async () => {
		storeSession({ banCase: {} });
		await expect(auth(loggedIn())).rejects.toThrow('banned');
		await expect(auth(loggedIn(), true)).resolves.toBeDefined();
		storeSession({ tosAccepted: false });
		await expect(auth(loggedIn())).rejects.toThrow('Terms of service');
		await expect(auth(loggedIn(), false, true)).resolves.toBeDefined();
	});

	it('hands the stored Eternaltwin token to its check and does not return it', async () => {
		const user = await auth(loggedIn());
		expect(checkEternaltwinToken).toHaveBeenCalledWith(playerId, { checkedAt });
		expect(user).not.toHaveProperty('eternaltwinToken');
		storeSession({ eternaltwinToken: null });
		await auth(loggedIn());
		expect(checkEternaltwinToken).toHaveBeenLastCalledWith(playerId, null);
	});

	it('fails the request when the check revokes the session', async () => {
		vi.mocked(checkEternaltwinToken).mockRejectedValue(new Error('Invalid user token'));
		await expect(auth(loggedIn())).rejects.toThrow('Invalid user token');
	});
});

describe('authSession', () => {
	it('checks the session that opened the socket', async () => {
		await authSession(playerId, 's1');
		expect(vi.mocked(prisma.playerSession.findUnique).mock.calls[0][0].where).toEqual({ id: 's1', playerId });
	});
});

describe('noStrictAuth', () => {
	it('accepts a visitor, but not an invalid session', async () => {
		await expect(noStrictAuth(request())).resolves.toBeUndefined();
		await expect(noStrictAuth(loggedIn())).resolves.toMatchObject({ id: playerId });
		vi.mocked(prisma.playerSession.findUnique).mockResolvedValue(null);
		await expect(noStrictAuth(loggedIn())).rejects.toThrow('Invalid user token');
	});
});
