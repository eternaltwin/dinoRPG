import {
	computeChampionshipRewards,
	NO_CHAMPIONSHIP_EPIC_REWARDS
} from '@drpg/core/models/clan/clanChampionshipRewards';
import { ClanChampionshipEventConfig } from '@drpg/core/models/clan/clanEventConfig';
import { RewardEnum } from '@drpg/core/models/enums/Parser';
import { Reward, rewardList } from '@drpg/core/models/reward/RewardList';
import { RankRewardItem } from '@drpg/core/models/reward/rankRewards';
import { Rewarder } from '@drpg/core/models/reward/Rewarder';
import { SseChannel } from '@drpg/core/models/serverEvents/SseChannel';
import { SseDataEnum } from '@drpg/core/models/serverEvents/SseData';
import { computeStandings, StandingBye, StandingMatch } from '@drpg/core/utils/clanChampionshipStandings';
import { LogType, Notification, NotificationSeverity, PantheonMotif, RankRewardScope } from '@drpg/prisma';
import { LOGGER } from '../context.js';
import type { LocalTransactionClient } from '../dao/clansDao.js';
import { increaseItemQuantities } from '../dao/playerItemDao.js';
import { getRankRewardTiers } from '../dao/rankRewardDao.js';
import { markPlayerStats } from '../utils/server/activityQueue.js';
import { checkAnnounce } from '../utils/server/announcer.js';
import { sendSseMessageToUserInChannel } from './serverEventService.js';

/** Rows written per statement (inventories, logs, notifications). */
const WRITE_CHUNK = 1000;

/** What the closure paid, to tell the players once the transaction is committed. */
export type ChampionshipRewardPayout = {
	notifications: Notification[];
	/** Epic rewards newly granted, to announce in the pantheon */
	epics: { playerId: string; rewardId: Reward }[];
};

const toRewarders = (items: RankRewardItem[], epics: Reward[]): Rewarder[] => [
	...items.map(({ item, quantity }) => ({ rewardType: RewardEnum.ITEM, value: item, quantity }) as Rewarder),
	...epics.map(reward => ({ rewardType: RewardEnum.EPIC, value: reward }) as Rewarder)
];

/**
 * Pays the end-of-championship rewards inside the transaction that switches the championship to `finished`, so
 * they are paid exactly once. Each member (at closure time) of each participating clan still existing gets the
 * items of the tier of the clan's final rank (grid stored per championship, exclusive tiers) and the epic rewards set by the admins (added up, an epic reward already owned
 * and not stackable is skipped). Items are added without their maximum quantity, so that none is lost.
 */
export async function payChampionshipRewards(
	tx: LocalTransactionClient,
	eventId: string,
	config: ClanChampionshipEventConfig,
	registrations: { clanId: number | null; clanName: string; byeRounds: number[] }[],
	matches: StandingMatch[]
): Promise<ChampionshipRewardPayout> {
	const byes: StandingBye[] = registrations.flatMap(r =>
		r.byeRounds.map(round => ({ round, clanId: r.clanId, clanName: r.clanName }))
	);
	const participants = registrations.map(r => r.clanId).filter((id): id is number => id !== null);
	const clans = computeChampionshipRewards(
		computeStandings(matches, byes),
		participants,
		await getRankRewardTiers(RankRewardScope.clanChampionship, eventId, tx),
		config.epicRewards ?? NO_CHAMPIONSHIP_EPIC_REWARDS
	);
	if (clans.length === 0) return { notifications: [], epics: [] };

	const members = await tx.clanMember.findMany({
		where: { clanId: { in: clans.map(c => c.clanId) } },
		select: { playerId: true, clanId: true }
	});
	const byClan = new Map(clans.map(c => [c.clanId, c]));

	// Items
	const grants = members.flatMap(m =>
		(byClan.get(m.clanId)?.items ?? []).map(i => ({ playerId: m.playerId, itemId: i.item, quantity: i.quantity }))
	);
	await increaseItemQuantities(grants, tx, WRITE_CHUNK);
	const tag = `clan_championship_${eventId}`;
	for (let start = 0; start < grants.length; start += WRITE_CHUNK) {
		await tx.log.createMany({
			data: grants.slice(start, start + WRITE_CHUNK).map(g => ({
				type: LogType.ItemFound,
				playerId: g.playerId,
				playerOldId: g.playerId,
				values: [g.itemId.toString(), g.quantity.toString(), tag]
			}))
		});
	}

	// Epic rewards: one per player and reward (unique in player_reward), an owned one is not granted again
	const wanted = members.flatMap(m =>
		(byClan.get(m.clanId)?.epics ?? []).map(rewardId => ({ playerId: m.playerId, rewardId }))
	);
	const owned =
		wanted.length > 0
			? await tx.playerReward.findMany({
					where: {
						playerId: { in: [...new Set(wanted.map(w => w.playerId))] },
						rewardId: { in: [...new Set(wanted.map(w => w.rewardId))] }
					},
					select: { playerId: true, rewardId: true }
				})
			: [];
	const ownedKeys = new Set(owned.map(o => `${o.playerId}:${o.rewardId}`));
	const epics = wanted.filter(w => !ownedKeys.has(`${w.playerId}:${w.rewardId}`));
	for (let start = 0; start < epics.length; start += WRITE_CHUNK) {
		const chunk = epics.slice(start, start + WRITE_CHUNK);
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

	// Notifications: the items and the displayed epic rewards actually granted
	const grantedEpics = new Map<string, Reward[]>();
	for (const e of epics) {
		if (!rewardList[e.rewardId].displayed) continue;
		grantedEpics.set(e.playerId, [...(grantedEpics.get(e.playerId) ?? []), e.rewardId]);
	}
	const messages = members
		.map(m => ({
			playerId: m.playerId,
			rewards: toRewarders(byClan.get(m.clanId)?.items ?? [], grantedEpics.get(m.playerId) ?? [])
		}))
		.filter(m => m.rewards.length > 0);
	const notifications: Notification[] = [];
	for (let start = 0; start < messages.length; start += WRITE_CHUNK) {
		notifications.push(
			...(await tx.notification.createManyAndReturn({
				data: messages.slice(start, start + WRITE_CHUNK).map(m => ({
					playerId: m.playerId,
					message: JSON.stringify(m.rewards),
					severity: NotificationSeverity.reward
				}))
			}))
		);
	}

	LOGGER.log(
		`Clan championship ${eventId} rewards: ${clans.length} clans, ${members.length} players, ${epics.length} epic rewards.`
	);
	return { notifications, epics };
}

/** After commit: pushes the reward notifications to the connected players and announces the epic rewards. */
export async function announceChampionshipRewards(payout: ChampionshipRewardPayout | null): Promise<void> {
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
			LOGGER.error(`Cannot announce the championship epic reward ${rewardId} of ${playerId}: ${error}`);
		}
	}
}
