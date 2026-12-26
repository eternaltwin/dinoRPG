<template>
	<div class="repair-section" v-if="canRepair || castle.repairs.length > 0">
		<h3>{{ $t('clan.war.repair.title') }}</h3>
		<div class="repair-active" v-if="castle.repairs.length > 0">
			<p>{{ $t('clan.war.repair.active', { count: castle.repairs.length, max: REPAIR_MAX_STACK }) }}</p>
			<div class="repair-item" v-for="repair in castle.repairs" :key="repair.id">
				<span v-html="formatContent($t('clan.war.repair.info', { hp: repair.hpPerTick, freq: repair.frequency }))" />
				<span>{{ $t('clan.war.repair.tick', { applied: repair.appliedTicks, total: repair.totalTicks }) }}</span>
			</div>
		</div>

		<p v-if="canRepair && !allowed" class="reason">{{ $t('clan.war.officerRight') }}</p>
		<template v-else-if="canRepair">
			<div class="presets">
				<div v-for="preset in presets" :key="preset.name" class="preset">
					<strong>{{ $t(`clan.war.repair.preset.${preset.name}`) }}</strong>
					<span
						v-html="
							formatContent(
								$t('clan.war.repair.presetInfo', { hp: preset.cost.totalHp, duration: durationOf(preset.minutes) })
							)
						"
					/>
					<span v-html="formatContent(`${formatNumber(preset.cost.trueValue)} :gold:`)" />
					<DZButton
						:off="!preset.cost.canAfford || pending"
						:aria-label="`${$t('clan.war.repair.start')} – ${$t(`clan.war.repair.preset.${preset.name}`)}`"
						@click="startRepair(preset, preset.cost)"
						>{{ $t('clan.war.repair.start') }}</DZButton
					>
				</div>
			</div>
			<p v-if="presets.some(preset => !preset.cost.canAfford)" class="reason">
				{{ $t('clan.war.repair.cantAfford') }}
			</p>

			<details class="advanced">
				<summary>{{ $t('clan.war.repair.advanced') }}</summary>
				<div class="repair-row">
					<label for="repairHp" v-html="formatContent($t('clan.war.repair.hpPerTick'))" />
					<input id="repairHp" type="range" v-model.number="form.hpPerTick" min="1" max="10" step="1" />
					<span v-html="formatContent(`${form.hpPerTick} :hp_castle:`)" />
				</div>
				<div class="repair-row">
					<label for="repairFrequency">{{ $t('clan.war.repair.frequency') }}</label>
					<select id="repairFrequency" v-model.number="form.frequency">
						<option v-for="frequency in FREQUENCIES" :key="frequency" :value="frequency">
							{{ $t(`clan.war.repair.freq.${frequency}`) }}
						</option>
					</select>
				</div>
				<div class="repair-row">
					<label for="repairTicks">{{ $t('clan.war.repair.ticks') }}</label>
					<input id="repairTicks" type="range" v-model.number="form.ticks" min="1" :max="REPAIR_MAX_TICKS" step="1" />
					<span
						>{{ form.ticks }} ({{
							$t('clan.war.repair.duration', {
								duration: usefulRepairTicks(form.hpPerTick, form.ticks) * form.frequency
							})
						}})</span
					>
				</div>
				<div class="repair-cost">
					<p
						v-html="formatContent($t('clan.war.repair.totalHp', { hp: customCost.totalHp ?? 0, max: REPAIR_MAX_HP }))"
					/>
					<p v-html="formatContent(`${$t('clan.war.repair.cost')} ${formatNumber(customCost.trueValue)} :gold:`)" />
					<WarIngredients v-if="customCost.canAfford" :ingredients="customCost.ingredients" />
					<p v-else class="reason">{{ $t('clan.war.repair.cantAfford') }}</p>
				</div>
				<DZButton :off="!customCost.canAfford || pending" @click="startRepair(form, customCost)">
					{{ $t('clan.war.repair.start') }}
				</DZButton>
			</details>
		</template>
	</div>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useToast } from 'vue-toast-notification';
import type { Castle, treasureIngredient } from '@drpg/core/models/clan/clan';
import {
	REPAIR_MAX_HP,
	REPAIR_MAX_STACK,
	REPAIR_MAX_TICKS,
	REPAIR_PRESETS,
	RepairFrequency,
	usefulRepairTicks,
	type WarCost
} from '@drpg/core/models/clan/clanWar';
import { computeRepairCost } from '@drpg/core/models/clan/warCalculation';
import { formatNumber } from '@drpg/core/utils/string';
import { confirm } from '../../../mixin/confirmPlugin';
import { ClanService } from '../../../services';
import { errorHandler, secondsToDhms } from '../../../utils';
import DZButton from '../../common/DZButton.vue';
import WarIngredients from './WarIngredients.vue';

type Repair = { hpPerTick: number; frequency: RepairFrequency; ticks: number };

const FREQUENCIES = [
	RepairFrequency.ONE_MIN,
	RepairFrequency.FIVE_MIN,
	RepairFrequency.FIFTEEN_MIN,
	RepairFrequency.THIRTY_MIN
];

const props = defineProps<{
	castle: Castle;
	treasure: treasureIngredient[];
	/** Whether the player may start a repair */
	allowed: boolean;
}>();
const emit = defineEmits<{ started: [] }>();

const { t } = useI18n();
const $toast = useToast();
const pending = ref(false);
const form = reactive<Repair>({ hpPerTick: 1, frequency: RepairFrequency.ONE_MIN, ticks: REPAIR_MAX_TICKS });

const canRepair = computed(
	() =>
		props.castle.currentLife > 0 &&
		props.castle.currentLife < props.castle.maxLife &&
		props.castle.repairs.length < REPAIR_MAX_STACK
);

function costOf(repair: Repair): WarCost {
	return computeRepairCost(repair.hpPerTick, repair.frequency, repair.ticks, props.treasure);
}

const presets = computed(() =>
	(Object.keys(REPAIR_PRESETS) as (keyof typeof REPAIR_PRESETS)[]).map(name => {
		const repair: Repair = REPAIR_PRESETS[name];
		return {
			name,
			...repair,
			minutes: usefulRepairTicks(repair.hpPerTick, repair.ticks) * repair.frequency,
			cost: costOf(repair)
		};
	})
);
const customCost = computed(() => costOf(form));

function durationOf(minutes: number): string {
	return t('clan.war.repair.time', secondsToDhms(minutes * 60));
}

async function startRepair({ hpPerTick, frequency, ticks }: Repair, cost: WarCost) {
	if (!cost.canAfford || pending.value) return;
	const accepted = await confirm({
		message: t('popup.startRepair', { cost: formatNumber(cost.trueValue) }),
		header: t('popup.attention'),
		acceptLabel: t('popup.accept'),
		rejectLabel: t('popup.reject'),
		icon: 'pi pi-wrench'
	});
	if (!accepted) return;
	pending.value = true;
	try {
		await ClanService.startRepair(hpPerTick, frequency, ticks);
		emit('started');
	} catch (e) {
		errorHandler.handle(e, $toast);
	} finally {
		pending.value = false;
	}
}
</script>

<style lang="scss" scoped>
.repair-section {
	margin: 16px auto 0;
	width: 100%;
	box-sizing: border-box;
	border: 2px solid #874a16;
	border-radius: 4px;
	background-color: #fce3bc;
	padding: 12px;

	h3 {
		text-align: center;
		margin-bottom: 8px;
		color: #874a16;
		text-transform: uppercase;
		font-size: 0.9em;
		letter-spacing: 1px;
		border-bottom: 1px solid #c88f44;
		padding-bottom: 6px;
	}
}

.repair-active {
	margin-bottom: 12px;
	padding: 8px;
	background-color: #f3ca92;
	border: 1px solid #c88f44;
	border-radius: 4px;
}

.repair-item {
	display: flex;
	flex-wrap: wrap;
	justify-content: space-between;
	font-size: 0.9em;
	margin-top: 4px;
	padding: 4px 0;
	border-bottom: 1px dashed #c88f44;

	&:last-child {
		border-bottom: none;
	}
}

.presets {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
}

.preset {
	flex: 1 1 130px;
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 4px;
	padding: 8px;
	font-size: 0.9em;
	text-align: center;
	background-color: #f3ca92;
	border: 1px solid #c88f44;
	border-radius: 4px;

	strong {
		color: #874a16;
	}
}

.advanced {
	margin-top: 10px;
	padding: 8px;
	background-color: #f3ca92;
	border: 1px solid #c88f44;
	border-radius: 4px;

	summary {
		cursor: pointer;
		color: #874a16;
		font-weight: bold;
	}
}

.repair-row {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px;
	padding: 6px 0;
	border-bottom: 1px dashed #c88f44;

	label {
		min-width: 120px;
		color: #874a16;
		font-weight: bold;
		font-size: 0.9em;
	}

	input[type='range'] {
		flex: 1;
		min-width: 120px;
	}
}

.repair-cost {
	font-size: 0.9em;
	padding: 8px;
	margin: 8px 0;
	background-color: #fce3bc;
	border: 1px solid #c88f44;
	border-radius: 4px;
}

.reason {
	color: #c0392b;
	font-weight: bold;
	margin-top: 6px;
	text-align: center;
}
</style>
