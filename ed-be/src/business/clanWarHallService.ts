import { ClanWarEventConfig } from '@drpg/core/models/clan/clanEventConfig';
import { Reward, rewardList } from '@drpg/core/models/reward/RewardList';
import { ClanWarTitle, WarEndReason, WarHallClan, WarHallEvent, WarHallOfFame } from '@drpg/core/returnTypes/ClanWar';
import { Request } from 'express';
import { type LocalTransactionClient, WAR_RANKING_ORDER } from '../dao/clansDao.js';
import { auth } from '../dao/playerDao.js';
import { prisma } from '../prisma.js';
import { parseEventConfig, WAR_EVENT_TYPES } from './clanEventService.js';

/** Last rank shown as a title on the page of a clan. */
const LAST_TITLE_RANK = 3;

/** Wars that a castle held until their end: not a surrender, nor a castle destroyed by another clan. */
const HELD_END_REASONS: WarEndReason[] = ['expiration', 'eventClosed'];

export type WarRewards = Record<'winner' | 'podium' | 'participant', Reward[]>;

/** Rewards of a war event. The former admin form could store several rewards for a same tier. */
export function getWarRewards(config: ClanWarEventConfig): WarRewards {
	const known = (value: unknown) =>
		(Array.isArray(value) ? value : [value]).filter((r): r is Reward => typeof r === 'number' && r in rewardList);
	return {
		winner: known(config.rewards?.winner),
		podium: known(config.rewards?.podium),
		participant: known(config.rewards?.participant)
	};
}

/** Final order of the clans of a war event. */
async function computeWarRanking(eventId: string, tx: LocalTransactionClient): Promise<WarHallClan[]> {
	const rankings = await tx.clanWarRanking.findMany({
		where: { eventId },
		select: { clanId: true, reputation: true, clan: { select: { name: true } } },
		orderBy: WAR_RANKING_ORDER
	});
	return rankings.map((r, index) => ({
		clanId: r.clanId,
		clanName: r.clan.name,
		rank: index + 1,
		reputation: Math.round(r.reputation)
	}));
}

/** First of the best items according to `score`, null when there is none. */
function best<T>(items: Iterable<T>, score: (item: T) => number): T | null {
	let winner: T | null = null;
	for (const item of items) {
		if (winner === null || score(item) > score(winner)) winner = item;
	}
	return winner;
}

/** Final ranking and records of a war event. The events older than the assault rows have no record. */
export async function computeWarHall(eventId: string, tx: LocalTransactionClient = prisma): Promise<WarHallOfFame> {
	const ranking = await computeWarRanking(eventId, tx);
	const event = await tx.clanEvent.findUniqueOrThrow({ where: { id: eventId }, select: { endDate: true } });
	const wars = await tx.clanWar.findMany({
		where: { eventId },
		select: {
			id: true,
			assaultsStartAt: true,
			endsAt: true,
			endReason: true,
			attacker: { select: { name: true } },
			defender: { select: { name: true } }
		},
		orderBy: { startedAt: 'asc' }
	});
	const assaults = await tx.clanWarAssault.findMany({
		where: { war: { eventId } },
		select: { warId: true, playerId: true, playerName: true, victory: true, damage: true, defenderIds: true },
		orderBy: { id: 'asc' }
	});

	const warsById = new Map(wars.map(w => [w.id, w]));
	const attackerClan = (warId: string) => warsById.get(warId)?.attacker.name ?? '';

	const assaultsByWar = new Map<string, number>();
	const attackers = new Map<string, { playerName: string; clanName: string; damage: number }>();
	const repelledByPlayer = new Map<string, number>();
	for (const assault of assaults) {
		assaultsByWar.set(assault.warId, (assaultsByWar.get(assault.warId) ?? 0) + 1);
		if (assault.damage > 0) {
			const key = assault.playerId ?? assault.playerName;
			attackers.set(key, {
				playerName: assault.playerName,
				clanName: attackerClan(assault.warId),
				damage: (attackers.get(key)?.damage ?? 0) + assault.damage
			});
		}
		if (!assault.victory) {
			for (const playerId of new Set(assault.defenderIds)) {
				repelledByPlayer.set(playerId, (repelledByPlayer.get(playerId) ?? 0) + 1);
			}
		}
	}

	// Most wars last the same time: the number of assaults endured settles the ties
	const sieges = wars
		.filter(w => HELD_END_REASONS.includes(w.endReason as WarEndReason) && assaultsByWar.has(w.id))
		.map(w => ({
			war: w,
			duration: Math.min(w.endsAt.getTime(), event.endDate.getTime()) - w.assaultsStartAt.getTime(),
			assaults: assaultsByWar.get(w.id) as number
		}))
		.sort((a, b) => b.duration - a.duration || b.assaults - a.assaults);
	const siege = sieges.length > 0 ? sieges[0] : null;

	const biggest = best(
		assaults.filter(a => a.damage > 0),
		a => a.damage
	);

	// A deleted player has no name any more: the record goes to the next one
	const defenders =
		repelledByPlayer.size > 0
			? await tx.player.findMany({
					where: { id: { in: [...repelledByPlayer.keys()] } },
					select: { id: true, name: true }
				})
			: [];
	const names = new Map(defenders.map(d => [d.id, d.name]));
	const bestDefender = best(
		[...repelledByPlayer].filter(([playerId]) => names.has(playerId)),
		([, repelled]) => repelled
	);

	return {
		ranking,
		longestSiege: siege && {
			clanName: siege.war.defender.name,
			opponentName: siege.war.attacker.name,
			warId: siege.war.id,
			assaults: siege.assaults
		},
		biggestAssault: biggest && {
			playerName: biggest.playerName,
			clanName: attackerClan(biggest.warId),
			warId: biggest.warId,
			damage: biggest.damage
		},
		bestAttacker: best(attackers.values(), a => a.damage),
		bestDefender: bestDefender && {
			playerName: names.get(bestDefender[0]) as string,
			repelled: bestDefender[1]
		},
		wars: wars.length,
		assaults: assaults.length
	};
}

/**
 * Get the hall of fame: the closed war events, latest first. Neither the config nor the places are sent.
 * @param req
 * @returns Array<WarHallEvent>
 */
export async function getWarHall(req: Request): Promise<WarHallEvent[]> {
	await auth(req);
	const events = await prisma.clanEvent.findMany({
		where: { eventType: { in: WAR_EVENT_TYPES }, closedAt: { not: null } },
		orderBy: { startDate: 'desc' }
	});

	const hall: WarHallEvent[] = [];
	for (const event of events) {
		const rewards = getWarRewards(parseEventConfig(event) as ClanWarEventConfig);
		hall.push({
			id: event.id,
			startDate: event.startDate,
			endDate: event.endDate,
			rewards: {
				winner: rewards.winner[0] ?? null,
				podium: rewards.podium[0] ?? null,
				participant: rewards.participant[0] ?? null
			},
			results: event.results ? (JSON.parse(event.results) as WarHallOfFame) : await computeWarHall(event.id)
		});
	}
	return hall;
}

/**
 * Get the podiums of a clan in the closed war events, latest first
 * @param req
 * @param req.params.clanId {number} clan id
 * @returns Array<ClanWarTitle>
 */
export async function getClanWarTitles(req: Request): Promise<ClanWarTitle[]> {
	await auth(req);
	const clanId = Number(req.params.clanId);
	if (!Number.isInteger(clanId)) return [];

	const events = await prisma.clanEvent.findMany({
		where: {
			eventType: { in: WAR_EVENT_TYPES },
			closedAt: { not: null },
			clanWarRankings: { some: { clanId } }
		},
		select: { id: true, endDate: true, results: true },
		orderBy: { startDate: 'desc' }
	});

	const titles: ClanWarTitle[] = [];
	for (const event of events) {
		const ranking = event.results
			? (JSON.parse(event.results) as WarHallOfFame).ranking
			: await computeWarRanking(event.id, prisma);
		const rank = ranking.find(c => c.clanId === clanId)?.rank;
		if (rank !== undefined && rank <= LAST_TITLE_RANK) titles.push({ eventId: event.id, endDate: event.endDate, rank });
	}
	return titles;
}
