import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../prisma.js', () => ({
	prisma: { playerSession: { create: vi.fn(), deleteMany: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() } }
}));

import { prisma } from '../../prisma.js';
import { createSession, renewSession } from '../../dao/sessionDao.js';
import { hashSessionSecret } from '../../utils/server/session.js';

const DAY = 24 * 60 * 60 * 1000;
const credentials = { playerId: 'p1', secret: 's' };
const days = (count: number) => new Date(Date.now() + count * DAY);

beforeEach(() => {
	vi.resetAllMocks();
	vi.mocked(prisma.playerSession.updateMany).mockResolvedValue({ count: 1 });
});

describe('createSession', () => {
	it('stores the hash of the secret only', async () => {
		const { credentials: created } = await createSession('p1');
		const { data } = vi.mocked(prisma.playerSession.create).mock.calls[0][0];
		expect(data.secretHash).toBe(hashSessionSecret(created.secret));
		expect(JSON.stringify(data)).not.toContain(created.secret);
	});
});

describe('renewSession', () => {
	const stored = (createdAt: Date, expiresAt: Date) =>
		vi.mocked(prisma.playerSession.findUnique).mockResolvedValue({ id: 's1', createdAt, expiresAt } as never);

	it('pushes the expiry back, at most once a day', async () => {
		stored(days(-3), days(4));
		expect((await renewSession(credentials))!.getTime()).toBeGreaterThan(days(6.9).getTime());
		stored(days(-3), days(6.5));
		expect(await renewSession(credentials)).toBeNull();
	});

	it('never goes past the maximum age', async () => {
		const createdAt = days(-88);
		stored(createdAt, days(0.5));
		expect(await renewSession(credentials)).toEqual(new Date(createdAt.getTime() + 90 * DAY));
	});

	it('does not bring back a session closed meanwhile', async () => {
		vi.mocked(prisma.playerSession.findUnique).mockResolvedValue(null);
		expect(await renewSession(credentials)).toBeNull();
		stored(days(-3), days(4));
		vi.mocked(prisma.playerSession.updateMany).mockResolvedValue({ count: 0 });
		expect(await renewSession(credentials)).toBeNull();
	});
});
