<template>
	<ul class="onglets">
		<li>
			<RouterLink
				:to="{
					name: 'RankingClans',
					query: { ...$route.query, type: ClanRankingType.TREASURE, page: 1 }
				}"
				:class="{ active: rankingType === ClanRankingType.TREASURE }"
				>{{ $t(`ranking.button.clanTreasure`) }}</RouterLink
			>
		</li>
		<li v-if="eventInProgress">
			<RouterLink
				:to="{
					name: 'RankingClans',
					query: { ...$route.query, type: ClanRankingType.EVENT, page: 1 }
				}"
				:class="{ active: rankingType === ClanRankingType.EVENT }"
				>{{ $t(`ranking.button.clanEvent`) }}</RouterLink
			>
		</li>
		<li v-if="warEvent">
			<RouterLink
				:to="{
					name: 'RankingClans',
					query: { ...$route.query, type: ClanRankingType.WAR, page: 1 }
				}"
				:class="{ active: rankingType === ClanRankingType.WAR }"
				>{{ $t(`ranking.button.clanWar`) }}</RouterLink
			>
		</li>
		<li v-if="warEvent">
			<RouterLink
				:to="{
					name: 'RankingClans',
					query: { ...$route.query, type: ClanRankingType.WAR_HISTORY, page: 1 }
				}"
				:class="{ active: rankingType === ClanRankingType.WAR_HISTORY }"
				>{{ $t('tabs.wars') }}</RouterLink
			>
		</li>
		<li>
			<RouterLink
				:to="{
					name: 'RankingClans',
					query: { ...$route.query, type: WAR_HALL, page: 1 }
				}"
				:class="{ active: rankingType === WAR_HALL }"
				>{{ $t('ranking.button.clanWarHall') }}</RouterLink
			>
		</li>
		<li>
			<RouterLink
				:to="{
					name: 'RankingClans',
					query: { ...$route.query, type: ClanRankingType.CHAMPIONSHIP, page: 1 }
				}"
				:class="{ active: rankingType === ClanRankingType.CHAMPIONSHIP }"
				>{{ $t('tabs.championship') }}</RouterLink
			>
		</li>
	</ul>

	<DZDisclaimer v-if="rankingType === ClanRankingType.TREASURE" content="ranking.disclaimer.clans" />
	<DZDisclaimer v-if="rankingType === ClanRankingType.EVENT" content="ranking.disclaimer.clansEvent" />
	<DZDisclaimer
		v-if="rankingType === ClanRankingType.WAR && warEvent && !isWarActive(warEvent)"
		content="ranking.disclaimer.clansWarFinal"
		:params="{ date: formatWarDate(warEvent.endDate, $i18n.locale) }"
	/>
	<div
		v-if="
			rankingType === ClanRankingType.WAR ||
			rankingType === ClanRankingType.EVENT ||
			rankingType === ClanRankingType.TREASURE
		"
		class="wrapper"
	>
		<i18n-t keypath="ranking.disclaimer.clansCreation" tag="p" for="ranking.disclaimer.clansCreationLink">
			<RouterLink :to="`/clans`">
				{{ $t('ranking.disclaimer.clansCreationLink') }}
			</RouterLink>
		</i18n-t>

		<table>
			<tbody>
				<tr>
					<th class="pos">{{ $t('ranking.th.pos') }}</th>
					<th class="clans">{{ $t('ranking.th.clans') }}</th>
					<th class="treasure">
						{{ $t(`ranking.th.${rankingType}`) }}
					</th>
					<th class="castle" v-if="rankingType === ClanRankingType.WAR">{{ $t('ranking.th.castle') }}</th>
				</tr>
				<tr class="select" @click="changePage(-1)" v-press.plain v-if="page > 1">
					<td class="pos" :colspan="rankingType === ClanRankingType.WAR ? 4 : 3" style="text-align: center">
						{{ $t('ranking.page.previous') }}
					</td>
				</tr>
				<tr
					v-for="(clan, index) in clansList"
					:key="clan.id"
					@click="goToClan({ value: clan.id, label: clan.name })"
					v-press.plain
					class="select"
					:class="{
						even: (index + 1) % 2 === 0
					}"
				>
					<td class="pos">
						{{ (page - 1) * 20 + (index + 1) }}
					</td>
					<td class="other">
						<Flags :langs="clan.langs" />
						{{ clan.name }}
					</td>
					<td class="other">
						<div class="flex items-center gap-2">
							<template v-if="rankingType === ClanRankingType.TREASURE">
								{{ moneyLint(clan.treasureValue ?? 0) }}
							</template>
							<template v-else-if="rankingType === ClanRankingType.EVENT">
								{{ clan.totalScore }}
							</template>
							<template v-else-if="rankingType === ClanRankingType.WAR">
								{{ clan.clanWarRanking?.[0]?.reputation ?? 0 }}
								<img :src="getImgURL('icons', 'small_reput')" alt="reputation" />
							</template>
							<span
								v-if="rankingType === ClanRankingType.TREASURE"
								v-html="formatContent(':gold:')"
								class="relative mt-[-2px]"
							/>
						</div>
					</td>
					<td class="other text-center" v-if="rankingType === ClanRankingType.WAR" style="width: 30px">
						<img v-if="clan.isCastleBuilt" :src="getImgURL('icons', 'small_star')" alt="castle" />
					</td>
				</tr>
			</tbody>
			<tr class="select" @click="changePage(1)" v-press.plain :class="{ hidden: clansList.length < 20 }">
				<td class="pos" :colspan="rankingType === ClanRankingType.WAR ? 4 : 3" style="text-align: center">
					{{ $t('ranking.page.next') }}
				</td>
			</tr>
		</table>
	</div>
	<div v-else-if="rankingType === ClanRankingType.WAR_HISTORY">
		<WarHistory :page="page" />
	</div>
	<WarHall v-else-if="rankingType === WAR_HALL" />
	<div v-else-if="rankingType === ClanRankingType.CHAMPIONSHIP && championship">
		<div v-if="championship.phase === 'registration'">
			<h3>{{ $t('clanChampionship.registeredClans', { count: championship.registrations.length }) }}</h3>
			<p v-if="championship.registrations.length === 0">{{ $t('clanChampionship.noRegistration') }}</p>
			<ul v-else class="registrations">
				<li
					v-for="(r, i) in championship.registrations"
					:key="i"
					:class="{ mine: r.clanId !== null && r.clanId === myClanId }"
				>
					<RouterLink v-if="r.clanId !== null" :to="{ name: 'Clan', params: { id: r.clanId } }">{{
						r.clanName
					}}</RouterLink>
					<span v-else>{{ r.clanName }}</span>
				</li>
			</ul>
		</div>
		<template v-else>
			<div v-if="hasLiveMatch" class="live-view">
				<DZCheckbox id="championshipLiveView" v-model="liveView" :label="$t('clanChampionship.liveView')" />
				<span v-if="liveView" class="live-hint">{{ $t('clanChampionship.liveViewHint') }}</span>
			</div>
			<ChampionshipStandings :standings="displayedStandings" :liveClans="liveView ? liveClans : undefined" />
		</template>
	</div>
	<SearchEntity background entityType="clan" placeHolder="ranking.placeholder.searchClan" @entity="goToClan" />
</template>

<script lang="ts">
import { defineComponent, PropType } from 'vue';
import { ClanLite } from '@drpg/core/models/clan/clan';
import { ClanChampionshipService, ClanService } from '../../services/index.js';
import { errorHandler } from '../../utils/index.js';
import DZDisclaimer from '../common/DZDisclaimer.vue';
import SearchEntity from '../data/SearchEntity.vue';
import Flags from '../common/Flags.vue';
import { ClanRankingType } from '@drpg/core/models/rankings/clanRanking';
import { useSeasonalEventStore } from '../../store/seasonalEventStore.js';
import { SelectOption } from '../common/DZSelect.vue';
import { clanStore } from '../../store/clanStore';
import { formatNumber } from '@drpg/core/utils/string';
import WarHall from './WarHall.vue';
import WarHistory from './WarHistory.vue';
import { WAR_HALL } from '../../constants/rankings';
import { formatWarDate, isWarActive } from '../../utils/clanWar';
import ChampionshipStandings from '../clans/championship/ChampionshipStandings.vue';
import { ClanChampionshipDTO, ClanChampionshipStandingDTO } from '@drpg/core/models/clan/clanChampionship';
import { computeStandings } from '@drpg/core/utils/clanChampionshipStandings';
import DZCheckbox from '../common/DZCheckbox.vue';

/** Refresh of the championship while the live view shows matches in progress (their scores move with the ticks and fights). */
const LIVE_REFRESH_MS = 60_000;

type RankingTab = ClanRankingType | typeof WAR_HALL;

export default defineComponent({
	name: 'ClansRanking',
	components: { ChampionshipStandings, DZCheckbox, WarHall, WarHistory, Flags, SearchEntity, DZDisclaimer },
	props: {
		page: {
			type: Number,
			default: 1
		},
		type: {
			type: String as PropType<RankingTab>,
			default: ClanRankingType.TREASURE
		}
	},
	data() {
		return {
			WAR_HALL,
			seasonalEventStore: useSeasonalEventStore(),
			clansList: [] as Array<ClanLite>,
			witness: false as boolean,
			championship: null as ClanChampionshipDTO | null,
			/** Provisional table counting the matches in progress at their current score; nothing is saved. */
			liveView: false,
			liveRefresh: null as ReturnType<typeof setInterval> | null
		};
	},
	created() {
		void this.seasonalEventStore.load();
	},
	watch: {
		page: {
			immediate: true,
			handler: 'getClansRanking'
		},
		type: {
			immediate: true,
			handler: 'getClansRanking'
		},
		liveRefreshActive: {
			immediate: true,
			handler(active: boolean) {
				if (active && !this.liveRefresh) {
					this.liveRefresh = setInterval(() => this.refreshChampionship(), LIVE_REFRESH_MS);
				} else if (!active) {
					this.stopLiveRefresh();
				}
			}
		}
	},
	beforeUnmount() {
		this.stopLiveRefresh();
	},
	methods: {
		formatWarDate,
		isWarActive,
		async getClansRanking(): Promise<void> {
			if (this.witness) return;
			this.witness = true;
			try {
				switch (this.rankingType) {
					case ClanRankingType.CHAMPIONSHIP:
						this.championship = await ClanChampionshipService.getCurrent();
						break;
					case ClanRankingType.EVENT:
					case ClanRankingType.TREASURE:
					case ClanRankingType.WAR:
						this.clansList = await ClanService.getClansRanking(this.page, this.rankingType);
						break;
					default:
						break;
				}
				this.witness = false;
			} catch (err) {
				errorHandler.handle(err, this.$toast);
				return;
			}
		},
		async refreshChampionship(): Promise<void> {
			if (this.witness) return;
			try {
				this.championship = await ClanChampionshipService.getCurrent();
			} catch (err) {
				errorHandler.handle(err, this.$toast);
			}
		},
		stopLiveRefresh(): void {
			if (this.liveRefresh) clearInterval(this.liveRefresh);
			this.liveRefresh = null;
		},
		goToClan(clan: SelectOption<number>): void {
			this.$router.push({ name: 'Clan', params: { id: clan.value } });
		},
		changePage(i: number) {
			this.$router.push({
				query: {
					...this.$route.query,
					page: this.page + i
				}
			});
		},
		moneyLint(quantity: number): string {
			return formatNumber(quantity);
		}
	},
	computed: {
		rankingType(): RankingTab {
			return this.type || ClanRankingType.TREASURE;
		},
		ClanRankingType() {
			return ClanRankingType;
		},
		eventInProgress(): boolean {
			return this.seasonalEventStore.eventInProgress;
		},
		/** War in progress, or over for a few days: its ranking and history can still be read. */
		warEvent() {
			return clanStore().getWarEvent;
		},
		myClanId(): number {
			return clanStore().getClanId;
		},
		hasLiveMatch(): boolean {
			return !!this.championship?.matches.some(m => m.status === 'live');
		},
		liveRefreshActive(): boolean {
			return this.liveView && this.hasLiveMatch && this.rankingType === ClanRankingType.CHAMPIONSHIP;
		},
		/** Names (the standings key) of the clans playing right now. */
		liveClans(): Set<string> {
			const names = new Set<string>();
			for (const m of this.championship?.matches ?? []) {
				if (m.status !== 'live') continue;
				names.add(m.homeClan.name);
				names.add(m.awayClan.name);
			}
			return names;
		},
		displayedStandings(): ClanChampionshipStandingDTO[] {
			if (!this.championship) return [];
			if (!this.liveView || !this.hasLiveMatch) return this.championship.standings;
			return computeStandings(
				this.championship.matches.map(m => ({
					homeClanId: m.homeClan.id,
					awayClanId: m.awayClan.id,
					homeClanName: m.homeClan.name,
					awayClanName: m.awayClan.name,
					homeScore: m.homeScore,
					awayScore: m.awayScore,
					status: m.status
				})),
				this.championship.byes,
				{ includeLive: true }
			);
		}
	}
});
</script>

<style lang="scss" scoped>
// The tabs take several rows on a phone
.onglets {
	display: flow-root;
	height: auto;
	min-height: 18px;
}
.wrapper {
	margin: 5px;
	// The four columns of the war ranking do not fit on a phone
	overflow-x: auto;

	table {
		width: 100%;
		margin-top: 10px;
		margin-bottom: 15px;
		border: 2px solid #f3d6b1;
		background-color: #ecbd84;
		border-collapse: separate;
		border-spacing: 1px;

		tr {
			display: table-row;

			th {
				font-size: 8pt;
				letter-spacing: 0pt;
				text-shadow: 1px 1px 0px #356847;
				padding-left: 4px;
				padding-right: 4px;
				padding-bottom: 8px;
				height: 41px;
				vertical-align: bottom;
				color: #fffdba;
				text-transform: uppercase;
				font-weight: bold;
				letter-spacing: 1pt;
				text-align: left;
				white-space: nowrap;
				border: 1px solid #356847;
				background-color: #c64e36;
				background-image: url('../../assets/background/table_header.webp');
				background-position: left bottom;
				max-width: 222px;

				&.pos {
					width: 4em;
				}

				&.clans {
					max-width: 150px;
				}

				&.treasure {
					width: 150px;
				}
			}

			td {
				font-size: 9pt;
				padding-right: 5px;
				padding-top: 1px;
				padding-bottom: 1px;
				color: #710;
				background-color: #f3ca92;
				border: 1px solid #c88f44;
				cursor: pointer;

				&.pos {
					background-image: url('../../assets/background/table_cell.webp');
					background-position: 0px 0px;
					padding-left: 1.2em;
				}

				&.other {
					padding-left: 1em;
					background-image: url('../../assets/background/table_cell.webp');
					background-position: -10px 0px;
					max-width: 4px;
					padding-top: 4px;
					font-variant: small-caps;
				}
			}

			&.even {
				td.pos {
					background-image: url('../../assets/background/table_cell_even.webp');
					background-position: 0px 0px;
				}

				td.other {
					background-image: url('../../assets/background/table_cell_even.webp');
					background-position: -10px 0px;
				}
			}

			&.select:hover {
				td {
					color: white;
					border-color: #9a4029;
				}
			}
		}
	}
}
.hidden {
	display: none !important;
}
h3 {
	color: #874a16;
	text-transform: uppercase;
	font-size: 0.9em;
	letter-spacing: 1px;
}
.live-view {
	display: flex;
	align-items: center;
	gap: 10px;
	margin: 5px 0;

	:deep(.dz-checkbox) {
		color: #874a16;
	}

	.live-hint {
		font-size: 8pt;
		font-style: italic;
		color: #874a16;
	}
}
.registrations {
	columns: 2;

	li {
		list-style-type: none;
		.mine a {
		}

		font-weight: bold;
	}
}
</style>
