<template>
	<div v-if="preview" class="declare-war">
		<DZDisclaimer
			v-if="showCost"
			help
			round
			content="clan.war.disclaimerAttack"
			:params="{ cost: formatNumber(preview.cost) }"
		/>
		<template v-if="showCost">
			<WarIngredients v-if="preview.blocker !== 'notEnoughIngredients'" :ingredients="preview.ingredients" />
			<p v-html="formatContent($t('clan.war.reputationWon', { points: signedPoints(preview.reputationIfWon) }))" />
			<p v-html="formatContent($t('clan.war.reputationLost', { points: signedPoints(preview.reputationIfLost) }))" />
			<p v-if="preview.repeatFactor < 1" class="notice">
				{{ $t('clan.war.repeatFactor', { percent: Math.round(preview.repeatFactor * 100) }) }}
			</p>
		</template>
		<p v-if="preview.blocker" id="war-blocker" class="reason">{{ blockerText(preview) }}</p>
		<DZButton
			:off="!!preview.blocker || pending"
			:aria-describedby="preview.blocker ? 'war-blocker' : undefined"
			@click="declare(clan, preview)"
			>{{ $t('clan.war.declareWar') }}</DZButton
		>
	</div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useToast } from 'vue-toast-notification';
import type { DeclareWarBlocker, DeclareWarPreview } from '@drpg/core/returnTypes/ClanWar';
import { formatNumber } from '@drpg/core/utils/string';
import { ClanService } from '../../../services';
import { errorHandler } from '../../../utils';
import { signedPoints } from '../../../utils/clanWar';
import DZButton from '../../common/DZButton.vue';
import DZDisclaimer from '../../common/DZDisclaimer.vue';
import WarIngredients from './WarIngredients.vue';
import { useDeclareWar } from './useDeclareWar';

/** The player cannot wage war at all: what it would cost and bring says nothing to them. */
const WITHOUT_COST: DeclareWarBlocker[] = ['noEvent', 'noClan', 'sameClan'];

const props = defineProps<{ clan: { id: number; name: string } }>();
const emit = defineEmits<{ declared: [] }>();

const $toast = useToast();
const { blockerText, declare, pending } = useDeclareWar(async () => {
	emit('declared');
	await load();
});

const preview = ref<DeclareWarPreview | null>(null);
const showCost = computed(
	() => !!preview.value && (!preview.value.blocker || !WITHOUT_COST.includes(preview.value.blocker))
);

async function load() {
	const clanId = props.clan.id;
	try {
		const result = await ClanService.getWarPreview(clanId);
		if (clanId === props.clan.id) preview.value = result;
	} catch (e) {
		errorHandler.handle(e, $toast);
	}
}

watch(
	() => props.clan.id,
	() => {
		preview.value = null;
		void load();
	},
	{ immediate: true }
);
</script>

<style lang="scss" scoped>
.declare-war {
	width: 100%;
	display: flex;
	flex-direction: column;
	align-items: center;
	text-align: center;
	gap: 4px;
}
.declare-war > p :deep(strong) {
	color: #874a16;
}
.notice {
	font-style: italic;
}
.reason {
	color: #c0392b;
	font-weight: bold;
}
</style>
