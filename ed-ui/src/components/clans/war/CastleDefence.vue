<template>
	<div class="defense">
		<div ref="canvas" class="canvas" />
		<VueDraggable v-model="defenders" class="line" :animation="150" :disabled="!allowed" @update="onUpdate">
			<div
				class="cell"
				:class="{ movable: allowed }"
				v-for="dinoz in defenders"
				v-tippy="{
					content: formatContent($t('clan.war.defender', { name: dinoz.name, level: dinoz.level })),
					theme: 'small'
				}"
				:key="dinoz.id"
			>
				<DinozMini :display="dinoz.display" flip />
				<span class="tinyBar">
					<span class="life" :style="{ width: `${getBarWidth(dinoz.life, dinoz.maxLife)}px` }"></span>
				</span>
			</div>
		</VueDraggable>
	</div>
</template>

<script setup lang="ts">
import { type Component, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useToast } from 'vue-toast-notification';
import { VueDraggable as VueDraggableComponent } from 'vue-draggable-plus';
import { Fight, type FightData } from '@eternaltwin/dinorpg_animations';
import type { Castle, Defender } from '@drpg/core/models/clan/clan';
import { castleColor } from '@drpg/core/models/clan/clanShop';
import { DinoAction, EntranceEffect, type transpiled } from '@drpg/core/models/fight/transpiler';
import { ClanService } from '../../../services';
import { errorHandler } from '../../../utils';
import { resolveFightingPlace } from '../../../utils/transpileFight';
import DinozMini from '../../dinoz/DinozMini.vue';

/** Largest team of defenders met by an assault: the scene shows as many during the fight. */
const SHOWN_DEFENDERS = 6;

const VueDraggable = VueDraggableComponent as Component;

const props = defineProps<{
	castle: Castle;
	placeId: number | undefined;
	/** Whether the player may change the order of the defenders */
	allowed: boolean;
}>();
const emit = defineEmits<{ outdated: [] }>();

const $toast = useToast();
const canvas = ref<HTMLDivElement | null>(null);
const defenders = ref<Defender[]>([]);
let savedOrder: number[] = [];
let animation: Fight | null = null;

function getBarWidth(actual: number, max: number): number {
	return Math.round((Math.min(actual, max) / max) * 36);
}

async function onUpdate() {
	const newOrder = defenders.value.map(d => d.id);
	try {
		defenders.value = await ClanService.reorderDefender(savedOrder, newOrder);
		savedOrder = newOrder;
	} catch (e) {
		errorHandler.handle(e, $toast);
		// Refused, or another officer changed it meanwhile: back to the order of the server
		emit('outdated');
	}
}

function clearAnimation() {
	animation?.destroy();
	animation = null;
	canvas.value?.replaceChildren();
}

function showAnimation() {
	clearAnimation();
	const place = props.placeId ? resolveFightingPlace(props.placeId) : undefined;
	if (!canvas.value || !place) return;
	const defense: transpiled[] = defenders.value.slice(0, SHOWN_DEFENDERS).map(defender => ({
		action: DinoAction.ADD,
		fighter: {
			props: [],
			dino: true,
			life: defender.life,
			maxLife: defender.maxLife,
			name: defender.name,
			side: false,
			scale: defender.maxLife / 100,
			fid: defender.id,
			gfx: defender.display,
			entrance: EntranceEffect.GROUND
		}
	}));
	animation = new Fight({
		...place,
		history: [
			{
				action: DinoAction.ADDCASTLE,
				castle: {
					life: props.castle.currentLife,
					maxLife: props.castle.maxLife,
					repair: props.castle.repairs.length,
					color: castleColor(props.castle.spells)
				}
			},
			...defense,
			{ action: DinoAction.DISPLAY }
		]
		// The transpiled steps of core are looser than the typings of the package (optional gfx, life…)
	} as FightData);
	const display = animation.getDisplay();
	display.style.maxWidth = '100%';
	canvas.value.appendChild(display);
}

function load() {
	defenders.value = [...props.castle.defender];
	savedOrder = defenders.value.map(d => d.id);
	showAnimation();
}

onMounted(load);
watch(() => [props.castle, props.placeId], load);
onBeforeUnmount(clearAnimation);
</script>

<style lang="scss" scoped>
.defense {
	display: flex;
	flex-direction: column;
	gap: 10px;
	width: 100%;
	box-sizing: border-box;
	border: 2px solid #874a16;
	border-radius: 4px;
	background-color: #f3ca92;
	padding: 6px;
	margin-top: 4px;
}

.line {
	display: flex;
	flex-wrap: wrap;
	justify-content: center;
	gap: 2px;
}

.cell {
	background-color: #f3ca92;
	border: 1px solid #c88f44;
	background-image: url('../../../assets/background/table_cell.webp');
	background-position: -10px 0px;
	border-radius: 4px;
	padding: 2px 4px;
	display: flex;
	flex-direction: column;
	align-items: center;

	&.movable {
		cursor: move;
	}
}

.tinyBar {
	margin-top: 4px;
	display: block;
	height: 2px;
	width: 36px;
	border: 1px solid #bc683c;
	background-color: black;

	.life {
		display: block;
		height: 2px;
		background-color: yellow;
	}
}

.canvas {
	border-radius: 4px;
	overflow: hidden;
	width: 100%;
	display: flex;
	justify-content: center;

	:deep(canvas) {
		border-top: none;
		border-bottom: none;
		display: block;
	}
}
</style>
