<template>
	<div class="creation">
		<div class="title">
			<p>{{ $t('messagerie.newMsg') }}</p>
		</div>
		<div class="line">
			<label for="title">{{ $t('messagerie.newMsgTitle') }}</label>
			<input
				id="title"
				v-model="title"
				type="text"
				:maxlength="TITLE_MAX_LENGTH"
				:placeholder="$t('messagerie.title')"
			/>
		</div>
		<div class="line">
			<span class="label">{{ $t('messagerie.newMsgParticipants') }}</span>
			<SearchEntity entityType="eternaltwin" place-holder="social.searchMember" @entity="addMember" />
		</div>
		<div v-if="friendsLeft.length > 0" class="line" data-testid="friend-recipients">
			<span class="label">{{ $t('social.messages.friends') }}</span>
			<div class="people">
				<button v-for="friend in friendsLeft" :key="friend.id" type="button" class="person" @click="add(friend)">
					+ {{ friend.name }}
				</button>
			</div>
		</div>
		<div v-if="recipients.length > 0" class="line" data-testid="recipients">
			<span class="label">{{ $t('social.messages.recipients') }}</span>
			<div class="people">
				<button
					v-for="recipient in recipients"
					:key="recipient.id"
					type="button"
					class="person chosen"
					:aria-label="$t('social.messages.remove', { name: recipient.name })"
					@click="remove(recipient.id)"
				>
					{{ recipient.name }} ×
				</button>
			</div>
		</div>
		<div class="message">
			<label for="message">{{ $t('messagerie.newMsgMessage') }}</label>
			<MarktwinEditor
				field-id="message"
				v-model="body"
				:grammar="grammar"
				:maxlength="BODY_MAX_LENGTH"
				:disabled="sending"
				:placeholder="$t('messagerie.message')"
				@submit="send()"
			/>
		</div>
		<div class="send">
			<DZButton :off="!canSend" @click="send()">{{ $t('messagerie.newMsgSend') }}</DZButton>
		</div>
	</div>
</template>

<script setup lang="ts">
import type { ForumGrammar } from '@eternaltwin/core/forum/forum-grammar';
import {
	BODY_MAX_LENGTH,
	BODY_MIN_LENGTH,
	MAX_PARTICIPANTS,
	type MessageThreadMeta,
	TITLE_MAX_LENGTH,
	TITLE_MIN_LENGTH
} from '@eternaltwin/core/message/message';
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useGameToast } from '../../composables/gameToast';
import { EternaltwinSocialService } from '../../services';
import { playerStore, useEternaltwinStore } from '../../store';
import { handleSocialError } from '../../utils';
import DZButton from '../common/DZButton.vue';
import MarktwinEditor from '../common/MarktwinEditor.vue';
import SearchEntity from '../data/SearchEntity.vue';

type Recipient = { id: string; name: string };

/** Friends offered in one click; the others are found with the search. */
const MAX_FRIENDS = 20;

const props = defineProps<{ to?: Recipient }>();
const emit = defineEmits<{ created: [thread: MessageThreadMeta] }>();

const { t } = useI18n();
const toast = useGameToast();
const social = useEternaltwinStore();

const title = ref('');
const body = ref('');
const recipients = ref<Recipient[]>(props.to ? [props.to] : []);
const grammar = ref<ForumGrammar | undefined>();
const sending = ref(false);

const friendsLeft = computed(() =>
	(social.friends ?? [])
		.map(({ user }) => ({ id: user.id, name: user.displayName.current.value }))
		.filter(friend => !recipients.value.some(r => r.id === friend.id))
		.slice(0, MAX_FRIENDS)
);
const canSend = computed(
	() =>
		!sending.value &&
		recipients.value.length > 0 &&
		title.value.trim().length >= TITLE_MIN_LENGTH &&
		body.value.trim().length >= BODY_MIN_LENGTH
);

function add(recipient: Recipient) {
	if (recipient.id === playerStore().getPlayerId || recipients.value.some(r => r.id === recipient.id)) return;
	// The player is a member too
	if (recipients.value.length < MAX_PARTICIPANTS - 1) recipients.value.push({ id: recipient.id, name: recipient.name });
}

function addMember(option: { value: string; label: string }) {
	add({ id: option.value, name: option.label });
}

function remove(id: string) {
	recipients.value = recipients.value.filter(recipient => recipient.id !== id);
}

async function send() {
	if (!canSend.value) return;
	sending.value = true;
	try {
		const { thread, refused } = await EternaltwinSocialService.createThread({
			title: title.value.trim(),
			body: body.value.trim(),
			recipients: recipients.value.map(recipient => recipient.id)
		});
		if (refused.length > 0) {
			const names = refused.map(user => user.displayName.current.value).join(', ');
			toast.open({ message: t('social.messages.refused', { names }), type: 'warning' });
		}
		emit('created', thread);
	} catch (err) {
		// What was written stays in the form
		handleSocialError(err, toast);
	} finally {
		sending.value = false;
	}
}

onMounted(async () => {
	if (social.friends === null) social.loadFriends().catch(() => undefined);
	try {
		grammar.value = await EternaltwinSocialService.getGrammar();
	} catch {
		// No toolbar: the message can still be written
	}
});
</script>

<style scoped lang="scss">
.creation {
	display: flex;
	flex-direction: column;
	gap: 15px;
	padding: 4px;
	overflow-y: auto;
	background-color: #cb7c49;
}
.title {
	padding: 4px;
	background-color: rgb(174 97 57);
	box-shadow: 0 0 5px rgba(0, 0, 0, 0.2);
	p {
		margin: 0;
	}
}
.line {
	display: flex;
	align-items: center;
	label,
	.label {
		flex: 0 0 25%;
	}
	input {
		min-width: 0;
		padding: 2px 4px;
		border: none;
		outline: 1px solid transparent;
		outline-offset: 2px;
		background-color: #b05733;
		color: #ffee92;
		font-size: 16px;
		&:focus {
			outline-color: #efdba8;
		}
		&::placeholder {
			color: #f1d29b;
		}
	}
	:deep(.search) {
		margin: 0;
	}
	:deep(.dz-select) {
		min-width: 180px;
	}
}
.people {
	display: flex;
	flex-wrap: wrap;
	gap: 4px;
}
.person {
	padding: 3px 6px;
	border: 1px solid #ffee92;
	border-radius: 4px;
	background-color: #79432b;
	color: #f1e8e6;
	font: inherit;
	font-size: 9pt;
	cursor: pointer;
	&:hover {
		background-color: #8c5a42;
	}
	&.chosen {
		background-color: #c2381a;
		color: white;
	}
}
.message {
	display: flex;
	flex-direction: column;
	gap: 10px;
}
.send {
	display: flex;
	justify-content: end;
}
@media (max-width: 539px) {
	.line {
		label,
		.label {
			flex-basis: 40%;
		}
	}
}
</style>
