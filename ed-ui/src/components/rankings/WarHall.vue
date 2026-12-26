<template>
	<div class="war-hall">
		<p v-if="events && events.length === 0" class="empty">{{ $t('ranking.hall.empty') }}</p>
		<section v-for="event in events ?? []" :key="event.id" class="event">
			<h3>{{ $t('ranking.hall.title', { start: day(event.startDate), end: day(event.endDate) }) }}</h3>
			<p class="totals">
				{{ $t('ranking.hall.totals', { wars: event.results.wars, assaults: event.results.assaults }) }}
			</p>

			<ol class="podium">
				<li v-for="clan in event.results.ranking.filter(c => c.rank <= 3)" :key="clan.clanId">
					<span class="rank">{{ clan.rank }}</span>
					<RouterLink :to="{ name: 'Clan', params: { id: clan.clanId } }">{{ clan.clanName }}</RouterLink>
					<span class="reputation">
						{{ Math.round(clan.reputation) }}
						<img :src="getImgURL('icons', 'small_reput')" :alt="$t('ranking.th.war')" />
					</span>
				</li>
			</ol>

			<template v-if="rewardsOf(event).length > 0">
				<h4>{{ $t('ranking.hall.rewards') }}</h4>
				<ul class="rewards">
					<li v-for="tier in rewardsOf(event)" :key="tier.key">
						<span>{{ $t(`ranking.hall.${tier.key}`) }}</span>
						<Tippy theme="normal" tag="span" tabindex="0">
							<img
								:src="getImgURL('epicRewards', `collec_${rewardList[tier.reward].name}`)"
								:alt="$t(`rewards.name.${rewardList[tier.reward].name}`)"
							/>
							<template #content>
								<h1 v-html="formatContent($t(`rewards.name.${rewardList[tier.reward].name}`))" />
								<p v-html="formatContent($t(`rewards.description.${rewardList[tier.reward].name}`))" />
							</template>
						</Tippy>
					</li>
				</ul>
			</template>

			<template v-if="recordsOf(event).length > 0">
				<h4>{{ $t('ranking.hall.records') }}</h4>
				<dl>
					<template v-for="record in recordsOf(event)" :key="record.key">
						<dt>{{ $t(`ranking.hall.${record.key}`) }}</dt>
						<dd>
							<RouterLink
								v-if="record.war"
								:to="{ name: 'ClanWarDetails', params: { id: record.war.clanId, warId: record.war.id } }"
								>{{ record.text }}</RouterLink
							>
							<template v-else>{{ record.text }}</template>
						</dd>
					</template>
				</dl>
			</template>

			<details v-if="event.results.ranking.length > 0">
				<summary>{{ $t('ranking.hall.fullRanking', { count: event.results.ranking.length }) }}</summary>
				<DZTable>
					<tr>
						<th>{{ $t('ranking.th.pos') }}</th>
						<th>{{ $t('ranking.th.clans') }}</th>
						<th>{{ $t('ranking.th.war') }}</th>
					</tr>
					<tr v-for="clan in event.results.ranking" :key="clan.clanId">
						<td>{{ clan.rank }}</td>
						<td>
							<RouterLink :to="{ name: 'Clan', params: { id: clan.clanId } }">{{ clan.clanName }}</RouterLink>
						</td>
						<td>{{ Math.round(clan.reputation) }}</td>
					</tr>
				</DZTable>
			</details>
		</section>
	</div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useToast } from 'vue-toast-notification';
import type { WarHallEvent } from '@drpg/core/returnTypes/ClanWar';
import { rewardList, type Reward } from '@drpg/core/models/reward/RewardList';
import { ClanService } from '../../services';
import { errorHandler } from '../../utils';
import { formatWarDay } from '../../utils/clanWar';
import DZTable from '../common/DZTable.vue';

const { t, locale } = useI18n();
const $toast = useToast();
const events = ref<WarHallEvent[] | null>(null);

function day(date: Date | string): string {
	return formatWarDay(date, locale.value);
}

function rewardsOf({ rewards }: WarHallEvent) {
	return (['winner', 'podium', 'participant'] as const)
		.map(key => ({
			key,
			reward: rewards[key]
		}))
		.filter((tier): tier is { key: typeof tier.key; reward: Reward } => !!tier.reward && !!rewardList[tier.reward]);
}

type HallRecord = { key: string; text: string; war?: { id: string; clanId: number } };

function recordsOf({ results }: WarHallEvent): HallRecord[] {
	const { longestSiege, biggestAssault, bestAttacker, bestDefender } = results;
	// The page of a war is one of a clan: any of its two clans will do, provided it still exists in the ranking
	const warOf = (id: string, clanName: string) => {
		const clanId = results.ranking.find(clan => clan.clanName === clanName)?.clanId;
		return clanId === undefined ? undefined : { id, clanId };
	};
	const records: HallRecord[] = [];
	if (longestSiege) {
		const { clanName, opponentName, assaults, warId } = longestSiege;
		records.push({
			key: 'longestSiege',
			text: t('ranking.hall.longestSiegeValue', { clan: clanName, opponent: opponentName, assaults }),
			war: warOf(warId, clanName)
		});
	}
	if (biggestAssault) {
		const { playerName, clanName, damage, warId } = biggestAssault;
		records.push({
			key: 'biggestAssault',
			text: t('ranking.hall.damageValue', { player: playerName, clan: clanName, damage }),
			war: warOf(warId, clanName)
		});
	}
	if (bestAttacker) {
		const { playerName, clanName, damage } = bestAttacker;
		records.push({
			key: 'bestAttacker',
			text: t('ranking.hall.damageValue', { player: playerName, clan: clanName, damage })
		});
	}
	if (bestDefender) {
		const { playerName, repelled } = bestDefender;
		records.push({ key: 'bestDefender', text: t('ranking.hall.repelledValue', { player: playerName, repelled }) });
	}
	return records;
}

onMounted(async () => {
	try {
		events.value = await ClanService.getWarHall();
	} catch (e) {
		errorHandler.handle(e, $toast);
	}
});
</script>

<style lang="scss" scoped>
.war-hall {
	margin: 5px;
}
.empty {
	text-align: center;
	margin: 10px;
}
.event {
	margin: 10px 0;
	padding: 10px;
	border: 2px solid #874a16;
	border-radius: 4px;
	background-color: #fce3bc;

	h3,
	h4 {
		margin: 6px 0;
		color: #874a16;
	}
	h3 {
		text-align: center;
	}
	h4 {
		font-size: 0.9em;
		text-transform: uppercase;
	}
}
.totals {
	text-align: center;
	font-size: 0.9em;
}
.podium {
	margin: 8px 0;
	padding: 0;
	list-style: none;

	li {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 4px 8px;
		margin-bottom: 2px;
		background-color: #f3ca92;
		border: 1px solid #c88f44;
		overflow-wrap: anywhere;

		&:first-child {
			font-weight: bold;
		}
	}
	.rank {
		min-width: 1.5em;
		color: #874a16;
		font-weight: bold;
	}
	.reputation {
		display: flex;
		align-items: center;
		gap: 4px;
		margin-left: auto;
	}
}
.rewards {
	display: flex;
	flex-wrap: wrap;
	gap: 6px 16px;
	margin: 0;
	padding: 0;
	list-style: none;

	li {
		display: flex;
		align-items: center;
		gap: 4px;
	}
}
dl {
	display: grid;
	grid-template-columns: auto 1fr;
	gap: 2px 10px;
	margin: 0;
	font-size: 0.9em;

	dt {
		font-weight: bold;
	}
	dd {
		margin: 0;
		overflow-wrap: anywhere;
	}
}
details {
	margin-top: 8px;

	summary {
		cursor: pointer;
		color: #874a16;
		font-weight: bold;
	}
}
</style>
