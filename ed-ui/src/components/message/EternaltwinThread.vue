<template>
	<SocialNotice v-if="notice" :error="notice" @retry="load()" />
	<template v-else-if="page">
		<div class="panel">
			<div class="title">
				<img :src="getImgURL('icons', 'small_browse_next')" alt="" />
				<p>{{ page.thread.title }}</p>
			</div>
			<div class="buttons">
				<div class="clickable" @click="load()" v-press>
					<img :src="getImgURL('icons', 'refresh')" alt="" />
					<p>{{ $t('messagerie.actualizeThread') }}</p>
				</div>
				<div v-if="page.canWrite" class="clickable" @click="answering = !answering" v-press>
					<img :src="getImgURL('icons', 'edit')" alt="" />
					<p>{{ $t('messagerie.responseConv') }}</p>
				</div>
				<div class="clickable" @click="showParticipants = !showParticipants" v-press>
					<img :src="getImgURL('icons', 'player')" alt="" />
					<p>{{ $t('messagerie.participantsConv') }} ({{ page.thread.participants.length }})</p>
				</div>
			</div>
			<div v-if="showParticipants" class="participants">
				<EternaltwinUserTag v-for="user in page.thread.participants" :key="user.id" :user="user" />
			</div>
		</div>
		<div v-if="answering && page.canWrite" class="answer">
			<MarktwinEditor
				v-model="answer"
				:grammar="page.grammar"
				:maxlength="LIMITS.bodyMax"
				:disabled="sending"
				@submit="send()"
			/>
			<DZButton :off="!canSend" @click="send()">{{ $t('messagerie.newMsgSend') }}</DZButton>
		</div>
		<div class="messages" data-testid="etwin-messages">
			<EternaltwinMessageItem v-if="page.pinned" :message="page.pinned" pinned />
			<!-- The last one first, as in the archives -->
			<EternaltwinMessageItem v-for="message in messages" :key="message.id" :message="message" />
			<DZButton v-if="hasOlder" :off="loadingOlder" @click="loadOlder()">{{ $t('social.messages.older') }}</DZButton>
		</div>
	</template>
	<p v-else class="loading">{{ $t('button.loading') }}</p>
</template>

<script setup lang="ts">
import {
	ETERNALTWIN_MESSAGE_LIMITS as LIMITS,
	type EternaltwinThreadPage
} from '@drpg/core/models/eternaltwin/EternaltwinSocial';
import { computed, ref, watch } from 'vue';
import { useGameToast } from '../../composables/gameToast';
import { getImgURL } from '../../mixin/mixin';
import { EternaltwinSocialService } from '../../services';
import { handleSocialError, type SocialErrorCode, socialNotice } from '../../utils';
import DZButton from '../common/DZButton.vue';
import MarktwinEditor from '../common/MarktwinEditor.vue';
import EternaltwinUserTag from '../social/EternaltwinUserTag.vue';
import SocialNotice from '../social/SocialNotice.vue';
import EternaltwinMessageItem from './EternaltwinMessageItem.vue';

const props = defineProps<{ threadId: string }>();
const emit = defineEmits<{
	/** The last messages were read. */
	read: [threadId: string];
	sent: [threadId: string];
}>();

const toast = useGameToast();

const page = ref<EternaltwinThreadPage | null>(null);
const notice = ref<SocialErrorCode | null>(null);
const answering = ref(false);
const answer = ref('');
const sending = ref(false);
const loadingOlder = ref(false);
const showParticipants = ref(false);

const messages = computed(() => [...(page.value?.messages ?? [])].reverse());
const hasOlder = computed(() => (page.value?.messages[0]?.number ?? 1) > 1);
const canSend = computed(() => !sending.value && answer.value.trim().length >= LIMITS.bodyMin);

async function load() {
	const id = props.threadId;
	try {
		const loaded = await EternaltwinSocialService.getThread(id);
		if (id !== props.threadId) return;
		page.value = loaded;
		notice.value = null;
		emit('read', id);
	} catch (err) {
		if (id !== props.threadId) return;
		notice.value = socialNotice(err);
		if (notice.value === null) handleSocialError(err, toast);
	}
}

async function loadOlder() {
	const current = page.value;
	if (current === null || loadingOlder.value) return;
	loadingOlder.value = true;
	try {
		const older = await EternaltwinSocialService.getThread(current.thread.id, current.messages[0].number);
		// Refreshed or left meanwhile
		if (page.value === current) current.messages.unshift(...older.messages);
	} catch (err) {
		handleSocialError(err, toast);
	} finally {
		loadingOlder.value = false;
	}
}

async function send() {
	const id = props.threadId;
	if (!canSend.value) return;
	sending.value = true;
	try {
		await EternaltwinSocialService.createMessage(id, answer.value.trim());
		emit('sent', id);
		if (id !== props.threadId) return;
		answer.value = '';
		answering.value = false;
		// Others may have written meanwhile
		await load();
	} catch (err) {
		// What was written stays in the editor
		handleSocialError(err, toast);
	} finally {
		sending.value = false;
	}
}

watch(
	() => props.threadId,
	() => {
		page.value = null;
		notice.value = null;
		answer.value = '';
		answering.value = false;
		showParticipants.value = false;
		void load();
	},
	{ immediate: true }
);
</script>

<style scoped lang="scss">
.panel,
.answer {
	display: flex;
	flex-direction: column;
	background-color: #cb7c49;
	border: 2px solid #704328;
}
.panel {
	font-style: italic;
	.title {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding: 4px;
		background-color: rgb(174 97 57);
		p {
			margin: 0;
			overflow-wrap: anywhere;
		}
	}
	.buttons {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-around;
		gap: 5px;
		padding: 4px;
	}
	.clickable {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 6px;
		box-shadow: rgba(0, 0, 0, 0.3) 0 0 3px;
		cursor: pointer;
		&:hover {
			background-color: rgb(174 97 57);
		}
	}
	.participants {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 5px;
		padding: 4px;
	}
}
.answer {
	align-items: center;
	gap: 0.5rem;
}
.messages {
	display: flex;
	flex-direction: column;
	align-items: stretch;
	gap: 5px;
	overflow-y: auto;
	> :deep(button) {
		align-self: center;
		flex-shrink: 0;
	}
}
.loading {
	color: #704328;
	font-style: italic;
}
</style>
