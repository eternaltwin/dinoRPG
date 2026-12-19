<template>
	<TitleHeader :title="$t('pageTitle.challengeFriend')" />
	<div id="dojoChallenge">
		<FeaturedRace v-if="featuredRace !== null && !fightTransformed" :race="featuredRace" />
		<template v-if="composeTeam">
			<DZDisclaimer content="dojo.challenge.disclaimer" help round />
			<DZDisclaimer content="dojo.ui.minRacesDisclaimer" :params="{ min: dojoMinRaces, max: dojoMaxPerRace }" round />
			<SelectDinoz
				:dinozList="myDinoz"
				:selectLimit="10"
				:minLimit="5"
				:minRaces="dojoMinRaces"
				:maxPerRace="dojoMaxPerRace"
				:featuredRace="featuredRace"
				@validate="composeMyTeam"
			></SelectDinoz>
		</template>
		<div class="challenge" v-if="!fightTransformed && activeChallenge">
			<p
				v-html="sanitizeHtml($t(`dojo.challenge.challenge.${activeChallenge.type}`, { goal: activeChallenge.goal }))"
			/>
		</div>
		<div v-if="fightTransformed && activeChallenge" class="recap">
			<div
				class="challenge"
				:class="[
					{
						won: challengeWon && fightAnimationEnded,
						lost: !challengeWon && fightAnimationEnded
					}
				]"
			>
				<p
					v-html="sanitizeHtml($t(`dojo.challenge.challenge.${activeChallenge.type}`, { goal: activeChallenge.goal }))"
				/>
			</div>
			<div v-if="!challengeWon && fightAnimationEnded" class="debrief">
				<p v-if="!victory" v-html="sanitizeHtml($t(`dojo.challenge.challengeExplanation.looseFight`))" />
				<p
					v-if="victory && !challengeWon"
					v-html="
						sanitizeHtml(
							$t(`dojo.challenge.challengeExplanation.${activeChallenge.type}`, {
								goal: formattedGoal
							})
						)
					"
				/>
			</div>
		</div>
		<template v-if="!fightTransformed">
			<Tippy theme="small" tag="progress" :value="dailyReset" :max="dojoMaxSeries">
				<template #content>
					<div v-html="formatContent($t('dojo.dailyReset', { qty: dailyReset, max: dojoMaxSeries }))" />
				</template>
			</Tippy>
			<!--			<progress ></progress>-->
			<CarousselDinoz
				v-if="!opponent.id"
				:ennemyList="opponents"
				:featuredRace="featuredRace"
				@validate="selectOpponent"
				@refresh="refresh()"
			></CarousselDinoz>
			<div class="versus" v-if="opponent.id">
				<div class="dinozHolder">
					<DinozWithoutFlash v-if="myFighter.id" :display="myFighter.display" flip :life="1" />
					<p class="name">{{ myFighter.name }}</p>
				</div>
				<div
					class="fight"
					:class="opponent.id && myFighter.id ? 'show' : 'hidden'"
					v-html="sanitizeHtml($t('dojo.challenge.launch'))"
					@click="launchChallenge()"
					v-press
				/>

				<div class="dinozHolder right">
					<DinozWithoutFlash :display="opponent.display" :life="1" />
					<p class="name">{{ opponent.name }}</p>
				</div>
			</div>
			<CarousselDinoz
				v-if="opponent.id && !myFighter.id"
				:dinozList="myTeam"
				:featuredRace="featuredRace"
				@validate="selectMyFighter"
			></CarousselDinoz>
		</template>

		<template v-if="fightTransformed && fightStat">
			<div id="fightContent">
				<FightersHeader :leftPlayer="leftPlayer" :rightPlayer="rightPlayer" />
				<FightFavoriteButton v-if="loaded" :archiveId="archiveId" :fighters="fighters" />
				<div v-show="loaded" class="content">
					<Suspense>
						<FullFightAnimation :fight="fightTransformed" @animationEnded="fightAnimationEnded = true" />
						<template #fallback> <Loading /> </template>
					</Suspense>
				</div>
			</div>
			<DZButton style="align-self: center" @click="nextChallenge()">{{ $t('button.return') }}</DZButton>
			<Transition name="bounce">
				<QualifGainRecap :gain="gain" v-if="fightAnimationEnded && gain" />
			</Transition>
			<Transition name="bounce">
				<FightRecap :stats="fightStat" v-if="fightAnimationEnded" />
			</Transition>
		</template>
	</div>
</template>

<script lang="ts">
import { defineAsyncComponent, defineComponent, toRaw } from 'vue';
import TitleHeader from '../utils/TitleHeader.vue';
import { DojoService } from '../../services/DojoService.js';
import { errorHandler } from '../../utils/index.js';
import { Challenge, ChallengeType, parseChallenge } from '@drpg/core/models/dojo/challenge';
import { dojoStore, playerStore, useDinozStore } from '../../store/index.js';
import SelectDinoz from './SelectDinoz.vue';
import DZDisclaimer from '../common/DZDisclaimer.vue';
import { Dinoz, DojoOpponents, DojoTeam } from '@drpg/prisma';
import CarousselDinoz from './CarousselDinoz.vue';
import DinozWithoutFlash from '../dinoz/DinozWithoutFlash.vue';
import FightRecap from './FightRecap.vue';
import { preFightLoader } from '@drpg/core/models/fight/transpiler';
import { FightStep } from '@drpg/core/models/fight/FightStep';
import { FighterRecap, FullFightStats } from '@drpg/core/models/fight/FightResult';
import DOJO_MAX_SERIES, { DOJO_MAX_PER_RACE, DOJO_MIN_RACES } from '@drpg/core/utils/dojoConstants';
import { QualifGain } from '@drpg/core/utils/dojoQualif';
import FeaturedRace from './FeaturedRace.vue';
import QualifGainRecap from './QualifGainRecap.vue';
import { SelectableDinoz } from './SelectDinoz.vue';
import { resolveFightingPlace, transpileFight } from '../../utils/transpileFight.js';
import DZButton from '../common/DZButton.vue';
import FightersHeader from '../fight/FightersHeader.vue';
import FightFavoriteButton from '../fight/FightFavoriteButton.vue';
import { UnavailableReason } from '@drpg/prisma/enums';

export default defineComponent({
	name: 'DojoChallenge',
	components: {
		DZButton,
		FeaturedRace,
		FightFavoriteButton,
		FightRecap,
		QualifGainRecap,
		DinozWithoutFlash,
		DZDisclaimer,
		TitleHeader,
		SelectDinoz,
		CarousselDinoz,
		FightersHeader,
		FullFightAnimation: defineAsyncComponent(() => import('../fight/FullFightAnimation.vue'))
	},
	data() {
		return {
			myTeam: [] as (Pick<DojoTeam, 'fighted'> & { dinoz: Pick<Dinoz, 'id' | 'name' | 'level' | 'display'> })[],
			activeChallenge: undefined as Challenge | undefined,
			opponents: [] as (Pick<DojoOpponents, 'fighted' | 'achieved'> & {
				dinoz: Pick<Dinoz, 'id' | 'name' | 'level' | 'display'>;
			})[],
			composeTeam: false as boolean,
			myDinoz: [] as SelectableDinoz[],
			dojoMinRaces: DOJO_MIN_RACES,
			dojoMaxPerRace: DOJO_MAX_PER_RACE,
			gain: undefined as QualifGain | undefined,

			opponent: {} as Pick<Dinoz, 'id' | 'name' | 'level' | 'display'>,
			myFighter: {} as Pick<Dinoz, 'id' | 'name' | 'level' | 'display'>,
			fightTransformed: undefined as undefined | preFightLoader,
			loaded: false,
			archiveId: null as null | string,
			fighters: [] as FighterRecap[],
			fightStat: undefined as undefined | FullFightStats,
			challengeWon: false,
			victory: false,
			fightAnimationEnded: false,
			dailyReset: 0,
			playerStore: playerStore(),
			dojoMaxSeries: DOJO_MAX_SERIES,
			leftPlayer: null as null | { id: string; name: string },
			rightPlayer: null as null | { id: string; name: string },
			dojoStore: dojoStore()
		};
	},
	methods: {
		async composeMyTeam(data: number[]) {
			const myTeam = data;

			try {
				const dojo = await DojoService.createMyTeam(myTeam);
				this.myTeam = dojo.team.sort((a, b) => b.dinoz.level - a.dinoz.level);
				this.opponents = dojo.DojoOpponents.sort((a, b) => b.dinoz.level - a.dinoz.level);
				this.composeTeam = false;
			} catch (e) {
				errorHandler.handle(e, this.$toast);
			}
		},
		async nextChallenge() {
			this.fightAnimationEnded = false;
			this.victory = false;
			this.challengeWon = false;
			this.gain = undefined;
			this.fightStat = undefined;
			this.loaded = false;
			this.archiveId = null;
			this.fighters = [];
			this.fightTransformed = undefined;
			this.opponent = {} as Pick<Dinoz, 'id' | 'name' | 'level' | 'display'>;
			this.myFighter = {} as Pick<Dinoz, 'id' | 'name' | 'level' | 'display'>;
			await this.refresh();
		},
		calculateMissedGoal(challenge: Challenge) {
			if (!this.fightStat) return 0;
			return parseChallenge(challenge, this.fightStat);
		},
		selectOpponent(data: number) {
			const possible = this.opponents.find(d => d.dinoz.id === data);
			if (!possible) return;
			this.opponent = possible.dinoz;
		},
		selectMyFighter(data: number) {
			const possible = this.myTeam.find(d => d.dinoz.id === data);
			if (!possible) return;
			this.myFighter = possible.dinoz;
		},
		async launchChallenge() {
			if (!this.myFighter.id || !this.opponent.id) return;

			try {
				const rawFight = await DojoService.fightChallenge(this.myFighter.id, this.opponent.id);
				const fightResult = rawFight.fight;
				this.fightStat = rawFight.stats;
				this.challengeWon = rawFight.challengeWon;
				this.victory = rawFight.victory;
				this.gain = rawFight.gain;
				const fightSteps = fightResult.history as FightStep[];
				const fighters = fightResult.fighters as FighterRecap[];
				if (!fightSteps || !fighters) return;

				const nextFight = transpileFight(
					structuredClone(toRaw(fighters)),
					fightSteps,
					this.$t,
					fightResult.result,
					undefined,
					undefined,
					true
				);
				if (!nextFight) {
					return;
				}
				const initPlace = resolveFightingPlace(116);
				this.fightTransformed = {
					...initPlace,
					history: nextFight.filter(n => n != undefined)
				};
				this.leftPlayer = fightResult.leftPlayer;
				this.rightPlayer = fightResult.rightPlayer;
				this.archiveId = fightResult.id;
				this.fighters = fighters;
				this.loaded = true;
				if (this.playerStore.getPlayerOptions.skipFight) {
					this.fightAnimationEnded = true;
				}

				await this.$refreshGold();
			} catch (e) {
				errorHandler.handle(e, this.$toast);
			}
		},
		async refresh() {
			try {
				const dojo = await DojoService.getMyTeam();
				if (dojo.team.length === 0) {
					this.composeTeam = true;
					this.myDinoz = useDinozStore()
						.getDinozList.filter(
							d =>
								d.unavailableReason !== UnavailableReason.frozen &&
								d.unavailableReason !== UnavailableReason.sacrificed &&
								d.unavailableReason !== UnavailableReason.unfreezing &&
								d.unavailableReason !== UnavailableReason.unsacrificing &&
								d.unavailableReason !== UnavailableReason.selling
						)
						.filter(d => d.level >= 10)
						.map(d => {
							return {
								id: d.id,
								name: d.name,
								display: d.display,
								level: d.level,
								raceId: d.race.raceId
							};
						});
				} else {
					this.myTeam = dojo.team.sort((a, b) => b.dinoz.level - a.dinoz.level);
					this.opponents = dojo.DojoOpponents.sort((a, b) => b.dinoz.level - a.dinoz.level);
					this.dailyReset = dojo.dailyReset;
				}
				if (dojo.activeChallenge) this.activeChallenge = dojo.activeChallenge;
			} catch (e) {
				errorHandler.handle(e, this.$toast);
			}
		}
	},
	computed: {
		featuredRace(): number | null {
			return this.dojoStore.getState?.featuredRace ?? null;
		},
		formattedGoal() {
			if (!this.activeChallenge) return 0;
			const goal = this.calculateMissedGoal(this.activeChallenge);

			// For percentage based challenges, show up to 2 digits after the comma.
			if (
				this.activeChallenge.type === ChallengeType.TakePercentDamage ||
				this.activeChallenge.type === ChallengeType.AssaultPercentage ||
				this.activeChallenge.type === ChallengeType.DealPercentDamage
			) {
				return goal.toFixed(2);
			} else {
				return Math.round(goal);
			}
		}
	},
	async mounted() {
		await this.refresh();
	},
	watch: {
		fightAnimationEnded() {
			this.dojoStore.update();
		}
	}
});
</script>

<style lang="scss" scoped>
$h: 25px;
$r: 0.5 * $h;
$b: 3px;
@mixin val() {
	border-radius: $r - $b;
	box-shadow: inset 0 0.05em 0.05em rgba(#fff, 0.35);
	background: var(--fill);
}
#dojoChallenge {
	display: flex;
	flex-direction: column;
	gap: 5px;
	align-self: center;
	.recap {
		display: flex;
		flex-direction: column;
		align-self: center;
		max-width: 95%;
	}
}
#fightContent {
	align-self: center;
}
.debrief {
	box-sizing: border-box;
	display: flex;
	align-self: center;
	width: 100%;
	flex-direction: column;
	justify-content: space-around;
	align-items: center;
	height: 56px;
	padding: 4px 8px;
	margin-top: 8px;
	color: white;
	background: url('../../assets/background/debriefing_left.webp'), url('../../assets/background/debriefing_right.webp'),
		url('../../assets/background/debriefing_center.webp');
	background-position-x: left, right, center;
	background-repeat: no-repeat, no-repeat, repeat-x;
	font-variant: small-caps;
	img {
		flex-shrink: 0;
		align-self: center;
	}
	.result {
		background-color: #cc8a51;
		width: 85px;
		height: 40px;
		border-radius: 8px;
		display: grid;
		grid-template-columns: 30% 1fr;
		grid-template-rows: 35% 1fr;
		grid-template-areas: 'top top' 'left center';
		.text {
			grid-area: top;
			align-self: center;
			justify-self: center;
			white-space: nowrap;
			font-weight: 1000;
			font-variant: all-petite-caps;
			font-size: smaller;
			color: #ffda97;
		}
		.data {
			grid-area: center;
			align-self: center;
			padding-left: 5px;
			text-align: left;
			font-size: 15pt;
			color: #fff;
		}
		img {
			grid-area: left;
			align-self: center;
			justify-self: center;
			padding-left: 8px;
		}
	}
}
.challenge {
	background-image: url('../../assets/design/dojo_challenge.webp');
	background-repeat: no-repeat;
	height: 64px;
	background-position: center;
	background-size: contain;
	padding-left: 50px;
	padding-right: 50px;
	align-self: center;
	display: flex;
	justify-content: space-around;
	p {
		color: white;
		align-self: center;
		max-width: 430px;
		text-align: center;
		padding-top: 5px;
		padding-bottom: 5px;
	}
}
.versus {
	background-image: url('../../assets/design/dojo_vs.webp');
	background-repeat: no-repeat;
	align-self: center;
	width: 95%;
	background-position: center;
	background-size: contain;
	//height: 247px;
	display: flex;
	align-items: center;
	justify-content: center;
	min-height: 247px;
	.dinozHolder {
		width: 36%;
		display: grid;
		padding-top: 35px;
		grid-template-rows: 165px 40px;
		img {
			max-width: 190px;
			max-height: 165px;
		}
		.name {
			display: flex;
			justify-content: center;
			align-items: center;
			text-align: center;
			color: white;
			font-variant: small-caps;
		}
	}

	.fight {
		width: 112px;
		height: 59px;
	}
	.show {
		padding-top: 6px;
		box-sizing: border-box;
		background-image: url('../../assets/icons/combat.webp');
		background-repeat: no-repeat;
		background-position: center;
		background-size: cover;
		cursor: pointer;
		display: flex;
		justify-content: center;
		align-items: center;
		color: white;
		text-transform: uppercase;
		font-size: 10pt;
		text-align: center;
		//color: #ffee92;
		font-weight: bold;
		margin-top: auto;
		&:hover {
			filter: saturate(120%);
		}
	}
	.hidden {
		filter: opacity(0);
	}
}

progress {
	box-sizing: border-box;
	border: solid $b #6e3a1e;
	width: 95%;
	align-self: center;
	height: $h;
	border-radius: $r;
	background: linear-gradient(#2d1309, #6e3a1e);
	font: clamp(0.625em, 7.5vw, 5em) monospace;
	--fill: linear-gradient(#{rgba(#e2664c, 0.65)}, transparent),
		repeating-linear-gradient(135deg, #a22215 0 #{0.5 * $r}, #be2a20 0 #{$r});

	&::-webkit-progress-bar {
		background: transparent;
	}

	&::-webkit-progress-value {
		@include val();
	}
	&::-moz-progress-bar {
		@include val();
	}
}
@media (max-width: 539px) {
	.versus .dinozHolder {
		margin-left: -45px;
		grid-template-rows: 75% 25%;
		padding-top: 0;
	}
}
.content {
	display: flex;
	justify-content: center;
}
.won {
	filter: hue-rotate(90deg);
}
.lost {
	filter: hue-rotate(-90deg);
}
.bounce-enter-active {
	animation: bounce2 1s;
}
@keyframes bounce2 {
	0% {
		transform: translateY(-30px);
		opacity: 0;
	}
	20% {
		transform: translateY(0);
		opacity: 1;
	}
	40% {
		transform: translateY(-15px);
		opacity: 0.8;
	}
	60% {
		transform: translateY(0);
		opacity: 1;
	}
	80% {
		transform: translateY(-5px);
	}
	100% {
		transform: translateY(0px);
	}
}
</style>
