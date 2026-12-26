<template>
	<section class="scouting">
		<h4>{{ $t('clan.war.scout.title') }}</h4>
		<p class="help">{{ $t('clan.war.scout.help') }}</p>
		<p>{{ $t('clan.war.scout.candidates', { count: scouting.candidates.length }) }}</p>
		<ul>
			<li v-for="placeId in scouting.candidates" :key="placeId">{{ $t(placeNameKey(placeId)) }}</li>
		</ul>
		<template v-if="scouting.eliminated.length > 0">
			<p>{{ $t('clan.war.scout.eliminated', { count: scouting.eliminated.length }) }}</p>
			<ul class="eliminated">
				<li v-for="placeId in scouting.eliminated" :key="placeId">{{ $t(placeNameKey(placeId)) }}</li>
			</ul>
		</template>
		<p v-if="reason" id="scout-reason" class="help">{{ $t(reason) }}</p>
		<div v-if="reason !== DONE" class="send">
			<span v-html="formatContent($t('clan.war.scout.cost', { cost: formatNumber(scouting.cost) }))" />
			<DZButton :off="!!reason || pending" :aria-describedby="reason ? 'scout-reason' : undefined" @click="scout">{{
				$t('clan.war.scout.send')
			}}</DZButton>
		</div>
	</section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useToast } from 'vue-toast-notification';
import type { WarScouting } from '@drpg/core/returnTypes/ClanWar';
import { SCOUT_MIN_CANDIDATES } from '@drpg/core/models/clan/clanWar';
import { formatNumber } from '@drpg/core/utils/string';
import { confirm } from '../../../mixin/confirmPlugin';
import { ClanService } from '../../../services';
import { errorHandler } from '../../../utils';
import { placeNameKey } from '../../../utils/clanWar';
import DZButton from '../../common/DZButton.vue';

const DONE = 'clan.war.scout.done';

const props = defineProps<{ warId: string; scouting: WarScouting }>();
const emit = defineEmits<{ scouted: [scouting: WarScouting] }>();

const { t } = useI18n();
const $toast = useToast();
const pending = ref(false);

/** Why no scout can be sent */
const reason = computed(() => {
	if (props.scouting.canScout) return null;
	return props.scouting.candidates.length <= SCOUT_MIN_CANDIDATES ? DONE : 'clan.war.scout.unavailable';
});

async function scout() {
	if (reason.value || pending.value) return;
	const accepted = await confirm({
		message: t('popup.scoutWar', { cost: formatNumber(props.scouting.cost) }),
		header: t('popup.attention'),
		acceptLabel: t('popup.accept'),
		rejectLabel: t('popup.reject'),
		icon: 'pi pi-exclamation-triangle'
	});
	if (!accepted) return;
	pending.value = true;
	try {
		emit('scouted', await ClanService.scoutWar(props.warId));
	} catch (e) {
		errorHandler.handle(e, $toast);
	} finally {
		pending.value = false;
	}
}
</script>

<style lang="scss" scoped>
.scouting {
	padding: 8px;
	border: 1px solid #c88f44;
	border-radius: 4px;
	background-color: #fce3bc;

	h4 {
		margin: 0 0 4px;
		color: #874a16;
		text-transform: uppercase;
		font-size: 0.9em;
	}
	ul {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		margin: 4px 0 8px;
		padding: 0;
		list-style: none;
	}
	li {
		padding: 2px 6px;
		font-size: 0.9em;
		border: 1px solid #c88f44;
		border-radius: 3px;
		background-color: #f3ca92;
	}
	.eliminated li {
		text-decoration: line-through;
		background: none;
	}
}
.help {
	font-size: 0.9em;
	font-style: italic;
}
.send {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px;
}
</style>
