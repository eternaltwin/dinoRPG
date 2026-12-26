import { SseChannel } from '@drpg/core/models/serverEvents/SseChannel';
import { SseDataEnum } from '@drpg/core/models/serverEvents/SseData';
import { EternaltwinNodeClient } from '@eternaltwin/client-node';
import type { UserStoreEvent } from '@eternaltwin/core/user/user-store-event';
import { UserStoreEventKind } from '@eternaltwin/core/user/user-store-event-kind';
import { timingSafeEqual } from 'node:crypto';
import { GLOBAL, LOGGER } from '../context.js';
import { deleteToken, getToken } from '../dao/eternaltwinTokenDao.js';
import { archiveOldUsername, getPlayerName, setPlayer, updateUsernameOnRelatedTables } from '../dao/playerDao.js';
import { deletePlayerSessions } from '../dao/sessionDao.js';
import { kickPlayerFromAllWsChannels, sendSseMessageToUserInChannel } from './serverEventService.js';

/**
 * Kinds of Eternaltwin events after which the player must sign in again: the account was disabled,
 * deleted or banned, or its OAuth access tokens were revoked.
 *
 * They are read as raw strings, not through `UserStoreEventKind`: a session must end even if the
 * installed `@eternaltwin/core` does not know the kind yet (`readUserStoreEvent` returns `null` then).
 */
export const SESSION_ENDING_EVENTS: ReadonlySet<string> = new Set([
	'UserDeleted',
	'UserDisabled',
	'UserAccessRevoked',
	'UserBanned'
]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * An Eternaltwin event that ends the sessions of the player, see {@link SESSION_ENDING_EVENTS}.
 */
export interface SessionEndingEvent {
	event: string;
	id: string;
	userId: string;
}

/**
 * Reads the body of an event request as a {@link SessionEndingEvent}, whatever the version of
 * `@eternaltwin/core`. Returns `null` for another kind of event, or an invalid body.
 */
export function readSessionEndingEvent(raw: unknown): SessionEndingEvent | null {
	if (typeof raw !== 'object' || raw === null) return null;
	const { event, id, user } = raw as { event?: unknown; id?: unknown; user?: unknown };
	if (typeof event !== 'string' || !SESSION_ENDING_EVENTS.has(event)) return null;
	if (typeof id !== 'string' || !UUID.test(id)) return null;
	if (typeof user !== 'object' || user === null) return null;
	const userId = (user as { id?: unknown }).id;
	if (typeof userId !== 'string' || !UUID.test(userId)) return null;
	return { event, id, userId: userId.toLowerCase() };
}

/**
 * End every session of a player: their browsers are logged out, the stored Eternaltwin access token
 * is forgotten, and their WebSocket connections are closed. The next Eternaltwin login opens a new
 * session, if Eternaltwin lets them.
 *
 * Idempotent: an event received twice finds nothing left to end. An unknown player is ignored.
 */
export async function endPlayerSessions(playerId: string): Promise<boolean> {
	const player = await getPlayerName(playerId);
	if (player === null) return false;
	await deletePlayerSessions(playerId);
	await deleteToken(playerId);
	// Every connection checks its session at its next message: closing them tells the player now.
	kickPlayerFromAllWsChannels(playerId);
	return true;
}

/**
 * Apply an event of {@link SESSION_ENDING_EVENTS}, read with {@link readSessionEndingEvent}.
 */
export async function handleSessionEndingEvent(event: SessionEndingEvent): Promise<void> {
	if (await endPlayerSessions(event.userId)) {
		LOGGER.log(`Eternaltwin event ${event.event} ended the sessions of player ${event.userId}`);
	}
}

/**
 * Whether the `Authorization` header is the one Eternaltwin signs its events with:
 * Basic `eternaltwin.<server channel>:<client secret>`.
 */
export function isEternaltwinAuthorization(authorization: string | undefined): boolean {
	const { channel, secret } = GLOBAL.config.eternaltwin;
	const expected = Buffer.from('Basic ' + Buffer.from(`eternaltwin.${channel}:${secret}`).toString('base64'));
	const got = Buffer.from(authorization ?? '');
	return got.length === expected.length && timingSafeEqual(got, expected);
}

/**
 * Give a player their new Eternaltwin display name, everywhere it is copied.
 */
export async function renamePlayer(playerId: string, oldName: string, newName: string) {
	await setPlayer(playerId, { name: newName });
	await archiveOldUsername(playerId, oldName);
	await updateUsernameOnRelatedTables(playerId, newName);
}

/**
 * Apply a user event, read from the request body with `readUserStoreEvent` (`@eternaltwin/core`).
 *
 * The event only says which user changed, so the user is read back from Eternaltwin: this makes the
 * handler idempotent, and indifferent to events arriving twice or out of order. Events are not
 * retried when they fail, so the sync done at sign-in stays.
 */
export async function handleEternaltwinEvent(event: UserStoreEvent): Promise<void> {
	const userId = event.user.id;
	switch (event.event) {
		case UserStoreEventKind.UserUpdated: {
			const player = await getPlayerName(userId);
			const token = await getToken(userId);
			if (player === null || token === null) {
				// Never played, or no token to read the user with: the next sign-in syncs them.
				return;
			}
			const eternaltwin = new EternaltwinNodeClient(new URL(GLOBAL.config.eternaltwin.url));
			const user = await eternaltwin.getUserById({ userId, auth: token.accessToken });
			const name = user.displayName.current.value;
			if (player.name !== name) {
				await renamePlayer(userId, player.name, name);
			}
			return;
		}
		case UserStoreEventKind.UserDeleted:
		case UserStoreEventKind.UserDisabled:
		case UserStoreEventKind.UserAccessRevoked:
		case UserStoreEventKind.UserBanned:
			// Read as session ending events before they get here (`readSessionEndingEvent`).
			await endPlayerSessions(userId);
			return;
		case UserStoreEventKind.UserEnabled:
		case UserStoreEventKind.UserUnbanned:
			// Nothing to restore: the player signs in again.
			LOGGER.log(`Eternaltwin event ${event.event.description} for user ${userId} ignored`);
			return;
		case UserStoreEventKind.UserEmailUpdated:
			// DinoRPG does not keep the email of its players.
			LOGGER.log(`Eternaltwin event ${event.event.description} for user ${userId} ignored`);
			return;
		case UserStoreEventKind.MessageReceived:
			// Says nothing of the message: the page asks for the number of unread threads.
			await sendSseMessageToUserInChannel(userId, SseChannel.NOTIFICATION, { type: SseDataEnum.ETERNALTWIN_MESSAGE });
			return;
		default: {
			// A kind added by a new `@eternaltwin/core` must be handled above.
			const unhandled: never = event;
			LOGGER.log(`Eternaltwin event ${(unhandled as UserStoreEvent).event.description} ignored`);
		}
	}
}
