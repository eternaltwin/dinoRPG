import type {
	CreatedEternaltwinThread,
	EternaltwinGame,
	EternaltwinMessage,
	EternaltwinSummary,
	EternaltwinThreadListing,
	EternaltwinThreadPage,
	EternaltwinUser,
	FriendAction,
	FriendStatus
} from '@drpg/core/models/eternaltwin/EternaltwinSocial';
import type { MarktwinGrammar } from '@drpg/core/utils/marktwin';
import { http } from '../utils/index.js';

const BASE = '/eternaltwin-social';

/** The games, friends and private messages of Eternaltwin, relayed by the backend. */
export const EternaltwinSocialService = {
	async getGames(locale: string): Promise<EternaltwinGame[]> {
		return (await http().get(`${BASE}/games`, { params: { locale }, silent: true })).data;
	},
	async getSummary(): Promise<EternaltwinSummary> {
		return (await http().get(`${BASE}/summary`, { silent: true })).data;
	},
	/** Every member of Eternaltwin, whether they play DinoRPG or not. */
	async searchUsers(q: string): Promise<EternaltwinUser[]> {
		return (await http().get(`${BASE}/users`, { params: { q }, silent: true })).data;
	},
	async getFriends(): Promise<EternaltwinUser[]> {
		return (await http().get(`${BASE}/friends`, { silent: true })).data;
	},
	async updateFriend(userId: string, action: FriendAction): Promise<FriendStatus> {
		return (await http().post(`${BASE}/friends/${userId}`, { action })).data.status;
	},
	async getThreads(title: string, offset: number): Promise<EternaltwinThreadListing> {
		const params = title === '' ? { offset } : { title, offset };
		return (await http().get(`${BASE}/threads`, { params, silent: true })).data;
	},
	/** The last messages, which are then marked as read, or those before the message number `before`. */
	async getThread(threadId: string, before?: number): Promise<EternaltwinThreadPage> {
		return (await http().get(`${BASE}/threads/${threadId}`, { params: { before }, silent: true })).data;
	},
	/** The Marktwin allowed in a new thread. */
	async getGrammar(): Promise<MarktwinGrammar> {
		return (await http().get(`${BASE}/grammar`, { silent: true })).data;
	},
	/** `body` is Marktwin. */
	async createThread(title: string, body: string, recipients: string[]): Promise<CreatedEternaltwinThread> {
		return (await http().post(`${BASE}/threads`, { title, body, recipients })).data;
	},
	/** `body` is Marktwin. */
	async createMessage(threadId: string, body: string): Promise<EternaltwinMessage> {
		return (await http().post(`${BASE}/threads/${threadId}/messages`, { body })).data;
	}
};
