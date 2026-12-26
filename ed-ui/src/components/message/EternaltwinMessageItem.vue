<template>
	<div class="container" :class="{ pinned }">
		<div class="sender">
			<EternaltwinUserTag v-if="message.author" :user="message.author" :is-player="isPlayer" />
			<em v-else>{{ $t('social.messages.deletedAccount') }}</em>
			<div class="date">{{ formatDateTime(message.createdAt) }}</div>
		</div>
		<div
			v-if="message.html !== null"
			class="message msg-content mkt-content mkt-content--clay"
			v-html="sanitizeHtml(message.html)"
		/>
		<div v-else class="message">
			<em>{{ $t('social.messages.hidden') }}</em>
		</div>
	</div>
</template>

<script setup lang="ts">
import type { PrivateMessage } from '@eternaltwin/core/message/message';
import { formatDateTime } from '../../utils/formatDateTime';
import { sanitizeHtml } from '../../utils/sanitizeHtml';
import EternaltwinUserTag from '../social/EternaltwinUserTag.vue';

defineProps<{
	message: PrivateMessage;
	/** Its author has a profile in the game. */
	isPlayer: boolean;
	pinned?: boolean;
}>();
</script>

<style scoped lang="scss">
.container {
	display: flex;
	flex-direction: column;
	flex-shrink: 0;
	background-color: rgb(203 124 73);
	border: 2px solid rgb(112 67 40);
	&.pinned {
		border-color: #ffee92;
	}
}
.sender {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 0.75rem;
	padding: 4px;
	background-color: rgb(174 97 57);
	.date {
		font-size: 1rem;
		line-height: 1.75rem;
	}
}
.message {
	padding: 5px;
	font-size: 16px;
	overflow-wrap: anywhere;
}
</style>
