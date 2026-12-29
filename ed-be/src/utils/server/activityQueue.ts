/**
 * What must be told to Eternaltwin (`business/eternaltwinActivityService.ts` sends it).
 *
 * Only in memory, and without any dependency: the DAOs fill it, and nothing here can fail or wait. What a
 * restart loses is repaired by the full synchronisation done at startup, the news excepted.
 */

/** If Eternaltwin stays away longer, the news are no longer new. */
const NEWS_LIFETIME_MS = 24 * 60 * 60 * 1000;

export interface ActivityNews {
	/** The same key is published once. */
	key: string;
	/** The player it is about; without it, the news is about the game. */
	user_id?: string;
	text: Record<string, string>;
	/** The whole news, in plain text */
	body?: Record<string, string>;
	url?: string;
	/** Address of the illustration */
	image?: string;
}

/** Players to send, with their deleted stats. */
export type ChangedPlayers = Map<string, Set<string>>;

let changed: ChangedPlayers = new Map();
/** Changed since the last call of {@link takeChangedPlayers}. */
let recent: ChangedPlayers = new Map();
const forgotten = new Set<string>();
let news: { item: ActivityNews; queuedAt: number }[] = [];
/** Keys of the news to withdraw */
const withdrawn = new Set<string>();

function merge(target: ChangedPlayers, source: ChangedPlayers): void {
	for (const [playerId, deleted] of source) {
		target.set(playerId, new Set([...(target.get(playerId) ?? []), ...deleted]));
	}
}

/** A stat of the player changes, or is deleted. */
export function markPlayerStats(playerId: string, deletedStat?: string): void {
	merge(recent, new Map([[playerId, new Set(deletedStat === undefined ? [] : [deletedStat])]]));
}

/**
 * The players to send now. A player marked since the previous call waits for the next one: the transaction that
 * changes their stats may not be committed yet.
 */
export function takeChangedPlayers(): ChangedPlayers {
	const taken = changed;
	changed = recent;
	recent = new Map();
	return taken;
}

/** Send these players again later. */
export function putBackChangedPlayers(players: ChangedPlayers): void {
	merge(changed, players);
}

/** The player erased their account in the game. */
export function markPlayerForgotten(playerId: string): void {
	changed.delete(playerId);
	recent.delete(playerId);
	forgotten.add(playerId);
}

export function getForgottenPlayers(): string[] {
	return [...forgotten];
}

export function removeForgottenPlayer(playerId: string): void {
	forgotten.delete(playerId);
}

export function queueActivityNews(item: ActivityNews): void {
	news.push({ item, queuedAt: Date.now() });
}

export function getActivityNews(): ActivityNews[] {
	news = news.filter(({ queuedAt }) => Date.now() - queuedAt < NEWS_LIFETIME_MS);
	return news.map(({ item }) => item);
}

export function removeActivityNews(item: ActivityNews): void {
	news = news.filter(queued => queued.item !== item);
}

/** The news was deleted in the game. It may be on its way to Eternaltwin: it is withdrawn there in any case. */
export function queueActivityNewsWithdrawal(key: string): void {
	news = news.filter(({ item }) => item.key !== key);
	withdrawn.add(key);
}

export function getActivityNewsWithdrawals(): string[] {
	return [...withdrawn];
}

export function removeActivityNewsWithdrawal(key: string): void {
	withdrawn.delete(key);
}
