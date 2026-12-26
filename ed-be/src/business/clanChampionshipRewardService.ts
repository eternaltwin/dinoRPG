import {
	computeChampionshipRewards,
	NO_CHAMPIONSHIP_EPIC_REWARDS
} from '@drpg/core/models/clan/clanChampionshipRewards';
import { ClanChampionshipEventConfig } from '@drpg/core/models/clan/clanEventConfig';
import { RewardEnum } from '@drpg/core/models/enums/Parser';
import { Reward } from '@drpg/core/models/reward/RewardList';
import { RankRewardItem } from '@drpg/core/models/reward/rankRewards';
import { Rewarder } from '@drpg/core/models/reward/Rewarder';
import { computeStandings, StandingBye, StandingMatch } from '@drpg/core/utils/clanChampionshipStandings';
import { LogType, RankRewardScope } from '@drpg/prisma';
import { LOGGER } from '../context.js';
import type { LocalTransactionClient } from '../dao/clansDao.js';
import { increaseItemQuantities } from '../dao/playerItemDao.js';
import { getRankRewardTiers } from '../dao/rankRewardDao.js';
import {
	announceRewardPayout,
	createRewardNotifications,
	displayedEpicsByPlayer,
	grantEpicRewards,
	REWARD_WRITE_CHUNK,
	RewardPayout
} from './rewardPayoutService.js';

/** What the closure paid, to tell the players once the transaction is committed. */
export type ChampionshipRewardPayout = RewardPayout;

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
	await increaseItemQuantities(grants, tx, REWARD_WRITE_CHUNK);
	const tag = `clan_championship_${eventId}`;
	for (let start = 0; start < grants.length; start += REWARD_WRITE_CHUNK) {
		await tx.log.createMany({
			data: grants.slice(start, start + REWARD_WRITE_CHUNK).map(g => ({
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
	const epics = await grantEpicRewards(tx, wanted);

	// Notifications: the items and the displayed epic rewards actually granted
	const grantedEpics = displayedEpicsByPlayer(epics);
	const notifications = await createRewardNotifications(
		tx,
		members.map(m => ({
			playerId: m.playerId,
			rewards: toRewarders(byClan.get(m.clanId)?.items ?? [], grantedEpics.get(m.playerId) ?? [])
		}))
	);

	LOGGER.log(
		`Clan championship ${eventId} rewards: ${clans.length} clans, ${members.length} players, ${epics.length} epic rewards.`
	);
	return { notifications, epics };
}

/** After commit: pushes the reward notifications to the connected players and announces the epic rewards. */
export async function announceChampionshipRewards(payout: ChampionshipRewardPayout | null): Promise<void> {
	await announceRewardPayout(payout, 'championship');
}
