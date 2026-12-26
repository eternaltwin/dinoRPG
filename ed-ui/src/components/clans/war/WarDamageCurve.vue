<template>
	<figure class="curve">
		<figcaption>{{ $t('clan.war.page.curve') }}</figcaption>
		<svg
			:viewBox="`0 0 ${WIDTH} ${HEIGHT}`"
			role="img"
			:aria-label="
				$t('clan.war.page.curveAlt', { count: assaults.length, from: lives[0], to: lives[lives.length - 1] })
			"
		>
			<g class="grid">
				<template v-for="tick in ticks" :key="tick">
					<line :x1="LEFT" :x2="WIDTH - RIGHT" :y1="y(tick)" :y2="y(tick)" />
					<text :x="LEFT - 5" :y="y(tick) + 3" text-anchor="end">{{ tick }}</text>
				</template>
			</g>
			<polyline class="line" :points="lives.map((life, i) => `${x(i)},${y(life)}`).join(' ')" />
			<g v-for="(assault, i) in assaults" :key="assault.id">
				<circle v-if="showDots" class="dot" :cx="x(i + 1)" :cy="y(assault.castleLifeAfter)" r="4" />
				<!-- Larger than the dot, to be easy to aim at -->
				<circle class="target" :cx="x(i + 1)" :cy="y(assault.castleLifeAfter)" r="10">
					<title>
						{{
							$t('clan.war.page.point', {
								player: assault.playerName,
								life: assault.castleLifeAfter,
								damage: assault.damage
							})
						}}
					</title>
				</circle>
			</g>
		</svg>
	</figure>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { WarAssault } from '@drpg/core/returnTypes/ClanWar';

const WIDTH = 360;
const HEIGHT = 150;
const LEFT = 34;
const RIGHT = 10;
const TOP = 10;
const BOTTOM = 10;
/** Beyond this, the dots would touch each other: only the line is drawn. */
const MAX_DOTS = 30;

const props = defineProps<{
	/** At least one, oldest first */
	assaults: WarAssault[];
	/** Life of the full castle, when it still stands */
	maxLife: number | undefined;
}>();

/** Life before the first assault, then after each of them. Repairs and other wars show between two assaults. */
const lives = computed(() => [
	props.assaults[0].castleLifeAfter + props.assaults[0].damage,
	...props.assaults.map(assault => assault.castleLifeAfter)
]);
const top = computed(() => Math.max(1, props.maxLife ?? 0, ...lives.value));
const ticks = computed(() => [0, Math.round(top.value / 2), top.value]);
const showDots = computed(() => props.assaults.length <= MAX_DOTS);

const x = (index: number) => LEFT + (index / props.assaults.length) * (WIDTH - LEFT - RIGHT);
const y = (life: number) => TOP + (1 - life / top.value) * (HEIGHT - TOP - BOTTOM);
</script>

<style lang="scss" scoped>
.curve {
	margin: 0;
	padding: 8px;
	border: 1px solid #c88f44;
	border-radius: 4px;
	background-color: #fce3bc;

	figcaption {
		color: #874a16;
		font-weight: bold;
		font-size: 0.9em;
	}
	svg {
		display: block;
		width: 100%;
		max-width: 520px;
		margin: 0 auto;
	}
}
.grid {
	line {
		stroke: #e3c08a;
		stroke-width: 1;
	}
	text {
		fill: #710;
		font-size: 10px;
	}
}
.line {
	fill: none;
	stroke: #b03a2e;
	stroke-width: 2;
	stroke-linejoin: round;
	stroke-linecap: round;
}
.dot {
	fill: #b03a2e;
	stroke: #fce3bc;
	stroke-width: 2;
}
.target {
	fill: transparent;

	&:hover {
		stroke: #b03a2e;
		stroke-width: 1;
	}
}
</style>
