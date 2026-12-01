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
