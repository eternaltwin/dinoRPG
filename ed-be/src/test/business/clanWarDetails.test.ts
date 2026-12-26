import { describe, it, expect, vi, beforeEach } from 'vitest';
import { makeRequest } from '../helpers/req.js';

vi.mock('../../context.js', () => ({ LOGGER: { log: vi.fn(), error: vi.fn() } }));
vi.mock('../../dao/playerDao.js', () => ({ auth: vi.fn() }));
vi.mock('../../utils/server/translate.js', () => ({ default: (k: string) => k }));
vi.mock('../../prisma.js', () => ({
	prisma: { clanWar: { findUnique: vi.fn() }, fightArchive: { findMany: vi.fn() } }
}));

import { prisma } from '../../prisma.js';
import { auth } from '../../dao/playerDao.js';
import { getWarDetails } from '../../business/clanWarDetails.js';

const HOUR = 60 * 60 * 1000;
const event = { id: 'ev1', closedAt: null };
const request = () => makeRequest({ params: { warId: 'w1' } });
const asMemberOf = (clanId: number | null) =>
	vi.mocked(auth).mockResolvedValue({ id: 'p1', name: 'Bob', clanId } as never);
const assault = (id: number, archiveId: string | null, damage: number) => ({
	id,
	archiveId,
	damage,
	playerId: 'p1',
	playerName: 'Bob',
	victory: damage > 0,
	castleLifeAfter: 300 - damage,
	defenderIds: ['secret'],
	createdAt: new Date(id)
});
const war = (overrides = {}) => ({
	id: 'w1',
	eventId: 'ev1',
	event,
	attacker: { id: 1, name: 'Us', castle: { currentLife: 200, maxLife: 300 } },
	defender: { id: 2, name: 'Foes', castle: { currentLife: 150, maxLife: 300 } },
	startedAt: new Date(),
	assaultsStartAt: new Date(),
	endsAt: new Date(Date.now() + HOUR),
	winnerClanId: null,
	endReason: null,
	attackerPoints: 0,
	defenderPoints: 0,
	assaults: [assault(1, 'kept', 20), assault(2, 'purged', 0), assault(3, null, 30)],
	...overrides
});
const given = (row: unknown) => vi.mocked(prisma.clanWar.findUnique).mockResolvedValue(row as never);

beforeEach(() => {
	vi.clearAllMocks();
	asMemberOf(1);
	vi.mocked(prisma.fightArchive.findMany).mockResolvedValue([{ id: 'kept' }] as never);
	given(war());
});

describe('getWarDetails', () => {
	it('gives the assaults, without the fights that were purged nor private data', async () => {
		const details = await getWarDetails(request());
		expect(details.assaults.map(a => a.archiveId)).toEqual(['kept', null, null]);
		expect(details.totalDamage).toBe(50);
		expect(details.attacker).toEqual({ id: 1, name: 'Us' });
		expect(JSON.stringify(details)).not.toContain('secret');
	});
	it('hides the fights from the other clans while they would show where the castle is', async () => {
		const firstFight = async () => (await getWarDetails(request())).assaults[0].archiveId;
		asMemberOf(2);
		expect(await firstFight()).toBe('kept');
		asMemberOf(3);
		expect(await firstFight()).toBeNull();
		given(war({ winnerClanId: 2, endReason: 'expiration' }));
		expect(await firstFight()).toBeNull();
		given(war({ winnerClanId: 1, endReason: 'castleDestroyed' }));
		expect(await firstFight()).toBeNull();
		given(war({ winnerClanId: 2, endReason: 'expiration', event: { ...event, closedAt: new Date() } }));
		expect(await firstFight()).toBe('kept');
	});
	it('never says that a place holds the castle', async () => {
		await getWarDetails(request());
		expect(JSON.stringify(vi.mocked(prisma.clanWar.findUnique).mock.calls)).not.toContain('placeId');
	});
	it('hides the castles of a war that is over', async () => {
		given(war({ winnerClanId: 2, endReason: 'forfeit' }));
		const details = await getWarDetails(request());
		expect(details).toMatchObject({ attackerCastle: null, defenderCastle: null, endReason: 'forfeit' });
	});
	it('throws for an unknown war', async () => {
		given(null);
		await expect(getWarDetails(request())).rejects.toThrow('warNotFound');
	});
});
