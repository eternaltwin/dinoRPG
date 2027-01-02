<template>
	<div v-if="avatar || title" class="identity" :class="{ compact }" data-testid="eternaltwin-identity">
		<a
			v-if="avatar"
			:href="`${ETERNALTWIN_URL}/users/${userId}`"
			:title="$t('playerMenu.gridMenu.pEternal')"
			target="_blank"
			rel="noopener noreferrer"
		>
			<img :src="avatar" :alt="$t('playerMenu.gridMenu.pEternal')" @error="avatar = null" />
		</a>
		<div v-if="title" class="title">{{ title }}</div>
	</div>
</template>

<script setup lang="ts">
import { activityText } from '@eternaltwin/core/activity/activity';
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { EternaltwinSocialService } from '../../services/EternaltwinSocialService';
import { ETERNALTWIN_URL } from '../../utils/goTo';

/** The avatar and the title that a player chose on Eternaltwin. Nothing when it does not answer. */
const props = defineProps<{
	userId: string;
	/** One small line, for a menu. */
	compact?: boolean;
}>();

/** Locale ids of Eternaltwin */
const LOCALES: Record<string, string> = { fr: 'fr-FR', en: 'en-US', es: 'es-SP', de: 'de-DE' };

const { locale } = useI18n();
const avatar = ref<string | null>(null);
const titles = ref<Record<string, string> | null>(null);
const title = computed(() =>
	activityText(titles.value && new Map(Object.entries(titles.value)), LOCALES[locale.value] ?? 'en-US')
);

/** Twice the size shown, for the sharp screens. */
function withSize(url: string): string {
	const sized = new URL(url);
	sized.searchParams.set('size', '200');
	return sized.href;
}

watch(
	() => props.userId,
	async userId => {
		avatar.value = null;
		titles.value = null;
		try {
			const profile = await EternaltwinSocialService.getProfile(userId);
			// Another profile was opened meanwhile
			if (userId !== props.userId) return;
			avatar.value = withSize(profile.avatarUrl);
			titles.value = profile.title;
		} catch {
			// The profile is complete without them
		}
	},
	{ immediate: true }
);
</script>

<style scoped lang="scss">
.identity {
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 6px;
	margin: 10px 30px 0;
	img {
		display: block;
		width: 100px;
		height: 100px;
		object-fit: cover;
		border: 1px solid #fbdfba;
		background-color: #9a4029;
	}
}
.title {
	max-width: 100%;
	color: #fce3bb;
	font-size: 10pt;
	font-style: italic;
	text-align: center;
	overflow-wrap: anywhere;
}
.identity.compact {
	flex-direction: row;
	gap: 8px;
	margin: 6px 0 0;
	a {
		flex-shrink: 0;
	}
	img {
		width: 50px;
		height: 50px;
	}
	.title {
		text-align: start;
	}
}
</style>
