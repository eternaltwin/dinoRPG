<template>
	<div class="social-notice" data-testid="social-notice">
		<p>{{ $t(`social.error.${error}`) }}</p>
		<DZButton v-if="error === 'reauthorize'" @click="signIn()">{{ $t('social.signIn') }}</DZButton>
		<DZButton v-else-if="error === 'unavailable'" @click="$emit('retry')">{{ $t('social.retry') }}</DZButton>
	</div>
</template>

<script setup lang="ts">
import { useGameToast } from '../../composables/gameToast';
import { translate } from '../../i18n';
import type { SocialErrorCode } from '../../utils/socialErrors';
import { reauthorize } from '../../utils/reauthorize';
import DZButton from '../common/DZButton.vue';

defineProps<{ error: SocialErrorCode }>();
defineEmits<{ retry: [] }>();

const toast = useGameToast();

async function signIn() {
	// Comes back to the same page
	if (!(await reauthorize(undefined, true))) {
		toast.open({ message: translate('toast.serverUnreachable'), type: 'error' });
	}
}
</script>

<style scoped lang="scss">
.social-notice {
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 10px;
	padding: 15px;
	background-color: #f6d19a;
	border: 1px solid #8e3e26;
	color: #710;
	text-align: center;
	p {
		margin: 0;
		font-size: 14px;
	}
}
</style>
