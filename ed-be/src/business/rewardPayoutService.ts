import { Reward, rewardList } from '@drpg/core/models/reward/RewardList';
import { Rewarder } from '@drpg/core/models/reward/Rewarder';
import { SseChannel } from '@drpg/core/models/serverEvents/SseChannel';
import { SseDataEnum } from '@drpg/core/models/serverEvents/SseData';
import { Notification, NotificationSeverity, PantheonMotif } from '@drpg/prisma';
import { LOGGER } from '../context.js';
import type { LocalTransactionClient } from '../dao/clansDao.js';
import { markPlayerStats } from '../utils/server/activityQueue.js';
import { checkAnnounce } from '../utils/server/announcer.js';
import { sendSseMessageToUserInChannel } from './serverEventService.js';

/** Rows written per statement (inventories, logs, notifications). */
export const REWARD_WRITE_CHUNK = 1000;

export type EpicGrant = { playerId: string; rewardId: Reward };

/** What the closure of an event paid, to tell the players once the transaction is committed. */
export type RewardPayout = {
	notifications: Notification[];
	/** Epic rewards newly granted, to announce in the pantheon */
	epics: EpicGrant[];
};

/**
 * Grants epic rewards inside the transaction of a closure: one per player and reward (unique in player_reward).
 * @returns the rewards newly granted, without those already owned
 */
export async function grantEpicRewards(tx: LocalTransactionClient, wanted: EpicGrant[]): Promise<EpicGrant[]> {
	if (wanted.length === 0) return [];
	const owned = await tx.playerReward.findMany({
		where: {
			playerId: { in: [...new Set(wanted.map(w => w.playerId))] },
			rewardId: { in: [...new Set(wanted.map(w => w.rewardId))] }
		},
		select: { playerId: true, rewardId: true }
	});
	const ownedKeys = new Set(owned.map(o => `${o.playerId}:${o.rewardId}`));
	const epics = wanted.filter(w => !ownedKeys.has(`${w.playerId}:${w.rewardId}`));
	for (let start = 0; start < epics.length; start += REWARD_WRITE_CHUNK) {
		const chunk = epics.slice(start, start + REWARD_WRITE_CHUNK);
		await tx.playerReward.createMany({ data: chunk, skipDuplicates: true });
		// Same tracking as addRewardToPlayer: one stat per displayed reward
		const tracked = chunk.filter(e => rewardList[e.rewardId].displayed && e.rewardId !== Reward.BETA);
		if (tracked.length > 0) {
			await tx.$executeRaw`
				INSERT INTO "playerTracking" (stat, quantity, "playerId")
				SELECT stat, 1, "playerId" FROM UNNEST(
					${tracked.map(e => rewardList[e.rewardId].name)}::text[],
					${tracked.map(e => e.playerId)}::uuid[]
				) AS t(stat, "playerId")
				ON CONFLICT (stat, "playerId") DO UPDATE SET quantity = "playerTracking".quantity + 1
			`;
		}
	}
	return epics;
}

/** The displayed epic rewards of each player: the only ones the notifications mention. */
export function displayedEpicsByPlayer(epics: EpicGrant[]): Map<string, Reward[]> {
	const byPlayer = new Map<string, Reward[]>();
	for (const { playerId, rewardId } of epics) {
		if (!rewardList[rewardId].displayed) continue;
		byPlayer.set(playerId, [...(byPlayer.get(playerId) ?? []), rewardId]);
	}
	return byPlayer;
}

/** Writes one reward notification per player who got something. */
export async function createRewardNotifications(
	tx: LocalTransactionClient,
	grants: { playerId: string; rewards: Rewarder[] }[]
): Promise<Notification[]> {
	const messages = grants.filter(g => g.rewards.length > 0);
	const notifications: Notification[] = [];
	for (let start = 0; start < messages.length; start += REWARD_WRITE_CHUNK) {
		notifications.push(
			...(await tx.notification.createManyAndReturn({
				data: messages.slice(start, start + REWARD_WRITE_CHUNK).map(m => ({
					playerId: m.playerId,
					message: JSON.stringify(m.rewards),
					severity: NotificationSeverity.reward
				}))
			}))
		);
	}
	return notifications;
}

/** After commit: pushes the reward notifications to the connected players and announces the epic rewards. */
export async function announceRewardPayout(payout: RewardPayout | null, eventName: string): Promise<void> {
	if (!payout) return;
	for (const epic of payout.epics) markPlayerStats(epic.playerId);
	for (const notification of payout.notifications) {
		void sendSseMessageToUserInChannel(notification.playerId, SseChannel.NOTIFICATION, {
			type: SseDataEnum.NOTIFICATIONS,
			notifications: notification
		}).catch(() => undefined);
	}
	// Only the announced rewards may enter the pantheon
	for (const { playerId, rewardId } of payout.epics.filter(e => rewardList[e.rewardId].announced)) {
		try {
			await checkAnnounce(PantheonMotif.epic, playerId, rewardId);
		} catch (error) {
			LOGGER.error(`Cannot announce the ${eventName} epic reward ${rewardId} of ${playerId}: ${error}`);
		}
	}
}
