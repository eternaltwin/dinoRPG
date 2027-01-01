import type { EternaltwinProfile } from '@drpg/core/models/eternaltwin/EternaltwinProfile';
import { $ForumGrammar, type ForumGrammar } from '@eternaltwin/core/forum/forum-grammar';
import type { Listing } from '@eternaltwin/core/core/listing';
import {
	$FriendActionResponse,
	$FriendsForApp,
	type AppFriend,
	type FriendAction,
	type FriendStatus
} from '@eternaltwin/core/friend/friend';
import {
	$CreatedMessageThread,
	$MessageThreadListing,
	$MessageThreadPage,
	$PrivateMessage,
	type CreatedMessageThread,
	type CreateMessageThread,
	type MessageThreadMeta,
	type MessageThreadPage,
	type PrivateMessage
} from '@eternaltwin/core/message/message';
import {
	$TopbarGames,
	$TopbarMe,
	$TopbarUsers,
	type TopbarGame,
	type TopbarMe,
	type TopbarUser
} from '@eternaltwin/core/topbar/topbar';
import { decode } from '../utils/decode.js';
import { http } from '../utils/index.js';

const BASE = '/eternaltwin-social';

/** The games, friends and private messages of Eternaltwin, relayed by the backend. */
export const EternaltwinSocialService = {
	async getGames(locale: string): Promise<TopbarGame[]> {
		const res = await http().get(`${BASE}/games`, { params: { locale }, silent: true });
		return decode($TopbarGames, res.data);
	},
	/** `null` when the game may not know it. */
	async getSummary(): Promise<TopbarMe | null> {
		const res = await http().get(`${BASE}/summary`, { silent: true });
		return res.data ? decode($TopbarMe, res.data) : null;
	},
	/** Every member of Eternaltwin, whether they play DinoRPG or not. */
	async searchUsers(q: string): Promise<TopbarUser[]> {
		const res = await http().get(`${BASE}/users`, { params: { q }, silent: true });
		return decode($TopbarUsers, res.data);
	},
	/** The avatar and the title that a player chose on Eternaltwin. */
	async getProfile(userId: string): Promise<EternaltwinProfile> {
		const res = await http().get(`${BASE}/users/${userId}/profile`, { silent: true });
		return res.data;
	},
	/** Those who play DinoRPG first. */
	async getFriends(): Promise<AppFriend[]> {
		const res = await http().get(`${BASE}/friends`, { silent: true });
		return decode($FriendsForApp, res.data).items;
	},
	async updateFriend(userId: string, action: FriendAction): Promise<FriendStatus> {
		const res = await http().post(`${BASE}/friends/${userId}`, { action });
		return decode($FriendActionResponse, res.data).status;
	},
	async getThreads(title: string, offset: number): Promise<Listing<MessageThreadMeta>> {
		const params = title === '' ? { offset } : { title, offset };
		const res = await http().get(`${BASE}/threads`, { params, silent: true });
		return decode($MessageThreadListing, res.data);
	},
	/**
	 * The last messages, which are then marked as read, or those before the message number `before`.
	 * `players`: the ids of the members who have a profile in the game.
	 */
	async getThread(threadId: string, before?: number): Promise<{ page: MessageThreadPage; players: string[] }> {
		const res = await http().get(`${BASE}/threads/${threadId}`, { params: { before }, silent: true });
		return { page: decode($MessageThreadPage, res.data.page), players: res.data.players };
	},
	/** The Marktwin allowed in a new thread. */
	async getGrammar(): Promise<ForumGrammar> {
		const res = await http().get(`${BASE}/grammar`, { silent: true });
		return decode($ForumGrammar, res.data);
	},
	/** The body is Marktwin. */
	async createThread(thread: CreateMessageThread): Promise<CreatedMessageThread> {
		const res = await http().post(`${BASE}/threads`, thread);
		return decode($CreatedMessageThread, res.data);
	},
	/** `body` is Marktwin. */
	async createMessage(threadId: string, body: string): Promise<PrivateMessage> {
		const res = await http().post(`${BASE}/threads/${threadId}/messages`, { body });
		return decode($PrivateMessage, res.data);
	}
};
