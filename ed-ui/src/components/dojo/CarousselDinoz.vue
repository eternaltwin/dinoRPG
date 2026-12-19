<template>
	<div class="wrapper">
		<template v-if="dinozList">
			<div
				v-for="dinoz in dinozList"
				:key="dinoz.dinoz.id"
				:class="['dinoz-button', { fighted: dinoz.fighted, featured: isFeatured(dinoz.dinoz) }]"
				@click="toggleDinoz(dinoz)"
				v-press
			>
				<span
					v-if="isFeatured(dinoz.dinoz)"
					class="featured-badge"
					v-tippy="{ content: $t('dojo.ui.featuredRace.dinozTip'), theme: 'small' }"
					>★</span
				>
				<DinozWithoutFlash :display="dinoz.dinoz.display" flip :life="1" />

				<div class="textbox">
					<p class="name">{{ dinoz.dinoz.name }}</p>
					<p class="level">{{ $t('myAccount.level') }} {{ dinoz.dinoz.level }}</p>
				</div>
			</div>
		</template>
		<template v-if="ennemyList">
			<div
				v-for="dinoz in ennemyList"
				:key="dinoz.dinoz.id"
				:class="['dinoz-button', { fighted: dinoz.achieved, featured: isFeatured(dinoz.dinoz) }]"
				@click="toggleEnnemyDinoz(dinoz)"
				v-press
			>
				<span
					v-if="isFeatured(dinoz.dinoz)"
					class="featured-badge"
					v-tippy="{ content: $t('dojo.ui.featuredRace.opponentTip'), theme: 'small' }"
					>★</span
				>
				<img
					v-if="dinoz.fighted && !dinoz.achieved"
					class="delete"
					:src="getImgURL('icons', 'small_delete')"
					alt="skip"
					@click.stop="skipOpponent(dinoz.dinoz.id)"
					v-press
				/>
				<DinozWithoutFlash :display="dinoz.dinoz.display" :life="1" />

				<div class="textbox">
					<p class="name">{{ dinoz.dinoz.name }}</p>
					<p class="level">{{ $t('myAccount.level') }} {{ dinoz.dinoz.level }}</p>
				</div>
			</div>
		</template>
	</div>
</template>

<script lang="ts">
import { defineComponent, PropType } from 'vue';
import DinozWithoutFlash from '../dinoz/DinozWithoutFlash.vue';
import { Dinoz, DojoOpponents, DojoTeam } from '@drpg/prisma';
import { DojoService } from '../../services/DojoService.js';
import { errorHandler } from '../../utils/index.js';
import { raceIdFromDisplay } from '../../utils/dojo.js';

export default defineComponent({
	name: 'CarousselDinoz',
	components: {
		DinozWithoutFlash
	},
	data() {
		return {
			selectedDinoz: undefined as undefined | number
		};
	},
	props: {
		ennemyList: {
			type: Object as PropType<
				(Pick<DojoOpponents, 'fighted' | 'achieved'> & { dinoz: Pick<Dinoz, 'id' | 'name' | 'level' | 'display'> })[]
			>
		},
		dinozList: {
			type: Object as PropType<
				(Pick<DojoTeam, 'fighted'> & { dinoz: Pick<Dinoz, 'id' | 'name' | 'level' | 'display'> })[]
			>
		},
		/** Race of the day: its dinoz are highlighted */
		featuredRace: {
			type: Number as PropType<number | null>,
			default: null
		}
	},
	emits: ['validate', 'refresh'],
	methods: {
		isFeatured(dinoz: Pick<Dinoz, 'display'> & { raceId?: number }): boolean {
			if (this.featuredRace === null) return false;
			return (dinoz.raceId ?? raceIdFromDisplay(dinoz.display)) === this.featuredRace;
		},
		toggleDinoz(dinoz: Pick<DojoTeam, 'fighted'> & { dinoz: Pick<Dinoz, 'id'> }) {
			if (dinoz.fighted) return;
			this.$emit('validate', dinoz.dinoz.id);
		},
		toggleEnnemyDinoz(dinoz: Pick<DojoOpponents, 'fighted' | 'achieved'> & { dinoz: Pick<Dinoz, 'id'> }) {
			if (dinoz.achieved) return;
			this.$emit('validate', dinoz.dinoz.id);
		},
		async skipOpponent(dinozId: number) {
			try {
				await DojoService.skipOpponent(dinozId);
				this.$emit('refresh');
			} catch (e) {
				errorHandler.handle(e, this.$toast);
			}
		}
	},
	async mounted() {}
});
</script>

<style lang="scss" scoped>
.subtitle {
	text-transform: uppercase;
	font-weight: bold;
	text-align: center;
}

.wrapper {
	display: flex;
	flex-wrap: wrap;
	justify-content: center;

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
		background-image: url('../../assets/battle/forcebrut.webp');
		background-repeat: no-repeat;
		background-size: cover;
		background-position-x: center;
		background-position-y: -4px;
		position: relative;

		.delete {
			position: absolute;
			right: 3px;
			top: 3px;
			background: #90452c;
			padding: 4px;
			border-radius: 50%;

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
			padding: 2px 4px;

			.name {
				color: #874b2e;
				white-space: nowrap;
				overflow: hidden;
				text-overflow: ellipsis;
			}

			.level {
				color: #fce3bc;
			}
		}
	}
	.fighted {
		filter: grayscale(100%);
	}
	.featured {
		border-color: #ffd700;
		box-shadow: 0 0 6px #ffd700;

		.featured-badge {
			position: absolute;
			left: 4px;
			top: 2px;
			z-index: 1;
			color: #ffd700;
			text-shadow: 0 0 2px #4d2713;
		}
	}
}
</style>
