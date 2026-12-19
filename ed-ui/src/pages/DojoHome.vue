<template>
	<TitleHeader :title="$t('pageTitle.dojo')" :header="$t(`dojo.welcome`)" />
	<div class="wrapper">
		<div class="header df">
			<div class="buttons">
				<RouterLink
					to="/dojo/challenge"
					v-if="tournamentState && tournamentState.phase === TournamentPhase.QUALIFICATION"
				>
					<img :src="getImgURL('icons', 'act_defi')" alt="" />
					<span>{{ $t('dojo.accessChallenges') }}</span>
				</RouterLink>
				<RouterLink
					v-else-if="tournamentState"
					:to="{
						name: 'DojoTournament',
						params: { id: tournamentState.id, group: '0' }
					}"
				>
					<img :src="getImgURL('icons', 'act_tournament')" alt="" />
					<span>{{ $t('dojo.tournaments') }}</span>
				</RouterLink>
				<RouterLink to="/dojo/friends/">
					<img :src="getImgURL('design', 'dojo_test')" alt="" />
					<span>{{ $t('dojo.testDinoz') }}</span>
				</RouterLink>
				<RouterLink to="/dojo/history">
					<img :src="getImgURL('design', 'dojo_history')" alt="" />
					<span>{{ $t('dojo.fightHistory') }}</span>
				</RouterLink>
				<RouterLink to="/dojo/ranking">
					<img :src="getImgURL('design', 'dojo_ranking')" alt="" />
					<span>{{ $t('dojo.ranking') }}</span>
				</RouterLink>
				<RouterLink to="/dojo/tournaments">
					<img :src="getImgURL('icons', 'act_mission')" alt="" />
					<span>{{ $t('dojo.tournamentHistory') }}</span>
				</RouterLink>
				<RouterLink
					v-if="tournamentState && tournamentState.phase === TournamentPhase.QUALIFICATION"
					:to="{
						name: 'TournamentInfo'
					}"
				>
					<img :src="getImgURL('icons', 'act_sun')" alt="" />
					<span>{{ $t('dojo.team') }}</span>
				</RouterLink>
			</div>
			<div class="header-text df jcsb">
				<p class="ttu">
					{{ $t('dojo.reputation') }} : {{ reputation }} {{ $t('dojo.points') }} - {{ $t('dojo.worth') }} : {{ worth }}%
				</p>
				<p>{{ $t('dojo.position') }} : {{ rank }}</p>
			</div>
		</div>
		<DojoTimer v-if="tournamentState" :state="tournamentState" />
	</div>
	<RouterView />
</template>

<script lang="ts">
import { defineComponent } from 'vue';
import TitleHeader from '../components/utils/TitleHeader.vue';
import { dojoStore, localStore } from '../store/index.js';
import { DojoService } from '../services/DojoService.js';
import { errorHandler } from '../utils/index.js';
import { DinozDojoFiche } from '@drpg/core/models/dinoz/DinozFiche';
import { TournamentPhase } from '@drpg/core/models/dojo/tournament';
import DojoTimer from '../components/dojo/DojoTimer.vue';
import { formatDateTime } from '../utils/formatDateTime';

export default defineComponent({
	name: 'DojoHome',
	components: {
		DojoTimer,
		TitleHeader
	},
	data() {
		return {
			localStore: localStore(),
			myTeam: [] as DinozDojoFiche[],
			dojoStore: dojoStore()
		};
	},
	methods: {
		async displayTeam() {
			try {
				this.myTeam = await DojoService.getTournamentTeam();
				await this.refresh();
			} catch (e) {
				errorHandler.handle(e, this.$toast);
			}
		},
		async deleteTeam() {
			try {
				this.myTeam = [] as DinozDojoFiche[];
				await DojoService.deleteTournamentTeam();
				await this.refresh();
			} catch (e) {
				errorHandler.handle(e, this.$toast);
			}
		},
		async composeMyTeam(data) {
			try {
				await DojoService.createTournamentTeam(data);
				await this.refresh();
			} catch (e) {
				errorHandler.handle(e, this.$toast);
			}
		},
		async refresh() {
			try {
				await this.dojoStore.update();
			} catch (e) {
				errorHandler.handle(e, this.$toast);
			}
		},
		formatDate(oldDate: Date) {
			return formatDateTime(oldDate.toString());
		}
	},
	computed: {
		TournamentPhase() {
			return TournamentPhase;
		},
		worth() {
			return this.dojoStore.getWorth;
		},
		reputation() {
			return this.dojoStore.getReputation;
		},
		rank() {
			return this.dojoStore.getRank;
		},
		tournamentState() {
			return this.dojoStore.getState;
		}
	},
	async created() {
		await this.refresh();
	}
});
</script>

<style lang="scss" scoped>
.subtitle {
	text-transform: uppercase;
	font-weight: bold;
	text-align: center;
}

.wrapper {
	background-color: #4d2713;
	margin-bottom: 8px;
	border: 1px solid #bc683c;
	align-self: center;
	max-width: 530px;
	width: 95%;

	.header {
		background-image: url('../assets/background/home_dojo.webp');
		background-repeat: no-repeat;
		align-items: center;

		min-height: 288px;
		flex-direction: column-reverse;

		.header-text {
			width: 96%;
			flex-wrap: wrap;
			column-gap: 10px;
			text-shadow: 0 0 3px #000;
			padding: 4px;
			//background-color: rgba(0, 0, 0, 0.5);
			color: #fff;

			p:last-child {
				color: #aae59c;
			}
		}
	}

	.buttons {
		display: flex;
		gap: 8px;
		padding: 8px;
		box-sizing: border-box;
		width: 100%;
		justify-content: space-around;
		background-color: #4d2713;

		a {
			display: flex;
			flex: 1 1 0;
			min-width: 0;
			flex-direction: column;
			align-items: center;
			gap: 4px;
			color: #fce3bc;
			font-size: 8pt;
			text-align: center;
			text-decoration: none;
			overflow-wrap: anywhere;

			&:hover {
				color: white;
			}
		}

		img {
			display: block;
			cursor: pointer;
			flex-shrink: 0;
			flex-grow: 0;
			height: 50px;

			&.disabled {
				filter: grayscale(100%);
			}
		}
	}
}
.dinoz-button {
	max-width: 96px;
	margin: 4px;
	border-radius: 5px;
	text-align: center;
	border: 1px solid #874b2e;
	cursor: pointer;
	user-select: none;
	display: flex;
	flex-direction: column;
	background-image: url('../assets/battle/forcebrut.webp');
	background-repeat: no-repeat;
	background-size: cover;
	background-position-x: center;
	background-position-y: -4px;
	position: relative;

	.delete {
		position: absolute;
		right: 3px;
		top: 3px;

		&:hover {
			filter: brightness(120%);
		}
	}
	.textbox {
		background: rgb(255 249 0);
		background: linear-gradient(180deg, rgb(255 249 0) 0%, rgb(176 153 20) 100%);
		border-top: 1px solid #874b2e;
		border-bottom-left-radius: 5px;
		border-bottom-right-radius: 5px;
		font-size: 10px;
		font-weight: bold;

		.name {
			color: #874b2e;
		}

		.level {
			color: #fce3bc;
		}
	}
}
</style>
