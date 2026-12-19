import { describe, it, expect, vi, beforeEach } from 'vitest';

const etwinClientInstance = { getUserById: vi.fn() };

vi.mock('@eternaltwin/client-node', () => ({
	EternaltwinNodeClient: vi.fn(function () {
		return etwinClientInstance;
	})
}));
vi.mock('../../context.js', () => ({
	GLOBAL: { config: { eternaltwin: { url: 'http://api/', channel: 'dev', secret: 'sec' } } },
	LOGGER: { error: vi.fn(), log: vi.fn() }
}));
vi.mock('../../dao/eternaltwinTokenDao.js', () => ({ deleteToken: vi.fn(), getToken: vi.fn() }));
vi.mock('../../business/serverEventService.js', () => ({
	kickPlayerFromAllWsChannels: vi.fn(),
	sendSseMessageToUserInChannel: vi.fn()
}));
vi.mock('../../dao/playerDao.js', () => ({
	archiveOldUsername: vi.fn(),
	getPlayerName: vi.fn(),
	setPlayer: vi.fn(),
	updateUsernameOnRelatedTables: vi.fn()
}));
vi.mock('../../dao/sessionDao.js', () => ({ deletePlayerSessions: vi.fn() }));

import { deleteToken, getToken } from '../../dao/eternaltwinTokenDao.js';
import { deletePlayerSessions } from '../../dao/sessionDao.js';
import { kickPlayerFromAllWsChannels, sendSseMessageToUserInChannel } from '../../business/serverEventService.js';
import { archiveOldUsername, getPlayerName, setPlayer, updateUsernameOnRelatedTables } from '../../dao/playerDao.js';
import { readUserStoreEvent, type UserStoreEvent } from '@eternaltwin/core/user/user-store-event';
import { UserStoreEventKind } from '@eternaltwin/core/user/user-store-event-kind';
import {
	endPlayerSessions,
	handleEternaltwinEvent,
	handleSessionEndingEvent,
	isEternaltwinAuthorization,
	readSessionEndingEvent
} from '../../business/eternaltwinEventService.js';

const USER_ID = '8a1c5f0e-2d6b-4b7a-a1f3-6c2e9d0b4e57';
const EVENT_ID = '0f6a2c39-8f3e-4d43-9b8e-1b0b6c4f7a21';

function body(extra: Record<string, unknown> = {}) {
	return {
		event: 'UserUpdated',
		id: EVENT_ID,
		time: '2026-10-19T14:03:12.481Z',
		user: { type: 'User', id: USER_ID },
		...extra
	};
}

function basic(login: string, password: string) {
	return 'Basic ' + Buffer.from(`${login}:${password}`).toString('base64');
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe('isEternaltwinAuthorization', () => {
	it('accepts eternaltwin.<server channel> with the client secret', () => {
		expect(isEternaltwinAuthorization(basic('eternaltwin.dev', 'sec'))).toBe(true);
	});

	it('rejects a wrong secret, a wrong channel or no header', () => {
		expect(isEternaltwinAuthorization(basic('eternaltwin.dev', 'nope'))).toBe(false);
		expect(isEternaltwinAuthorization(basic('eternaltwin.production', 'sec'))).toBe(false);
		expect(isEternaltwinAuthorization(undefined)).toBe(false);
	});
});

// The body is read by `@eternaltwin/core`: these pin the contract the webhook relies on.
describe('readUserStoreEvent', () => {
	it('reads a valid event', () => {
		const event = readUserStoreEvent(body());
		expect(event?.event).toBe(UserStoreEventKind.UserUpdated);
		expect(event?.id).toBe(EVENT_ID);
		expect(event?.time).toEqual(new Date('2026-10-19T14:03:12.481Z'));
		expect(event?.user.id).toBe(USER_ID);
	});

	it('reads the kinds added by @eternaltwin/core 0.17.4', () => {
		expect(readUserStoreEvent(body({ event: 'UserDeleted' }))?.event).toBe(UserStoreEventKind.UserDeleted);
		expect(readUserStoreEvent(body({ event: 'UserEmailUpdated' }))?.event).toBe(UserStoreEventKind.UserEmailUpdated);
		expect(readUserStoreEvent(body({ event: 'UserAccessRevoked' }))?.event).toBe(UserStoreEventKind.UserAccessRevoked);
	});

	it('reads the kinds added by @eternaltwin/core 0.17.5', () => {
		expect(readUserStoreEvent(body({ event: 'UserBanned' }))?.event).toBe(UserStoreEventKind.UserBanned);
		expect(readUserStoreEvent(body({ event: 'UserUnbanned' }))?.event).toBe(UserStoreEventKind.UserUnbanned);
	});

	it('returns null for an unknown kind or an invalid body', () => {
		expect(readUserStoreEvent(body({ event: 'UserExploded' }))).toBeNull();
		expect(readUserStoreEvent(body({ id: 'not-a-uuid' }))).toBeNull();
		expect(readUserStoreEvent(body({ time: 'yesterday' }))).toBeNull();
		expect(readUserStoreEvent(body({ user: { type: 'User', id: 'x' } }))).toBeNull();
		expect(readUserStoreEvent(null)).toBeNull();
		expect(readUserStoreEvent({})).toBeNull();
	});
});

describe('handleEternaltwinEvent', () => {
	const event = readUserStoreEvent(body()) as UserStoreEvent;

	it('renames the player with the name read back from Eternaltwin', async () => {
		vi.mocked(getPlayerName).mockResolvedValue({ id: USER_ID, name: 'old' });
		vi.mocked(getToken).mockResolvedValue({ accessToken: 'tok' } as never);
		etwinClientInstance.getUserById.mockResolvedValue({ displayName: { current: { value: 'new' } } });

		await handleEternaltwinEvent(event);

		expect(etwinClientInstance.getUserById).toHaveBeenCalledWith({ userId: USER_ID, auth: 'tok' });
		expect(setPlayer).toHaveBeenCalledWith(USER_ID, { name: 'new' });
		expect(archiveOldUsername).toHaveBeenCalledWith(USER_ID, 'old');
		expect(updateUsernameOnRelatedTables).toHaveBeenCalledWith(USER_ID, 'new');
	});

	it('does nothing when the name did not change', async () => {
		vi.mocked(getPlayerName).mockResolvedValue({ id: USER_ID, name: 'same' });
		vi.mocked(getToken).mockResolvedValue({ accessToken: 'tok' } as never);
		etwinClientInstance.getUserById.mockResolvedValue({ displayName: { current: { value: 'same' } } });

		await handleEternaltwinEvent(event);

		expect(setPlayer).not.toHaveBeenCalled();
	});

	it('skips unknown players and players without a token', async () => {
		vi.mocked(getPlayerName).mockResolvedValue(null);
		vi.mocked(getToken).mockResolvedValue(null);

		await handleEternaltwinEvent(event);

		expect(etwinClientInstance.getUserById).not.toHaveBeenCalled();
		expect(setPlayer).not.toHaveBeenCalled();
	});

	it.each(['UserEnabled', 'UserUnbanned', 'UserEmailUpdated'])('ignores %s', async kind => {
		await handleEternaltwinEvent(readUserStoreEvent(body({ event: kind })) as UserStoreEvent);

		expect(getPlayerName).not.toHaveBeenCalled();
		expect(setPlayer).not.toHaveBeenCalled();
		expect(deleteToken).not.toHaveBeenCalled();
	});

	it.each(['UserDisabled', 'UserDeleted', 'UserAccessRevoked', 'UserBanned'])(
		'ends the sessions of the account on %s',
		async kind => {
			vi.mocked(getPlayerName).mockResolvedValue({ id: USER_ID, name: 'p' });

			await handleEternaltwinEvent(readUserStoreEvent(body({ event: kind })) as UserStoreEvent);

			expect(deletePlayerSessions).toHaveBeenCalledWith(USER_ID);
			expect(deleteToken).toHaveBeenCalledWith(USER_ID);
		}
	);
});

describe('readSessionEndingEvent', () => {
	it('reads the kinds that end a session, even those `@eternaltwin/core` does not know', () => {
		for (const kind of ['UserDeleted', 'UserDisabled', 'UserAccessRevoked', 'UserBanned']) {
			expect(readSessionEndingEvent(body({ event: kind }))).toEqual({ event: kind, id: EVENT_ID, userId: USER_ID });
		}
	});

	it('returns null for another kind or an invalid body', () => {
		expect(readSessionEndingEvent(body())).toBeNull();
		expect(readSessionEndingEvent(body({ event: 'UserEnabled' }))).toBeNull();
		expect(readSessionEndingEvent(body({ event: 'UserUnbanned' }))).toBeNull();
		expect(readSessionEndingEvent(body({ event: 'UserAccessRevoked', id: 'not-a-uuid' }))).toBeNull();
		expect(readSessionEndingEvent(body({ event: 'UserAccessRevoked', user: { type: 'User', id: 'x' } }))).toBeNull();
		expect(readSessionEndingEvent(body({ event: 'UserAccessRevoked', user: null }))).toBeNull();
		expect(readSessionEndingEvent(null)).toBeNull();
		expect(readSessionEndingEvent('UserAccessRevoked')).toBeNull();
	});
});

describe('endPlayerSessions', () => {
	it('closes the sessions, forgets the Eternaltwin token and closes the WebSockets', async () => {
		vi.mocked(getPlayerName).mockResolvedValue({ id: USER_ID, name: 'p' });

		expect(await endPlayerSessions(USER_ID)).toBe(true);

		expect(deletePlayerSessions).toHaveBeenCalledWith(USER_ID);
		expect(deleteToken).toHaveBeenCalledWith(USER_ID);
		expect(kickPlayerFromAllWsChannels).toHaveBeenCalledWith(USER_ID);
	});

	it('ignores an unknown player', async () => {
		vi.mocked(getPlayerName).mockResolvedValue(null);

		expect(await endPlayerSessions(USER_ID)).toBe(false);

		expect(deletePlayerSessions).not.toHaveBeenCalled();
		expect(deleteToken).not.toHaveBeenCalled();
		expect(kickPlayerFromAllWsChannels).not.toHaveBeenCalled();
	});
});

describe('handleSessionEndingEvent', () => {
	it('ends the sessions of a banned player', async () => {
		vi.mocked(getPlayerName).mockResolvedValue({ id: USER_ID, name: 'p' });

		await handleSessionEndingEvent(readSessionEndingEvent(body({ event: 'UserBanned' }))!);

		expect(deletePlayerSessions).toHaveBeenCalledWith(USER_ID);
		expect(deleteToken).toHaveBeenCalledWith(USER_ID);
		expect(kickPlayerFromAllWsChannels).toHaveBeenCalledWith(USER_ID);
	});

	it('ends the sessions of the player of a revoked access', async () => {
		vi.mocked(getPlayerName).mockResolvedValue({ id: USER_ID, name: 'p' });

		await handleSessionEndingEvent(readSessionEndingEvent(body({ event: 'UserAccessRevoked' }))!);

		expect(deletePlayerSessions).toHaveBeenCalledWith(USER_ID);
		expect(deleteToken).toHaveBeenCalledWith(USER_ID);
	});
});

describe('MessageReceived', () => {
	it('tells the open pages of the player to count their messages again', async () => {
		const event = readUserStoreEvent(body({ event: 'MessageReceived' }));
		await handleEternaltwinEvent(event!);
		expect(sendSseMessageToUserInChannel).toHaveBeenCalledWith(USER_ID, expect.anything(), {
			type: 'eternaltwin_message'
		});
	});
});
