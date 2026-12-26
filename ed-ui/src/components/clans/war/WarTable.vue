<template>
	<DZTable v-if="wars.length > 0">
		<tr>
			<th>{{ $t('clan.war.type') }}</th>
			<th>{{ $t('clan.war.enemy') }}</th>
			<th>{{ $t('clan.war.state') }}</th>
			<th>{{ $t('clan.war.action') }}</th>
		</tr>
		<tr v-for="war in wars" :key="war.id">
			<td>{{ isAttacker(war) ? $t('clan.war.attack') : $t('clan.war.defense') }}</td>
			<td>
				<RouterLink :to="{ name: 'Clan', params: { id: enemyOf(war).id } }">{{ enemyOf(war).name }}</RouterLink>
			</td>
			<td>{{ stateOf(war) }}</td>
			<td>
				<div class="actions">
					<DZButton size="small" :to="{ name: 'ClanWarDetails', params: { id: clanId, warId: war.id } }">{{
						$t('clan.war.seeWar')
					}}</DZButton>
					<template v-if="canAct">
						<DZButton v-if="isAttacker(war)" size="small" @click="emit('forfeit', war)">{{
							$t('clan.war.forfeit')
						}}</DZButton>
						<DZButton
							v-else-if="!wars.some(w => w.attacker.id === clanId && w.defender.id === war.attacker.id)"
							size="small"
							@click="emit('counter', war.attacker)"
							>{{ $t('clan.war.counter') }}</DZButton
						>
					</template>
				</div>
			</td>
		</tr>
	</DZTable>
	<p v-else class="no-war">{{ $t('clan.war.noWar') }}</p>
</template>

<script setup lang="ts">
import { useNow } from '@vueuse/core';
import { useI18n } from 'vue-i18n';
import type { AttackStatus } from '@drpg/core/models/clan/clan';
import { formatWarDate } from '../../../utils/clanWar';
import DZButton from '../../common/DZButton.vue';
import DZTable from '../../common/DZTable.vue';

const props = defineProps<{
	wars: AttackStatus[];
	/** Clan whose page is shown */
	clanId: number;
	/** War officer of this clan, during the event */
	canAct: boolean;
}>();
const emit = defineEmits<{ forfeit: [war: AttackStatus]; counter: [clan: AttackStatus['attacker']] }>();

const { t, locale } = useI18n();
const now = useNow({ interval: 30_000 });

function isAttacker(war: AttackStatus): boolean {
	return war.attacker.id === props.clanId;
}

function enemyOf(war: AttackStatus) {
	return isAttacker(war) ? war.defender : war.attacker;
}

function stateOf(war: AttackStatus): string {
	return new Date(war.assaultsStartAt) > now.value
		? t('clan.war.preparingUntil', { date: formatWarDate(war.assaultsStartAt, locale.value) })
		: t('clan.war.endsOn', { date: formatWarDate(war.endsAt, locale.value) });
}
</script>

<style lang="scss" scoped>
.actions {
	display: flex;
	flex-wrap: wrap;
	gap: 4px;
}
.no-war {
	width: 100%;
	text-align: center;
	margin: 8px 0;
}
</style>
