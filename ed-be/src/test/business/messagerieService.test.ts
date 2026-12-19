import { describe, it, expect, vi, beforeEach } from 'vitest';
import { makeRequest } from '../helpers/req.js';

vi.mock('../../dao/playerDao.js', () => ({ auth: vi.fn() }));
vi.mock('../../dao/messagerieDao.js', () => ({
	getConversation: vi.fn(),
	getConversationsWithPlayer: vi.fn(),
	getMoreMessages: vi.fn()
}));
vi.mock('../../dao/notificationDao.js', () => ({ readNotificationFromMessages: vi.fn() }));
vi.mock('../../utils/server/translate.js', () => ({ default: (k: string) => k }));

import { auth } from '../../dao/playerDao.js';
import * as dao from '../../dao/messagerieDao.js';
import { getMyConversation, getFullConversattion, loadMessages } from '../../business/messagerieService.js';

const req = (params = {}, body = {}) => makeRequest({ params, body });

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(auth).mockResolvedValue({ id: 'p1' } as never);
});

describe('messagerieService', () => {
	it('getMyConversation', async () => {
		vi.mocked(dao.getConversationsWithPlayer).mockResolvedValue(['c'] as never);
		expect(await getMyConversation(req())).toEqual(['c']);
	});

	it('getFullConversattion returns conversation for participant', async () => {
		vi.mocked(dao.getConversation).mockResolvedValue({ id: 'c', participants: [{ player: { id: 'p1' } }] } as never);
		const result = await getFullConversattion(req({ thread: 'c' }));
		expect(result.id).toBe('c');
	});
	it('getFullConversattion throws when not a participant', async () => {
		vi.mocked(dao.getConversation).mockResolvedValue({ id: 'c', participants: [{ player: { id: 'other' } }] } as never);
		await expect(getFullConversattion(req({ thread: 'c' }))).rejects.toThrow('notInConversation');
	});

	it('loadMessages returns more messages for participant', async () => {
		vi.mocked(dao.getMoreMessages).mockResolvedValue({ participants: [{ playerId: 'p1' }] } as never);
		expect(await loadMessages(req({ thread: 'c', page: '1' }))).toBeDefined();
	});
	it('loadMessages throws when not a participant', async () => {
		vi.mocked(dao.getMoreMessages).mockResolvedValue({ participants: [{ playerId: 'other' }] } as never);
		await expect(loadMessages(req({ thread: 'c', page: '1' }))).rejects.toThrow('notInConversation');
	});
});
