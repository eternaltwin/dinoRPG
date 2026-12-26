import type { AppFriend, FriendStatus } from '@eternaltwin/core/friend/friend';
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { EternaltwinSocialService } from '../services/EternaltwinSocialService.js';

/** The friends and the unread messages of the player on Eternaltwin, kept as long as the page. */
export const useEternaltwinStore = defineStore('eternaltwin', () => {
	/** `null` until they are read. */
	const friends = ref<AppFriend[] | null>(null);
	/** Requests sent from this page: Eternaltwin does not tell a game about the others. */
	const requested = ref<string[]>([]);
	const unreadThreads = ref(0);
	const friendRequests = ref(0);
	/** The answers asked for before a logout are for somebody else. */
	let generation = 0;

	const badge = computed(() => unreadThreads.value + friendRequests.value);

	async function loadSummary(): Promise<void> {
		const asked = generation;
		try {
			const summary = await EternaltwinSocialService.getSummary();
			if (asked !== generation) return;
			unreadThreads.value = summary?.messages?.unreadThreadCount ?? 0;
			friendRequests.value = summary?.friends?.receivedRequestCount ?? 0;
		} catch {
			// Only badges: the next minute tries again
		}
	}

	async function loadFriends(): Promise<void> {
		const asked = generation;
		const list = await EternaltwinSocialService.getFriends();
		if (asked === generation) friends.value = list;
	}

	function isFriend(userId: string): boolean {
		return friends.value?.some(friend => friend.user.id === userId) ?? false;
	}

	/** Sends a friend request, or withdraws it. Both accounts are friends at once if they asked too. */
	async function updateFriend(userId: string, action: 'Request' | 'Cancel'): Promise<FriendStatus> {
		const status = await EternaltwinSocialService.updateFriend(userId, action);
		requested.value = requested.value.filter(id => id !== userId);
		if (status === 'RequestSent') requested.value.push(userId);
		// Not worth an error: the request went through
		if (status === 'Friend' && !isFriend(userId)) await loadFriends().catch(() => undefined);
		return status;
	}

	function reset(): void {
		generation++;
		friends.value = null;
		requested.value = [];
		unreadThreads.value = 0;
		friendRequests.value = 0;
	}

	return {
		friends,
		requested,
		unreadThreads,
		friendRequests,
		badge,
		loadSummary,
		loadFriends,
		isFriend,
		updateFriend,
		reset
	};
});
