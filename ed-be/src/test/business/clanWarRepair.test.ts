import { describe, it, expect, vi, beforeEach } from 'vitest';
import { makeRequest } from '../helpers/req.js';

vi.mock('../../context.js', () => ({ LOGGER: { log: vi.fn(), error: vi.fn() } }));
vi.mock('../../dao/clansDao.js', () => ({ playerHasRightRequest: vi.fn() }));
vi.mock('../../dao/clanWarDao.js', () => ({
	WAR_TRANSACTION: {},
	changeCastleLife: vi.fn(),
	consumeTreasure: vi.fn(),
	lockCastles: vi.fn(),
	lockClan: vi.fn()
}));
vi.mock('../../business/clanWarResolution.js', () => ({ cancelJob: vi.fn() }));
vi.mock('../../dao/playerDao.js', () => ({ auth: vi.fn() }));
vi.mock('../../dao/logDao.js', () => ({ createLog: vi.fn() }));
vi.mock('../../utils/server/translate.js', () => ({ default: (k: string) => k }));
vi.mock('node-schedule', () => ({ scheduleJob: vi.fn(), scheduledJobs: {} }));
const tx = vi.hoisted(() => ({
	clanCastle: { findUnique: vi.fn() },
	clanIngredient: { findMany: vi.fn() },
	clanCastleRepair: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn() }
}));
vi.mock('../../prisma.js', () => ({
	prisma: {
		clanEvent: { findFirst: vi.fn() },
		clanCastleRepair: { findMany: vi.fn() },
		$transaction: vi.fn((run: (client: unknown) => unknown) => run(tx))
	}
}));

import { scheduleJob } from 'node-schedule';
import { prisma } from '../../prisma.js';
import { auth } from '../../dao/playerDao.js';
import { playerHasRightRequest } from '../../dao/clansDao.js';
import { changeCastleLife, consumeTreasure } from '../../dao/clanWarDao.js';
import { cancelJob } from '../../business/clanWarResolution.js';
import { applyRepairTick, repairCastle, resumeRepairs } from '../../business/clanWarRepair.js';

const repair = (body = {}) => repairCastle(makeRequest({ body: { hpPerTick: 5, frequency: 15, tick: 15, ...body } }));

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(auth).mockResolvedValue({ id: 'p1', name: 'Bob', clanId: 1 } as never);
	vi.mocked(playerHasRightRequest).mockResolvedValue(true as never);
	vi.mocked(consumeTreasure).mockResolvedValue(true);
	vi.mocked(prisma.clanEvent.findFirst).mockResolvedValue({ id: 'ev1', endDate: new Date(), config: '{}' } as never);
	tx.clanCastle.findUnique.mockResolvedValue({ id: 7, currentLife: 100, maxLife: 300, repairs: [{ id: 1 }] });
	tx.clanIngredient.findMany.mockResolvedValue([{ ingredientId: 1, quantity: 1000 }]);
	tx.clanCastleRepair.create.mockImplementation(async ({ data }) => ({ id: 9, ...data }));
});

describe('repairCastle', () => {
	it('starts a repair paid by the treasure', async () => {
		await repair();
		expect(consumeTreasure).toHaveBeenCalledWith(tx, 1, expect.objectContaining({ canAfford: true }));
		expect(tx.clanCastleRepair.create.mock.calls[0][0].data).toMatchObject({ castleId: 7, totalTicks: 15 });
		expect(scheduleJob).toHaveBeenCalledWith('repair_9', { rule: '*/15 * * * *' }, expect.any(Function));
	});
	it('keeps only the ticks that restore life', async () => {
		await repair({ hpPerTick: 10 });
		expect(tx.clanCastleRepair.create.mock.calls[0][0].data.totalTicks).toBe(8);
	});
	it('refuses a full stack, a full castle and a destroyed one', async () => {
		const castle = { id: 7, currentLife: 100, maxLife: 300, repairs: [] };
		tx.clanCastle.findUnique.mockResolvedValue({ ...castle, repairs: [{ id: 1 }, { id: 2 }] });
		await expect(repair()).rejects.toThrow('repairStackFull');
		tx.clanCastle.findUnique.mockResolvedValue({ ...castle, currentLife: 300 });
		await expect(repair()).rejects.toThrow('castleFullLife');
		tx.clanCastle.findUnique.mockResolvedValue({ ...castle, currentLife: 0 });
		await expect(repair()).rejects.toThrow('castleDestroyed');
	});
	it('creates nothing when the treasure is not enough', async () => {
		vi.mocked(consumeTreasure).mockResolvedValue(false);
		await expect(repair()).rejects.toThrow('notEnoughIngredientsForRepair');
		expect(tx.clanCastleRepair.create).not.toHaveBeenCalled();
	});
	it('refuses invalid values and a missing event', async () => {
		await expect(repair({ hpPerTick: 1.5 })).rejects.toThrow('invalidRepairHp');
		await expect(repair({ frequency: 2 })).rejects.toThrow('invalidRepairFrequency');
		await expect(repair({ tick: 16 })).rejects.toThrow('invalidRepairTicks');
		vi.mocked(prisma.clanEvent.findFirst).mockResolvedValue(null as never);
		await expect(repair()).rejects.toThrow('noEvent');
	});
});

describe('applyRepairTick', () => {
	/** Repair and castle in memory. */
	function givenRepair(values: { hpPerTick: number; totalTicks: number; appliedTicks: number }, currentLife = 100) {
		const castle = { id: 7, clanId: 1, currentLife, maxLife: 300 };
		const row = { id: 9, finishedAt: null as Date | null, castle, ...values };
		tx.clanCastleRepair.findUnique.mockImplementation(async ({ where }) =>
			where.finishedAt === null && row.finishedAt ? null : { ...row, castle: { ...castle } }
		);
		tx.clanCastleRepair.update.mockImplementation(async ({ data }) => Object.assign(row, data));
		vi.mocked(changeCastleLife).mockImplementation(async (_tx, _id, change) => (castle.currentLife += change));
		return { castle, row };
	}
	const runAll = async () => {
		let ticks = 1;
		while (!(await applyRepairTick(9))) ticks++;
		return ticks;
	};

	it('closes the repair once its 75 life points are restored', async () => {
		const { castle, row } = givenRepair({ hpPerTick: 10, totalTicks: 15, appliedTicks: 0 });
		expect(await runAll()).toBe(8);
		expect(castle.currentLife).toBe(175);
		expect(row.finishedAt).toBeInstanceOf(Date);
		// A late job changes nothing
		expect(await applyRepairTick(9)).toBe(true);
		expect(castle.currentLife).toBe(175);
	});
	it('resumes from the ticks already applied', async () => {
		const { castle } = givenRepair({ hpPerTick: 5, totalTicks: 15, appliedTicks: 12 });
		expect(await runAll()).toBe(3);
		expect(castle.currentLife).toBe(115);
	});
	it('closes the repair of a destroyed castle without healing it', async () => {
		const { castle, row } = givenRepair({ hpPerTick: 5, totalTicks: 15, appliedTicks: 2 }, 0);
		expect(await applyRepairTick(9)).toBe(true);
		expect(castle.currentLife).toBe(0);
		expect(row).toMatchObject({ appliedTicks: 2, finishedAt: expect.any(Date) });
	});
	it('stops when the castle was deleted', async () => {
		tx.clanCastleRepair.findUnique.mockResolvedValue(null);
		expect(await applyRepairTick(9)).toBe(true);
	});
	it('cancels its job once over', async () => {
		givenRepair({ hpPerTick: 5, totalTicks: 15, appliedTicks: 13 });
		vi.mocked(prisma.clanCastleRepair.findMany).mockResolvedValue([{ id: 9, frequency: 15 }] as never);
		await resumeRepairs();
		const job = (vi.mocked(scheduleJob).mock.calls[0] as unknown[])[2] as () => Promise<void>;
		await job();
		expect(cancelJob).not.toHaveBeenCalled();
		await job();
		expect(cancelJob).toHaveBeenCalledWith('repair_9');
	});
});
