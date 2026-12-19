import type {
	CreatedEternaltwinThread,
	EternaltwinMessage,
	EternaltwinSummary,
	EternaltwinThread,
	EternaltwinThreadListing,
	EternaltwinThreadPage,
	EternaltwinUser,
	FriendStatus
} from '@drpg/core/models/eternaltwin/EternaltwinSocial';
import type { MarktwinGrammar } from '@drpg/core/utils/marktwin';
import type { ShortUser } from '@eternaltwin/core/user/short-user';
import { Request } from 'express';
import { GLOBAL, LOGGER } from '../context.js';
import { getToken } from '../dao/eternaltwinTokenDao.js';
import { auth, getExistingPlayerIds } from '../dao/playerDao.js';
import { EternaltwinAuthError } from './eternaltwinApiClient.js';
import { EternaltwinSocialClient, SocialError } from './eternaltwinSocialClient.js';
import type { WireMessage, WireThread } from './eternaltwinSocialCodecs.js';
import * as topbar from './eternaltwinTopbarService.js';

const THREADS_PER_PAGE = 20;
const MESSAGES_PER_PAGE = 20;

type SocialScope = 'friends:list' | 'friends:write' | 'messages:write';

/** A wide scope implies the narrow ones. */
const GRANTED_BY: Record<SocialScope, readonly string[]> = {
	'friends:list': ['friends:list', 'friends:write'],
	'friends:write': ['friends:write'],
	'messages:write': ['messages:write']
};

function grants(scopes: string, needed: SocialScope): boolean {
	return scopes.split(/\s+/).some(scope => GRANTED_BY[needed].includes(scope));
}

/**
 * A client acting for the player behind this request.
 *
 * A token obtained before the game asked for `needed` does not have it: the player has to authorize
 * again. That would change nothing while the game itself does not ask for it.
 */
async function clientFor(req: Request, needed: SocialScope): Promise<EternaltwinSocialClient> {
	const authed = await auth(req);
	if (!grants(GLOBAL.config.eternaltwin.scope, needed)) {
		throw new SocialError('disabled');
	}
	const token = await getToken(authed.id);
	if (token === null || !grants(token.scope, needed)) {
		throw new EternaltwinAuthError('eternaltwinReauthorize');
	}
	return new EternaltwinSocialClient(authed.id, token.accessToken);
}

/** Tells, for each member, whether they have a profile in the game. */
async function userReader(users: (ShortUser | null)[]): Promise<(user: ShortUser) => EternaltwinUser> {
	const ids = new Set(users.flatMap(user => (user === null ? [] : [user.id])));
	const players = await getExistingPlayerIds([...ids]);
	return user => ({ id: user.id, name: user.displayName.current.value, isPlayer: players.has(user.id) });
}

const threadUsers = (thread: WireThread) => thread.participants.map(participant => participant.user);

function toThread(thread: WireThread, toUser: (user: ShortUser) => EternaltwinUser): EternaltwinThread {
	return {
		id: thread.id,
		title: thread.title,
		lastMessageAt: thread.lastMessageAt.toISOString(),
		messageCount: thread.messageCount,
		unreadCount: thread.self.unreadCount,
		isPinned: thread.self.isPinned,
		isArchived: thread.self.isArchived,
		participants: thread.participants.filter(p => !p.isRemoved).map(p => toUser(p.user))
	};
}

function toMessage(message: WireMessage, toUser: (user: ShortUser) => EternaltwinUser): EternaltwinMessage {
	return {
		id: message.id,
		number: message.number,
		author: message.author === null ? null : toUser(message.author),
		createdAt: message.createdAt.toISOString(),
		html: message.html
	};
}

/**
 * The badges of the top bar. Asked for every minute by each page: without a usable token, or without
 * Eternaltwin, there are simply no badges.
 */
export async function getSummary(req: Request): Promise<EternaltwinSummary> {
	const authed = await auth(req);
	const token = await getToken(authed.id);
	const scopes = token?.scope ?? '';
	if (token === null || !(grants(scopes, 'messages:write') || grants(scopes, 'friends:list'))) {
		return { unreadThreads: null, friendRequests: null };
	}
	try {
		const me = await new EternaltwinSocialClient(authed.id, token.accessToken).getSummary();
		return {
			unreadThreads: me.messages?.unreadThreadCount ?? null,
			friendRequests: me.friends?.receivedRequestCount ?? null
		};
	} catch {
		// Already logged by the client.
		return { unreadThreads: null, friendRequests: null };
	}
}

/** Members of Eternaltwin, to befriend or to write to: they may not play DinoRPG. */
export async function searchUsers(req: Request): Promise<EternaltwinUser[]> {
	await auth(req);
	let users: Awaited<ReturnType<typeof topbar.searchUsers>>;
	try {
		users = await topbar.searchUsers(String(req.query.q));
	} catch (error) {
		LOGGER.error(`Failed to search the members of Eternaltwin: ${error}`);
		throw new SocialError('unavailable');
	}
	const players = await getExistingPlayerIds(users.map(user => user.id));
	return users.map(user => ({ id: user.id, name: user.name, isPlayer: players.has(user.id) }));
}

export async function getFriends(req: Request): Promise<EternaltwinUser[]> {
	const client = await clientFor(req, 'friends:list');
	const users = (await client.listFriends()).items.map(item => item.user);
	const toUser = await userReader(users);
	// `sort` is stable: the names stay in the order of Eternaltwin.
	return users.map(toUser).sort((a, b) => Number(b.isPlayer) - Number(a.isPlayer));
}

export async function updateFriend(req: Request): Promise<{ status: FriendStatus }> {
	const client = await clientFor(req, 'friends:write');
	return client.updateRelation(req.params.userId, req.body.action);
}

export async function getThreads(req: Request): Promise<EternaltwinThreadListing> {
	const client = await clientFor(req, 'messages:write');
	const listing = await client.listThreads(
		String(req.query.title ?? ''),
		Number(req.query.offset ?? 0),
		THREADS_PER_PAGE
	);
	const toUser = await userReader(listing.items.flatMap(threadUsers));
	return { ...listing, items: listing.items.map(thread => toThread(thread, toUser)) };
}

/** The Marktwin the player may write in a new thread. */
export async function getGrammar(req: Request): Promise<MarktwinGrammar> {
	const client = await clientFor(req, 'messages:write');
	return client.getGrammar();
}

/**
 * The last messages of a thread, or those before a given one. Reading the last ones marks the thread
 * as read: a failure there is logged, and the thread still returned.
 */
export async function getThread(req: Request): Promise<EternaltwinThreadPage> {
	const client = await clientFor(req, 'messages:write');
	const before = req.query.before === undefined ? null : Number(req.query.before);
	const page = await client.getThread(req.params.threadId, before, MESSAGES_PER_PAGE);
	const toUser = await userReader([
		...threadUsers(page.thread),
		...page.messages.map(message => message.author),
		page.pinned?.author ?? null
	]);
	const thread = toThread(page.thread, toUser);
	const messages = page.messages.map(message => toMessage(message, toUser)).sort((a, b) => a.number - b.number);

	const last = messages[messages.length - 1];
	if (before === null && last !== undefined && thread.unreadCount > 0) {
		try {
			await client.markThreadRead(thread.id, last.number);
			thread.unreadCount = 0;
		} catch (error) {
			LOGGER.error(`Failed to mark the Eternaltwin thread ${thread.id} as read: ${error}`);
		}
	}

	return {
		thread,
		pinned: page.pinned === null ? null : toMessage(page.pinned, toUser),
		messages,
		canWrite: page.canWrite,
		grammar: page.grammar
	};
}

/** `body` is Marktwin: Eternaltwin renders it. */
export async function createThread(req: Request): Promise<CreatedEternaltwinThread> {
	const client = await clientFor(req, 'messages:write');
	const { title, body, recipients } = req.body;
	const created = await client.createThread(title, body, recipients);
	const toUser = await userReader([...threadUsers(created.thread), ...created.refused]);
	return { thread: toThread(created.thread, toUser), refused: created.refused.map(toUser) };
}

/** `body` is Marktwin: Eternaltwin renders it. */
export async function createMessage(req: Request): Promise<EternaltwinMessage> {
	const client = await clientFor(req, 'messages:write');
	const message = await client.createMessage(req.params.threadId, req.body.body);
	return toMessage(message, await userReader([message.author]));
}
