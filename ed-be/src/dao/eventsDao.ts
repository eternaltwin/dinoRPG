import { GameEvent } from '@drpg/core/models/event/Events';
import { prisma } from '../prisma.js';
import type { TxClient } from './transaction.js';

export async function getPlayerEventProgression(playerId: string, event: GameEvent, season: number) {
	const informations = await prisma.events.findUnique({
		where: {
			event_season_playerId: { playerId, event, season }
		}
	});
	return informations;
}

export async function increasePlayerEventProgression(playerId: string, event: GameEvent, season: number) {
	await prisma.events.upsert({
		where: {
			event_season_playerId: { playerId, event, season }
		},
		update: {
			totalProgression: { increment: 1 },
			dailyProgression: { increment: 1 }
		},
		create: {
			totalProgression: 1,
			dailyProgression: 1,
			event: event,
			season: season,
			playerId: playerId
		}
	});
}

/**
 * Credits `points` event points to the clan the player belongs to right now, in a single statement:
 * the membership is read inside the insert, so a clanless player gets nothing (0 rows) and a player
 * who changes clan afterwards leaves these points to the clan he scored them for.
 * @returns the number of rows written (0 when the player has no clan).
 */
export async function increaseClanEventContribution(
	playerId: string,
	event: GameEvent,
	season: number,
	points: number
): Promise<number> {
	if (points <= 0) return 0;
	return prisma.$executeRaw`
		INSERT INTO "EventClanContribution" (event, season, "clanId", "playerId", points)
		SELECT ${event}::"EventType", ${season}, cm."clanId", cm."playerId", ${points}
		FROM "ClanMember" cm
		WHERE cm."playerId" = ${playerId}::uuid
		ON CONFLICT (event, season, "clanId", "playerId")
		DO UPDATE SET points = "EventClanContribution".points + EXCLUDED.points
	`;
}

/**
 * Records the closure of an event occurrence. Meant to be the first write of the closure transaction: when the
 * occurrence is already closed (or another transaction is closing it, which this insert waits for), nothing is
 * written and 0 is returned, so the caller stops before paying anything.
 */
export async function insertEventClosure(tx: TxClient, event: GameEvent, season: number): Promise<number> {
	return tx.$executeRaw`
		INSERT INTO "EventClosure" (event, season)
		VALUES (${event}::"EventType", ${season})
		ON CONFLICT (event, season) DO NOTHING
	`;
}

/** Final score of every clan with points in the occurrence: sum of the points its players scored for it. */
export async function getEventClanScores(tx: TxClient, event: GameEvent, season: number) {
	const rows: { clanId: number; clanName: string; score: bigint }[] = await tx.$queryRaw`
		SELECT c.id AS "clanId", c.name AS "clanName", SUM(ecc.points) AS score
		FROM "EventClanContribution" ecc
		INNER JOIN "Clan" c ON c.id = ecc."clanId"
		WHERE ecc.event = ${event}::"EventType" AND ecc.season = ${season}
		GROUP BY c.id, c.name
		HAVING SUM(ecc.points) > 0
	`;
	return rows.map(row => ({ ...row, score: Number(row.score) }));
}

/** Players whose personal total of the occurrence reaches `minProgression`. */
export async function getEventProgressionsFrom(tx: TxClient, event: GameEvent, season: number, minProgression: number) {
	return tx.events.findMany({
		where: { event, season, totalProgression: { gte: minProgression } },
		select: { playerId: true, totalProgression: true }
	});
}

export async function insertEventClanRanking(
	tx: TxClient,
	event: GameEvent,
	season: number,
	ranking: { clanId: number; clanName: string; rank: number; score: number }[]
) {
	if (ranking.length === 0) return;
	await tx.eventClanRanking.createMany({
		data: ranking.map(clan => ({ event, season, ...clan }))
	});
}
