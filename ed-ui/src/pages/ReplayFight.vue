<template>
	<div id="shareFight">
		<TitleHeader :title="$t('pageTitle.challengeFriend')" />
		<FightersHeader
			:leftPlayer="leftPlayer"
			:rightPlayer="rightPlayer"
			:rightName="rightClanName"
			:rightTitle="rightClanName ? $t('fight.clan') : null"
		/>
		<FightFavoriteButton v-if="fighters.length > 0" :archiveId="archiveId" :fighters="fighters" showReplaysLink />
		<div v-if="backTo" class="back">
			<DZButton :to="backTo" back>{{ $t(backLabel) }}</DZButton>
		</div>
		<template v-if="fightTransformed">
			<div v-show="loaded" class="content">
				<Suspense>
					<FullFightAnimation :fight="fightTransformed" />
					<template #fallback> <Loading /> </template>
				</Suspense>
			</div>
		</template>
	</div>
</template>

<script lang="ts">
import { defineAsyncComponent, defineComponent, toRaw } from 'vue';
import TitleHeader from '../components/utils/TitleHeader.vue';
import { errorHandler } from '../utils/index.js';
import { preFightLoader } from '@drpg/core/models/fight/transpiler';
import { resolveFightingPlace, transpileFight } from '../utils/transpileFight.js';
import { FightStep } from '@drpg/core/models/fight/FightStep';
import { FighterRecap } from '@drpg/core/models/fight/FightResult';
import FightersHeader from '../components/fight/FightersHeader.vue';
import { PlaceEnum } from '@drpg/core/models/enums/PlaceEnum';
import { FightService } from '../services';
import DZButton from '../components/common/DZButton.vue';
import FightFavoriteButton from '../components/fight/FightFavoriteButton.vue';

export default defineComponent({
	name: 'ReplayFight',
	components: {
		TitleHeader,
		DZButton,
		FightersHeader,
		FightFavoriteButton,
		FullFightAnimation: defineAsyncComponent(() => import('../components/fight/FullFightAnimation.vue'))
	},
	data() {
		return {
			fightTransformed: undefined as undefined | preFightLoader,
			loaded: false,
			leftPlayer: null as null | { id: string; name: string },
			rightPlayer: null as null | { id: string; name: string },
			rightClanName: null as null | string,
			fighters: [] as FighterRecap[]
		};
	},
	computed: {
		archiveId(): string {
			return this.$route.params.archive.toString();
		},
		backTo(): string | null {
			const back = this.$route.query.back;
			// Only internal clan paths
			if (typeof back !== 'string' || !back.startsWith('/clan/')) return null;
			if (back.includes('\\') || back.includes('//') || back.split(/[/?#]/).includes('..')) return null;
			return back;
		},
		backLabel(): string {
			if (this.backTo?.includes('/war/')) return 'clan.war.page.backToWar';
			return this.backTo?.includes('/championship/replay/')
				? 'clanChampionship.backToReplay'
				: 'clanChampionship.backToBoard';
		}
	},
	async mounted() {
		const archiveId = this.archiveId;

		try {
			const fightResult = await FightService.getReplay(archiveId);
			const fightSteps = fightResult.history as FightStep[];
			const fighters = fightResult.fighters as FighterRecap[];
			if (!fightSteps || !fighters) return;
			this.fighters = fighters;

			// Friend and tournament fights are archived without a place: they are fought in the dojo
			const placeId: number = fightResult.metadata?.placeId ?? PlaceEnum.DOJO;
			const nexFight = transpileFight(
				structuredClone(toRaw(fighters)),
				fightSteps,
				this.$t,
				fightResult.result,
				undefined,
				undefined,
				placeId === PlaceEnum.DOJO
			);
			if (!nexFight) {
				return;
			}
			const initPlace = resolveFightingPlace(placeId);
			this.fightTransformed = {
				...initPlace,
				history: nexFight.filter(n => n != undefined)
				// lang: this.lang
			};
			this.leftPlayer = fightResult.leftPlayer;
			this.rightPlayer = fightResult.rightPlayer;
			this.rightClanName = fightResult.metadata?.rightClanName ?? null;
			this.loaded = true;
		} catch (e) {
			errorHandler.handle(e, this.$toast);
		}
	}
});
</script>

<style lang="scss" scoped>
#shareFight {
	align-self: center;
	width: 100%;
}
.back {
	display: flex;
	justify-content: center;
	margin: 6px 0;
}
.subtitle {
	text-transform: uppercase;
	font-weight: bold;
	text-align: center;
}
.preparation {
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 6px;
}
.wrapper {
	display: flex;
	flex-wrap: wrap;
	justify-content: center;

	.dinoz-button {
		width: 96px;
		margin: 4px;
		border-radius: 5px;
		text-align: center;
		border: 1px solid #874b2e;
		cursor: pointer;
		user-select: none;

		.background {
			background-image: url('../../assets/battle/forcebrut.webp');
			background-repeat: no-repeat;
			background-size: cover;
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

		&.not-selected {
			filter: grayscale(100%);
		}
	}
}
.content {
	display: flex;
	flex-direction: column;
	align-items: center;
}
</style>
