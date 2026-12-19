<template>
	<TitleHeader :title="$t('pageTitle.notFound')" :header="$t('notFound.header')" />
	<div class="not-found" data-testid="not-found">
		<p>{{ $t(`notFound.${kind}`) }}</p>
		<DZButton @click="$router.push({ name: 'News' })">{{ $t('notFound.home') }}</DZButton>
	</div>
</template>

<script setup lang="ts">
import TitleHeader from '../utils/TitleHeader.vue';
import DZButton from './DZButton.vue';

/** What is missing at this address. */
withDefaults(defineProps<{ kind?: 'page' | 'player' | 'clan' | 'dinoz' }>(), { kind: 'page' });
</script>

<style lang="scss" scoped>
.not-found {
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 15px;
	padding: 20px 10px;
	text-align: center;
}
</style>
