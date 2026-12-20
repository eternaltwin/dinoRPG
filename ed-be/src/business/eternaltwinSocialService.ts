import type { ForumGrammar } from '@eternaltwin/core/forum/forum-grammar';
import type { Listing } from '@eternaltwin/core/core/listing';
import type { FriendActionResponse, FriendsForApp } from '@eternaltwin/core/friend/friend';
import type {
	CreatedMessageThread,
	MessageThreadMeta,
	MessageThreadPage,
	PrivateMessage
} from '@eternaltwin/core/message/message';
import type { TopbarMe, TopbarUser } from '@eternaltwin/core/topbar/topbar';
import { Request } from 'express';
import { GLOBAL, LOGGER } from '../context.js';
import { getToken } from '../dao/eternaltwinTokenDao.js';
import { auth, getExistingPlayerIds } from '../dao/playerDao.js';
import { EternaltwinAuthError } from './eternaltwinApiClient.js';
import { EternaltwinSocialClient, SocialError } from './eternaltwinSocialClient.js';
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

/**
 * The badges of the top bar. Asked for every minute by each page: without a usable token, or without
 * Eternaltwin, there are simply no badges.
 */
export async function getSummary(req: Request): Promise<TopbarMe | null> {
	const authed = await auth(req);
	const token = await getToken(authed.id);
	if (token === null || !(grants(token.scope, 'messages:write') || grants(token.scope, 'friends:list'))) {
		return null;
	}
	try {
		return await new EternaltwinSocialClient(authed.id, token.accessToken).getSummary();
	} catch {
		// Already logged by the client.
		return null;
	}
}

/** Members of Eternaltwin, to befriend or to write to: they may not play DinoRPG. */
export async function searchUsers(req: Request): Promise<TopbarUser[]> {
	await auth(req);
	try {
		return await topbar.searchUsers(String(req.query.q));
	} catch (error) {
		LOGGER.error(`Failed to search the members of Eternaltwin: ${error}`);
		throw new SocialError('unavailable');
	}
}

export async function getFriends(req: Request): Promise<FriendsForApp> {
	const client = await clientFor(req, 'friends:list');
	return client.listFriends();
}

export async function updateFriend(req: Request): Promise<FriendActionResponse> {
	const client = await clientFor(req, 'friends:write');
	return client.updateRelation(req.params.userId, req.body.action);
}

export async function getThreads(req: Request): Promise<Listing<MessageThreadMeta>> {
	const client = await clientFor(req, 'messages:write');
	return client.listThreads(String(req.query.title ?? ''), Number(req.query.offset ?? 0), THREADS_PER_PAGE);
}

/** The Marktwin the player may write in a new thread. */
export async function getGrammar(req: Request): Promise<ForumGrammar> {
	const client = await clientFor(req, 'messages:write');
	return client.getGrammar();
}

/**
 * The last messages of a thread, or those before a given one, and which of its members have a profile
 * in the game. Reading the last ones marks the thread as read: a failure there is logged, and the
 * thread still returned.
 */
export async function getThread(req: Request): Promise<{ page: MessageThreadPage; players: string[] }> {
	const client = await clientFor(req, 'messages:write');
	const before = req.query.before === undefined ? null : Number(req.query.before);
	const page = await client.getThread(req.params.threadId, before, MESSAGES_PER_PAGE);

	const last = page.messages[page.messages.length - 1];
	if (before === null && last !== undefined && page.thread.self.unreadCount > 0) {
		try {
			page.thread = await client.markThreadRead(page.thread.id, last.number);
		} catch (error) {
			LOGGER.error(`Failed to mark the Eternaltwin thread ${page.thread.id} as read: ${error}`);
		}
	}

	const members = new Set(page.thread.participants.map(participant => participant.user.id));
	for (const message of [...page.messages, page.pinned]) {
		if (message?.author) members.add(message.author.id);
	}
	return { page, players: [...(await getExistingPlayerIds([...members]))] };
}

/** `body` is Marktwin: Eternaltwin renders it. */
export async function createThread(req: Request): Promise<CreatedMessageThread> {
	const client = await clientFor(req, 'messages:write');
	const { title, body, recipients } = req.body;
	return client.createThread({ title, body, recipients });
}

/** `body` is Marktwin: Eternaltwin renders it. */
export async function createMessage(req: Request): Promise<PrivateMessage> {
	const client = await clientFor(req, 'messages:write');
	return client.createMessage(req.params.threadId, req.body.body);
}
