import { ClanMemberRight } from '@drpg/core/models/enums/ClanMemberRight';
import { ExpectedError } from '@drpg/core/utils/ExpectedError';
import { REPAIR_MAX_STACK, REPAIR_MAX_TICKS, RepairFrequency, usefulRepairTicks } from '@drpg/core/models/clan/clanWar';
import { computeRepairCost } from '@drpg/core/models/clan/warCalculation';
import { LogType } from '@drpg/prisma';
import { Request } from 'express';
import { LOGGER } from '../context.js';
import { playerHasRightRequest } from '../dao/clansDao.js';
import { changeCastleLife, consumeTreasure, lockCastles, lockClan, WAR_TRANSACTION } from '../dao/clanWarDao.js';
import { createLog } from '../dao/logDao.js';
import { auth } from '../dao/playerDao.js';
import { prisma } from '../prisma.js';
import { scheduleJob } from '../utils/server/safeSchedule.js';
import translate from '../utils/server/translate.js';
import { computeRepairTick } from '../utils/warCalculation.js';
import { currentWar } from './clanWarEvent.js';
import { cancelJob } from './clanWarResolution.js';

export async function repairCastle(req: Request) {
	const authed = await auth(req);
	await currentWar(authed);

	if (!authed.clanId) {
		throw new ExpectedError(translate('noClan', authed));
	}
	const clanId = authed.clanId;

	const hasRight = await playerHasRightRequest(clanId, authed.id, ClanMemberRight.WAR_OFFICER);

	if (!hasRight) {
		throw new ExpectedError(translate('noRight', authed));
	}

	const { hpPerTick, frequency, tick } = req.body as {
		hpPerTick: number;
		frequency: RepairFrequency;
		tick: number;
	};

	if (!Number.isInteger(hpPerTick) || hpPerTick < 1 || hpPerTick > 10) {
		throw new ExpectedError('invalidRepairHp');
	}
	if (!Object.values(RepairFrequency).includes(frequency)) {
		throw new ExpectedError('invalidRepairFrequency');
	}
	if (!Number.isInteger(tick) || tick < 1 || tick > REPAIR_MAX_TICKS) {
		throw new ExpectedError('invalidRepairTicks');
	}

	// The lock of the castle makes simultaneous requests wait: they can neither exceed the stack nor the treasure
	const repair = await prisma.$transaction(async tx => {
		await lockCastles(tx, [clanId]);
		const castle = await tx.clanCastle.findUnique({
			where: { clanId },
			select: {
				id: true,
				currentLife: true,
				maxLife: true,
				repairs: { where: { finishedAt: null }, select: { id: true } }
			}
		});

		if (!castle) {
			throw new ExpectedError(translate('clanWar.noCastle', authed));
		}
		if (castle.currentLife <= 0) {
			throw new ExpectedError(translate('clanWar.castleDestroyed', authed));
		}
		if (castle.currentLife >= castle.maxLife) {
			throw new ExpectedError(translate('clanWar.castleFullLife', authed));
		}
		if (castle.repairs.length >= REPAIR_MAX_STACK) {
			throw new ExpectedError(translate('clanWar.repairStackFull', authed));
		}

		await lockClan(tx, clanId);
		const ingredients = await tx.clanIngredient.findMany({
			where: { clanId },
			select: { ingredientId: true, quantity: true }
		});
		const cost = computeRepairCost(hpPerTick, frequency, tick, ingredients);
		if (!cost.canAfford || !(await consumeTreasure(tx, clanId, cost))) {
			throw new ExpectedError(translate('clanWar.notEnoughIngredientsForRepair', authed));
		}

		const totalTicks = usefulRepairTicks(hpPerTick, tick);
		return tx.clanCastleRepair.create({
			data: {
				castleId: castle.id,
				hpPerTick,
				frequency,
				totalTicks,
				endsAt: new Date(Date.now() + totalTicks * frequency * 60 * 1000)
			}
		});
	}, WAR_TRANSACTION);

	scheduleRepairTicks(repair.id, frequency);

	await createLog(
		LogType.ClanWarCastleRepaired,
		authed.id,
		undefined,
		clanId,
		repair.id,
		hpPerTick,
		frequency,
		repair.totalTicks
	);
}

function scheduleRepairTicks(repairId: number, frequency: number) {
	scheduleJob(`repair_${repairId}`, { rule: `*/${frequency} * * * *` }, async () => {
		if (await applyRepairTick(repairId)) cancelJob(`repair_${repairId}`);
	});
}

/** Resumes the repairs in progress from the ticks they already applied. */
export async function resumeRepairs() {
	const repairs = await prisma.clanCastleRepair.findMany({
		where: { finishedAt: null },
		select: { id: true, frequency: true }
	});
	for (const repair of repairs) {
		scheduleRepairTicks(repair.id, repair.frequency);
		LOGGER.log(`Scheduling repair ${repair.id}.`);
	}
}

/** Applies one tick of a repair. Returns true once the repair is over, whatever the reason. */
export async function applyRepairTick(repairId: number): Promise<boolean> {
	return prisma.$transaction(async tx => {
		const target = await tx.clanCastleRepair.findUnique({
			where: { id: repairId },
			select: { castle: { select: { clanId: true } } }
		});
		// The castle is gone, its repairs with it
		if (!target) return true;

		await lockCastles(tx, [target.castle.clanId]);
		const repair = await tx.clanCastleRepair.findUnique({
			where: { id: repairId, finishedAt: null },
			include: { castle: { select: { id: true, currentLife: true, maxLife: true } } }
		});
		if (!repair) return true;

		const { heal, appliedTicks, finished } = computeRepairTick(repair, repair.castle);
		if (heal > 0) await changeCastleLife(tx, repair.castle.id, heal);
		await tx.clanCastleRepair.update({
			where: { id: repairId },
			data: { appliedTicks, finishedAt: finished ? new Date() : null }
		});
		return finished;
	}, WAR_TRANSACTION);
}
