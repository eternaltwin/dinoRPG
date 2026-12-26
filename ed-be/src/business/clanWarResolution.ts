import { LogType, NotificationSeverity } from '@drpg/prisma';
import { scheduledJobs } from 'node-schedule';
import { ClanShopItem, WIND_REPELLED_POINTS } from '@drpg/core/models/clan/clanShop';
import { ClanHistoryType } from '@drpg/core/models/enums/ClanHistoryType';
import {
	ClanWarAlert,
	MAX_REPELLED_POINTS_PER_WAR,
	REPEAT_WAR_DAYS,
	WAR_ENDING_ALERT_HOURS
} from '@drpg/core/models/clan/clanWar';
import type { WarEndReason } from '@drpg/core/returnTypes/ClanWar';
import { LOGGER } from '../context.js';
import type { LocalTransactionClient } from '../dao/clansDao.js';
import {
	countRecentVictories,
	getLockedRankings,
	lockCastles,
	lockOpenWarsAgainst,
	lockWar,
	refundTreasure,
	saveRanking,
	WAR_TRANSACTION
} from '../dao/clanWarDao.js';
import { createLog } from '../dao/logDao.js';
import { createNotification } from '../dao/notificationDao.js';
import { prisma } from '../prisma.js';
import { scheduleJob } from '../utils/server/safeSchedule.js';
import {
	applyRankingChange,
	computeCastleDestroyedResult,
	computeDamageShares,
	computeDefendedResult,
	computeRefundIngredients,
	computeRepeatFactor,
	computeWarRefund
} from '../utils/warCalculation.js';

const HOUR_MS = 60 * 60 * 1000;

const warSideSelect = {
	select: { id: true, name: true, leaderId: true, members: { select: { playerId: true } } }
} as const;

const resolvedWarSelect = {
	id: true,
	eventId: true,
	endsAt: true,
	cost: true,
	isCastleDestroyed: true,
	attacker: warSideSelect,
	defender: warSideSelect,
	assaults: { select: { damage: true } }
} as const;

function findOpenWars(tx: LocalTransactionClient, where: { id: string } | { defenderClanId: number }) {
	return tx.clanWar.findMany({ where: { ...where, winnerClanId: null }, select: resolvedWarSelect });
}

type OpenWar = Awaited<ReturnType<typeof findOpenWars>>[number];

export type ResolvedWar = Pick<OpenWar, 'id' | 'attacker' | 'defender'> & {
	reason: WarEndReason;
	winnerClanId: number;
	attackerPoints: number;
};

/** What a resolution changed, to be announced once its transaction is committed. */
export type WarResolution = { wars: ResolvedWar[]; destroyedBy: string | null; finishedRepairs: number[] };

export function cancelJob(name: string) {
	const job = scheduledJobs[name];
	if (job) {
		LOGGER.log(`Job ${name} is canceled.`);
		job.cancel();
	}
}

function cancelWarJobs(warId: string) {
	cancelJob(`war_${warId}`);
	cancelJob(`war_ending_${warId}`);
}

/** Closes every repair of a castle. Returns their ids, whose jobs must be canceled. */
export async function finishRepairs(tx: LocalTransactionClient, castleId: number): Promise<number[]> {
	const repairs = await tx.clanCastleRepair.findMany({
		where: { castleId, finishedAt: null },
		select: { id: true }
	});
	await tx.clanCastleRepair.updateMany({
		where: { id: { in: repairs.map(repair => repair.id) } },
		data: { finishedAt: new Date() }
	});
	return repairs.map(repair => repair.id);
}

/** Date from which the past victories over a clan reduce the points of the next ones. */
export function repeatWarSince(now = new Date()): Date {
	return new Date(now.getTime() - REPEAT_WAR_DAYS * 24 * HOUR_MS);
}

/**
 * Ends every war against a destroyed castle at once: the points are shared between its attackers. The castle must be
 * locked by the caller.
 */
export async function resolveDestroyedCastle(
	tx: LocalTransactionClient,
	destroyerWarId: string,
	defenderClanId: number
): Promise<WarResolution | null> {
	await lockOpenWarsAgainst(tx, defenderClanId);
	const wars = await findOpenWars(tx, { defenderClanId });
	const destroyerWar = wars.find(war => war.id === destroyerWarId);
	if (!destroyerWar) return null;

	const now = new Date();
	const { eventId, defender } = destroyerWar;
	const repeatFactors = new Map<string, number>();
	for (const war of wars) {
		const victories = await countRecentVictories(tx, war.attacker.id, defender.id, repeatWarSince(now));
		repeatFactors.set(war.id, computeRepeatFactor(victories));
	}

	const shares = computeDamageShares(
		wars.map(war => ({ warId: war.id, damage: war.assaults.reduce((sum, assault) => sum + assault.damage, 0) })),
		destroyerWarId
	);
	for (const war of [...wars].sort((a, b) => a.attacker.id - b.attacker.id)) {
		if (war.id === destroyerWarId) continue;
		const refund = computeRefundIngredients(computeWarRefund(war.cost, shares.get(war.id)!));
		if (refund.totalValue > 0) await refundTreasure(tx, war.attacker.id, refund);
	}

	const rankings = await getLockedRankings(tx, [defender.id, ...wars.map(war => war.attacker.id)], eventId);
	const defenderRanking = rankings.get(defender.id)!;
	const result = computeCastleDestroyedResult(
		defenderRanking.reputation,
		wars.map(war => ({
			warId: war.id,
			reputation: rankings.get(war.attacker.id)!.reputation,
			share: shares.get(war.id)!,
			repeatFactor: repeatFactors.get(war.id)!
		})),
		destroyerWarId
	);

	const resolvedWars: ResolvedWar[] = [];
	for (const war of wars) {
		const points = result.points.get(war.id)!;
		const destroyer = war.id === destroyerWarId;
		const reason = destroyer ? 'castleDestroyed' : 'stolen';
		// The history keeps the defender as the winner of the stolen wars
		const winnerClanId = destroyer ? war.attacker.id : defender.id;
		await tx.clanWar.update({
			where: { id: war.id },
			data: {
				winnerClanId,
				endReason: reason,
				isCastleDestroyed: destroyer,
				endsAt: war.endsAt < now ? war.endsAt : now,
				attackerPoints: points
			},
			select: { id: true }
		});
		const attackerRanking = rankings.get(war.attacker.id)!;
		if (points > 0) {
			await saveRanking(tx, war.attacker.id, eventId, applyRankingChange(attackerRanking, { pWin: points }));
		}
		resolvedWars.push({ ...war, reason, winnerClanId, attackerPoints: points });
	}
	await saveRanking(
		tx,
		defender.id,
		eventId,
		applyRankingChange(defenderRanking, {
			pLost: result.defenderLoss,
			downtimeCount: defenderRanking.downtimeCount + 1
		})
	);

	const castle = await tx.clanCastle.findUnique({ where: { clanId: defender.id }, select: { id: true } });
	return {
		wars: resolvedWars,
		destroyedBy: destroyerWar.attacker.name,
		finishedRepairs: castle ? await finishRepairs(tx, castle.id) : []
	};
}

/** Ends a war whose castle still stands: the defender wins. */
async function resolveDefendedWar(
	tx: LocalTransactionClient,
	war: OpenWar,
	reason: Exclude<WarEndReason, 'castleDestroyed' | 'stolen'>
): Promise<WarResolution> {
	const now = new Date();
	const { attacker, defender, eventId } = war;
	const victories = await countRecentVictories(tx, defender.id, attacker.id, repeatWarSince(now));
	const rankings = await getLockedRankings(tx, [attacker.id, defender.id], eventId);
	const attackerRanking = rankings.get(attacker.id)!;
	const defenderRanking = rankings.get(defender.id)!;
	const hasAssaults = war.assaults.length > 0;
	const { attackerLoss, defenderPoints } = computeDefendedResult({
		attackerReputation: attackerRanking.reputation,
		defenderReputation: defenderRanking.reputation,
		hasAssaults,
		repeatFactor: computeRepeatFactor(victories)
	});

	await tx.clanWar.update({
		where: { id: war.id },
		data: {
			winnerClanId: defender.id,
			endReason: reason,
			isCastleDestroyed: false,
			endsAt: war.endsAt < now ? war.endsAt : now,
			defenderPoints
		},
		select: { id: true }
	});
	await saveRanking(tx, attacker.id, eventId, applyRankingChange(attackerRanking, { pLost: attackerLoss }));
	if (hasAssaults) {
		await saveRanking(
			tx,
			defender.id,
			eventId,
			applyRankingChange(defenderRanking, { pWin: defenderPoints, downtimeCount: 0 })
		);
	}
	return {
		wars: [{ ...war, reason, winnerClanId: defender.id, attackerPoints: 0 }],
		destroyedBy: null,
		finishedRepairs: []
	};
}

/**
 * Resolves a war once: its winner, the rankings and the other wars it ends are written in one transaction, under the
 * lock of the war. A second call (job and castle destruction, restart) finds the war resolved and stops; a failure
 * leaves it unresolved. Returns false when the war was already over.
 */
export async function resolveClanWar(
	warId: string,
	reason: Exclude<WarEndReason, 'castleDestroyed' | 'stolen'>
): Promise<boolean> {
	const resolution = await prisma.$transaction(async tx => {
		const war = await tx.clanWar.findUnique({ where: { id: warId }, select: { defenderClanId: true } });
		if (!war) return null;
		await lockCastles(tx, [war.defenderClanId]);
		await lockWar(tx, warId);
		const [openWar] = await findOpenWars(tx, { id: warId });
		if (!openWar) return null;
		// Left by a version that marked the destruction before resolving the war
		if (openWar.isCastleDestroyed) return resolveDestroyedCastle(tx, warId, war.defenderClanId);
		return resolveDefendedWar(tx, openWar, reason);
	}, WAR_TRANSACTION);

	if (!resolution) {
		LOGGER.log(`War ${warId} is already resolved.`);
		return false;
	}
	await announceResolution(resolution);
	return true;
}

/** Job of the end of a war. A failure is logged: the next start of the server tries again. */
export async function resolveExpiredWar(warId: string) {
	try {
		await resolveClanWar(warId, 'expiration');
	} catch (err) {
		LOGGER.error(`Cannot resolve war ${warId}: ${err}`);
	}
}

/** Resolves every open war of an event that is over. Does nothing for those already resolved. */
export async function closeEventWars(eventId: string): Promise<void> {
	const wars = await prisma.clanWar.findMany({
		where: { eventId, winnerClanId: null },
		orderBy: { endsAt: 'asc' },
		select: { id: true }
	});
	for (const war of wars) {
		await resolveClanWar(war.id, 'eventClosed');
		cancelWarJobs(war.id);
	}
}

/** Jobs, history, notifications and logs of resolved wars. The wars are over whatever happens here. */
export async function announceResolution({ wars, destroyedBy, finishedRepairs }: WarResolution) {
	finishedRepairs.forEach(repairId => cancelJob(`repair_${repairId}`));
	for (const war of wars) {
		cancelWarJobs(war.id);
		LOGGER.log(`War ${war.id} is over: ${war.reason}.`);
		try {
			await announceWarEnd(war, destroyedBy);
		} catch (err) {
			LOGGER.error(`Cannot announce the end of war ${war.id}: ${err}`);
		}
	}
}

async function announceWarEnd(war: ResolvedWar, destroyedBy: string | null) {
	const { attacker, defender, reason } = war;
	const logValues = [war.id, war.winnerClanId, reason] as const;

	if (reason === 'stolen') {
		// The points of its damage go to the whole clan; without any, its leader learns that the castle is gone
		const shared = war.attackerPoints > 0;
		const type = shared ? ClanHistoryType.WAR_SHARED : ClanHistoryType.WAR_STOLEN;
		const params = { defenderName: defender.name, destroyedBy, ...(shared && { points: war.attackerPoints }) };
		await addClanHistory(attacker.id, attacker.leaderId, type, params);
		const recipients = shared ? attacker.members : [{ playerId: attacker.leaderId }];
		await notifyMembers({ id: attacker.id, members: recipients }, { clanEvent: type, ...params });
		await createLog(LogType.ClanWarResolved, attacker.leaderId, undefined, ...logValues);
		return;
	}

	const [attackerType, defenderType] =
		reason === 'castleDestroyed'
			? [ClanHistoryType.WAR_WON, ClanHistoryType.WAR_LOSED]
			: [reason === 'forfeit' ? ClanHistoryType.WAR_FORFEIT : ClanHistoryType.WAR_LOSE, ClanHistoryType.WAR_DEFENDED];

	await addClanHistory(attacker.id, attacker.leaderId, attackerType, { name: defender.name });
	await addClanHistory(defender.id, defender.leaderId, defenderType, { name: attacker.name });
	await Promise.all([
		notifyMembers(attacker, { clanEvent: attackerType, targetClan: defender.name }),
		notifyMembers(defender, { clanEvent: defenderType, targetClan: attacker.name }),
		createLog(LogType.ClanWarResolved, attacker.leaderId, undefined, ...logValues),
		createLog(LogType.ClanWarResolved, defender.leaderId, undefined, ...logValues)
	]);
}

export async function addClanHistory(
	clanId: number,
	authorId: string,
	type: ClanHistoryType,
	message: Record<string, unknown>
) {
	await prisma.clanHistory.create({
		data: {
			clan: { connect: { id: clanId } },
			author: { connect: { id: authorId } },
			type,
			authorMessage: JSON.stringify(message)
		},
		select: { id: true }
	});
}

type NotifiedClan = { id: number; members: { playerId: string }[] };

/** Notifies the members of a clan, with a link to the page of the war if given, else to the history of the clan. */
export async function notifyMembers(
	clan: NotifiedClan,
	message: { clanEvent: ClanHistoryType | ClanWarAlert } & Record<string, unknown>,
	warId?: string
) {
	const link = warId ? `/clan/${clan.id}/war/${warId}` : `/clan/${clan.id}/history`;
	await Promise.all(
		clan.members.map(member =>
			createNotification(member.playerId, JSON.stringify(message), NotificationSeverity.clanWar, link)
		)
	);
}

/** Plans the end of a war and the alert that precedes it. */
export function scheduleWarJobs(warId: string, endsAt: Date) {
	scheduleJob(`war_${warId}`, endsAt, () => resolveExpiredWar(warId));
	const alertAt = new Date(endsAt.getTime() - WAR_ENDING_ALERT_HOURS * HOUR_MS);
	if (alertAt > new Date()) {
		scheduleJob(`war_ending_${warId}`, alertAt, () => alertWarEnding(warId));
	}
}

/** Tells both clans that their war ends soon, once. */
export async function alertWarEnding(warId: string) {
	const claimed = await prisma.clanWar.updateMany({
		where: { id: warId, winnerClanId: null, endingAlertSent: false },
		data: { endingAlertSent: true }
	});
	if (claimed.count !== 1) return;

	const war = await prisma.clanWar.findUnique({
		where: { id: warId },
		select: { endsAt: true, attacker: warSideSelect, defender: warSideSelect }
	});
	if (!war) return;
	const hours = Math.max(1, Math.round((war.endsAt.getTime() - Date.now()) / HOUR_MS));
	const alert = { clanEvent: ClanWarAlert.ENDING_SOON, hours };
	await Promise.all([
		notifyMembers(war.attacker, { ...alert, targetClan: war.defender.name }, warId),
		notifyMembers(war.defender, { ...alert, targetClan: war.attacker.name }, warId)
	]);
}

/** Reputation of a repelled assault, from the points already won this way during the war. */
export function computeRepelledPoints(alreadyWon: number, spells: readonly string[]): number {
	const points = spells.includes(ClanShopItem.WIND) ? WIND_REPELLED_POINTS : 1;
	return Math.max(0, Math.min(points, MAX_REPELLED_POINTS_PER_WAR - alreadyWon));
}
