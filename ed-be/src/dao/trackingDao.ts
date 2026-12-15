import { GetStatRankingsResponse } from '@drpg/core/returnTypes/Ranking';
import { prisma } from '../prisma.js';
import { Prisma } from '@drpg/prisma';
import { markPlayerStats } from '../utils/server/activityQueue.js';
import { StatTracking } from '@drpg/core/models/enums/statTracking';

export function setSpecificStat(stat: string, playerId: string, quantity: number) {
	if (quantity === 0) {
		return;
	}
	markPlayerStats(playerId);
	return prisma.playerTracking.upsert({
		where: { stat_playerId: { stat, playerId } },
		update: {
			quantity: { increment: quantity }
		},
		create: {
			stat: stat,
			quantity: quantity,
			playerId: playerId
		}
	});
}

export function deleteStat(stat: string, playerId: string) {
	markPlayerStats(playerId, stat);
	return prisma.playerTracking.delete({
		where: { stat_playerId: { stat, playerId } }
	});
}

export async function getEveryStatTop3() {
	const top3: GetStatRankingsResponse = await prisma.$queryRaw`
		SELECT s.stat, s."playerId", s.quantity, p.name AS "playerName"
		FROM (
			SELECT stat, "playerId", quantity,
				ROW_NUMBER() OVER (PARTITION BY stat ORDER BY quantity DESC) AS row_number
			FROM "playerTracking"
			WHERE stat IN (${Prisma.join(Object.values(StatTracking))}) AND quantity > 1
		) AS s
		LEFT JOIN "player" p ON s."playerId" = p.id
		WHERE s.row_number <= 3
		ORDER BY s.stat, s.quantity DESC;
	`;

	return top3;
}

export interface TrackedPlayer {
	id: string;
	playerTracking: { stat: string; quantity: number }[];
}

/**
 * Every stat of some players: either the given ones, or the `take` first ones with any stat whose id follows `after`.
 */
export function getTrackedPlayers(
	query: { ids: string[] } | { after: string | null; take: number }
): Promise<TrackedPlayer[]> {
	const select = { id: true, playerTracking: { select: { stat: true, quantity: true } } };
	if ('ids' in query) {
		return prisma.player.findMany({ where: { id: { in: query.ids } }, select });
	}
	return prisma.player.findMany({
		where: { id: query.after === null ? undefined : { gt: query.after }, playerTracking: { some: {} } },
		orderBy: { id: 'asc' },
		take: query.take,
		select
	});
}
