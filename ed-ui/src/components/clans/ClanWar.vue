<template>
	<DZDisclaimer v-if="!event" round content="clan.war.none" />
	<div v-else class="clan-war">
		<template v-if="active">
			<DZDisclaimer
				round
				timer
				content="clan.war.eventEnds"
				:params="{ date: date(event.endDate), last: date(event.lastDeclarationAt) }"
			/>
			<DZDisclaimer
				v-if="event.settings.rosterLockDays > 0"
				round
				:content="clans.isRosterLocked() ? 'clan.war.rosterLocked' : 'clan.war.rosterLockAt'"
				:params="{ date: date(clans.isRosterLocked() ? event.endDate : event.rosterLockAt) }"
			/>
		</template>
		<DZDisclaimer v-else round content="clan.war.eventOver" :params="{ date: date(event.endDate) }" />
		<div class="links">
			<DZButton :to="{ name: 'RankingClans', query: { type: ClanRankingType.WAR, page: 1 } }">{{
				$t(active ? 'ranking.button.clanWar' : 'clan.war.finalRanking')
			}}</DZButton>
			<DZButton :to="{ name: 'RankingClans', query: { type: WAR_HALL } }">{{ $t('clan.war.hall') }}</DZButton>
		</div>

		<template v-if="active && loadedClanId === clanId">
			<WarTable
				:wars="wars"
				:clanId="clanId"
				:canAct="isMember && isOfficer"
				@forfeit="forfeit"
				@counter="declareBack"
			/>
			<template v-if="isMember">
				<CastleBuild
					v-if="!castle || castle.currentLife <= 0"
					:rebuild="!!castle"
					:settings="event.settings"
					:treasure="treasure"
					:allowed="canBuild"
					@built="reloadClan"
				/>
				<template v-if="castle">
					<DZDisclaimer
						v-if="castle.currentLife > 0 && placeId"
						round
						content="clan.war.disclaimerCastle"
						:params="{ place: $t(placeNameKey(placeId)) }"
					/>
					<DZDisclaimer
						v-if="castle.currentLife > 0 && castle.shieldedUntil && isShielded(castle, now)"
						round
						timer
						content="clan.war.shielded"
						:params="{ date: date(castle.shieldedUntil) }"
					/>
					<DZDisclaimer
						v-if="castle.nextProspectorVisit"
						round
						timer
						content="clan.war.disclaimerProspector"
						:params="{
							morning: windowOf(PROSPECTOR_MORNING_WINDOW),
							evening: windowOf(PROSPECTOR_EVENING_WINDOW),
							next: date(castle.nextProspectorVisit),
							points: event.settings.prospectorReward,
							hours: event.settings.prospectorActivityHours
						}"
					/>
					<CastleDefence :castle="castle" :placeId="placeId" :allowed="isOfficer" @outdated="load" />
					<CastleRepair :castle="castle" :treasure="treasure" :allowed="isOfficer" @started="load" />
					<ClanShop :offers="shop" @bought="reloadClan" />
				</template>
			</template>
			<DeclareWar v-else-if="clans.getClan" :clan="clans.getClan" @declared="load" />
		</template>
	</div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useNow } from '@vueuse/core';
import { useI18n } from 'vue-i18n';
import { useToast } from 'vue-toast-notification';
import { type ClanShopOffer, isShielded } from '@drpg/core/models/clan/clanShop';
import type { AttackStatus, Castle, treasureIngredient } from '@drpg/core/models/clan/clan';
import { PROSPECTOR_EVENING_WINDOW, PROSPECTOR_MORNING_WINDOW } from '@drpg/core/models/clan/clanWar';
import { ClanMemberRight } from '@drpg/core/models/enums/ClanMemberRight';
import { ClanRankingType } from '@drpg/core/models/rankings/clanRanking';
import { WAR_HALL } from '../../constants/rankings';
import { confirm } from '../../mixin/confirmPlugin';
import { ClanService } from '../../services';
import { playerStore } from '../../store';
import { clanStore } from '../../store/clanStore';
import { errorHandler } from '../../utils';
import { formatWarDate, isWarActive, placeNameKey } from '../../utils/clanWar';
import DZButton from '../common/DZButton.vue';
import DZDisclaimer from '../common/DZDisclaimer.vue';
import CastleBuild from './war/CastleBuild.vue';
import CastleDefence from './war/CastleDefence.vue';
import CastleRepair from './war/CastleRepair.vue';
import ClanShop from './war/ClanShop.vue';
import DeclareWar from './war/DeclareWar.vue';
import WarTable from './war/WarTable.vue';
import { useDeclareWar } from './war/useDeclareWar';

const route = useRoute();
const { t, locale } = useI18n();
const $toast = useToast();
const clans = clanStore();
const player = playerStore();
const now = useNow({ interval: 30_000 });
const { declareBack } = useDeclareWar(load);

const wars = ref<AttackStatus[]>([]);
const castle = ref<Castle | null>(null);
const treasure = ref<treasureIngredient[]>([]);
const shop = ref<ClanShopOffer[]>([]);
const isOfficer = ref(false);
const canBuild = ref(false);
/** Clan the data above belongs to */
const loadedClanId = ref<number | null>(null);

const clanId = computed(() => Number(route.params.id));
const isMember = computed(() => player.clanId === clanId.value);
const event = computed(() => clans.getWarEvent);
const active = computed(() => isWarActive(event.value) && event.value.endDate > now.value);
const placeId = computed(() => clans.getClan?.castle?.placeId);

function date(value: Date | string): string {
	return formatWarDate(value, locale.value);
}

function windowOf({ startHour, endHour }: { startHour: number; endHour: number }): string {
	const pad = (hour: number) => String(hour).padStart(2, '0');
	return `${pad(startHour)}:00–${pad(endHour)}:00`;
}

async function load() {
	if (!active.value || !clanId.value) return;
	const id = clanId.value;
	const member = isMember.value;
	try {
		const [newWars, newCastle, newTreasure, newShop, officer, builder] = await Promise.all([
			ClanService.warStatus(id),
			member ? ClanService.castleStatus() : null,
			member ? ClanService.getClanTreasure(id) : [],
			member ? ClanService.getClanShop() : [],
			member && ClanService.getPlayerHasRight(id, ClanMemberRight.WAR_OFFICER),
			member && ClanService.getPlayerHasRight(id, ClanMemberRight.CLAN_BUILD_CASTLE)
		]);
		if (id !== clanId.value) return;
		wars.value = newWars;
		// The server answers an empty body when the clan has no castle
		castle.value = newCastle || null;
		treasure.value = newTreasure;
		shop.value = newShop;
		isOfficer.value = !!officer;
		canBuild.value = !!builder;
		loadedClanId.value = id;
	} catch (e) {
		errorHandler.handle(e, $toast);
	}
}

/** The place and life of the castle are also shown by the header of the clan. */
async function reloadClan() {
	try {
		await clans.loadClan(clanId.value);
	} catch (e) {
		errorHandler.handle(e, $toast);
	}
	await load();
}

async function forfeit(war: AttackStatus) {
	const accepted = await confirm({
		message: t('popup.forfeitWar', { name: war.defender.name }),
		header: t('popup.attention'),
		acceptLabel: t('popup.accept'),
		rejectLabel: t('popup.reject'),
		icon: 'pi pi-exclamation-triangle'
	});
	if (!accepted) return;
	try {
		await ClanService.forfeitWar(war.id);
	} catch (e) {
		errorHandler.handle(e, $toast);
	}
	await load();
}

onMounted(async () => {
	try {
		await clans.loadClanEvent();
	} catch {
		// The state received at login is used instead
	}
	await load();
});
watch(clanId, id => {
	if (id && route.name === 'ClanWar') void load();
});
</script>

<style lang="scss" scoped>
.clan-war {
	width: 95%;
	margin: 0 auto;
	display: flex;
	flex-direction: column;
	align-items: stretch;
	padding-bottom: 5px;
}
.links {
	display: flex;
	flex-wrap: wrap;
	justify-content: center;
	gap: 8px;
}
</style>
