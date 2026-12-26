import { ClanWarEventConfig } from '@drpg/core/models/clan/clanEventConfig';
import { RewardEnum } from '@drpg/core/models/enums/Parser';
import { Reward } from '@drpg/core/models/reward/RewardList';
import { Rewarder } from '@drpg/core/models/reward/Rewarder';
import { WarHallClan } from '@drpg/core/returnTypes/ClanWar';
import { LogType } from '@drpg/prisma';
import { UnavailableReason } from '@drpg/prisma/enums';
import { scheduledJobs } from 'node-schedule';
import { DISCORD, LOGGER } from '../context.js';
import type { LocalTransactionClient } from '../dao/clansDao.js';
import { prisma } from '../prisma.js';
import { scheduleJob } from '../utils/server/safeSchedule.js';
import { closeEventWars } from './clanWar.js';
import { findActiveWarEvent, parseEventConfig, WAR_EVENT_TYPES } from './clanEventService.js';
import { computeWarHall, getWarRewards, WarRewards } from './clanWarHallService.js';
import {
	announceRewardPayout,
	createRewardNotifications,
	displayedEpicsByPlayer,
	grantEpicRewards,
	RewardPayout
} from './rewardPayoutService.js';

/** The closing transaction also pays every rewarded player. */
const CLOSURE_TRANSACTION_OPTIONS = { timeout: 5 * 60 * 1000, maxWait: 60_000 };
/** Delay before a closure that failed is tried again. */
const CLOSURE_RETRY_MS = 10 * 60 * 1000;
const RETRY_JOB = 'war_event_closure_retry';
/** Last rank of the podium tier. */
const PODIUM_LAST_RANK = 3;

/** Rewards of a final rank. The tiers are exclusive: a clan gets those of its own tier only. */
function rewardsOfRank(rank: number, rewards: WarRewards): Reward[] {
	if (rank === 1) return rewards.winner;
	return rank <= PODIUM_LAST_RANK ? rewards.podium : rewards.participant;
}

/** Pays the epic rewards of the event to the members, at closure time, of each ranked clan. */
async function payWarRewards(
	tx: LocalTransactionClient,
	ranking: WarHallClan[],
	rewards: WarRewards
): Promise<RewardPayout> {
	const byClan = new Map(ranking.map(c => [c.clanId, rewardsOfRank(c.rank, rewards)]));
	const rewardedClans = [...byClan].filter(([, epics]) => epics.length > 0).map(([clanId]) => clanId);
	if (rewardedClans.length === 0) return { notifications: [], epics: [] };

	const members = await tx.clanMember.findMany({
		where: { clanId: { in: rewardedClans } },
		select: { playerId: true, clanId: true }
	});
	const epics = await grantEpicRewards(
		tx,
		members.flatMap(m => (byClan.get(m.clanId) ?? []).map(rewardId => ({ playerId: m.playerId, rewardId })))
	);
	const notifications = await createRewardNotifications(
		tx,
		[...displayedEpicsByPlayer(epics)].map(([playerId, granted]) => ({
			playerId,
			rewards: granted.map(value => ({ rewardType: RewardEnum.EPIC, value }) as Rewarder)
		}))
	);
	return { notifications, epics };
}

/** Every castle starts again from zero at the next event: the defenders are freed and the castles deleted. */
async function resetCastles(tx: LocalTransactionClient): Promise<void> {
	// Locked first, so that no Dinoz enters a castle between the two statements
	await tx.$queryRaw`SELECT id FROM "ClanCastle" FOR UPDATE`;
	await tx.dinoz.updateMany({
		where: { unavailableReason: UnavailableReason.defending },
		data: { unavailableReason: null }
	});
	await tx.dinoz.updateMany({ where: { castleId: { not: null } }, data: { castleId: null } });
	await tx.clanCastle.deleteMany({});
}

/**
 * Closes a war event that is over: ends its wars, then in one transaction pays the rewards, resets the castles
 * and saves the hall of fame. The lock on the event and `closedAt` make it happen once, whatever the restarts.
 * @returns `false` if there was nothing to close
 */
export async function closeWarEvent(eventId: string): Promise<boolean> {
	await closeEventWars(eventId);

	const payout = await prisma.$transaction(async tx => {
		await tx.$queryRaw`SELECT id FROM "ClanEvent" WHERE id = ${eventId}::uuid FOR UPDATE`;
		const event = await tx.clanEvent.findUnique({ where: { id: eventId } });
		if (!event || event.closedAt || event.endDate > new Date()) return null;

		// A war still open would change the ranking after the rewards
		const openWars = await tx.clanWar.count({ where: { eventId, winnerClanId: null } });
		if (openWars > 0) throw new Error(`${openWars} wars of the event ${eventId} are still open`);

		const hall = await computeWarHall(eventId, tx);
		const rewards = getWarRewards(parseEventConfig(event) as ClanWarEventConfig);
		const paid = await payWarRewards(tx, hall.ranking, rewards);

		// A closure so late that the next event has begun must not take its castles
		if (await findActiveWarEvent(tx)) {
			LOGGER.error(`War event ${eventId} closed during another one: the castles are kept.`);
		} else {
			await resetCastles(tx);
		}

		await tx.clanEvent.update({
			where: { id: eventId },
			data: { closedAt: new Date(), results: JSON.stringify(hall) }
		});
		// No player did it: the log only names the event and its figures
		await tx.log.create({
			data: {
				type: LogType.ClanWarEventClosed,
				playerOldId: '',
				values: [
					eventId,
					hall.ranking.length.toString(),
					hall.wars.toString(),
					paid.epics.length.toString(),
					hall.ranking[0]?.clanName ?? ''
				]
			},
			select: { id: true }
		});
		LOGGER.log(
			`War event ${eventId} closed: ${hall.ranking.length} clans, ${hall.wars} wars, ${paid.epics.length} epic rewards.`
		);
		return paid;
	}, CLOSURE_TRANSACTION_OPTIONS);

	await announceRewardPayout(payout, 'clan war');
	return payout !== null;
}

function reportClosureFailure(name: string, error: unknown): void {
	LOGGER.error(error);
	const wrapped = new Error(`Clan war closure ${name} failed: ${(error as Error)?.message}`);
	DISCORD.sendError(Object.assign(wrapped, { cause: error }));
}

/** Closes every war event that is over. A failure is reported and tried again later; it never stops the server. */
export async function closeEndedWarEvents(): Promise<void> {
	let failed = false;
	try {
		const events = await prisma.clanEvent.findMany({
			where: { eventType: { in: WAR_EVENT_TYPES }, endDate: { lte: new Date() }, closedAt: null },
			select: { id: true },
			orderBy: { endDate: 'asc' }
		});
		for (const { id } of events) {
			try {
				await closeWarEvent(id);
			} catch (error) {
				failed = true;
				reportClosureFailure(id, error);
			}
		}
	} catch (error) {
		failed = true;
		reportClosureFailure('search', error);
	}
	if (failed) {
		scheduledJobs[RETRY_JOB]?.cancel();
		scheduleJob(RETRY_JOB, new Date(Date.now() + CLOSURE_RETRY_MS), () => closeEndedWarEvents());
	}
}

/** Plans the closure of a war event just after its end. */
export function scheduleClosureOfWarEvent(event: { id: string; endDate: Date }): void {
	const name = `war_event_closure_${event.id}`;
	scheduledJobs[name]?.cancel();
	// One second later: a timer may fire slightly early, and would find the event still in progress
	scheduleJob(name, new Date(event.endDate.getTime() + 1000), () => closeEndedWarEvents());
}

/** At boot: closes the events that ended while the server was down, and plans the closure of the others. */
export async function scheduleWarEventClosure(): Promise<void> {
	await closeEndedWarEvents();
	const events = await prisma.clanEvent.findMany({
		where: { eventType: { in: WAR_EVENT_TYPES }, closedAt: null },
		select: { id: true, endDate: true }
	});
	for (const event of events) scheduleClosureOfWarEvent(event);
}
