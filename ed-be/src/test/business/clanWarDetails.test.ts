import { describe, it, expect, vi, beforeEach } from 'vitest';
import { LogType } from '@drpg/prisma';
import { makeRequest } from '../helpers/req.js';

vi.mock('../../context.js', () => ({ LOGGER: { log: vi.fn(), error: vi.fn() } }));
vi.mock('../../dao/clansDao.js', () => ({ playerHasRightRequest: vi.fn() }));
vi.mock('../../dao/clanWarDao.js', () => ({
	WAR_TRANSACTION: {},
	consumeTreasure: vi.fn(),
	lockCastles: vi.fn(),
	lockClan: vi.fn(),
	lockWar: vi.fn()
}));
vi.mock('../../dao/playerDao.js', () => ({ auth: vi.fn() }));
vi.mock('../../dao/logDao.js', () => ({ createLog: vi.fn() }));
vi.mock('../../utils/server/translate.js', () => ({ default: (k: string) => k }));
vi.mock('../../prisma.js', () => {
	const client = {
		clanEvent: { findFirst: vi.fn() },
		clanWar: { findUnique: vi.fn(), update: vi.fn() },
		clanIngredient: { findMany: vi.fn() },
		fightArchive: { findMany: vi.fn() }
	};
	return { prisma: { ...client, $transaction: vi.fn((run: (tx: unknown) => unknown) => run(client)) } };
});

import { prisma } from '../../prisma.js';
import { auth } from '../../dao/playerDao.js';
import { playerHasRightRequest } from '../../dao/clansDao.js';
import { consumeTreasure } from '../../dao/clanWarDao.js';
import { createLog } from '../../dao/logDao.js';
import { getWarDetails, scoutWar } from '../../business/clanWarDetails.js';

const HOUR = 60 * 60 * 1000;
const PLACES = [1, 2, 3, 4, 5, 6, 7, 8];
const CASTLE_PLACE = 5;
const event = { id: 'ev1', endDate: new Date(Date.now() + 500 * HOUR), config: JSON.stringify({ warPlaces: PLACES }) };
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
	scoutedPlaces: [1, 2],
	assaults: [assault(1, 'kept', 20), assault(2, 'purged', 0), assault(3, null, 30)],
	...overrides
});
const given = (row: unknown) => vi.mocked(prisma.clanWar.findUnique).mockResolvedValue(row as never);

beforeEach(() => {
	vi.clearAllMocks();
	asMemberOf(1);
	vi.mocked(playerHasRightRequest).mockResolvedValue(true as never);
	vi.mocked(consumeTreasure).mockResolvedValue(true);
	vi.mocked(prisma.clanEvent.findFirst).mockResolvedValue(event as never);
	vi.mocked(prisma.fightArchive.findMany).mockResolvedValue([{ id: 'kept' }] as never);
	vi.mocked(prisma.clanIngredient.findMany).mockResolvedValue([{ ingredientId: 1, quantity: 100 }] as never);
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
	it('gives what the scouts found to the attacking clan only', async () => {
		expect((await getWarDetails(request())).scouting).toEqual({
			candidates: [3, 4, 5, 6, 7, 8],
			eliminated: [1, 2],
			cost: 2000,
			canScout: true
		});
		for (const clanId of [2, 3, null]) {
			asMemberOf(clanId);
			expect(await getWarDetails(request())).not.toHaveProperty('scouting');
		}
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
		expect(await firstFight()).toBe('kept');
		given(war({ winnerClanId: 2, endReason: 'expiration', event: { ...event, closedAt: new Date() } }));
		expect(await firstFight()).toBe('kept');
	});
	it('never says that a place holds the castle', async () => {
		await getWarDetails(request());
		expect(JSON.stringify(vi.mocked(prisma.clanWar.findUnique).mock.calls)).not.toContain('placeId');
	});
	it('cannot scout without the right, the funds or enough places', async () => {
		vi.mocked(playerHasRightRequest).mockResolvedValueOnce(false as never);
		expect((await getWarDetails(request())).scouting!.canScout).toBe(false);
		vi.mocked(prisma.clanIngredient.findMany).mockResolvedValueOnce([] as never);
		expect((await getWarDetails(request())).scouting!.canScout).toBe(false);
		given(war({ scoutedPlaces: [1, 2, 3, 4, 6, 7] }));
		expect((await getWarDetails(request())).scouting!.canScout).toBe(false);
	});
	it('hides the castles and the scouts of a war that is over', async () => {
		given(war({ winnerClanId: 2, endReason: 'forfeit' }));
		const details = await getWarDetails(request());
		expect(details).toMatchObject({ attackerCastle: null, defenderCastle: null, endReason: 'forfeit' });
		expect(details).not.toHaveProperty('scouting');
	});
	it('throws for an unknown war', async () => {
		given(null);
		await expect(getWarDetails(request())).rejects.toThrow('warNotFound');
	});
});

describe('scoutWar', () => {
	const scoutable = (scoutedPlaces: number[]) =>
		given({ defenderClanId: 2, scoutedPlaces, defender: { castle: { placeId: CASTLE_PLACE } } });

	it('rules out four wrong places, and logs it', async () => {
		scoutable([1]);
		const result = await scoutWar(request());
		expect(result.eliminated).toHaveLength(5);
		expect(result.eliminated).not.toContain(CASTLE_PLACE);
		expect(result.candidates).toContain(CASTLE_PLACE);
		expect(vi.mocked(prisma.clanWar.update).mock.calls[0][0].data).toEqual({ scoutedPlaces: result.eliminated });
		expect(consumeTreasure).toHaveBeenCalledWith(expect.anything(), 1, expect.objectContaining({ trueValue: 2000 }));
		expect(createLog).toHaveBeenCalledWith(LogType.ClanWarScouted, 'p1', undefined, 'w1', 1, expect.any(String));
	});
	it('leaves two candidates, then refuses without being paid', async () => {
		scoutable([1, 2, 3, 4]);
		expect((await scoutWar(request())).candidates).toHaveLength(2);
		vi.mocked(consumeTreasure).mockClear();
		scoutable([1, 2, 3, 4, 6, 7]);
		await expect(scoutWar(request())).rejects.toThrow('nothingToScout');
		expect(consumeTreasure).not.toHaveBeenCalled();
	});
	it('refuses without war, right, funds or event', async () => {
		given(null);
		await expect(scoutWar(request())).rejects.toThrow('notWar');
		scoutable([]);
		vi.mocked(prisma.clanIngredient.findMany).mockResolvedValue([] as never);
		await expect(scoutWar(request())).rejects.toThrow('notEnoughIngredientsForScout');
		vi.mocked(playerHasRightRequest).mockResolvedValue(false as never);
		await expect(scoutWar(request())).rejects.toThrow('noRight');
		vi.mocked(prisma.clanEvent.findFirst).mockResolvedValue(null as never);
		await expect(scoutWar(request())).rejects.toThrow('noEvent');
		expect(prisma.clanWar.update).not.toHaveBeenCalled();
	});
});
