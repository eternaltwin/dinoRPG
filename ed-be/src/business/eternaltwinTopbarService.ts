import { $TopbarGames, $TopbarUsers, type TopbarGame, type TopbarUser } from '@eternaltwin/core/topbar/topbar';
import { GLOBAL, LOGGER } from '../context.js';
import { getPublic, isWebUrl } from './eternaltwinPublicApi.js';

/** The public part of the Eternaltwin top bar: no token is sent. */

/** Eternaltwin lets the list be cached for as long. */
const GAMES_TTL_MS = 5 * 60_000;
/** After a failure, the previous list is served for this long before asking again. */
const GAMES_RETRY_MS = 60_000;

const gamesCache = new Map<string, { games: Promise<TopbarGame[]>; expiresAt: number }>();

/**
 * The public games of Eternaltwin but this one, named and described in `locale`. Empty when
 * Eternaltwin never answered: the interface then shows the list it was built with.
 */
export function getGames(locale: string): Promise<TopbarGame[]> {
	const cached = gamesCache.get(locale);
	if (cached !== undefined && Date.now() < cached.expiresAt) {
		return cached.games;
	}
	const entry = {
		expiresAt: Date.now() + GAMES_TTL_MS,
		games: getPublic(`api/v1/topbar/games?locale=${encodeURIComponent(locale)}`, $TopbarGames)
			.then(games =>
				games.filter(game => game.key !== GLOBAL.config.eternaltwin.app && isWebUrl(game.url) && isWebUrl(game.favicon))
			)
			.catch(async (error: unknown) => {
				LOGGER.error(`Failed to list the games of Eternaltwin: ${error}`);
				entry.expiresAt = Date.now() + GAMES_RETRY_MS;
				return (await cached?.games) ?? [];
			})
	};
	gamesCache.set(locale, entry);
	return entry.games;
}

/** Members of Eternaltwin by name: the exact name first, then those that start with it. */
export function searchUsers(query: string): Promise<TopbarUser[]> {
	return getPublic(`api/v1/topbar/users?q=${encodeURIComponent(query)}`, $TopbarUsers);
}
