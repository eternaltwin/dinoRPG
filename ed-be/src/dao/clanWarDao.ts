import { Prisma } from '@drpg/prisma';
import { treasureIngredient } from '@drpg/core/models/clan/clan';
import { WarCost } from '@drpg/core/models/clan/clanWar';
import { prisma } from '../prisma.js';
import { applyRankingChange, RankingUpdate } from '../utils/warCalculation.js';
import type { LocalTransactionClient } from './clansDao.js';

/**
 * Every write of a war happens in a transaction that first locks the rows it depends on, always in this order so that
 * two transactions never wait for each other: castles, wars, clans, rankings.
 * NO KEY locks: rows referencing the locked ones (history, repairs…) can still be created meanwhile.
 */
export const WAR_TRANSACTION = { maxWait: 10_000, timeout: 30_000 };

/** Locks the castles of some clans until the end of the transaction. Read them after this call. */
export async function lockCastles(tx: LocalTransactionClient, clanIds: number[]): Promise<void> {
	await tx.$queryRaw`
		SELECT id FROM "ClanCastle" WHERE "clanId" IN (${Prisma.join(clanIds)}) ORDER BY id FOR NO KEY UPDATE`;
}

export async function lockWar(tx: LocalTransactionClient, warId: string): Promise<void> {
	await tx.$queryRaw`SELECT id FROM "ClanWar" WHERE id = ${warId}::uuid FOR NO KEY UPDATE`;
}

/** Locks every open war against a clan. */
export async function lockOpenWarsAgainst(tx: LocalTransactionClient, defenderClanId: number): Promise<void> {
	await tx.$queryRaw`
		SELECT id FROM "ClanWar" WHERE "defenderClanId" = ${defenderClanId} AND "winnerClanId" IS NULL
		ORDER BY id FOR NO KEY UPDATE`;
}

/** Locks a clan, thus its treasure for the other war expenses. */
export async function lockClan(tx: LocalTransactionClient, clanId: number): Promise<void> {
	await tx.$queryRaw`SELECT id FROM "Clan" WHERE id = ${clanId} FOR NO KEY UPDATE`;
}

/** Adds (or removes) life to a castle, between 0 and its maximum. Returns its new life. */
export async function changeCastleLife(tx: LocalTransactionClient, castleId: number, change: number): Promise<number> {
	const rows = await tx.$queryRaw<{ currentLife: number }[]>`
		UPDATE "ClanCastle" SET "currentLife" = GREATEST(0, LEAST("maxLife", "currentLife" + ${change}::int))
		WHERE id = ${castleId} RETURNING "currentLife"`;
	return rows[0].currentLife;
}

/** Creates the missing rankings of some clans for a war event. */
export async function ensureWarRankings(tx: LocalTransactionClient, clanIds: number[], eventId: string) {
	return tx.clanWarRanking.createMany({
		data: [...clanIds].sort((a, b) => a - b).map(clanId => ({ clanId, eventId })),
		skipDuplicates: true
	});
}

/** Locks and reads the rankings of some clans, created when missing. */
export async function getLockedRankings(tx: LocalTransactionClient, clanIds: number[], eventId: string) {
	await ensureWarRankings(tx, clanIds, eventId);
	await tx.$queryRaw`
		SELECT id FROM clan_war_ranking WHERE "eventId" = ${eventId}::uuid AND "clanId" IN (${Prisma.join(clanIds)})
		ORDER BY "clanId" FOR NO KEY UPDATE`;
	const rankings = await tx.clanWarRanking.findMany({ where: { eventId, clanId: { in: clanIds } } });
	return new Map(rankings.map(ranking => [ranking.clanId, ranking]));
}

export async function saveRanking(
	tx: LocalTransactionClient,
	clanId: number,
	eventId: string,
	data: RankingUpdate & { castleStandingStreak?: number; castleDownStreak?: number }
) {
	await tx.clanWarRanking.update({ where: { clanId_eventId: { clanId, eventId } }, data });
}

/** Reputation of a repelled assault for the defending clan. */
export async function addRepelledPoints(tx: LocalTransactionClient, clanId: number, eventId: string, points: number) {
	const ranking = (await getLockedRankings(tx, [clanId], eventId)).get(clanId);
	if (ranking) await saveRanking(tx, clanId, eventId, applyRankingChange(ranking, { repelled: points }));
}

/**
 * Takes the ingredients of a cost from the treasure of a clan. Returns false when one is missing meanwhile: the caller
 * must then cancel the transaction.
 */
export async function consumeTreasure(tx: LocalTransactionClient, clanId: number, cost: WarCost): Promise<boolean> {
	for (const { ingredientId, quantity } of cost.ingredients) {
		const taken = await tx.clanIngredient.updateMany({
			where: { ingredientId, clanId, quantity: { gte: quantity } },
			data: { quantity: { decrement: quantity } }
		});
		if (taken.count !== 1) return false;
	}
	if (cost.totalValue > 0) {
		await tx.clan.update({
			where: { id: clanId },
			data: { treasureValue: { decrement: cost.totalValue } },
			select: { id: true }
		});
	}
	return true;
}

export async function refundTreasure(
	tx: LocalTransactionClient,
	clanId: number,
	refund: { ingredients: treasureIngredient[]; totalValue: number }
) {
	for (const { ingredientId, quantity } of refund.ingredients) {
		await tx.clanIngredient.upsert({
			where: { ingredientId_clanId: { ingredientId, clanId } },
			create: { ingredientId, clanId, quantity },
			update: { quantity: { increment: quantity } }
		});
	}
	await tx.clan.update({
		where: { id: clanId },
		data: { treasureValue: { increment: refund.totalValue } },
		select: { id: true }
	});
}

/** Locks and reads every ranking of an event, with what the Prospector looks at. */
export async function getProspectorRankings(tx: LocalTransactionClient, eventId: string) {
	await tx.$queryRaw`
		SELECT id FROM clan_war_ranking WHERE "eventId" = ${eventId}::uuid ORDER BY "clanId" FOR NO KEY UPDATE`;
	return tx.clanWarRanking.findMany({
		where: { eventId },
		orderBy: { clanId: 'asc' },
		select: {
			clanId: true,
			totalPWin: true,
			totalPLost: true,
			downtimeCount: true,
			repelledAssaults: true,
			castleStandingStreak: true,
			castleDownStreak: true,
			clan: {
				select: {
					castle: { select: { currentLife: true } },
					members: { select: { playerId: true } }
				}
			}
		}
	});
}

/** Clans that fight: a war in progress, or one over since `since` during which the castle was attacked. */
export async function getClansAtWarSince(tx: LocalTransactionClient, eventId: string, since: Date) {
	const wars = await tx.clanWar.findMany({
		where: {
			eventId,
			OR: [{ winnerClanId: null }, { endsAt: { gte: since }, assaults: { some: {} } }]
		},
		select: { attackerClanId: true, defenderClanId: true }
	});
	return new Set(wars.flatMap(war => [war.attackerClanId, war.defenderClanId]));
}

/** Recent wars that brought points to a clan against another one, whoever attacked. */
export async function countRecentVictories(
	client: LocalTransactionClient,
	clanId: number,
	opponentClanId: number,
	since: Date
): Promise<number> {
	return client.clanWar.count({
		where: {
			winnerClanId: { not: null },
			endsAt: { gte: since },
			OR: [
				{ attackerClanId: clanId, defenderClanId: opponentClanId, attackerPoints: { gt: 0 } },
				{ attackerClanId: opponentClanId, defenderClanId: clanId, defenderPoints: { gt: 0 } }
			]
		}
	});
}

/** Rankings of a clan before its first war: what `ensureWarRankings` creates. */
export async function getRankingOrDefault(client: LocalTransactionClient, clanId: number, eventId: string) {
	const ranking = await client.clanWarRanking.findUnique({ where: { clanId_eventId: { clanId, eventId } } });
	return ranking ?? { reputation: 100, totalPWin: 0, totalPLost: 0, downtimeCount: 0, repelledAssaults: 0 };
}
