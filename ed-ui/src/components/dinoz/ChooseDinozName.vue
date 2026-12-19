<template>
	<TitleHeader :title="`${$t('pageTitle.dinozNaming')}`" :header="$t(`chooseDinoz.pageName`)"></TitleHeader>
	<DZDisclaimer help round content="chooseDinoz.information" />
	<div id="chooseDinozName">
		<div class="dinoz_display">
			<Suspense>
				<DinozWithoutFlash
					:key="dinozData.display"
					:display="dinozData.display"
					:life="1"
					flip
					:race="dinozData.race.raceId"
				></DinozWithoutFlash>
				<template #fallback> <Loading /> </template>
			</Suspense>
		</div>
		<div class="naming">
			<p class="name">{{ $t('chooseDinoz.nomDuDinoz') }}</p>
			<DZInput
				type="text"
				v-model="dinozName"
				:maxlength="DINOZ_NAME_MAX"
				:aria-label="$t('chooseDinoz.nomDuDinoz')"
				aria-describedby="dinoz-name-rule"
				@keydown.enter="nameDinoz()"
			/>
			<DZButton @click="nameDinoz()">{{ $t('button.name') }}</DZButton>
			<p id="dinoz-name-rule" class="rule">{{ $t('chooseDinoz.rule') }}</p>
		</div>
	</div>
</template>

<script lang="ts">
import { defineAsyncComponent, defineComponent, PropType } from 'vue';
import { errorHandler } from '../../utils/index.js';
import { DinozService } from '../../services/index.js';
import { useDinozStore } from '../../store/index.js';
import { DinozFiche } from '@drpg/core/models/dinoz/DinozFiche';
import TitleHeader from '../../components/utils/TitleHeader.vue';
import DZDisclaimer from '../common/DZDisclaimer.vue';
import DZButton from '../common/DZButton.vue';
import DZInput from '../../components/common/DZInput.vue';

/** Same limit as the server. */
const DINOZ_NAME_MAX = 16;

export default defineComponent({
	name: 'ChooseDinozName',
	components: {
		DZButton,
		DZDisclaimer,
		DZInput,
		TitleHeader,
		DinozWithoutFlash: defineAsyncComponent(() => import('../../components/dinoz/DinozWithoutFlash.vue'))
	},
	data() {
		return {
			DINOZ_NAME_MAX,
			dinozName: undefined as string | undefined,
			regexName: /^[a-zA-Z0-9éèêëÉÈÊËîïÎÏôÔûÛ\-']{3,16}$/
		};
	},
	props: {
		dinozData: { type: Object as PropType<DinozFiche>, required: true }
	},
	emits: ['setNameChoosen'],
	methods: {
		async nameDinoz(): Promise<void> {
			// Check if dinoz name matches regex
			if (this.dinozName) {
				try {
					await DinozService.setDinozName(this.dinozData.id, this.dinozName);
				} catch (err) {
					errorHandler.handle(err, this.$toast);
					return;
				}

				// Update dinozList in store
				const dinoz = useDinozStore().getDinoz(this.dinozData.id);

				if (!dinoz) {
					this.$toast.open({
						message: this.$t('toast.dinozNotFound'),
						type: 'error'
					});
					return;
				}

				dinoz.name = this.dinozName;

				useDinozStore().setDinoz(dinoz);

				// Set parent's data to display dinoz page
				this.$emit('setNameChoosen', this.dinozName);
			}
		}
	},
	mounted() {}
});
</script>

<style lang="scss" scoped>
.disclaimer {
	margin: 10px auto;
	justify-content: center;
}
#chooseDinozName {
	display: flex;
	flex-wrap: wrap;
	justify-content: center;
	align-items: center;
}
.naming {
	display: flex;
	align-items: center;
	max-width: 310px;
	flex-wrap: wrap;
	justify-content: center;
	gap: 10px;
}
.rule {
	width: 100%;
	color: #8e3e26;
	font-size: 9pt;
	text-align: center;
}
.name {
	width: 95px;
	text-align: center;
	font-variant: normal;
	font-weight: bold;
	font-size: 8pt;
	color: #ffee92;
	background-color: #e4aa69;
	border-radius: 10px;
	-webkit-border-radius: 10px;
	grid-column: 1;
	grid-row: 1;
}
input {
	width: 200px;
}
.button {
	grid-row: 2;
	grid-column: 1 / 2;
}
</style>
