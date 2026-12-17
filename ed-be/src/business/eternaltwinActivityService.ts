import { StatTracking } from '@drpg/core/models/enums/statTracking';
import cron from 'cron';
import urlJoin from 'url-join';
import { GLOBAL, LOGGER } from '../context.js';
import { getTrackedPlayers, TrackedPlayer } from '../dao/trackingDao.js';
import {
	getActivityNews,
	getActivityNewsWithdrawals,
	getForgottenPlayers,
	putBackChangedPlayers,
	removeActivityNews,
	removeActivityNewsWithdrawal,
	removeForgottenPlayer,
	takeChangedPlayers
} from '../utils/server/activityQueue.js';
import { buildActivityCatalog } from './eternaltwinActivityCatalog.js';

/*
 * Tells Eternaltwin what the players reach: https://eternaltwin.org/docs/app/etwin-activity
 *
 * Everything leaves from a job that runs each minute, never from a request of a player: when Eternaltwin is away or
 * too old, the game goes on and the job tries again. The values are totals, so sending them twice is harmless.
 */

const TIMEOUT_MS = 10_000;
/** Limit of `POST /stats` */
const BATCH = 100;
const STATS: ReadonlySet<string> = new Set(Object.values(StatTracking));

/** Eternaltwin cannot answer now: try again later. */
class UnavailableError extends Error {}

/** What Eternaltwin refuses is logged and dropped: it would be refused again. */
async function send(method: string, path: string, body?: unknown): Promise<void> {
	const { url, clientRef, secret } = GLOBAL.config.eternaltwin;
	let response: Response;
	try {
		response = await fetch(new URL(urlJoin(url, 'api/v1/activity', path)), {
			method,
			headers: {
				'Content-Type': 'application/json',
				Authorization: `Basic ${Buffer.from(`${clientRef}:${secret}`).toString('base64')}`
			},
			body: body === undefined ? undefined : JSON.stringify(body),
			signal: AbortSignal.timeout(TIMEOUT_MS)
		});
	} catch (error) {
		throw new UnavailableError(error instanceof Error ? error.message : String(error));
	}
	if (response.ok) return;
	const message = `${method} ${path}: HTTP ${response.status} ${(await response.text().catch(() => '')).slice(0, 500)}`;
	// Nothing can be sent without the catalog. An Eternaltwin too old for it answers 404.
	if (response.status >= 500 || response.status === 401 || response.status === 403 || path === 'catalog') {
		throw new UnavailableError(message);
	}
	LOGGER.warn(`Eternaltwin activity refused: ${message}`);
}

function toStats(player: TrackedPlayer, deleted: Iterable<string> = []): Record<string, number> {
	const stats: Record<string, number> = {};
	for (const stat of deleted) {
		if (STATS.has(stat)) stats[stat] = 0;
	}
	for (const { stat, quantity } of player.playerTracking) {
		if (STATS.has(stat)) stats[stat] = Math.max(quantity, 0);
	}
	return stats;
}

/** The catalog is accepted and everything was sent since the startup. */
let isReady = false;
/** Last player of the full synchronisation in progress; `null`: none is. */
let fullSyncAfter: string | null = null;
let isFullSyncDue = true;
let isAway = false;
let isRunning = false;

/**
 * Send every player, silently: it unlocks what is missing without telling it to the friends. This is how the
 * players who played before this existed get their goals.
 *
 * Goes on from the last player sent when it was interrupted.
 */
async function syncEverybody(): Promise<void> {
	for (;;) {
		const players = await getTrackedPlayers({ after: fullSyncAfter, take: BATCH });
		if (players.length === 0) break;
		await send('POST', 'stats', {
			silent: true,
			items: players.map(player => ({ user_id: player.id, stats: toStats(player) }))
		});
		fullSyncAfter = players[players.length - 1].id;
	}
	fullSyncAfter = null;
	isFullSyncDue = false;
}

async function syncChangedPlayers(): Promise<void> {
	const changed = takeChangedPlayers();
	try {
		while (changed.size > 0) {
			const ids = [...changed.keys()].slice(0, BATCH);
			const players = await getTrackedPlayers({ ids });
			if (players.length > 0) {
				await send('POST', 'stats', {
					items: players.map(player => ({ user_id: player.id, stats: toStats(player, changed.get(player.id)) }))
				});
			}
			ids.forEach(id => changed.delete(id));
		}
	} finally {
		putBackChangedPlayers(changed);
	}
}

async function sync(): Promise<void> {
	if (!isReady) {
		await send('PUT', 'catalog', buildActivityCatalog(GLOBAL.config.selfUrl));
		// Before the changes: otherwise the old goals of whoever plays now would be told to their friends.
		await syncEverybody();
		isReady = true;
	}
	for (const playerId of getForgottenPlayers()) {
		await send('DELETE', `users/${playerId}`);
		removeForgottenPlayer(playerId);
	}
	await syncChangedPlayers();
	for (const news of getActivityNews()) {
		await send('POST', 'news', news);
		removeActivityNews(news);
	}
	// After the news: one of them may have been deleted while it was sent.
	for (const key of getActivityNewsWithdrawals()) {
		await send('DELETE', `news/${key}`);
		removeActivityNewsWithdrawal(key);
	}
	if (isFullSyncDue) await syncEverybody();
}

/** One run of the job. Never throws. */
export async function runActivitySync(): Promise<void> {
	// A full synchronisation may last more than a minute.
	if (isRunning) return;
	isRunning = true;
	try {
		await sync();
		if (isAway) LOGGER.log('Eternaltwin activity: sent again');
		isAway = false;
	} catch (error) {
		if (!(error instanceof UnavailableError)) {
			LOGGER.error(`Eternaltwin activity failed: ${error instanceof Error ? (error.stack ?? error.message) : error}`);
		} else if (!isAway) {
			// Once, not each minute until it is back
			LOGGER.warn(`Eternaltwin activity unavailable, trying again each minute: ${error.message}`);
			isAway = true;
		}
	} finally {
		isRunning = false;
	}
}

/** Each night, repair what could have been missed. */
export function requestFullActivitySync(): void {
	isFullSyncDue = true;
}

export function startActivitySync(): void {
	new cron.CronJob('* * * * *', () => runActivitySync()).start();
	new cron.CronJob('30 4 * * *', () => requestFullActivitySync()).start();
}
