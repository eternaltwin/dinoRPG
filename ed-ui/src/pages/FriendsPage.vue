<template>
	<TitleHeader :title="$t('pageTitle.friends')" :header="$t('social.friends.title')" />
	<div class="friends">
		<SocialNotice v-if="notice" :error="notice" @retry="load()" />
		<template v-else-if="store.friends">
			<p v-if="store.friendRequests > 0" class="requests">
				<a :href="`${ETERNALTWIN_URL}/friends`" target="_blank" rel="noopener noreferrer" data-testid="friend-requests">
					{{ $t('social.friends.received', { count: store.friendRequests }, store.friendRequests) }}
				</a>
			</p>

			<div class="add">
				<span>{{ $t('social.friends.add') }}</span>
				<SearchEntity entityType="eternaltwin" place-holder="social.searchMember" @entity="addFriend" />
			</div>

			<p v-if="store.friends.length === 0" class="empty">{{ $t('social.friends.empty') }}</p>
			<template v-for="group in groups" :key="group.title">
				<h3>{{ $t(group.title) }} ({{ group.friends.length }})</h3>
				<ul>
					<li v-for="friend in group.friends" :key="friend.id" :data-testid="`friend-${friend.id}`">
						<EternaltwinUserTag :user="friend" />
						<DZButton size="small" @click="write(friend)">{{ $t('social.friends.write') }}</DZButton>
					</li>
				</ul>
			</template>

			<p class="manage">
				<a :href="`${ETERNALTWIN_URL}/friends`" target="_blank" rel="noopener noreferrer">
					{{ $t('social.friends.manage') }}
				</a>
			</p>
		</template>
		<p v-else class="empty">{{ $t('button.loading') }}</p>
	</div>
</template>

<script setup lang="ts">
import type { EternaltwinUser } from '@drpg/core/models/eternaltwin/EternaltwinSocial';
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useGameToast } from '../composables/gameToast';
import DZButton from '../components/common/DZButton.vue';
import SearchEntity from '../components/data/SearchEntity.vue';
import EternaltwinUserTag from '../components/social/EternaltwinUserTag.vue';
import SocialNotice from '../components/social/SocialNotice.vue';
import TitleHeader from '../components/utils/TitleHeader.vue';
import EventBus from '../events';
import { useEternaltwinStore } from '../store';
import { handleSocialError, type SocialErrorCode, socialNotice } from '../utils';
import { ETERNALTWIN_URL } from '../utils/goTo';

const { t } = useI18n();
const toast = useGameToast();
const store = useEternaltwinStore();
const notice = ref<SocialErrorCode | null>(null);

const groups = computed(() =>
	[
		{ title: 'social.friends.players', friends: (store.friends ?? []).filter(friend => friend.isPlayer) },
		{ title: 'social.friends.others', friends: (store.friends ?? []).filter(friend => !friend.isPlayer) }
	].filter(group => group.friends.length > 0)
);

async function load() {
	try {
		// Friendships change on Eternaltwin without a word: read again at each visit
		await store.loadFriends();
		notice.value = null;
	} catch (err) {
		notice.value = socialNotice(err) ?? 'unavailable';
		if (socialNotice(err) === null) handleSocialError(err, toast);
	}
}

async function addFriend(option: { value: string; label: string }) {
	const user: EternaltwinUser = { id: option.value, name: option.label, isPlayer: false };
	try {
		const status = await store.updateFriend(user, 'Request');
		const key = status === 'Friend' ? 'social.friends.accepted' : 'social.friends.requested';
		toast.open({ message: t(key, { name: user.name }), type: 'success' });
		// Tells whether they play
		if (status === 'Friend') await load();
	} catch (err) {
		handleSocialError(err, toast);
	}
}

function write(friend: EternaltwinUser) {
	EventBus.emit('message', true);
	EventBus.emit('messageToPlayer', friend);
}

onMounted(() => {
	void load();
	void store.loadSummary();
});
</script>

<style scoped lang="scss">
.friends {
	display: flex;
	flex-direction: column;
	gap: 12px;
	padding: 10px;
	color: #710;
	font-size: 14px;
	p,
	h3 {
		margin: 0;
	}
	h3 {
		font-size: 15px;
		border-bottom: 1px solid #bc683c;
	}
	a {
		color: #a03010;
	}
	.requests a {
		font-weight: bold;
	}
	.add {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
		:deep(.search) {
			margin: 0;
		}
		:deep(.dz-select) {
			min-width: 200px;
		}
	}
	ul {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
		gap: 6px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 5px 8px;
		background-color: #f6d19a;
		border: 1px solid #c88f44;
	}
	.empty {
		font-style: italic;
	}
}
</style>
