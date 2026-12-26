<template>
	<NotFound v-if="notFound" kind="clan" />
	<TitleHeader
		v-if="clanStore.getClan"
		:title="$t('pageTitle.clan', { clan: clanStore.getClan.name })"
		:header="$t('clan.header.title', { name: clanStore.getClan.name })"
	></TitleHeader>
	<div v-if="!notFound" class="wrapper">
		<div class="filler">
			<ClanHeader v-if="clanStore.getClan"></ClanHeader>
		</div>
	</div>

	<!-- Pages du clan (à faire dans un composant à part)-->
	<div v-if="!notFound" class="dz-box pages topspace">
		<h3>
			<img :src="getImgURL('design', 'info_button')" alt="info_button" style="margin-right: 10px" />
			{{ $t('clan.tabs.pages') }}
			<img :src="getImgURL('design', 'info_button')" alt="info_button" style="margin-left: 10px" />
		</h3>
		<div class="tabs-list">
			<RouterLink
				class="tab"
				:to="{ name: 'ClanPages', params: { id: clanStore.getClanId } }"
				v-tippy="{
					content: formatContent($t('clan.tabs.pages')),
					theme: 'small'
				}"
			>
				<img :src="getImgURL('icons', 'act_sun')" alt="Pages du clan" />
			</RouterLink>
			<RouterLink
				class="tab"
				:to="{ name: 'ClanMembers' }"
				v-tippy="{
					content: formatContent($t('clan.tabs.members')),
					theme: 'small'
				}"
			>
				<img :src="getImgURL('icons', 'act_clan')" alt="Liste des membres" />
			</RouterLink>
			<RouterLink
				v-if="isClanMember"
				class="tab"
				:to="{ name: 'ClanTreasure' }"
				v-tippy="{
					content: formatContent($t('clan.tabs.treasure')),
					theme: 'small'
				}"
			>
				<img :src="getImgURL('icons', 'act_treasure')" alt="Trésor de clan" />
			</RouterLink>
			<RouterLink
				v-if="war"
				class="tab"
				:to="{ name: 'ClanWar' }"
				v-tippy="{
					content: formatContent($t('clan.tabs.war')),
					theme: 'small'
				}"
			>
				<img :src="getImgURL('icons', 'act_attack')" alt="Infos de guerre" />
			</RouterLink>
			<RouterLink
				v-if="hasChampionship"
				class="tab"
				:to="{ name: 'ClanChampionship' }"
				v-tippy="{
					content: formatContent($t('clan.tabs.championship')),
					theme: 'small'
				}"
			>
				<img :src="getImgURL('icons', 'act_fight')" :alt="$t('clan.tabs.championship')" />
			</RouterLink>
			<RouterLink
				v-if="isClanMember && playerStore.playerOptions.hasPAC"
				class="tab"
				:to="{ name: 'ClanBuilds' }"
				v-tippy="{
					content: formatContent($t('clan.tabs.builds')),
					theme: 'small'
				}"
			>
				<img :src="getImgURL('icons', 'act_pac')" :alt="$t('clan.tabs.builds')" />
			</RouterLink>
			<RouterLink
				v-if="isClanMember"
				class="tab"
				:to="{ name: 'ClanDiscussion' }"
				v-tippy="{
					content: formatContent($t('clan.tabs.discussion')),
					theme: 'small'
				}"
			>
				<img :src="getImgURL('icons', 'act_talk')" alt="Fil de discussion" />
			</RouterLink>
			<RouterLink
				v-if="isClanMember"
				class="tab"
				:to="{ name: 'ClanHistory' }"
				v-tippy="{
					content: formatContent($t('clan.tabs.history')),
					theme: 'small'
				}"
			>
				<img :src="getImgURL('icons', 'act_save')" alt="Historique du clan" />
			</RouterLink>
			<RouterLink
				v-if="isClanMember && hasBannerEditRight"
				class="tab"
				:to="{ name: 'ClanParameters' }"
				v-tippy="{
					content: formatContent($t('clan.tabs.parameters')),
					theme: 'small'
				}"
			>
				<img :src="getImgURL('icons', 'act_default')" alt="Paramètres du clan" />
			</RouterLink>
		</div>
		<div class="clan-page">
			<Router-view></Router-view>
		</div>
	</div>
</template>

<script lang="ts">
import { defineComponent } from 'vue';

import NotFound from '../../components/common/NotFound.vue';
import TitleHeader from '../../components/utils/TitleHeader.vue';

import ClanHeader from '../../components/clans/ClanHeader.vue';

import { ClanService } from '../../services/ClanService';
import { ClanChampionshipService } from '../../services/ClanChampionshipService';
import { errorHandler } from '../../utils/errorHandler';

import { playerStore } from '../../store';
import { ClanMemberRight } from '@drpg/core/models/enums/ClanMemberRight';
import { clanStore } from '../../store/clanStore';

export default defineComponent({
	name: 'Clan',
	components: {
		NotFound,
		ClanHeader,
		TitleHeader
	},
	data() {
		return {
			playerStore: playerStore(),
			clanStore: clanStore(),
			isClanMember: false as boolean,
			hasBannerEditRight: false as boolean,
			hasChampionship: false as boolean,
			notFound: false as boolean
		};
	},
	computed: {
		/** The results of the last war stay readable for a few days. */
		war(): boolean {
			return !!this.clanStore.getWarEvent;
		}
	},
	methods: {
		async getClan(): Promise<void> {
			const clanId = Number(this.$route.params.id);
			try {
				if (clanId) await this.clanStore.loadClan(clanId);
				// The server answers nothing for an unknown clan
				this.notFound = !clanId || !this.clanStore.getClan;
			} catch (err) {
				errorHandler.handle(err, this.$toast);
				return;
			}
		},
		async loadChampionship(): Promise<void> {
			try {
				this.hasChampionship = (await ClanChampionshipService.getCurrent()) !== null;
			} catch {
				this.hasChampionship = false;
			}
		},
		async getHasBannerEditRight() {
			try {
				this.hasBannerEditRight = await ClanService.getPlayerHasRight(
					Number(this.$route.params.id),
					ClanMemberRight.CLAN_EDIT_BANNER
				);
			} catch (err) {
				errorHandler.handle(err, this.$toast);
				return;
			}
		}
	},
	mounted(): void {
		this.isClanMember = this.playerStore.clanId == Number(this.$route.params.id);
	},
	async created(): Promise<void> {
		await this.getClan();
		if (this.notFound) return;
		await this.getHasBannerEditRight();
		await this.loadChampionship();
	},
	watch: {
		// Reload page if player goes on another clan page (a notification may open any of them, such as a war)
		'$route.params.id': async function (to) {
			if (to !== undefined && this.$route.matched.some(record => record.path === '/clan/:id')) {
				await this.getClan();
				this.isClanMember = this.playerStore.clanId == Number(this.$route.params.id);
				if (!this.notFound) await this.getHasBannerEditRight();
			}
		}
	}
});
</script>

<style lang="scss" scoped>
.wrapper {
	display: flex;
	width: 95%;
	align-self: center;
	justify-content: space-between;
	gap: 10px;
	flex-wrap: wrap;
	padding-bottom: 5px;
}
.filler {
	height: 180px;
	width: 100%;
}

.topspace {
	margin-top: 25px;
}

.tabs-list {
	margin-left: 10px;
	display: flex;
	padding-top: 5px;
	font-size: 14px;
	.tab {
		padding: 0 2px;
	}
	img:hover {
		filter: brightness(1.2);
	}
	img {
		width: 32px;
		height: 32px;
	}
	.router-link-active {
		background-color: #c97d49;
		img {
			filter: brightness(1.2);
			margin-top: 4px;
		}
	}
}

.pages {
	width: 95%;
	align-self: center;
	height: auto;
	max-height: none;
	//overflow: hidden;
	margin-bottom: 10px;
	.clan-page {
		background-color: #fce3bb;
		margin: 3px;
	}
}
</style>
