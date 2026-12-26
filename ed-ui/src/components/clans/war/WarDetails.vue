<template>
	<div class="war-details">
		<p v-if="failed && !war" class="notice">{{ $t('clan.war.page.notFound') }}</p>
		<template v-if="war">
			<h3>{{ $t('clan.war.page.versus', { attacker: war.attacker.name, defender: war.defender.name }) }}</h3>
			<p class="dates">
				{{ $t('clan.war.page.dates', { start: date(war.startedAt), end: date(war.endsAt) }) }}
			</p>

			<section v-if="war.endReason !== null" class="panel result" data-testid="war-result">
				<strong>{{ $t('clan.war.page.result') }} – {{ $t(warResultKey(war.endReason)) }}</strong>
				<span v-if="winner">{{ $t('clan.war.page.winner', { clan: winner.name }) }}</span>
				<ul>
					<li v-for="side in sides" :key="side.clan.id">
						<RouterLink :to="{ name: 'Clan', params: { id: side.clan.id } }">{{ side.clan.name }}</RouterLink>
						<span>{{ $t('clan.war.page.points', { points: signedPoints(side.points) }) }}</span>
					</li>
				</ul>
			</section>
			<template v-else>
				<p class="countdown" role="timer" data-testid="war-countdown">{{ countdown }}</p>
				<div class="panel castles">
					<WarLifeBar v-for="side in sides" :key="side.clan.id" :clan="side.clan" :castle="side.castle" />
				</div>
			</template>

			<WarScoutingPanel
				v-if="war.scouting && war.endReason === null"
				:warId="war.id"
				:scouting="war.scouting"
				@scouted="onScouted"
			/>

			<p v-if="war.assaults.length === 0" class="notice">{{ $t('clan.war.page.noAssault') }}</p>
			<template v-else>
				<WarDamageCurve :assaults="war.assaults" :maxLife="war.defenderCastle?.maxLife" />

				<template v-if="topAttackers.length > 0">
					<h4>{{ $t('clan.war.page.topAttackers') }}</h4>
					<DZTable>
						<tr>
							<th>{{ $t('clan.war.page.player') }}</th>
							<th>{{ $t('clan.war.page.damage') }}</th>
							<th>{{ $t('clan.war.page.assaults') }}</th>
						</tr>
						<tr v-for="attacker in topAttackers" :key="attacker.key">
							<td>{{ attacker.name }}</td>
							<td>{{ attacker.damage }}</td>
							<td>{{ attacker.assaults }}</td>
						</tr>
					</DZTable>
				</template>

				<h4>{{ $t('clan.war.page.assaults') }}</h4>
				<p class="dates">{{ $t('clan.war.page.totalDamage', { damage: war.totalDamage }) }}</p>
				<DZTable data-testid="war-assaults">
					<tr>
						<th>{{ $t('clan.war.page.date') }}</th>
						<th>{{ $t('clan.war.page.player') }}</th>
						<th>{{ $t('clan.war.page.damage') }}</th>
						<th>{{ $t('clan.war.page.lifeAfter') }}</th>
						<th>{{ $t('clan.war.page.replay') }}</th>
					</tr>
					<tr v-for="assault in shownAssaults" :key="assault.id">
						<td>{{ date(assault.createdAt) }}</td>
						<td>{{ assault.playerName }}</td>
						<td>{{ assault.victory ? assault.damage : $t('clan.war.page.repelled') }}</td>
						<td>{{ assault.castleLifeAfter }}</td>
						<td>
							<RouterLink
								v-if="assault.archiveId"
								:to="{ name: 'ReplayFight', params: { archive: assault.archiveId }, query: { back: route.fullPath } }"
								>{{ $t('clan.war.page.watch') }}</RouterLink
							>
							<span v-else>–</span>
						</td>
					</tr>
				</DZTable>
				<div v-if="shownAssaults.length < war.assaults.length" class="center">
					<DZButton @click="allAssaults = true">{{
						$t('clan.war.page.showAll', { count: war.assaults.length })
					}}</DZButton>
				</div>
			</template>
		</template>
		<div class="center">
			<DZButton back :to="{ name: 'ClanWar', params: { id: route.params.id } }">{{
				$t('clan.war.page.back')
			}}</DZButton>
		</div>
	</div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useNow } from '@vueuse/core';
import { useI18n } from 'vue-i18n';
import { useToast } from 'vue-toast-notification';
import type { WarDetails, WarScouting } from '@drpg/core/returnTypes/ClanWar';
import { SseDataEnum } from '@drpg/core/models/serverEvents/SseData';
import { ClanService } from '../../../services';
import { notificationStream } from '../../../services/notificationStream';
import { errorHandler } from '../../../utils';
import { formatWarDate, signedPoints, warResultKey } from '../../../utils/clanWar';
import { formatCountdown } from '../../../utils/countdown';
import DZButton from '../../common/DZButton.vue';
import DZTable from '../../common/DZTable.vue';
import WarDamageCurve from './WarDamageCurve.vue';
import WarLifeBar from './WarLifeBar.vue';
import WarScoutingPanel from './WarScoutingPanel.vue';

/** The server only pushes the assaults to the attacked clan: everyone else relies on this. */
const REFRESH_MS = 30_000;
const TOP_ATTACKERS = 5;
/** Latest assaults listed before the reader asks for all of them */
const SHOWN_ASSAULTS = 20;

const route = useRoute();
const { t, locale } = useI18n();
const $toast = useToast();
const now = useNow({ interval: 1000 });

const war = ref<WarDetails | null>(null);
const failed = ref(false);
const allAssaults = ref(false);
let unmounted = false;
let refreshTimer: ReturnType<typeof setInterval> | null = null;

const sides = computed(() => {
	if (!war.value) return [];
	const { attacker, attackerCastle, attackerPoints, defender, defenderCastle, defenderPoints } = war.value;
	return [
		{ clan: attacker, castle: attackerCastle, points: attackerPoints },
		{ clan: defender, castle: defenderCastle, points: defenderPoints }
	];
});
const winner = computed(() => sides.value.find(side => side.clan.id === war.value?.winnerClanId)?.clan);

const countdown = computed(() => {
	if (!war.value) return '';
	const timeTo = (end: Date) => new Date(end).getTime() - now.value.getTime();
	const format = (ms: number) => formatCountdown(ms, days => t('clanChampionship.daysShort', { days }));
	const preparation = timeTo(war.value.assaultsStartAt);
	if (preparation > 0) return t('clan.war.page.preparation', { time: format(preparation) });
	const left = timeTo(war.value.endsAt);
	return left > 0 ? t('clan.war.page.timeLeft', { time: format(left) }) : t('clan.war.page.resolving');
});

const topAttackers = computed(() => {
	const attackers = new Map<string, { key: string; name: string; damage: number; assaults: number }>();
	for (const { playerId, playerName, damage } of war.value?.assaults ?? []) {
		const key = playerId ?? playerName;
		const attacker = attackers.get(key) ?? { key, name: playerName, damage: 0, assaults: 0 };
		attacker.damage += damage;
		attacker.assaults++;
		attackers.set(key, attacker);
	}
	return [...attackers.values()]
		.filter(attacker => attacker.damage > 0)
		.sort((a, b) => b.damage - a.damage)
		.slice(0, TOP_ATTACKERS);
});

const shownAssaults = computed(() => {
	const latestFirst = [...(war.value?.assaults ?? [])].reverse();
	return allAssaults.value ? latestFirst : latestFirst.slice(0, SHOWN_ASSAULTS);
});

function date(value: Date | string): string {
	return formatWarDate(value, locale.value);
}

function stopRefresh() {
	if (refreshTimer) clearInterval(refreshTimer);
	refreshTimer = null;
}

async function load(silent: boolean) {
	const warId = String(route.params.warId);
	try {
		const result = await ClanService.getWarDetails(warId, silent);
		if (unmounted || warId !== String(route.params.warId)) return;
		war.value = result;
		failed.value = false;
		// Nothing moves any more
		if (result.endReason !== null) stopRefresh();
	} catch (e) {
		if (unmounted) return;
		failed.value = true;
		// The next refresh may succeed: only the first loading tells the player
		if (!silent) {
			stopRefresh();
			errorHandler.handle(e, $toast);
		}
	}
}

function onScouted(scouting: WarScouting) {
	if (war.value) war.value = { ...war.value, scouting };
}

const stopListening = notificationStream.onMessage(message => {
	if (message.type === SseDataEnum.CLAN_WAR && refreshTimer) void load(true);
});

watch(
	() => route.params.warId,
	warId => {
		// Leaving the page also changes the parameters, before the unmount
		if (!warId) return;
		war.value = null;
		failed.value = false;
		allAssaults.value = false;
		stopRefresh();
		refreshTimer = setInterval(() => void load(true), REFRESH_MS);
		void load(false);
	},
	{ immediate: true }
);

onBeforeUnmount(() => {
	unmounted = true;
	stopRefresh();
	stopListening();
});
</script>

<style lang="scss" scoped>
.war-details {
	width: 95%;
	margin: 0 auto;
	display: flex;
	flex-direction: column;
	gap: 8px;
	padding: 8px 0;

	h3,
	h4 {
		margin: 0;
		color: #874a16;
		text-align: center;
		overflow-wrap: anywhere;
	}
}
.panel {
	padding: 8px;
	border: 1px solid #874a16;
	border-radius: 4px;
	background-color: #f3ca92;
}
.castles {
	display: flex;
	flex-wrap: wrap;
	gap: 16px;
}
.result {
	display: flex;
	flex-direction: column;
	gap: 4px;

	strong {
		color: #874a16;
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 8px;
	}
}
.countdown,
.dates,
.notice {
	text-align: center;
}
.countdown,
.notice {
	font-weight: bold;
}
.dates {
	font-size: 0.9em;
}
.center {
	display: flex;
	justify-content: center;
}
</style>
