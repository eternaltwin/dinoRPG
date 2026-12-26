import { ClanMemberRight } from '@drpg/core/models/enums/ClanMemberRight';
import { ClanHistoryType } from '@drpg/core/models/enums/ClanHistoryType';
import { Castle, Defender } from '@drpg/core/models/clan/clan';
import { computeTreasureCost } from '@drpg/core/models/clan/warCalculation';
import { ExpectedError, OutdatedError } from '@drpg/core/utils/ExpectedError';
import { LogType, ServerAction } from '@drpg/prisma';
import { UnavailableReason } from '@drpg/prisma/enums';
import equal from 'fast-deep-equal';
import { Request } from 'express';
import { playerHasRightRequest } from '../dao/clansDao.js';
import { consumeTreasure, ensureWarRankings, lockCastles, lockClan, WAR_TRANSACTION } from '../dao/clanWarDao.js';
import { createLog } from '../dao/logDao.js';
import { auth } from '../dao/playerDao.js';
import { prisma } from '../prisma.js';
import translate from '../utils/server/translate.js';
import { getRandomArrayElement } from '../utils/tools.js';
import { currentWar } from './clanWarEvent.js';
import { addClanHistory, cancelJob, finishRepairs } from './clanWarResolution.js';

const defenderSelect = { id: true, name: true, display: true, maxLife: true, life: true, level: true } as const;

/** Builds the castle of the clan, or rebuilds it elsewhere once destroyed. */
export async function buildClanCastle(req: Request) {
	const authed = await auth(req);
	const { id: eventId, config, settings } = await currentWar(authed);

	if (!authed.clanId) {
		throw new ExpectedError(translate('noClan', authed));
	}
	const clanId = authed.clanId;

	const hasRight = await playerHasRightRequest(clanId, authed.id, ClanMemberRight.CLAN_BUILD_CASTLE);

	if (!hasRight) {
		throw new ExpectedError(translate('noRight', authed));
	}

	const { isRebuild, finishedRepairs } = await prisma.$transaction(async tx => {
		// Nothing to lock for a first castle: the lock of the clan makes simultaneous builds wait for each other
		await lockCastles(tx, [clanId]);
		await lockClan(tx, clanId);
		const destroyed = await tx.clanCastle.findUnique({
			where: { clanId },
			select: { id: true, currentLife: true, placeId: true }
		});
		if (destroyed && destroyed.currentLife > 0) {
			throw new ExpectedError(translate('clanWar.castleAlreadyBuilt', authed));
		}

		const ingredients = await tx.clanIngredient.findMany({
			where: { clanId },
			select: { ingredientId: true, quantity: true }
		});
		const cost = computeTreasureCost(destroyed ? settings.castleRebuildCost : settings.castleBuildCost, ingredients);
		if (!cost.canAfford || !(await consumeTreasure(tx, clanId, cost))) {
			throw new ExpectedError(translate('clanWar.notEnoughIngredientsForCastle', authed, { cost: cost.trueValue }));
		}

		let finishedRepairs: number[] = [];
		if (destroyed) {
			const otherPlaces = config.warPlaces.filter(place => place !== destroyed.placeId);
			finishedRepairs = await finishRepairs(tx, destroyed.id);
			// The defenders that survived are still where the old castle was
			await tx.dinoz.updateMany({
				where: { castleId: destroyed.id },
				data: { castleId: null, unavailableReason: null }
			});
			await tx.clanCastle.update({
				where: { id: destroyed.id },
				data: {
					placeId: getRandomArrayElement(otherPlaces.length > 0 ? otherPlaces : config.warPlaces),
					currentLife: Math.min(settings.castleRebuildLife, settings.castleLife),
					maxLife: settings.castleLife,
					defenseOrder: [],
					alertsSent: [],
					protectedUntil: new Date(Date.now() + settings.truceHours * 60 * 60 * 1000)
				},
				select: { id: true }
			});
		} else {
			await tx.clanCastle.create({
				data: {
					clanId,
					placeId: getRandomArrayElement(config.warPlaces),
					currentLife: settings.castleLife,
					maxLife: settings.castleLife
				},
				select: { id: true }
			});
		}
		// The ranking belongs to the event: a castle kept or rebuilt from a previous event needs one too
		await ensureWarRankings(tx, [clanId], eventId);
		return { isRebuild: destroyed !== null, finishedRepairs };
	}, WAR_TRANSACTION);

	finishedRepairs.forEach(repairId => cancelJob(`repair_${repairId}`));
	await addClanHistory(clanId, authed.id, isRebuild ? ClanHistoryType.CASTLE_REBUILD : ClanHistoryType.CASTLE_BUILD, {
		name: authed.name
	});
	await createLog(LogType.ClanWarCastleBuilt, authed.id, undefined, clanId, isRebuild ? 'rebuild' : 'build');
}

export async function castleStatus(req: Request): Promise<Castle | null> {
	const authed = await auth(req);
	if (!authed.clanId) {
		throw new ExpectedError(translate('noClan', authed));
	}
	const castle = await prisma.clanCastle.findUnique({
		where: { clanId: authed.clanId },
		select: {
			maxLife: true,
			currentLife: true,
			protectedUntil: true,
			defenseOrder: true,
			defender: { select: defenderSelect },
			repairs: { where: { finishedAt: null } }
		}
	});

	if (!castle) {
		return castle;
	}

	const prospectorState = await prisma.serverState.findUnique({
		where: { action: ServerAction.prospector }
	});

	return {
		...castle,
		defender: await getSortedDefenders(castle.defender, castle.defenseOrder),
		nextProspectorVisit: prospectorState?.nextCheck ?? null
	};
}

/**
 * @summary Retrieve the defense in the correct order
 * @param defenders The defenders of the castle
 * @param defenseOrder The ids of the sorted defense
 * @description Remove duplicates from the defenseOrder and add missing defenders to
 * retrieve the correct sorted defense
 * @returns An array of defenders
 */
export async function getSortedDefenders<T extends Pick<Defender, 'id'>>(
	defenders: T[],
	defenseOrder: number[]
): Promise<T[]> {
	defenseOrder = [...new Set(defenseOrder)]; // Remove duplicates, keep the first appearance
	const foundDefenders = defenseOrder.map(id => defenders.find(d => d.id === id)).filter(d => d !== undefined);
	const missingDefenders = defenders.filter(d => !defenseOrder.includes(d.id)).sort((a, b) => a.id - b.id);
	return foundDefenders.concat(missingDefenders);
}

export async function addDefender(req: Request) {
	const authed = await auth(req);
	const currentWarEvent = await currentWar(authed);
	if (!authed.clanId) {
		throw new ExpectedError(translate('noClan', authed));
	}
	const dinoz = await prisma.dinoz.findUnique({
		where: { id: +req.params.dinozId },
		select: { id: true, life: true, placeId: true, playerId: true, unavailableReason: true }
	});

	if (!dinoz) {
		throw new ExpectedError(translate('dinozNotFound', authed, { id: +req.params.dinozId }));
	}
	if (dinoz.playerId !== authed.id) {
		throw new ExpectedError(translate('error.notYourDinoz', authed));
	}
	if (dinoz.unavailableReason || dinoz.life <= 0) {
		throw new ExpectedError(translate('DinozIsDead', authed));
	}

	const clanId = authed.clanId;

	// The lock of the castle makes the simultaneous changes of the defense line and the assaults wait for each other
	const defendLine = await prisma.$transaction(async tx => {
		await lockCastles(tx, [clanId]);
		const castle = await tx.clanCastle.findUnique({
			where: { clanId },
			select: { placeId: true, currentLife: true, defender: { select: { id: true } } }
		});

		if (!castle) {
			throw new ExpectedError(translate('clanWar.noCastle', authed));
		}
		if (castle.currentLife <= 0) {
			throw new ExpectedError(translate('clanWar.castleDestroyed', authed));
		}
		if (castle.placeId !== dinoz.placeId) {
			throw new ExpectedError(translate('error.dinozWrongLocation', authed));
		}
		if (castle.defender.length >= currentWarEvent.config.fight.defenderActiveMax) {
			throw new ExpectedError(translate('clanWar.defenderActiveMax', authed));
		}
		if (castle.defender.some(d => d.id === dinoz.id)) {
			throw new ExpectedError(translate('clanWar.alreadyInDefense', authed));
		}

		const line = await tx.clanCastle.update({
			where: { clanId },
			data: { defender: { connect: { id: dinoz.id } }, defenseOrder: { push: dinoz.id } },
			select: { defender: { select: defenderSelect } }
		});

		// The dinoz may have moved or started something else meanwhile
		const stationed = await tx.dinoz.updateMany({
			where: { id: dinoz.id, unavailableReason: null, life: { gt: 0 }, placeId: castle.placeId },
			data: { unavailableReason: UnavailableReason.defending }
		});
		if (stationed.count !== 1) {
			throw new ExpectedError(translate('DinozIsDead', authed));
		}

		return line;
	}, WAR_TRANSACTION);
	await createLog(LogType.ClanWarDefenderAdded, authed.id, dinoz.id, clanId);
	return defendLine;
}

/** Frees a defending dinoz, whatever became of the event, of the castle or of the clan of its owner. */
export async function removeDefender(req: Request) {
	const authed = await auth(req);

	const dinoz = await prisma.dinoz.findUnique({
		where: { id: +req.params.dinozId },
		select: { id: true, playerId: true, unavailableReason: true, castle: { select: { clanId: true } } }
	});

	if (!dinoz) {
		throw new ExpectedError(translate('dinozNotFound', authed, { id: +req.params.dinozId }));
	}

	if (dinoz.playerId !== authed.id) {
		throw new ExpectedError(translate('error.notYourDinoz', authed));
	}

	// Only clear the unavailable state of a dinoz that is actually defending,
	// otherwise this endpoint could be used to clear other reasons (e.g. attack cooldown).
	if (dinoz.unavailableReason !== UnavailableReason.defending) {
		throw new ExpectedError(translate('clanWar.notInDefense', authed));
	}

	const castleClanId = dinoz.castle?.clanId;
	const defendLine = await prisma.$transaction(async tx => {
		if (castleClanId !== undefined) await lockCastles(tx, [castleClanId]);
		const freed = await tx.dinoz.updateMany({
			where: { id: dinoz.id, unavailableReason: UnavailableReason.defending },
			data: { castleId: null, unavailableReason: null }
		});
		if (freed.count !== 1) {
			throw new ExpectedError(translate('clanWar.notInDefense', authed));
		}
		if (castleClanId === undefined) return { defender: [], defenseOrder: [] };

		const castle = await tx.clanCastle.findUnique({ where: { clanId: castleClanId }, select: { defenseOrder: true } });
		if (!castle) return { defender: [], defenseOrder: [] };
		return tx.clanCastle.update({
			where: { clanId: castleClanId },
			data: { defenseOrder: { set: castle.defenseOrder.filter(id => id !== dinoz.id) } },
			select: { defenseOrder: true, defender: { select: defenderSelect } }
		});
	}, WAR_TRANSACTION);

	await createLog(LogType.ClanWarDefenderRemoved, authed.id, dinoz.id, castleClanId ?? '');

	return defendLine;
}

export async function updateDefenseOrder(req: Request): Promise<Defender[]> {
	const authed = await auth(req);

	if (!authed.clanId) {
		throw new ExpectedError(translate('noClan', authed));
	}
	const clanId = authed.clanId;

	const hasRight = await playerHasRightRequest(clanId, authed.id, ClanMemberRight.WAR_OFFICER);

	if (!hasRight) {
		throw new ExpectedError(translate('noRight', authed));
	}

	const { previousDinozIds, dinozIds } = req.body as { previousDinozIds: number[]; dinozIds: number[] };

	const updatedCastle = await prisma.$transaction(async tx => {
		await lockCastles(tx, [clanId]);
		const castle = await tx.clanCastle.findUnique({
			where: { clanId },
			select: { defender: { select: { id: true } }, defenseOrder: true }
		});

		if (!castle) {
			throw new ExpectedError(translate('clanWar.noCastle', authed));
		}

		const currentOrder = (await getSortedDefenders(castle.defender, castle.defenseOrder)).map(d => d.id);
		if (!equal(previousDinozIds, currentOrder)) {
			throw new OutdatedError(translate('clanWar.outdatedDefense', authed));
		}

		if (!equal([...currentOrder].sort(), [...dinozIds].sort())) {
			throw new ExpectedError('invalidDefenseOrder');
		}

		return tx.clanCastle.update({
			where: { clanId },
			data: { defenseOrder: dinozIds },
			select: { defenseOrder: true, defender: { select: defenderSelect } }
		});
	}, WAR_TRANSACTION);

	await createLog(LogType.ClanWarDefenseOrderUpdated, authed.id, undefined, clanId, dinozIds.join(','));

	return await getSortedDefenders(updatedCastle.defender, updatedCastle.defenseOrder);
}
