<template>
	<div class="life-bar">
		<RouterLink :to="{ name: 'Clan', params: { id: clan.id } }" class="clan">{{ clan.name }}</RouterLink>
		<template v-if="castle">
			<div
				class="track"
				role="meter"
				aria-valuemin="0"
				:aria-valuemax="castle.maxLife"
				:aria-valuenow="castle.currentLife"
				:aria-label="$t('clan.war.page.life', { life: castle.currentLife, max: castle.maxLife })"
			>
				<div class="fill" :style="{ width: `${percent}%` }" />
			</div>
			<span class="value">
				<img :src="getImgURL('icons', 'small_castle_heart')" alt="" />
				{{ castle.currentLife }} / {{ castle.maxLife }}
			</span>
		</template>
		<span v-else class="value">{{ $t('clan.war.page.noCastle') }}</span>
	</div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { WarSide } from '@drpg/core/returnTypes/ClanWar';

const props = defineProps<{ clan: WarSide; castle: { currentLife: number; maxLife: number } | null }>();

const percent = computed(() =>
	props.castle ? Math.max(0, Math.min(100, (props.castle.currentLife / props.castle.maxLife) * 100)) : 0
);
</script>

<style lang="scss" scoped>
.life-bar {
	flex: 1 1 140px;
	min-width: 0;
	display: flex;
	flex-direction: column;
	gap: 4px;
}
.clan {
	font-weight: bold;
	overflow-wrap: anywhere;
}
.track {
	height: 10px;
	border: 1px solid #874a16;
	border-radius: 3px;
	background-color: #3d1e0e;
	overflow: hidden;
}
.fill {
	height: 100%;
	background-color: #d65536;
}
.value {
	display: flex;
	align-items: center;
	gap: 4px;
	font-size: 0.9em;
}
</style>
