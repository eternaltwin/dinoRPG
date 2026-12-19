<template>
	<Transition>
		<div v-if="enabled" class="modal-background">
			<div class="modal-box">
				<button class="modal-close" @click="$emit('close')">X</button>
				<p v-html="formatContent($t(`missions.description.${missionName}`))" />
				<div class="option">
					<a v-if="mission?.status === 'ongoing'" class="button" @click="updateMission('stop')" v-press>
						{{ $t('missions.giveUp') }}
					</a>
					<a
						v-if="!dinoz?.missionId && mission?.status === 'available'"
						class="button"
						@click="updateMission('start')"
						v-press
					>
						{{ $t('missions.accept') }}
					</a>
					<p v-if="dinoz?.missionId && dinoz?.missionId !== mission?.missionId">
						{{ $t('missions.already') }}
					</p>
				</div>
			</div>
		</div>
	</Transition>
</template>

<script lang="ts">
import { defineComponent, PropType } from 'vue';
import { missionNameList } from '@drpg/core/models/npc/NpcList';
import { MissionList } from '@drpg/core/models/missions/missionList';
import { useDinozStore } from '../../store/index.js';
import { MissionService } from '../../services/index.js';
import { errorHandler } from '../../utils/index.js';
import { DinozFiche } from '@drpg/core/models/dinoz/DinozFiche';

export default defineComponent({
	name: 'MissionInformationModal',
	props: {
		mission: Object as PropType<MissionList>,
		enabled: Boolean,
		dinozId: { type: Number, required: true }
	},
	methods: {
		async updateMission(status: string) {
			const dinoz = useDinozStore().getDinoz(this.dinozId);
			try {
				if (!this.mission || !dinoz) {
					this.$toast.open({
						message: this.$t('toast.missingData'),
						type: 'error'
					});

					return;
				}
				await MissionService.updateMissions(this.dinozId, this.mission.missionId, status);
				if (status === 'start') {
					dinoz.missionId = this.mission.missionId;
					this.$router.push({ name: 'DinozPage', params: { id: this.dinozId } });
				} else {
					dinoz.missionId = undefined;
				}
				useDinozStore().setDinoz(dinoz);

				this.$emit('reload');
			} catch (err) {
				errorHandler.handle(err, this.$toast);
				return;
			}
		}
	},
	computed: {
		missionName(): string {
			return missionNameList[this.mission?.missionId ?? -1];
		},
		dinoz(): DinozFiche | undefined {
			return useDinozStore().getDinoz(this.dinozId);
		}
	}
});
</script>

<style lang="scss" scoped>
@use 'sass:color';

.modal-background {
	position: fixed;
	background: color.adjust(#09092d, $alpha: -0.4);
	top: 0;
	right: 0;
	bottom: 0;
	left: 0;
	z-index: 999;
	transition: all 0.3s;
	display: flex;
	justify-content: center;
	align-items: center;

	.modal-box {
		background-image: url('../../assets/background/mission.webp');
		background-repeat: no-repeat;
		width: 394px;
		height: 296px;
		position: absolute;
		background-color: #fff0d1;
		border-radius: 3px;
		border: 1px solid #efbf86;
		box-shadow:
			0 0 0 1px #aa885f,
			0 0 5px 1px #aa885f;
		animation: blowUpModal 0.5s cubic-bezier(0.165, 0.84, 0.44, 1) forwards;
		p {
			margin-bottom: 5px;
			line-height: 12pt;
			padding-left: 35px;
			padding-right: 40px;
			padding-top: 25px;
			color: #9d6523;
			text-align: justify;
			font-size: 10pt;
		}
		.option {
			margin-left: 35px;
			margin-right: 35px;
			padding-top: 10px;
			border-top: 1px solid #e6b778;
			font-weight: bold;
			p {
				margin-bottom: 0;
				padding-left: 0;
				padding-right: 0;
				padding-top: 0;
				color: #9d6523;
				text-align: justify;
				font-size: 10pt;
			}
		}
	}
}

.v-enter-active {
	transition:
		opacity 0.5s ease,
		bottom 0.5s ease;
	animation-delay: 0.35s;
}
.v-leave-active {
	transition:
		opacity 0.5s ease,
		bottom 0.5s ease;
}

.v-enter-from {
	bottom: 0;
	opacity: 0;
}
.v-leave-to {
	bottom: 0;
	opacity: 0;
}

.modal-close {
	min-width: 31px;
	cursor: pointer;
	position: absolute;
	text-align: center;
	right: 0;
	top: 0;
	padding: 5px;
	background-color: #fadcb0;
	color: color.adjust(brown, $alpha: -0.4);
	font-size: 0.85em;
	letter-spacing: 0.03em;
	text-decoration: none;
	font-variant: small-caps;
	transition: all 0.15s;

	&:hover,
	&:focus,
	&:active {
		color: black;
	}
}

@keyframes blowUpModal {
	0% {
		transform: scale(0);
	}
	100% {
		transform: scale(1);
	}
}
</style>
