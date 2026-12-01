import { GameEvent } from '@drpg/core/models/event/Events';
import {
	closableEventSeasons,
	computeEventRewards,
	EVENT_REWARDS,
	EventRewardGrid,
	EventRewardItem,
	rankEventClans
} from '@drpg/core/models/event/eventRewards';
import { RewardEnum } from '@drpg/core/models/enums/Parser';
import { findRankTier } from '@drpg/core/models/reward/rankRewards';
import { Rewarder } from '@drpg/core/models/reward/Rewarder';
import { SseChannel } from '@drpg/core/models/serverEvents/SseChannel';
import { SseDataEnum } from '@drpg/core/models/serverEvents/SseData';
import { formatNumber } from '@drpg/core/utils/string';
import { Lang, LogType, NewsType, NotificationSeverity } from '@drpg/prisma';
import { prisma } from '../prisma.js';
import type { TxClient } from '../dao/transaction.js';
import { DISCORD, LOGGER } from '../context.js';
import {
	getEventClanScores,
	getEventProgressionsFrom,
	insertEventClanRanking,
	insertEventClosure
} from '../dao/eventsDao.js';
import { increaseItemQuantities } from '../dao/playerItemDao.js';
import { describeRewards } from '../utils/rewarder.js';
import { translateTarget } from '../utils/server/translate.js';
import { sendSseMessageToUserInChannel } from './serverEventService.js';

/** News type published at the closure of each event. */
const CLOSURE_NEWS_TYPE: Record<GameEvent, NewsType> = {
	[GameEvent.CHRISTMAS]: NewsType.event_christmas,
	// No dedicated type yet
	[GameEvent.VALENTINE]: NewsType.information
};

/** Number of clans listed in the closure news. */
const NEWS_TOP_CLANS = 5;
/** Rows written per statement (inventories, logs, notifications). */
const WRITE_CHUNK = 1000;
/** The closure pays every rewarded player in a single transaction. */
const CLOSURE_TRANSACTION_TIMEOUT_MS = 10 * 60 * 1000;

export type EventClosureResult = {
	event: GameEvent;
	season: number;
	clans: number;
	rewardedPlayers: number;
	newsId: number;
};

const toRewarders = (items: EventRewardItem[]): Rewarder[] =>
	items.map(({ item, quantity }) => ({ rewardType: RewardEnum.ITEM, value: item, quantity }));

const describe = (items: EventRewardItem[], lang: Lang) => describeRewards(toRewarders(items), lang);

/** Rules of the reward grid, as the news lists them. */
function describeRules(grid: EventRewardGrid, lang: Lang) {
	const noEscape = { interpolation: { escapeValue: false } };
	const none = translateTarget('eventClosure.none', lang);
	const rankRewards = grid.clanRanks
		.map(r =>
			r.fromRank === r.toRank
				? translateTarget('eventClosure.rankSingle', lang, {
						rank: r.fromRank,
						rewards: describe(r.rewards, lang),
						...noEscape
					})
				: translateTarget('eventClosure.rankRange', lang, {
						from: r.fromRank,
						to: r.toRank,
						rewards: describe(r.rewards, lang),
						...noEscape
					})
		)
		.join('\n');
	const participation = grid.clanParticipation
		? '\n' +
			translateTarget('eventClosure.participation', lang, {
				minScore: formatNumber(grid.clanParticipation.minScore, '.'),
				rewards: describe(grid.clanParticipation.rewards, lang),
				...noEscape
			})
		: '';
	// Tiers are sorted from the highest: each one stops just below the previous one
	const individualRewards = grid.individualTiers
		.map((tier, index) => {
			const rewards = describe(tier.rewards, lang);
			const min = formatNumber(tier.minProgression, '.');
			return index === 0
				? translateTarget('eventClosure.tierFrom', lang, { min, rewards, ...noEscape })
				: translateTarget('eventClosure.tierRange', lang, {
						min,
						max: formatNumber(grid.individualTiers[index - 1].minProgression - 1, '.'),
						rewards,
						...noEscape
					});
		})
		.join('\n');
	return {
		rankRewards: rankRewards || (participation ? '' : none),
		participation,
		individualRewards: individualRewards || none
	};
}

/** Title and text of the closure news in every language: top clans with their scores, then the reward rules. */
export function buildEventClosureNews(
	event: GameEvent,
	season: number,
	ranking: { rank: number; clanName: string; score: number }[],
	grid: EventRewardGrid
): Record<Lang, { title: string; text: string }> {
	const news = {} as Record<Lang, { title: string; text: string }>;
	for (const lang of Object.values(Lang)) {
		const top = ranking.slice(0, NEWS_TOP_CLANS);
		const rankingText =
			top.length > 0
				? top
						.map(clan =>
							// The clan name is escaped by i18next, it comes from the players
							translateTarget('eventClosure.rankingLine', lang, {
								rank: clan.rank,
								name: clan.clanName,
								score: formatNumber(clan.score, '.')
							})
						)
						.join('\n')
				: translateTarget('eventClosure.noRanking', lang);
		news[lang] = {
			title: translateTarget('eventClosure.newsTitle', lang, {
				event: translateTarget(`eventClosure.name.${event}`, lang),
				season,
				interpolation: { escapeValue: false }
			}),
			text: translateTarget('eventClosure.newsCorpus', lang, {
				ranking: rankingText,
				...describeRules(grid, lang),
				interpolation: { escapeValue: false }
			})
		};
	}
	return news;
}

/**
 * Work of the closure, inside the caller's transaction: records the closure (a second run stops there and gets
 * null), archives the final clan ranking, pays the rewards of the grid, logs each grant, writes the reward
 * notifications and the news.
 *
 * Rewards are added without the maximum quantity of the items, so that none is lost: a player above the
 * maximum can't get more of the item until he uses some.
 */
export async function runEventClosure(tx: TxClient, event: GameEvent, season: number) {
	const grid = EVENT_REWARDS[event];
	if ((await insertEventClosure(tx, event, season)) === 0) return null;

	const scores = await getEventClanScores(tx, event, season);
	const names = new Map(scores.map(s => [s.clanId, s.clanName]));
	const ranking = rankEventClans(scores).map(clan => ({ ...clan, clanName: names.get(clan.clanId) ?? '' }));
	await insertEventClanRanking(tx, event, season, ranking);

	// Members at closure time, of the clans the grid rewards
	const rewardedClanIds = ranking
		.filter(
			clan =>
				findRankTier(grid.clanRanks, clan.rank) !== undefined ||
				(grid.clanParticipation !== null && clan.score >= grid.clanParticipation.minScore)
		)
		.map(clan => clan.clanId);
	const members =
		rewardedClanIds.length > 0
			? await tx.clanMember.findMany({
					where: { clanId: { in: rewardedClanIds } },
					select: { playerId: true, clanId: true }
				})
			: [];
	const lowestTier = grid.individualTiers[grid.individualTiers.length - 1]?.minProgression;
	const progressions = lowestTier === undefined ? [] : await getEventProgressionsFrom(tx, event, season, lowestTier);

	const players = computeEventRewards(grid, ranking, members, progressions);
	const grants = players.flatMap(p =>
		p.items.map(i => ({ playerId: p.playerId, itemId: i.item, quantity: i.quantity }))
	);
	await increaseItemQuantities(grants, tx, WRITE_CHUNK);

	const tag = `${event}_${season}`;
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

	const notifications: { id: string; playerId: string; message: string; severity: NotificationSeverity }[] = [];
	for (let start = 0; start < players.length; start += WRITE_CHUNK) {
		notifications.push(
			...(await tx.notification.createManyAndReturn({
				data: players.slice(start, start + WRITE_CHUNK).map(p => ({
					playerId: p.playerId,
					message: JSON.stringify(toRewarders(p.items)),
					severity: NotificationSeverity.reward
				}))
			}))
		);
	}

	const texts = buildEventClosureNews(event, season, ranking, grid);
	const news = await tx.news.create({
		data: {
			title: `event_${tag.toLowerCase()}`,
			type: CLOSURE_NEWS_TYPE[event],
			frenchTitle: texts[Lang.fr].title,
			frenchText: texts[Lang.fr].text,
			englishTitle: texts[Lang.en].title,
			englishText: texts[Lang.en].text,
			spanishTitle: texts[Lang.es].title,
			spanishText: texts[Lang.es].text,
			germanTitle: texts[Lang.de].title,
			germanText: texts[Lang.de].text
		},
		select: { id: true, frenchTitle: true, frenchText: true }
	});

	return { clans: ranking.length, players, notifications, news };
}

/**
 * Closes one event occurrence in one transaction (see `runEventClosure`), then pushes the notifications to the
 * connected players and the news to Discord. Returns null when the occurrence was already closed.
 */
export async function closeEventOccurrence(event: GameEvent, season: number): Promise<EventClosureResult | null> {
	const result = await prisma.$transaction(tx => runEventClosure(tx, event, season), {
		timeout: CLOSURE_TRANSACTION_TIMEOUT_MS,
		maxWait: 60_000
	});
	if (!result) return null;

	// Committed: tell the connected players and Discord
	for (const notification of result.notifications) {
		void sendSseMessageToUserInChannel(notification.playerId, SseChannel.NOTIFICATION, {
			type: SseDataEnum.NOTIFICATIONS,
			notifications: notification
		}).catch(() => undefined);
	}
	if (result.news.frenchTitle && result.news.frenchText) {
		DISCORD.sendNewsNotification(result.news.frenchTitle, result.news.frenchText, undefined).catch((error: unknown) =>
			LOGGER.error(`Cannot publish the ${event} ${season} closure news on Discord: ${error}`)
		);
	}
	LOGGER.log(
		`Event ${event} ${season} closed: ${result.clans} clans ranked, ${result.players.length} players rewarded, news ${result.news.id}.`
	);
	return {
		event,
		season,
		clans: result.clans,
		rewardedPlayers: result.players.length,
		newsId: result.news.id
	};
}

/**
 * Closes every event occurrence that is over and not closed yet (see `closableEventSeasons`: never before the
 * day after the event, never a season older than `EVENT_CLOSURE_FIRST_SEASON`). Safe to run at any time and from
 * several instances: an occurrence is closed once. A failing occurrence is logged and retried on the next run.
 */
export async function closeEndedEvents(now: Date = new Date()): Promise<EventClosureResult[]> {
	const closed: EventClosureResult[] = [];
	for (const event of Object.values(GameEvent)) {
		const seasons = closableEventSeasons(event, now);
		if (seasons.length === 0) continue;
		const done = await prisma.eventClosure.findMany({
			where: { event, season: { in: seasons } },
			select: { season: true }
		});
		for (const season of seasons.filter(s => !done.some(d => d.season === s))) {
			try {
				const result = await closeEventOccurrence(event, season);
				if (result) closed.push(result);
			} catch (error) {
				LOGGER.error(
					`Cannot close event ${event} ${season}: ${error instanceof Error ? (error.stack ?? error.message) : error}`
				);
			}
		}
	}
	return closed;
}
