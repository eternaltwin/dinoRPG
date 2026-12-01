import { GameEvent } from '@drpg/core/models/event/Events';
import { prisma } from '../prisma.js';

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
