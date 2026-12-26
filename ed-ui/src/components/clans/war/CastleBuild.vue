<template>
	<div class="castle-build">
		<DZDisclaimer
			round
			:content="rebuild ? 'clan.war.rebuildCost' : 'clan.war.buildCost'"
			:params="{ cost: formatNumber(settings.castleBuildCost), life: settings.castleLife }"
		/>
		<WarIngredients v-if="!rebuild && cost.canAfford" :ingredients="cost.ingredients" />
		<p v-if="reason" class="reason">{{ $t(reason) }}</p>
		<DZButton :off="!!reason || pending" @click="build">{{
			$t(rebuild ? 'clan.war.rebuildCastle' : 'clan.war.buildCastle')
		}}</DZButton>
	</div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useToast } from 'vue-toast-notification';
import type { treasureIngredient } from '@drpg/core/models/clan/clan';
import type { ClanWarSettings } from '@drpg/core/models/clan/clanWarSettings';
import { computeTreasureCost } from '@drpg/core/models/clan/warCalculation';
import { formatNumber } from '@drpg/core/utils/string';
import { confirm } from '../../../mixin/confirmPlugin';
import { ClanService } from '../../../services';
import { errorHandler } from '../../../utils';
import DZButton from '../../common/DZButton.vue';
import DZDisclaimer from '../../common/DZDisclaimer.vue';
import WarIngredients from './WarIngredients.vue';

const props = defineProps<{
	/** The castle was destroyed: rebuilding it is free. Else the clan never had one during this event */
	rebuild: boolean;
	settings: ClanWarSettings;
	treasure: treasureIngredient[];
	/** Whether the player may build the castle of the clan */
	allowed: boolean;
}>();
const emit = defineEmits<{ built: [] }>();

const { t } = useI18n();
const $toast = useToast();
const pending = ref(false);

const cost = computed(() => computeTreasureCost(props.settings.castleBuildCost, props.treasure));
/** Why the button is disabled */
const reason = computed(() => {
	if (!props.allowed) return 'clan.war.buildRight';
	return props.rebuild || cost.value.canAfford ? null : 'clan.war.treasureShort';
});

async function build() {
	if (reason.value || pending.value) return;
	const accepted = await confirm({
		message: t(props.rebuild ? 'popup.repairCastle' : 'popup.buildCastle', {
			cost: formatNumber(props.settings.castleBuildCost),
			life: props.settings.castleLife
		}),
		header: t('popup.attention'),
		acceptLabel: t('popup.accept'),
		rejectLabel: t('popup.reject'),
		icon: 'pi pi-exclamation-triangle'
	});
	if (!accepted) return;
	pending.value = true;
	try {
		await ClanService.buildCastle();
		emit('built');
	} catch (e) {
		errorHandler.handle(e, $toast);
	} finally {
		pending.value = false;
	}
}
</script>

<style lang="scss" scoped>
.castle-build {
	width: 100%;
	display: flex;
	flex-direction: column;
	align-items: center;
}
.reason {
	color: #c0392b;
	font-weight: bold;
	text-align: center;
	margin-bottom: 4px;
}
</style>
