<template>
	<div class="dz-box header">
		<h3>
			<img :src="getImgURL('design', 'info_button')" alt="info_button" style="margin-right: 10px" />
			{{ $t('clan.header.infos') }}
			<img :src="getImgURL('design', 'info_button')" alt="info_button" style="margin-left: 10px" />
		</h3>

		<div class="top-info">
			<div class="top-info-element">
				<img
					:src="getImgURL('design', 'small_member')"
					alt="members"
					v-tippy="{
						content: formatContent($t('clan.icons.members')),
						theme: 'small'
					}"
				/>
				{{ clanStore.getClan?.members?.length }}/{{ maxMembers }}
			</div>
			<div class="top-info-element">
				<img
					:src="getImgURL('icons', 'small_gold')"
					alt="gold"
					v-tippy="{
						content: formatContent($t('clan.icons.gold')),
						theme: 'small'
					}"
				/>
				{{ moneyLint(clanStore.getClan?.treasureValue ?? 0) }}
			</div>
			<div
				class="top-info-element"
				v-if="reputation !== undefined"
				v-tippy="{
					content: formatContent($t('clan.icons.reputation')),
					theme: 'small'
				}"
			>
				<img :src="getImgURL('icons', 'small_reput')" alt="reputation" />
				{{ Math.round(reputation) }}
			</div>
			<div
				class="top-info-element"
				v-if="clanStore.getClan?.castle"
				v-tippy="{
					content: formatContent($t('clan.icons.castle_life')),
					theme: 'small'
				}"
			>
				<img :src="getImgURL('icons', 'small_castle_heart')" alt="gold" />
				{{ clanStore.getClan.castle.currentLife }}
			</div>
			<div
				v-if="castle"
				class="top-info-element"
				v-tippy="{
					content: formatContent($t('clan.war.castleTooltip')),
					theme: 'small'
				}"
			>
				<img :src="getImgURL('icons', 'small_home')" alt="castle" />
				{{ $t(`place.name.${castle}`) }}
			</div>
			<div v-if="badges.length > 0" class="top-info-element" data-testid="war-titles">
				<span
					v-for="badge in badges"
					:key="badge.eventId"
					class="badge"
					role="img"
					tabindex="0"
					:aria-label="badge.label"
					v-tippy="{ content: badge.label, theme: 'small' }"
				>
					<img :src="getImgURL('icons', 'small_rank')" alt="" />{{ badge.rank }}
				</span>
			</div>
			<div class="top-info-element">
				<Flags :langs="clanStore.getClan?.langs" />
			</div>
		</div>
		<div class="banner" v-if="bannerDataUrl">
			<img class="banner-img" :src="bannerDataUrl" alt="banner" />
		</div>
		<div class="bottom-info">
			<p class="creation-date">
				{{ $t('clan.header.creation_date', { date: DateToString(clanStore.getClan!.creationDate) }) }}
			</p>
			<div class="leader-name">
				<DZUser :user="clanStore.getClan!.leader" leader />
			</div>
		</div>
	</div>
</template>

<script lang="ts">
import { defineComponent } from 'vue';
import { CLAN_MAX_MEMBERS_AMOUNT } from '@drpg/core/constants';
import { API_BASE } from '../../utils';
import DZUser from '../common/DZUser.vue';
import { clanStore } from '../../store/clanStore';
import Flags from '../common/Flags.vue';
import { formatNumber } from '@drpg/core/utils/string';
import { ClanWarTitle } from '@drpg/core/returnTypes/ClanWar';
import { ClanService } from '../../services';
import { formatWarDay } from '../../utils/clanWar';
import { placeList } from '@drpg/core/models/place/PlaceList';

export default defineComponent({
	name: 'ClanHeader',
	data() {
		return {
			API_BASE,
			maxMembers: CLAN_MAX_MEMBERS_AMOUNT,
			clanStore: clanStore(),
			bannerDataUrl: null as string | null,
			titles: [] as ClanWarTitle[]
		};
	},
	components: { Flags, DZUser },
	computed: {
		castle(): string | undefined {
			return Object.values(placeList).find(place => place.placeId === this.clanStore.getClan?.castle?.placeId)?.name;
		},
		/** Undefined when the clan took no part in the war shown */
		reputation(): number | undefined {
			return this.clanStore.getClan?.clanWarRanking?.[0]?.reputation;
		},
		/** Podiums of the clan in the past wars */
		badges(): { eventId: string; rank: number; label: string }[] {
			return this.titles.map(({ eventId, rank, endDate }) => ({
				eventId,
				rank,
				label: this.$t(rank === 1 ? 'ranking.hall.badgeWinner' : 'ranking.hall.badge', {
					rank,
					date: formatWarDay(endDate, this.$i18n.locale)
				})
			}));
		}
	},
	methods: {
		moneyLint(quantity: number): string {
			return formatNumber(quantity);
		},
		DateToString(date: Date): string {
			return new Date(date).toLocaleString('fr-FR', { timeZone: 'GMT' });
		},
		/** Only a decoration: the page does without it when it cannot be read. */
		async loadTitles(): Promise<void> {
			const clanId = this.clanStore.getClanId;
			this.titles = [];
			const titles = await ClanService.getWarTitles(clanId).catch(() => []);
			if (clanId === this.clanStore.getClanId) this.titles = titles;
		},
		loadBanner(): void {
			const bannerImg = new Image();
			bannerImg.crossOrigin = 'anonymous'; // To prevent tainted canvas issues
			bannerImg.src = `${API_BASE}/clan/${this.clanStore.getClanId}/banner`;

			bannerImg.onload = () => {
				const canvas = document.createElement('canvas');
				canvas.width = bannerImg.width;
				canvas.height = bannerImg.height;
				const ctx = canvas.getContext('2d');
				ctx?.drawImage(bannerImg, 0, 0);
				this.bannerDataUrl = canvas.toDataURL();
				canvas.remove();
			};

			bannerImg.onerror = () => {
				this.bannerDataUrl = null;
			};
		}
	},
	mounted() {
		this.loadBanner();
		void this.loadTitles();
	},
	watch: {
		'clanStore.getClanId'(newVal: number | null) {
			if (newVal) {
				this.loadBanner();
				void this.loadTitles();
			}
		}
	}
});
</script>

<style lang="scss" scoped>
.header {
	//background-size: 550px;
	height: auto;
	max-height: 600px;
	//overflow: hidden;
	margin-bottom: 10px;
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 2px;
}

.banner {
	max-width: 95%;
	height: 100px;
	border: 1px solid #fff798;
	.banner-img {
		width: 100%;
		height: 100%;
	}
}

.top-info {
	display: flex;
	padding-top: 5px;
	padding-bottom: 1px;
	font-size: 14px;
	width: 95%;
	column-gap: 15px;
	row-gap: 3px;
	align-items: center;
	flex-wrap: wrap;
	justify-content: center;

	.top-info-element {
		background-color: #bc683c;
		color: white;
		padding: 0 2px;
		gap: 4px;
		display: flex;
		flex-wrap: nowrap;
		align-items: center;
		white-space: nowrap;
		flex-shrink: 0;

		img {
			max-width: 12px;
			max-height: 12px;
		}

		.badge {
			display: flex;
			align-items: center;
			gap: 2px;
		}
	}
}

.bottom-info {
	//margin: 0 65px;
	width: 100%;
	display: flex;
	justify-content: space-around;
	color: #fff798;
	padding-top: 1px;
	padding-bottom: 15px;
	font-size: 14px;
	.creation-date {
		font-size: 12px;
	}
	.leader-name {
		display: flex;
		gap: 4px;
		align-items: center;
		span {
			color: #fff798;
			font-family: Arial, sans-serif;
			font-size: 10pt;
			font-style: normal;
			font-variant-caps: small-caps;
			font-weight: 400;
			text-shadow: 1px 1px 1px #383522;
			&:hover {
				color: #383522;
				text-shadow: 1px 1px 1px #fff798;
				cursor: pointer;
			}
		}
	}
}
</style>
