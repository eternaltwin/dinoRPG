import { describe, it, expect, vi, beforeEach } from 'vitest';
import { makeRequest } from '../helpers/req.js';

vi.mock('../../context.js', () => ({
	GLOBAL: { config: { eternaltwin: { url: 'http://et/', app: 'dinorpg', scope: '' } } },
	LOGGER: { error: vi.fn(), log: vi.fn() }
}));
vi.mock('../../dao/playerDao.js', () => ({ auth: vi.fn(), getExistingPlayerIds: vi.fn() }));
vi.mock('../../dao/eternaltwinTokenDao.js', () => ({ getToken: vi.fn(), deleteToken: vi.fn() }));

import { GLOBAL } from '../../context.js';
import { deleteToken, getToken } from '../../dao/eternaltwinTokenDao.js';
import { auth, getExistingPlayerIds } from '../../dao/playerDao.js';
import {
	createMessage,
	createThread,
	getFriends,
	getSummary,
	getThread,
	getThreads,
	searchUsers,
	updateFriend
} from '../../business/eternaltwinSocialService.js';

const ALICE = '28dbb0bf-0fdc-40fe-ae5a-dde193f9fea8';
const ZOE = '8a1c5f0e-2d6b-4b7a-a1f3-6c2e9d0b4e57';
const THREAD = '865fe790-c3f7-4c34-b3ef-84a12030ca23';
const ALL_SCOPES = 'forum:write friends:write messages:write';

const user = (id: string, name: string) => ({ type: 'User', id, display_name: { current: { value: name } } });
const thread = (unread = 0) => ({
	id: THREAD,
	title: 'Sunday',
	created_at: '2026-12-17T12:00:00.000Z',
	last_message_at: '2026-12-17T12:05:00.000Z',
	message_count: 2,
	participants: [
		{ user: user(ALICE, 'Alice'), is_founder: true, is_removed: false },
		{ user: user(ZOE, 'Zoe'), is_founder: false, is_removed: true }
	],
	self: { is_founder: true, is_removed: false, is_archived: false, is_pinned: false, unread_count: unread }
});
const message = (number: number) => ({
	id: 'd38ce67f-42cf-423c-84c7-2d826df040f' + number,
	number,
	author: number === 1 ? user(ALICE, 'Alice') : null,
	created_at: '2026-12-17T12:00:00.000Z',
	html: 'Hello',
	is_pinned: false,
	is_collapsed: false
});
const flags = 'admin animation announcement bad big code collapse emphasis list mod quote rp sidenote spoiler strong';
const grammar = {
	...Object.fromEntries(`${flags} strikethrough underline user`.split(' ').map(flag => [flag, false])),
	depth: 4,
	icons: [],
	links: ['https']
};

const fetchMock = vi.fn();
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const call = (n = 0) => {
	const [url, init] = fetchMock.mock.calls[n];
	return { url: String(url), method: init.method ?? 'GET', body: init.body && JSON.parse(init.body), init };
};
const request = (values: Record<string, unknown>) => makeRequest(values as never);

beforeEach(() => {
	vi.resetAllMocks();
	vi.stubGlobal('fetch', fetchMock);
	(GLOBAL.config.eternaltwin as { scope: string }).scope = ALL_SCOPES;
	vi.mocked(auth).mockResolvedValue({ id: 'p1' } as never);
	vi.mocked(getToken).mockResolvedValue({ accessToken: 'tok', scope: ALL_SCOPES } as never);
	vi.mocked(getExistingPlayerIds).mockResolvedValue(new Set([ZOE]));
});

describe('authorization', () => {
	it('asks to authorize again a player whose token was obtained for less', async () => {
		vi.mocked(getToken).mockResolvedValue({ accessToken: 'tok', scope: 'forum:write' } as never);
		await expect(getFriends(request({}))).rejects.toThrow('eternaltwinReauthorize');
		vi.mocked(getToken).mockResolvedValue(null);
		await expect(getFriends(request({}))).rejects.toThrow('eternaltwinReauthorize');
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('does not send the player to an authorization that would change nothing', async () => {
		(GLOBAL.config.eternaltwin as { scope: string }).scope = 'forum:write friends:list';
		await expect(getThreads(request({}))).rejects.toThrow('eternaltwinSocial:disabled');
		await expect(updateFriend(request({}))).rejects.toThrow('eternaltwinSocial:disabled');
	});

	it('keeps a working token that misses a scope, and drops a refused one', async () => {
		fetchMock.mockResolvedValueOnce(answer({ error: 'missing scope friends:list' }, 403));
		await expect(getFriends(request({}))).rejects.toThrow('eternaltwinReauthorize');
		expect(deleteToken).not.toHaveBeenCalled();

		fetchMock.mockResolvedValueOnce(answer({ error: 'invalid access token' }, 401));
		await expect(getFriends(request({}))).rejects.toThrow('eternaltwinReauthorize');
		expect(deleteToken).toHaveBeenCalledWith('p1');
	});
});

describe('friends', () => {
	it('keeps the order of Eternaltwin: those who play the game first', async () => {
		fetchMock.mockResolvedValue(
			answer({
				items: [user(ZOE, 'Zoe'), user(ALICE, 'Alice')].map(friend => ({
					user: friend,
					created_at: '2026-12-15T12:00:00.000Z',
					uses_app: friend.id === ZOE
				}))
			})
		);
		const { items } = await getFriends(request({}));
		expect(items.map(({ user, usesApp }) => [user.displayName.current.value, usesApp])).toEqual([
			['Zoe', true],
			['Alice', false]
		]);
		expect(call().url).toBe('http://et/api/v1/friends/list');
		expect(call().init.headers.Authorization).toBe('Bearer tok');
	});

	it('sends a request', async () => {
		fetchMock.mockResolvedValue(answer({ status: 'RequestSent' }));
		const req = request({ params: { userId: ZOE }, body: { action: 'Request' } });
		expect(await updateFriend(req)).toEqual({ status: 'RequestSent' });
		expect(call()).toMatchObject({
			url: `http://et/api/v1/friends/users/${ZOE}`,
			method: 'POST',
			body: { action: 'Request' }
		});
	});

	it.each([
		[409, 'user does not accept friend requests', 'friendRefused'],
		[409, 'too many pending requests', 'tooManyRequests'],
		[404, 'user not found', 'notFound'],
		[403, 'action not allowed for an application', 'forbidden'],
		[500, 'internal error', 'unavailable']
	])('explains a %i "%s"', async (status, error, code) => {
		fetchMock.mockResolvedValue(answer({ error }, status));
		const req = request({ params: { userId: ZOE }, body: { action: 'Request' } });
		await expect(updateFriend(req)).rejects.toThrow(`eternaltwinSocial:${code}`);
	});

	it('says Eternaltwin is unavailable when it does not answer', async () => {
		fetchMock.mockRejectedValue(new TypeError('fetch failed'));
		await expect(getFriends(request({}))).rejects.toThrow('eternaltwinSocial:unavailable');
	});
});

describe('messages', () => {
	it('lists the threads', async () => {
		fetchMock.mockResolvedValue(answer({ offset: 20, limit: 20, count: 21, items: [thread(1)] }));
		const listing = await getThreads(request({ query: { offset: '20' } }));
		expect(call().url).toBe('http://et/api/v1/messages/threads?offset=20&limit=20');
		expect(listing.items[0]).toMatchObject({
			id: THREAD,
			lastMessageAt: new Date('2026-12-17T12:05:00.000Z'),
			self: { unreadCount: 1 }
		});
	});

	it('marks as read up to the last message shown', async () => {
		const page = { thread: thread(2), pinned: null, messages: [message(1), message(2)], can_write: true, grammar };
		fetchMock.mockResolvedValueOnce(answer(page)).mockResolvedValueOnce(answer(thread(0)));
		const { page: read, players } = await getThread(request({ params: { threadId: THREAD }, query: {} }));
		expect(read.messages.map(m => [m.number, m.author?.id])).toEqual([
			[1, ALICE],
			[2, undefined]
		]);
		expect(read.thread.self.unreadCount).toBe(0);
		expect(getExistingPlayerIds).toHaveBeenCalledWith([ALICE, ZOE]);
		expect(players).toEqual([ZOE]);
		expect(call(1)).toMatchObject({ method: 'PATCH', body: { read_count: 2 } });
	});

	it('still shows the thread when it cannot be marked as read', async () => {
		const page = { thread: thread(1), pinned: null, messages: [message(1)], can_write: true, grammar };
		fetchMock.mockResolvedValueOnce(answer(page)).mockResolvedValueOnce(answer({ error: 'internal error' }, 500));
		expect((await getThread(request({ params: { threadId: THREAD }, query: {} }))).page.messages).toHaveLength(1);
	});

	it('does not mark anything when older messages are read', async () => {
		const page = { thread: thread(1), pinned: null, messages: [message(1)], can_write: true, grammar };
		fetchMock.mockResolvedValue(answer(page));
		await getThread(request({ params: { threadId: THREAD }, query: { before: '2' } }));
		expect(call().url).toContain('?before=2&limit=20');
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('writes, and says who was left out', async () => {
		fetchMock.mockResolvedValueOnce(answer({ thread: thread(), refused: [user(ZOE, 'Zoe')] }));
		const created = { title: 'Sunday', body: '**Hi**', recipients: [ALICE, ZOE] };
		expect((await createThread(request({ body: created }))).refused.map(left => left.id)).toEqual([ZOE]);
		expect(call()).toMatchObject({ method: 'POST', body: created });

		fetchMock.mockResolvedValueOnce(answer({ error: 'too many messages in a row' }, 429));
		await expect(createMessage(request({ params: { threadId: THREAD }, body: { body: 'Hi' } }))).rejects.toThrow(
			'eternaltwinSocial:tooFast'
		);
	});
});

describe('top bar', () => {
	it('counts what awaits the player', async () => {
		fetchMock.mockResolvedValue(
			answer({
				user: { ...user(ALICE, 'Alice'), url: 'https://eternaltwin.org/users/x' },
				notifications: null,
				messages: { unread_thread_count: 3, url: 'https://eternaltwin.org/messages' },
				friends: { received_request_count: 1, url: 'https://eternaltwin.org/friends' }
			})
		);
		expect(await getSummary(request({}))).toMatchObject({
			messages: { unreadThreadCount: 3 },
			friends: { receivedRequestCount: 1 }
		});
	});

	it('has no badge without a token, the scopes or Eternaltwin', async () => {
		vi.mocked(getToken).mockResolvedValueOnce(null);
		expect(await getSummary(request({}))).toBeNull();
		vi.mocked(getToken).mockResolvedValueOnce({ accessToken: 'tok', scope: 'forum:write' } as never);
		expect(await getSummary(request({}))).toBeNull();
		expect(fetchMock).not.toHaveBeenCalled();
		fetchMock.mockRejectedValue(new TypeError('fetch failed'));
		expect(await getSummary(request({}))).toBeNull();
	});

	it('searches the members of Eternaltwin without the token of the player', async () => {
		const zoe = { id: ZOE, name: 'Zoe', url: 'https://eternaltwin.org/users/x' };
		fetchMock.mockResolvedValue(answer([zoe]));
		expect(await searchUsers(request({ query: { q: 'zo&e' } }))).toEqual([zoe]);
		expect(call().url).toBe('http://et/api/v1/topbar/users?q=zo%26e');
		expect(call().init.headers.Authorization).toBeUndefined();
	});
});
