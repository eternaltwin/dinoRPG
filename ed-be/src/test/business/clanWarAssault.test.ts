import { describe, it, expect, vi, beforeEach } from 'vitest';
import { FightOutcome } from '@drpg/core/models/fight/FightResult';
import { StatTracking } from '@drpg/core/models/enums/statTracking';
import { makeRequest } from '../helpers/req.js';

vi.mock('../../context.js', () => ({ LOGGER: { log: vi.fn(), error: vi.fn() } }));
vi.mock('../../dao/clanWarDao.js', () => ({
	WAR_TRANSACTION: {},
	addRepelledPoints: vi.fn(),
	changeCastleLife: vi.fn(),
	lockCastles: vi.fn(),
	lockWar: vi.fn()
}));
vi.mock('../../business/clanWarCastle.js', () => ({ getSortedDefenders: vi.fn(async (d: unknown[]) => d) }));
vi.mock('../../business/clanWarResolution.js', async () => ({
	addClanHistory: vi.fn(),
	announceResolution: vi.fn(),
	computeRepelledPoints: (won: number, spells: string[]) => Math.min(spells.includes('wind') ? 2 : 1, 25 - won),
	notifyMembers: vi.fn(),
	resolveDestroyedCastle: vi.fn()
}));
vi.mock('../../dao/playerDao.js', () => ({ auth: vi.fn() }));
vi.mock('../../dao/dinozDao.js', () => ({ getDinozFightClanDataRequest: vi.fn(), updateDinoz: vi.fn() }));
vi.mock('../../dao/trackingDao.js', () => ({ setSpecificStat: vi.fn() }));
vi.mock('../../dao/archiveDao.js', () => ({ archiveFight: vi.fn() }));
vi.mock('../../dao/logDao.js', () => ({ createLog: vi.fn() }));
vi.mock('../../dao/dinozItemDao.js', () => ({ removeItemFromDinoz: vi.fn() }));
vi.mock('../../utils/fight/pvpXp.js', () => ({ computePvpXp: vi.fn(() => 20) }));
vi.mock('../../utils/gameConfig.js', () => ({ gameConfig: vi.fn(() => ({})) }));
vi.mock('@drpg/core/utils/DinozUtils', () => ({
	calculateXPBonus: (_d: unknown, xp: number) => xp,
	getMaxXp: () => 1000
}));
vi.mock('../../utils/server/translate.js', () => ({ default: (k: string) => k }));
vi.mock('../../business/fightService.js', () => ({ calculateFightBetweenPlayers: vi.fn() }));
vi.mock('../../business/serverEventService.js', () => ({ sendSseMessageToUserInChannel: vi.fn() }));
vi.mock('node-schedule', () => ({ scheduleJob: vi.fn(), scheduledJobs: {} }));

const tx = vi.hoisted(() => ({
	clanWar: { findFirst: vi.fn() },
	clanCastle: { findUniqueOrThrow: vi.fn(), update: vi.fn() },
	clanWarAssault: { findFirst: vi.fn(), groupBy: vi.fn(), create: vi.fn() },
	dinoz: { updateMany: vi.fn(), update: vi.fn() }
}));
vi.mock('../../prisma.js', () => ({
	prisma: {
		clanEvent: { findFirst: vi.fn() },
		clanWar: { findFirst: vi.fn() },
		clanWarAssault: { findFirst: vi.fn() },
		clanMember: { findUnique: vi.fn() },
		$transaction: vi.fn((run: (client: unknown) => unknown) => run(tx))
	}
}));

import { prisma } from '../../prisma.js';
import { auth } from '../../dao/playerDao.js';
import { archiveFight } from '../../dao/archiveDao.js';
import { addRepelledPoints, changeCastleLife } from '../../dao/clanWarDao.js';
import { getDinozFightClanDataRequest } from '../../dao/dinozDao.js';
import { setSpecificStat } from '../../dao/trackingDao.js';
import { calculateFightBetweenPlayers } from '../../business/fightService.js';
import { announceResolution, notifyMembers, resolveDestroyedCastle } from '../../business/clanWarResolution.js';
import { attackCastle, computeDefenderTeam } from '../../business/clanWarAssault.js';

const HOUR = 60 * 60 * 1000;
const attack = () => attackCastle(makeRequest({ params: { dinozId: '1' } }));

const war = (
	life = 300,
	{ startsIn = -1, ownLife = 300, alertsSent = [] as number[], spells = [] as string[] } = {}
) => ({
	id: 'w1',
	eventId: 'ev1',
	assaultsStartAt: new Date(Date.now() + startsIn * HOUR),
	attacker: { id: 2, name: 'Us', castle: { currentLife: ownLife } },
	defender: {
		id: 1,
		name: 'Foes',
		members: [{ playerId: 'd1' }],
		castle: {
			id: 7,
			placeId: 3,
			currentLife: life,
			maxLife: 300,
			defenseOrder: [21, 22],
			alertsSent,
			spells,
			_count: { repairs: 1 }
		}
	}
});
const dinoz = (id: number, level = 60) => ({
	id,
	level,
	playerId: id < 20 ? 'p1' : 'd1',
	placeId: 3,
	life: 100,
	maxLife: 100,
	experience: 0,
	fight: true,
	unavailableReason: null,
	skills: []
});
type FightSetup = {
	life?: number;
	lockedLife?: number;
	victory?: boolean;
	alertsSent?: number[];
	spells?: string[];
	/** Spells the fight reports as used */
	used?: string[];
	/** Defenders that did not lose all their life */
	hurt?: number;
	fled?: number;
	levels?: number[];
};
/** Sets the war, before and under the lock, and the result of the fight of the dinoz 1 and 2 against 21 and 22. */
function givenFight(setup: FightSetup = {}) {
	const { life = 300, victory = true, alertsSent = [], spells = [], levels = [60, 60] } = setup;
	const lockedLife = setup.lockedLife ?? life;
	vi.mocked(prisma.clanWar.findFirst).mockResolvedValue(war(life, { spells }) as never);
	tx.clanWar.findFirst.mockResolvedValue(war(lockedLife, { alertsSent, spells }));
	vi.mocked(changeCastleLife).mockImplementation(async (_tx, _id, change) => Math.max(0, lockedLife + change));
	vi.mocked(getDinozFightClanDataRequest).mockResolvedValue({
		id: 'p1',
		cooker: false,
		dinoz: levels.map((level, i) => dinoz(i + 1, level))
	} as never);
	const side = (ids: number[], hpLost: number) =>
		ids.map(dinozId => ({ dinozId, hpLost, escaped: false, itemsUsed: [], playerId: 'd1' }));
	vi.mocked(calculateFightBetweenPlayers).mockReturnValue({
		outcome: victory ? FightOutcome.AttackerWin : FightOutcome.DefenderWin,
		steps: [],
		castleSpellsUsed: setup.used ?? [],
		fighters: [
			...levels.map((level, i) => ({
				id: i + 1,
				level,
				attacker: true,
				survived: victory,
				escaped: setup.fled === i + 1
			})),
			...[21, 22].map(id => ({ id, name: `D${id}`, type: 'dinoz', attacker: false, survived: !victory }))
		],
		attackers: side(
			levels.map((_, i) => i + 1),
			10
		),
		defenders: side([21, 22], setup.hurt ?? (victory ? 100 : 30))
	} as never);
}
const assaultRow = () => tx.clanWarAssault.create.mock.calls[0][0].data;
const castleSteps = (steps: { action: string; damages?: number }[]) =>
	steps.filter(step => step.action === 'attackCastle').map(step => step.damages);

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(auth).mockResolvedValue({ id: 'p1', name: 'Bob', clanId: 2 } as never);
	vi.mocked(prisma.clanEvent.findFirst).mockResolvedValue({
		id: 'ev1',
		endDate: new Date(Date.now() + 100 * HOUR),
		config: '{}'
	} as never);
	vi.mocked(prisma.clanMember.findUnique).mockResolvedValue({ dateJoin: new Date(0) } as never);
	vi.mocked(archiveFight).mockResolvedValue({ id: 'arch' } as never);
	tx.dinoz.updateMany.mockImplementation(async ({ where }) => ({ count: where.id.in.length }));
	tx.clanCastle.findUniqueOrThrow.mockResolvedValue({ defender: [dinoz(21), dinoz(22)], defenseOrder: [21, 22] });
	tx.clanWarAssault.groupBy.mockResolvedValue([{ victory: true, _count: 1, _sum: { repelledPoints: 0 } }]);
});

describe('refused assaults', () => {
	it('needs an active event', async () => {
		vi.mocked(prisma.clanEvent.findFirst).mockResolvedValue(null as never);
		await expect(attack()).rejects.toThrow('clanWar.noEvent');
	});
	it('waits for the end of the preparation', async () => {
		vi.mocked(prisma.clanWar.findFirst).mockResolvedValue(war(300, { startsIn: 2 }) as never);
		await expect(attack()).rejects.toThrow('assaultsNotStarted');
	});
	it('needs a war and both castles', async () => {
		vi.mocked(prisma.clanWar.findFirst).mockResolvedValue(null as never);
		await expect(attack()).rejects.toThrow('notWar');
		vi.mocked(prisma.clanWar.findFirst).mockResolvedValue(war(0) as never);
		await expect(attack()).rejects.toThrow('castleDestroyed');
		vi.mocked(prisma.clanWar.findFirst).mockResolvedValue(war(300, { ownLife: 0 }) as never);
		await expect(attack()).rejects.toThrow('noCastle');
	});
	it('makes a new member wait', async () => {
		givenFight();
		vi.mocked(prisma.clanMember.findUnique).mockResolvedValue({ dateJoin: new Date(Date.now() - 47 * HOUR) } as never);
		await expect(attack()).rejects.toThrow('newMember');
	});
	it('stops when the castle fell or the war ended while waiting for the lock', async () => {
		givenFight({ lockedLife: 0 });
		await expect(attack()).rejects.toThrow('castleDestroyed');
		tx.clanWar.findFirst.mockResolvedValue(null);
		await expect(attack()).rejects.toThrow('notWar');
		expect(changeCastleLife).not.toHaveBeenCalled();
	});
	it('engages a team once', async () => {
		givenFight();
		tx.dinoz.updateMany.mockResolvedValue({ count: 1 });
		await expect(attack()).rejects.toThrow('DinozIsDead');
		expect(calculateFightBetweenPlayers).not.toHaveBeenCalled();
	});
});

describe('won assault', () => {
	it('damages the castle and records it', async () => {
		givenFight();
		const result = await attack();
		expect(assaultRow()).toEqual({
			warId: 'w1',
			playerId: 'p1',
			playerName: 'Bob',
			victory: true,
			damage: 20,
			castleLifeAfter: 280,
			repelledPoints: 0,
			archiveId: 'arch',
			defenderIds: ['d1']
		});
		expect(castleSteps(result.history as never)).toEqual([10, 10]);
		expect(addRepelledPoints).not.toHaveBeenCalled();
		// One per defending dinoz, as the attack counts its team
		expect(vi.mocked(setSpecificStat).mock.calls.filter(call => call[0] === StatTracking.GDC_DEF)).toHaveLength(2);
		expect(setSpecificStat).toHaveBeenCalledWith(StatTracking.GDC_ATK, 'p1', 2);
	});

	it('is limited by the settings of the event', async () => {
		givenFight({ levels: [60, 60, 60, 60, 60, 60] });
		const result = await attack();
		expect(assaultRow().damage).toBe(50);
		expect(castleSteps(result.history as never)).toEqual([10, 10, 10, 10, 10]);
	});

	it('only counts the life the castle still had under the lock', async () => {
		givenFight({ life: 300, lockedLife: 13 });
		vi.mocked(resolveDestroyedCastle).mockResolvedValue({ wars: [] } as never);
		const result = await attack();
		expect(assaultRow()).toMatchObject({ damage: 13, castleLifeAfter: 0 });
		expect(castleSteps(result.history as never)).toEqual([10, 3]);
		expect(resolveDestroyedCastle).toHaveBeenCalledWith(tx, 'w1', 1);
		expect(announceResolution).toHaveBeenCalledTimes(1);
	});

	it('gives half of the xp to the beaten defenders and frees the dead ones', async () => {
		givenFight();
		await attack();
		const updates = Object.fromEntries(tx.dinoz.update.mock.calls.map(([arg]) => [arg.where.id, arg.data]));
		expect(updates[1].experience).toEqual({ increment: 20 });
		expect(updates[21]).toEqual({
			life: { decrement: 100 },
			experience: { increment: 10 },
			castle: { disconnect: true },
			unavailableReason: null
		});
		expect(tx.clanCastle.update.mock.calls[0][0].data.defenseOrder).toEqual({ set: [] });
	});
});

describe('repelled assault', () => {
	it('gives a reputation point and full xp to the defender', async () => {
		givenFight({ victory: false });
		await attack();
		expect(assaultRow()).toMatchObject({ victory: false, damage: 0, castleLifeAfter: 300 });
		expect(changeCastleLife).not.toHaveBeenCalled();
		expect(addRepelledPoints).toHaveBeenCalledWith(tx, 1, 'ev1', 1);
		const updates = Object.fromEntries(tx.dinoz.update.mock.calls.map(([arg]) => [arg.where.id, arg.data]));
		expect(updates[21].experience).toEqual({ increment: 20 });
		expect(updates[1].experience).toEqual({ increment: 0 });
	});
	it('gives no more point past the limit of the war', async () => {
		givenFight({ victory: false });
		tx.clanWarAssault.groupBy.mockResolvedValue([{ victory: false, _count: 25, _sum: { repelledPoints: 25 } }]);
		await attack();
		expect(addRepelledPoints).not.toHaveBeenCalled();
	});
});

describe('alerts of the defenders', () => {
	const alerts = () => vi.mocked(notifyMembers).mock.calls.map(call => call[1]);
	it('announces the first assault of a war', async () => {
		givenFight();
		tx.clanWarAssault.groupBy.mockResolvedValue([]);
		await attack();
		expect(alerts()).toEqual([{ clanEvent: 'WAR_FIRST_ASSAULT', targetClan: 'Us' }]);
	});
	it('announces a life threshold once', async () => {
		givenFight({ life: 160 });
		await attack();
		expect(alerts()).toEqual([{ clanEvent: 'WAR_CASTLE_LIFE', targetClan: 'Us', percent: 50, life: 140 }]);
		expect(tx.clanCastle.update.mock.calls[0][0].data.alertsSent).toEqual({ set: [50] });
		vi.mocked(notifyMembers).mockClear();
		givenFight({ life: 160, alertsSent: [50] });
		await attack();
		expect(alerts()).toEqual([]);
	});
});

describe('spells of the castle', () => {
	const castleUpdate = () => tx.clanCastle.update.mock.calls[0]?.[0].data;
	const lifeOf = (id: number) => tx.dinoz.update.mock.calls.find(([arg]) => arg.where.id === id)![0].data.life;

	it('gives them to the fight and removes those it used', async () => {
		givenFight({ victory: false, spells: ['fog', 'drought', 'mirror', 'red'], used: ['drought'] });
		tx.clanWarAssault.findFirst.mockResolvedValue(null);
		vi.mocked(prisma.clanWarAssault.findFirst).mockResolvedValue(null);
		const { history } = await attack();
		expect(vi.mocked(calculateFightBetweenPlayers).mock.calls[0][8]).toEqual(['fog', 'drought', 'mirror', 'red']);
		expect(castleUpdate().spells).toEqual({ set: ['fog', 'mirror', 'red'] });
		expect(history[0]).toMatchObject({ action: 'addCastle', castle: { color: 1 } });
	});

	it('heals the survivors up to their maximum, once', async () => {
		givenFight({ victory: false, spells: ['healMinor', 'fog'], hurt: 30 });
		vi.mocked(prisma.clanWarAssault.findFirst).mockResolvedValue(null);
		tx.clanWarAssault.findFirst.mockResolvedValue(null);
		const { history } = await attack();
		expect(lifeOf(21)).toEqual({ decrement: 20 });
		expect(castleUpdate().spells).toEqual({ set: ['fog'] });
		expect(history.filter(step => step.action === 'heal')).toHaveLength(2);
		expect(history.filter(step => step.action === 'announce')).toHaveLength(1);

		vi.clearAllMocks();
		givenFight({ victory: false, spells: ['healMinor', 'heal', 'healMajor'], hurt: 30 });
		await attack();
		expect(lifeOf(21)).toEqual({ decrement: 0 });
		expect(castleUpdate().spells).toEqual({ set: [] });
	});

	it('keeps the healing when nobody can receive it', async () => {
		givenFight({ victory: true, spells: ['heal'] });
		await attack();
		expect(lifeOf(21)).toEqual({ decrement: 100 });
		expect(castleUpdate().spells).toEqual({ set: ['heal'] });
	});

	it('ignores the attackers that fled in the damage', async () => {
		givenFight({ fled: 1 });
		const result = await attack();
		expect(assaultRow().damage).toBe(10);
		expect(result.history.filter(step => step.action === 'attackCastle')).toEqual([
			{ action: 'attackCastle', fid: 2, damages: 10 }
		]);
	});

	it.each([
		[0, 2],
		[24, 1],
		[25, 0]
	])('doubles the points of a repelled assault within the limit: %i already won', async (won, points) => {
		givenFight({ victory: false, spells: ['wind'] });
		tx.clanWarAssault.groupBy.mockResolvedValue([{ victory: false, _count: 13, _sum: { repelledPoints: won } }]);
		await attack();
		expect(assaultRow().repelledPoints).toBe(points);
		if (points) expect(addRepelledPoints).toHaveBeenCalledWith(tx, 1, 'ev1', points);
		else expect(addRepelledPoints).not.toHaveBeenCalled();
	});

	it('stops the assaults in the fog, also under the lock', async () => {
		givenFight({ spells: ['fog'] });
		const secondsAgo = (s: number) => ({ createdAt: new Date(Date.now() - s * 1000) }) as never;
		vi.mocked(prisma.clanWarAssault.findFirst).mockResolvedValue(secondsAgo(10));
		await expect(attack()).rejects.toThrow('clanWar.fog');
		vi.mocked(prisma.clanWarAssault.findFirst).mockResolvedValue(secondsAgo(31));
		tx.clanWarAssault.findFirst.mockResolvedValue(secondsAgo(1));
		await expect(attack()).rejects.toThrow('clanWar.fog');
		expect(calculateFightBetweenPlayers).not.toHaveBeenCalled();
		tx.clanWarAssault.findFirst.mockResolvedValue(secondsAgo(31));
		await attack();
	});
});

describe('computeDefenderTeam', () => {
	const line = (count: number) =>
		tx.clanCastle.findUniqueOrThrow.mockResolvedValue({
			defender: Array.from({ length: count }, (_, i) => dinoz(21 + i)),
			defenseOrder: []
		});
	const team = async (power: number, spells: string[]) => {
		const { defenders, celestialUsed } = await computeDefenderTeam(power, 7, tx as never, spells as never);
		return [defenders.length, celestialUsed];
	};
	it('adds the defenders of the spells, up to 6', async () => {
		line(10);
		expect(await team(60, [])).toEqual([1, false]);
		expect(await team(60, ['reinforced'])).toEqual([2, false]);
		expect(await team(60, ['celestial'])).toEqual([3, true]);
		expect(await team(60, ['celestial', 'reinforced'])).toEqual([4, true]);
		expect(await team(300, ['celestial', 'reinforced'])).toEqual([6, false]);
		expect(await team(1000, [])).toEqual([6, false]);
	});
	it('keeps the Celestial Troops when the line has nobody else', async () => {
		line(1);
		expect(await team(60, ['celestial'])).toEqual([1, false]);
		line(0);
		expect(await team(60, ['celestial', 'reinforced'])).toEqual([0, false]);
	});
});
