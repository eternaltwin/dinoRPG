import { describe, it, expect, vi, beforeEach } from 'vitest';
import { VERSION } from '@drpg/core/version';

vi.mock('../../prisma.js', () => ({
	prisma: { player: { findFirst: vi.fn(), update: vi.fn() } }
}));
vi.mock('../../business/eternaltwinTokenCheck.js', () => ({ checkEternaltwinToken: vi.fn() }));

import { prisma } from '../../prisma.js';
import { checkEternaltwinToken } from '../../business/eternaltwinTokenCheck.js';
import { authPlayer } from '../../dao/playerDao.js';

const checkedAt = new Date('2026-12-04T10:00:00Z');
const player = {
	id: 'p1',
	connexionToken: 'session',
	banCase: null,
	tosAccepted: true,
	lastLogin: new Date(),
	lastVersionSeen: VERSION
};

describe('authPlayer: Eternaltwin token check', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('hands the stored token to the check and does not return it', async () => {
		vi.mocked(prisma.player.findFirst).mockResolvedValue({ ...player, eternaltwinToken: { checkedAt } } as never);
		const user = await authPlayer('p1', 'session');
		expect(checkEternaltwinToken).toHaveBeenCalledWith('p1', { checkedAt });
		expect(user).not.toHaveProperty('eternaltwinToken');
	});

	it('hands `null` for a player without a stored token', async () => {
		vi.mocked(prisma.player.findFirst).mockResolvedValue({ ...player, eternaltwinToken: null } as never);
		await authPlayer('p1', 'session');
		expect(checkEternaltwinToken).toHaveBeenCalledWith('p1', null);
	});

	it('does not ask Eternaltwin for a wrong session token', async () => {
		vi.mocked(prisma.player.findFirst).mockResolvedValue({ ...player, eternaltwinToken: { checkedAt } } as never);
		await expect(authPlayer('p1', 'stolen')).rejects.toThrow('Invalid user token');
		expect(checkEternaltwinToken).not.toHaveBeenCalled();
	});

	it('fails the request when the check revokes the session', async () => {
		vi.mocked(prisma.player.findFirst).mockResolvedValue({ ...player, eternaltwinToken: { checkedAt } } as never);
		vi.mocked(checkEternaltwinToken).mockRejectedValue(new Error('Invalid user token'));
		await expect(authPlayer('p1', 'session')).rejects.toThrow('Invalid user token');
	});
});
