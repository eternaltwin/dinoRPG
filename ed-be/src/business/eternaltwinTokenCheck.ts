import { WsChannel } from '@drpg/core/models/serverEvents/WsChannel';
import { ExpectedError } from '@drpg/core/utils/ExpectedError';
import urlJoin from 'url-join';
import { GLOBAL, LOGGER } from '../context.js';
import { claimTokenCheck, revokeSessionForRejectedToken } from '../dao/eternaltwinTokenDao.js';

/** A player waits at most this long for Eternaltwin; past it, the check counts as inconclusive. */
const CHECK_TIMEOUT_MS = 3000;

/**
 * What Eternaltwin said about a token.
 * - `valid`: it still authenticates the player
 * - `revoked`: Eternaltwin rejected it (revoked, e.g. after a ban)
 * - `unknown`: no usable answer (network error, timeout, 5xx...): the player is given the benefit of the doubt
 */
export type TokenCheckResult = 'valid' | 'revoked' | 'unknown';

/**
 * Asks Eternaltwin who `accessToken` authenticates (`auth/self`, the cheapest authenticated call).
 * Never throws: anything but a clear rejection is `unknown`.
 */
export async function probeEternaltwinToken(
	accessToken: string,
	origin: string = GLOBAL.config.eternaltwin.url
): Promise<TokenCheckResult> {
	try {
		const response = await fetch(new URL(urlJoin(origin, 'api/v1/auth/self')), {
			headers: { Accept: 'application/json', Authorization: `Bearer ${accessToken}` },
			signal: AbortSignal.timeout(CHECK_TIMEOUT_MS)
		});
		if (response.status === 401) {
			return 'revoked';
		}
		if (!response.ok) {
			LOGGER.warn(`Eternaltwin token check inconclusive: HTTP ${response.status}`);
			return 'unknown';
		}
		// A token Eternaltwin no longer knows could also be answered as an anonymous visitor.
		const body = (await response.json()) as { type?: unknown };
		return body?.type === 'Guest' ? 'revoked' : 'valid';
	} catch (error) {
		LOGGER.warn(`Eternaltwin token check inconclusive: ${error instanceof Error ? error.message : String(error)}`);
		return 'unknown';
	}
}

/**
 * Whether the token of a player must be checked again against Eternaltwin.
 *
 * @param checkedAt Last check of the token, `null` if it was never checked
 * @param intervalMinutes Minimum delay between two checks, `0` to disable them
 */
export function isTokenCheckDue(checkedAt: Date | null, intervalMinutes: number, now: Date = new Date()): boolean {
	if (intervalMinutes <= 0) {
		return false;
	}
	return checkedAt === null || now.getTime() - checkedAt.getTime() >= intervalMinutes * 60_000;
}

/**
 * Periodic check of the Eternaltwin token of a player, called by `authPlayer` once the session is
 * known to be valid. Eternaltwin revokes the tokens of banned users without telling the game:
 * without this check, a player logged in once would stay logged in forever.
 *
 * At most one check per player and per `tokenCheckIntervalMinutes`. A player without a stored token
 * (logged in before tokens were stored) is skipped: there is nothing to check, and logging them out
 * would only send everyone back to the login at once. Fails open: only a clear rejection by
 * Eternaltwin logs the player out.
 *
 * @param token The stored token of the player (only its last check date), `null` if there is none
 * @throws ExpectedError `Invalid user token` (the error of a revoked session) if Eternaltwin rejected the token
 */
export async function checkEternaltwinToken(playerId: string, token: { checkedAt: Date | null } | null): Promise<void> {
	if (!token) {
		return;
	}
	const intervalMinutes = GLOBAL.config.eternaltwin.tokenCheckIntervalMinutes;
	const now = new Date();
	if (!isTokenCheckDue(token.checkedAt, intervalMinutes, now)) {
		return;
	}

	// Concurrent requests: only the one that moves `checkedAt` asks Eternaltwin, the others go on.
	const accessToken = await claimTokenCheck(playerId, new Date(now.getTime() - intervalMinutes * 60_000));
	if (accessToken === null) {
		return;
	}

	if ((await probeEternaltwinToken(accessToken)) !== 'revoked') {
		return;
	}

	// The player may have logged in again during the check, with a new token: that session stays.
	if (!(await revokeSessionForRejectedToken(playerId, accessToken))) {
		return;
	}
	LOGGER.log(`Eternaltwin rejected the token of player ${playerId}: sessions revoked`);
	await closeWebSockets(playerId);
	throw new ExpectedError('Invalid user token');
}

/**
 * Closes the open WebSockets of the player: they authenticated with the session that was just revoked.
 * Loaded lazily: the socket service depends on the player DAO, which calls this module.
 */
async function closeWebSockets(playerId: string): Promise<void> {
	try {
		const { kickPlayerFromWsChannels } = await import('./serverEventService.js');
		kickPlayerFromWsChannels(playerId, [`${WsChannel.CLAN_FORUM}.`]);
	} catch (error) {
		LOGGER.error(`Could not close the WebSockets of player ${playerId}: ${error}`);
	}
}
