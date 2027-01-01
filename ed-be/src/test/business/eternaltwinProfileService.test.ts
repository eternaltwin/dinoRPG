import { describe, it, expect, vi, beforeEach } from 'vitest';
import { makeRequest } from '../helpers/req.js';

vi.mock('../../context.js', () => ({
	GLOBAL: { config: { eternaltwin: { url: 'http://et/' } } },
	LOGGER: { error: vi.fn(), log: vi.fn() }
}));
vi.mock('../../dao/playerDao.js', () => ({ auth: vi.fn() }));

import { auth } from '../../dao/playerDao.js';
import { getEternaltwinProfile } from '../../business/eternaltwinProfileService.js';

const ALICE = '28dbb0bf-0fdc-40fe-ae5a-dde193f9fea8';
const AVATAR = `https://eternaltwin.org/avatars/${ALICE}`;
const LINKS = [
	'dinoparc_com',
	'en_dinoparc_com',
	'hammerfest_es',
	'hammerfest_fr',
	'hfest_net',
	'sp_dinoparc_com',
	'twinoid'
];

const user = (values = {}) => ({
	type: 'User',
	id: ALICE,
	created_at: '2026-12-17T12:00:00.000Z',
	deleted_at: null,
	display_name: { current: { value: 'Alice' } },
	is_administrator: false,
	links: Object.fromEntries(LINKS.map(link => [link, { current: null, old: [] }])),
	avatar_url: AVATAR,
	...values
});
const activity = (title: Record<string, string> | null) => ({ is_visible: true, title, points: 0, games: [] });
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const fetchMock = vi.fn();
/** What Eternaltwin answers about the member, and about their games. */
const eternaltwin = (member: () => Response, games: () => Response) =>
	fetchMock.mockImplementation(async (url: URL) => (url.pathname.includes('/activity/') ? games() : member()));
const profile = () => getEternaltwinProfile(makeRequest({ params: { userId: ALICE } } as never));

beforeEach(() => {
	vi.resetAllMocks();
	vi.stubGlobal('fetch', fetchMock);
	vi.mocked(auth).mockResolvedValue({ id: 'p1' } as never);
});

describe('getEternaltwinProfile', () => {
	it('gives the avatar and the title in every language', async () => {
		const title = { 'fr-FR': 'Éleveur', 'en-US': 'Breeder' };
		eternaltwin(
			() => answer(user()),
			() => answer(activity(title))
		);
		expect(await profile()).toEqual({ avatarUrl: AVATAR, title });
		expect(fetchMock.mock.calls.map(([url]) => String(url)).sort()).toEqual([
			`http://et/api/v1/activity/users/${ALICE}`,
			`http://et/api/v1/users/${ALICE}`
		]);
	});

	it('has no title when the member wears none, nor avatar from an older Eternaltwin', async () => {
		eternaltwin(
			() => answer(user({ avatar_url: undefined })),
			() => answer(activity(null))
		);
		expect(await profile()).toEqual({ avatarUrl: null, title: null });
	});

	it('leaves out an address that is not of the web', async () => {
		eternaltwin(
			() => answer(user({ avatar_url: 'javascript:alert(1)' })),
			() => answer(activity(null))
		);
		expect((await profile()).avatarUrl).toBeNull();
	});

	it('gives one without the other when Eternaltwin fails', async () => {
		eternaltwin(
			() => answer(user()),
			() => answer({ error: 'internal error' }, 500)
		);
		expect(await profile()).toEqual({ avatarUrl: AVATAR, title: null });
		fetchMock.mockRejectedValue(new TypeError('fetch failed'));
		expect(await profile()).toEqual({ avatarUrl: null, title: null });
	});

	it('is for the players only', async () => {
		vi.mocked(auth).mockRejectedValue(new Error('unauthorized'));
		await expect(profile()).rejects.toThrow('unauthorized');
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
