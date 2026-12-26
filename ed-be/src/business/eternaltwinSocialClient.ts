import {
	ETERNALTWIN_SOCIAL_ERROR_PREFIX,
	type EternaltwinSocialError
} from '@drpg/core/models/eternaltwin/EternaltwinSocial';
import { ExpectedError } from '@drpg/core/utils/ExpectedError';
import { $ForumGrammar } from '@eternaltwin/core/forum/forum-grammar';
import {
	$FriendActionRequest,
	$FriendActionResponse,
	$FriendsForApp,
	type FriendAction
} from '@eternaltwin/core/friend/friend';
import {
	$CreatedMessageThread,
	$CreateMessageThread,
	$CreatePrivateMessage,
	$MessageThreadListing,
	$MessageThreadMeta,
	$MessageThreadPage,
	$PrivateMessage,
	$UpdateMessageThread,
	type CreateMessageThread
} from '@eternaltwin/core/message/message';
import { $TopbarMe } from '@eternaltwin/core/topbar/topbar';
import type { IoType } from 'kryo';
import { JSON_WRITER } from 'kryo-json/json-writer';
import { LOGGER } from '../context.js';
import { EternaltwinApiClient, EternaltwinAuthError } from './eternaltwinApiClient.js';
/** The player would otherwise wait for as long as Eternaltwin hangs. */
const TIMEOUT_MS = 10_000;

/** A refusal the interface explains to the player, see {@link EternaltwinSocialError}. */
export class SocialError extends ExpectedError {
	public constructor(code: EternaltwinSocialError) {
		super(ETERNALTWIN_SOCIAL_ERROR_PREFIX + code);
	}
}

/** The `error` of the API worth telling the player about. */
const REFUSALS: Record<string, EternaltwinSocialError> = {
	'cannot befriend yourself': 'self',
	'user does not accept friend requests': 'friendRefused',
	'user is blocked': 'friendBlocked',
	'too many pending requests': 'tooManyRequests',
	'user does not accept messages from you': 'messageRefused',
	'too many messages in a row': 'tooFast',
	'too many recent recipients': 'tooManyRecipients',
	'invalid title': 'invalidTitle',
	'invalid body': 'invalidBody',
	muted: 'muted',
	'removed from this thread': 'removed'
};

function readError(body: string): string {
	try {
		const { error } = JSON.parse(body) as { error?: unknown };
		return typeof error === 'string' ? error : '';
	} catch {
		return '';
	}
}

/** Friends and private messages of Eternaltwin, on behalf of a player. */
export class EternaltwinSocialClient extends EternaltwinApiClient {
	protected override async request<T>(path: string, resType: IoType<T>, init: RequestInit = {}): Promise<T> {
		try {
			return await super.request(path, resType, { signal: AbortSignal.timeout(TIMEOUT_MS), ...init });
		} catch (error) {
			if (error instanceof ExpectedError) throw error;
			// Out of reach, 5xx or an unreadable answer: nothing the player can do about it.
			LOGGER.error(`Eternaltwin ${init.method ?? 'GET'} ${path.split('?')[0]} failed: ${error}`);
			throw new SocialError('unavailable');
		}
	}

	protected override async throwForStatus(response: Response, uri: URL): Promise<never> {
		if (response.status === 401 || response.status >= 500) {
			return super.throwForStatus(response, uri);
		}
		const error = readError(await response.text().catch(() => ''));
		if (error.startsWith('missing scope')) {
			// The token works, but was obtained for less: it stays, the forum may still use it.
			throw new EternaltwinAuthError('eternaltwinReauthorize');
		}
		throw new SocialError(REFUSALS[error] ?? (response.status === 404 ? 'notFound' : 'forbidden'));
	}

	#send<T, B>(method: string, path: string, resType: IoType<T>, bodyType: IoType<B>, body: B): Promise<T> {
		return this.request(path, resType, { method, body: bodyType.write(JSON_WRITER, body) });
	}

	public getSummary() {
		return this.request('api/v1/topbar/me', $TopbarMe);
	}

	/** Every friend: those who use the game first, then the others, each group by name. */
	public listFriends() {
		return this.request('api/v1/friends/list', $FriendsForApp);
	}

	public updateRelation(userId: string, action: FriendAction) {
		return this.#send('POST', `api/v1/friends/users/${userId}`, $FriendActionResponse, $FriendActionRequest, {
			action
		});
	}

	/** The threads whose title contains `title`: the pinned ones, then the last ones written in. */
	public listThreads(title: string, offset: number, limit: number) {
		const query = `offset=${offset}&limit=${limit}${title === '' ? '' : `&title=${encodeURIComponent(title)}`}`;
		return this.request(`api/v1/messages/threads?${query}`, $MessageThreadListing);
	}

	/** The last messages of a thread, or those before the message number `before`. */
	public getThread(threadId: string, before: number | null, limit: number) {
		const query = before === null ? `limit=${limit}` : `before=${before}&limit=${limit}`;
		return this.request(`api/v1/messages/threads/${threadId}?${query}`, $MessageThreadPage);
	}

	/** The Marktwin allowed in a message. */
	public getGrammar() {
		return this.request('api/v1/messages/grammar', $ForumGrammar);
	}

	public markThreadRead(threadId: string, readCount: number) {
		return this.#send('PATCH', `api/v1/messages/threads/${threadId}`, $MessageThreadMeta, $UpdateMessageThread, {
			readCount
		});
	}

	/** The body is Marktwin. */
	public createThread(thread: CreateMessageThread) {
		return this.#send('POST', 'api/v1/messages/threads', $CreatedMessageThread, $CreateMessageThread, thread);
	}

	/** `body` is Marktwin. */
	public createMessage(threadId: string, body: string) {
		const path = `api/v1/messages/threads/${threadId}/messages`;
		return this.#send('POST', path, $PrivateMessage, $CreatePrivateMessage, { body });
	}
}
