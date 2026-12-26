import { describe, it, expect, vi, beforeEach } from 'vitest';
import { makeRequest } from '../helpers/req.js';
import { UnavailableReason } from '@drpg/prisma/enums';

vi.mock('../../context.js', () => ({ LOGGER: { log: vi.fn(), error: vi.fn() } }));
vi.mock('../../dao/clansDao.js', () => ({ playerHasRightRequest: vi.fn() }));
vi.mock('../../dao/clanWarDao.js', () => ({
	WAR_TRANSACTION: {},
	consumeTreasure: vi.fn(),
	ensureWarRankings: vi.fn(),
	lockCastles: vi.fn(),
	lockClan: vi.fn()
}));
vi.mock('../../dao/notificationDao.js', () => ({ createNotification: vi.fn() }));
vi.mock('../../dao/playerDao.js', () => ({ auth: vi.fn() }));
vi.mock('../../dao/logDao.js', () => ({ createLog: vi.fn() }));
vi.mock('../../business/clanWarAssault.js', () => ({ attackCastle: vi.fn(), computeDefenderTeam: vi.fn() }));
vi.mock('../../business/clanWarResolution.js', () => ({
	addClanHistory: vi.fn(),
	alertWarEnding: vi.fn().mockResolvedValue(undefined),
	cancelJob: vi.fn(),
	closeEventWars: vi.fn(),
	finishRepairs: vi.fn().mockResolvedValue([]),
	resolveClanWar: vi.fn(),
	resolveExpiredWar: vi.fn(),
	scheduleWarJobs: vi.fn()
}));
vi.mock('../../utils/server/translate.js', () => ({ default: (k: string) => k }));
vi.mock('node-schedule', () => ({ scheduleJob: vi.fn(), scheduledJobs: {} }));

const tx = vi.hoisted(() => ({
	clanCastle: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
	clanIngredient: { findMany: vi.fn() },
	dinoz: { updateMany: vi.fn() }
}));
vi.mock('../../prisma.js', () => ({
	prisma: {
		clanEvent: { findFirst: vi.fn() },
		clanCastle: { findUnique: vi.fn() },
		clanWar: { findMany: vi.fn(), findUnique: vi.fn() },
		clanCastleRepair: { findMany: vi.fn() },
		dinoz: { findUnique: vi.fn(), updateMany: vi.fn() },
		serverState: { findUnique: vi.fn() },
		$transaction: vi.fn((run: (client: unknown) => unknown) => run(tx))
	}
}));

import { prisma } from '../../prisma.js';
import { auth } from '../../dao/playerDao.js';
import { playerHasRightRequest } from '../../dao/clansDao.js';
import { consumeTreasure, ensureWarRankings } from '../../dao/clanWarDao.js';
import {
	alertWarEnding,
	finishRepairs,
	resolveClanWar,
	resolveExpiredWar,
	scheduleWarJobs
} from '../../business/clanWarResolution.js';
import { scheduleJob } from 'node-schedule';
import {
	addDefender,
	buildClanCastle,
	castleStatus,
	currentWar,
	eventState,
	forfeitWar,
	removeDefender,
	scheduleWarExpiration,
	updateDefenseOrder,
	warStatus
} from '../../business/clanWar.js';

const HOUR = 60 * 60 * 1000;
const req = (params = {}, body = {}) => makeRequest({ params, body });
const event = (overrides = {}) => ({
	id: 'ev1',
	startDate: new Date(Date.now() - HOUR),
	endDate: new Date(Date.now() + 30 * 24 * HOUR),
	closedAt: null,
	config: JSON.stringify({ warPlaces: [1, 2], fight: { defenderActiveMax: 5 }, settings: { castleLife: 400 } }),
	...overrides
});
const noEvent = () => vi.mocked(prisma.clanEvent.findFirst).mockResolvedValue(null as never);

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(auth).mockResolvedValue({ id: 'p1', name: 'Bob', clanId: 1 } as never);
	vi.mocked(playerHasRightRequest).mockResolvedValue(true as never);
	vi.mocked(consumeTreasure).mockResolvedValue(true);
	vi.mocked(prisma.clanEvent.findFirst).mockResolvedValue(event() as never);
	tx.clanIngredient.findMany.mockResolvedValue([{ ingredientId: 1, quantity: 1000 }]);
	tx.dinoz.updateMany.mockResolvedValue({ count: 1 });
});

describe('eventState / currentWar', () => {
	it('returns the event in progress with its settings and key dates', async () => {
		const state = await eventState();
		expect(state).toMatchObject({ id: 'ev1', active: true, settings: { castleLife: 400, warHours: 24 } });
		expect(state!.endDate.getTime() - state!.rosterLockAt.getTime()).toBe(7 * 24 * HOUR);
		expect(state!.endDate.getTime() - state!.lastDeclarationAt.getTime()).toBe(30 * HOUR);
	});
	it('marks a closed event as inactive', async () => {
		const endDate = new Date(Date.now() - HOUR);
		vi.mocked(prisma.clanEvent.findFirst).mockResolvedValue(event({ endDate, closedAt: endDate }) as never);
		expect((await eventState())!.active).toBe(false);
	});
	it('returns undefined without event', async () => {
		noEvent();
		expect(await eventState()).toBeUndefined();
	});
	it('currentWar returns the parsed config, or throws', async () => {
		expect((await currentWar()).config.warPlaces).toEqual([1, 2]);
		noEvent();
		await expect(currentWar()).rejects.toThrow('clanWar.noEvent');
	});
});

describe('buildClanCastle', () => {
	it('builds a first castle for its cost, without emptying the treasure', async () => {
		tx.clanCastle.findUnique.mockResolvedValue(null);
		await buildClanCastle(req());
		expect(tx.clanCastle.create.mock.calls[0][0].data).toMatchObject({ clanId: 1, currentLife: 400, maxLife: 400 });
		expect(consumeTreasure).toHaveBeenCalledWith(tx, 1, expect.objectContaining({ trueValue: 8000 }));
		expect(ensureWarRankings).toHaveBeenCalledWith(tx, [1], 'ev1');
	});
	it('rebuilds a destroyed castle for free at the same place, with its whole life and its defenders', async () => {
		tx.clanCastle.findUnique.mockResolvedValue({ id: 7, currentLife: 0 });
		tx.clanIngredient.findMany.mockResolvedValue([]);
		await buildClanCastle(req());
		expect(tx.clanCastle.update.mock.calls[0][0].data).toEqual({ currentLife: 400, maxLife: 400, alertsSent: [] });
		expect(consumeTreasure).not.toHaveBeenCalled();
		expect(tx.dinoz.updateMany).not.toHaveBeenCalled();
		expect(finishRepairs).toHaveBeenCalledWith(tx, 7);
	});
	it('refuses a clan that cannot pay', async () => {
		tx.clanCastle.findUnique.mockResolvedValue(null);
		tx.clanIngredient.findMany.mockResolvedValue([{ ingredientId: 1, quantity: 79 }]);
		await expect(buildClanCastle(req())).rejects.toThrow('notEnoughIngredientsForCastle');
		expect(tx.clanCastle.create).not.toHaveBeenCalled();
	});
	it('throws when castle already built', async () => {
		tx.clanCastle.findUnique.mockResolvedValue({ id: 7, currentLife: 300, placeId: 1 });
		await expect(buildClanCastle(req())).rejects.toThrow('castleAlreadyBuilt');
	});
	it('throws without the right, without a clan or without event', async () => {
		vi.mocked(playerHasRightRequest).mockResolvedValue(false as never);
		await expect(buildClanCastle(req())).rejects.toThrow('noRight');
		vi.mocked(auth).mockResolvedValue({ id: 'p1', name: 'Bob', clanId: null } as never);
		await expect(buildClanCastle(req())).rejects.toThrow('noClan');
		noEvent();
		await expect(buildClanCastle(req())).rejects.toThrow('noEvent');
	});
});

describe('scheduleWarExpiration', () => {
	const war = (hours: number, endingAlertSent = false) => ({
		id: `w${hours}`,
		endsAt: new Date(Date.now() + hours * HOUR),
		endingAlertSent
	});
	beforeEach(() => {
		vi.mocked(prisma.dinoz.updateMany).mockResolvedValue({ count: 2 } as never);
		vi.mocked(prisma.clanCastleRepair.findMany).mockResolvedValue([{ id: 9, frequency: 5 }] as never);
	});
	it('frees the resting dinoz and resumes wars and repairs, even without event', async () => {
		noEvent();
		vi.mocked(prisma.clanWar.findMany).mockResolvedValue([war(10)] as never);
		await scheduleWarExpiration();
		expect(prisma.dinoz.updateMany).toHaveBeenCalledWith({
			where: { unavailableReason: UnavailableReason.restingAttack },
			data: { unavailableReason: null }
		});
		expect(scheduleWarJobs).toHaveBeenCalledWith('w10', expect.any(Date));
		expect(alertWarEnding).not.toHaveBeenCalled();
		expect(prisma.clanCastleRepair.findMany).toHaveBeenCalledWith(
			expect.objectContaining({ where: { finishedAt: null } })
		);
		expect(scheduleJob).toHaveBeenCalledWith('repair_9', { rule: '*/5 * * * *' }, expect.any(Function));
	});
	it('resolves at once a war that expired while the server was down', async () => {
		vi.mocked(prisma.clanWar.findMany).mockResolvedValue([war(-1)] as never);
		await scheduleWarExpiration();
		expect(resolveExpiredWar).toHaveBeenCalledWith('w-1');
		expect(scheduleWarJobs).not.toHaveBeenCalled();
	});
	it('sends the alert of the end that was missed, once', async () => {
		vi.mocked(prisma.clanWar.findMany).mockResolvedValue([war(1), war(1.5, true)] as never);
		await scheduleWarExpiration();
		expect(vi.mocked(alertWarEnding).mock.calls).toEqual([['w1']]);
	});
});

describe('warStatus', () => {
	it('returns ongoing wars for a clan', async () => {
		vi.mocked(prisma.clanWar.findMany).mockResolvedValue([{ id: 'w1' }] as never);
		expect(await warStatus(req({ clanId: '1' }))).toEqual([{ id: 'w1' }]);
	});
});

describe('forfeitWar', () => {
	it('resolves the war of the attacking clan', async () => {
		vi.mocked(prisma.clanWar.findUnique).mockResolvedValue({ attackerClanId: 1 } as never);
		vi.mocked(resolveClanWar).mockResolvedValue(true);
		await forfeitWar(req({ warId: 'w1' }));
		expect(resolveClanWar).toHaveBeenCalledWith('w1', 'forfeit');
	});
	it('throws when the war was resolved meanwhile', async () => {
		vi.mocked(prisma.clanWar.findUnique).mockResolvedValue({ attackerClanId: 1 } as never);
		vi.mocked(resolveClanWar).mockResolvedValue(false);
		await expect(forfeitWar(req({ warId: 'w1' }))).rejects.toThrow('notWar');
	});
	it('throws when not the attacking clan', async () => {
		vi.mocked(prisma.clanWar.findUnique).mockResolvedValue({ attackerClanId: 999 } as never);
		await expect(forfeitWar(req({ warId: 'w1' }))).rejects.toThrow('notWar');
	});
	it('throws without the right', async () => {
		vi.mocked(playerHasRightRequest).mockResolvedValue(false as never);
		await expect(forfeitWar(req({ warId: 'w1' }))).rejects.toThrow('noRight');
	});
});

describe('addDefender', () => {
	const dinoz = (overrides = {}) =>
		vi.mocked(prisma.dinoz.findUnique).mockResolvedValue({
			id: 5,
			life: 100,
			placeId: 1,
			playerId: 'p1',
			unavailableReason: null,
			...overrides
		} as never);
	beforeEach(() => {
		tx.clanCastle.findUnique.mockResolvedValue({ placeId: 1, currentLife: 300, spells: [], defender: [] });
		tx.clanCastle.update.mockResolvedValue({ defender: [{ id: 5 }] });
	});
	it('adds a defender', async () => {
		dinoz();
		expect(await addDefender(req({ dinozId: '5' }))).toEqual({ defender: [{ id: 5 }] });
	});
	it('throws when the dinoz was engaged elsewhere meanwhile', async () => {
		dinoz();
		tx.dinoz.updateMany.mockResolvedValue({ count: 0 });
		await expect(addDefender(req({ dinozId: '5' }))).rejects.toThrow('DinozIsDead');
	});
	it('throws when the defense is full', async () => {
		dinoz();
		const defender = [1, 2, 3, 4, 6].map(id => ({ id }));
		tx.clanCastle.findUnique.mockResolvedValue({ placeId: 1, currentLife: 300, spells: [], defender });
		await expect(addDefender(req({ dinozId: '5' }))).rejects.toThrow('defenderActiveMax');
		// Troops from Beyond: 5 more places
		const spells = ['beyond'];
		tx.clanCastle.findUnique.mockResolvedValue({ placeId: 1, currentLife: 300, spells, defender });
		await addDefender(req({ dinozId: '5' }));
		const ten = [...defender, ...[7, 8, 9, 10, 11].map(id => ({ id }))];
		tx.clanCastle.findUnique.mockResolvedValue({ placeId: 1, currentLife: 300, spells, defender: ten });
		await expect(addDefender(req({ dinozId: '5' }))).rejects.toThrow('defenderActiveMax');
	});
	it('throws when dinoz is not found, not yours or dead', async () => {
		vi.mocked(prisma.dinoz.findUnique).mockResolvedValue(null as never);
		await expect(addDefender(req({ dinozId: '5' }))).rejects.toThrow('dinozNotFound');
		dinoz({ playerId: 'other' });
		await expect(addDefender(req({ dinozId: '5' }))).rejects.toThrow('notYourDinoz');
		dinoz({ life: 0 });
		await expect(addDefender(req({ dinozId: '5' }))).rejects.toThrow('DinozIsDead');
	});
});

describe('castleStatus', () => {
	it('returns the castle with next prospector visit', async () => {
		vi.mocked(prisma.clanCastle.findUnique).mockResolvedValue({
			currentLife: 100,
			defender: [{ id: 1 }, { id: 2 }],
			defenseOrder: [2, 1],
			repairs: []
		} as never);
		vi.mocked(prisma.serverState.findUnique).mockResolvedValue({ nextCheck: new Date() } as never);
		const result = await castleStatus(req());
		expect(result).toHaveProperty('nextProspectorVisit');
		expect(result!.defender.map(d => d.id)).toEqual([2, 1]);
	});
	it('returns null when no castle', async () => {
		vi.mocked(prisma.clanCastle.findUnique).mockResolvedValue(null as never);
		expect(await castleStatus(req())).toBeNull();
	});
});

describe('removeDefender', () => {
	const dinoz = (overrides = {}) =>
		vi.mocked(prisma.dinoz.findUnique).mockResolvedValue({
			id: 5,
			playerId: 'p1',
			unavailableReason: UnavailableReason.defending,
			castle: { clanId: 1 },
			...overrides
		} as never);
	it('removes a defending dinoz, without event', async () => {
		noEvent();
		dinoz();
		tx.clanCastle.findUnique.mockResolvedValue({ defenseOrder: [4, 5, 6] });
		await removeDefender(req({ dinozId: '5' }));
		expect(tx.dinoz.updateMany.mock.calls[0][0].data).toEqual({ castleId: null, unavailableReason: null });
		expect(tx.clanCastle.update.mock.calls[0][0].data).toEqual({ defenseOrder: { set: [4, 6] } });
	});
	it('frees a defender whose castle is gone', async () => {
		dinoz({ castle: null });
		await removeDefender(req({ dinozId: '5' }));
		expect(tx.dinoz.updateMany).toHaveBeenCalled();
	});
	it('throws when dinoz is not defending', async () => {
		dinoz({ unavailableReason: UnavailableReason.restingAttack });
		await expect(removeDefender(req({ dinozId: '5' }))).rejects.toThrow('notInDefense');
	});
});

describe('updateDefenseOrder', () => {
	beforeEach(() => {
		tx.clanCastle.findUnique.mockResolvedValue({ defender: [{ id: 1 }, { id: 2 }], defenseOrder: [1, 2] });
	});
	it('updates the defense order', async () => {
		tx.clanCastle.update.mockResolvedValue({ defender: [{ id: 1 }, { id: 2 }], defenseOrder: [2, 1] });
		const result = await updateDefenseOrder(req({}, { previousDinozIds: [1, 2], dinozIds: [2, 1] }));
		expect(result.map(defender => defender.id)).toEqual([2, 1]);
	});
	it('throws on outdated defense', async () => {
		await expect(updateDefenseOrder(req({}, { previousDinozIds: [1, 2, 3], dinozIds: [2, 1, 3] }))).rejects.toThrow(
			'outdatedDefense'
		);
	});
	it('throws on invalid order', async () => {
		await expect(updateDefenseOrder(req({}, { previousDinozIds: [1, 2], dinozIds: [2, 1, 3] }))).rejects.toThrow(
			'invalidDefenseOrder'
		);
	});
});
