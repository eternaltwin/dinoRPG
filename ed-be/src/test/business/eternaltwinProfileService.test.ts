import { describe, it, expect, vi, beforeEach } from 'vitest';
import { makeRequest } from '../helpers/req.js';

vi.mock('../../context.js', () => ({
	GLOBAL: { config: { eternaltwin: { url: 'http://et/', publicUrl: 'https://et.example/' } } },
	LOGGER: { error: vi.fn(), log: vi.fn() }
}));
vi.mock('../../dao/playerDao.js', () => ({ auth: vi.fn() }));

import { auth } from '../../dao/playerDao.js';
import { getEternaltwinProfile } from '../../business/eternaltwinProfileService.js';

const ALICE = '28dbb0bf-0fdc-40fe-ae5a-dde193f9fea8';
const AVATAR = `https://et.example/avatars/${ALICE}`;

const activity = (title: Record<string, string> | null) => ({ is_visible: true, title, points: 0, games: [] });
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const fetchMock = vi.fn();
const profile = () => getEternaltwinProfile(makeRequest({ params: { userId: ALICE } } as never));

beforeEach(() => {
	vi.resetAllMocks();
	vi.stubGlobal('fetch', fetchMock);
	vi.mocked(auth).mockResolvedValue({ id: 'p1' } as never);
});

describe('getEternaltwinProfile', () => {
	it('gives the avatar, at the address the browsers reach, and the title in every language', async () => {
		const title = { 'fr-FR': 'Éleveur', 'en-US': 'Breeder' };
		fetchMock.mockResolvedValue(answer(activity(title)));
		expect(await profile()).toEqual({ avatarUrl: AVATAR, title });
		expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([`http://et/api/v1/activity/users/${ALICE}`]);
	});

	it('has no title when the member wears none', async () => {
		fetchMock.mockResolvedValue(answer(activity(null)));
		expect(await profile()).toEqual({ avatarUrl: AVATAR, title: null });
	});

	it('still gives the avatar when Eternaltwin does not give the title', async () => {
		fetchMock.mockResolvedValue(answer({ error: 'user not found' }, 404));
		expect(await profile()).toEqual({ avatarUrl: AVATAR, title: null });
		fetchMock.mockRejectedValue(new TypeError('fetch failed'));
		expect(await profile()).toEqual({ avatarUrl: AVATAR, title: null });
	});

	it('is for the players only', async () => {
		vi.mocked(auth).mockRejectedValue(new Error('unauthorized'));
		await expect(profile()).rejects.toThrow('unauthorized');
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
