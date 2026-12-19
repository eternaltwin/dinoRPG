<template>
	<TitleHeader :title="$t('pageTitle.challengeFriend')" />
	<DZDisclaimer v-if="loaded && history.length === 0" round content="dojo.history.empty" />
	<DZTable v-if="history.length > 0">
		<tr>
			<th class="dinoz-header">{{ $t('dojo.history.tournamentType') }}</th>
			<th class="items-header">{{ $t('dojo.history.startDate') }}</th>
			<th class="items-header">{{ $t('dojo.history.link') }}</th>
		</tr>
		<tr v-for="tournament in history" :key="tournament.id">
			<td>{{ formatLabel(tournament.formatName) }}</td>
			<td>{{ new Date(tournament.date).toLocaleDateString() }}</td>
			<td class="icons">
				<RouterLink :to="`/dojo/tournament/${tournament.id}/0`">
					<img
						:src="getImgURL('icons', 'small_follow')"
						v-tippy="{
							content: formatContent($t('dojo.history.seeFight')),
							theme: 'small'
						}"
					/>
				</RouterLink>
			</td>
		</tr>
	</DZTable>
	<div v-if="totalPages > 1" class="pagination-controls">
		<button @click="previousPage" :disabled="currentPage === 1" :aria-label="$t('button.previousPage')">
			<img alt="" class="left" :src="getImgURL('button', 'button-back-arrow')" />
		</button>
		<span>{{ currentPage }} / {{ totalPages }}</span>
		<button @click="nextPage" :disabled="currentPage === totalPages" :aria-label="$t('button.nextPage')">
			<img alt="" class="right" :src="getImgURL('button', 'button-back-arrow')" />
		</button>
	</div>
</template>

<script lang="ts">
import { defineComponent } from 'vue';
import TitleHeader from '../utils/TitleHeader.vue';
import { errorHandler } from '../../utils/index.js';
import DZDisclaimer from '../common/DZDisclaimer.vue';
import DZTable from '../common/DZTable.vue';
import { DojoService } from '../../services/DojoService.js';
import { TournamentHistory } from '@drpg/core/models/dojo/tournament';

export default defineComponent({
	name: 'TournamentHistory',
	components: {
		TitleHeader,
		DZDisclaimer,
		DZTable
	},
	data() {
		return {
			currentPage: 1,
			history: [] as TournamentHistory[],
			totalPages: 0,
			loaded: false
		};
	},
	methods: {
		/** Sub archetype name, else the name of a format created before the archetypes, else the raw key */
		formatLabel(formatName: string): string {
			const has = (key: string) => this.$te(key) || this.$te(key, 'fr');
			const sub = `tournament.archetype.sub.${formatName}.name`;
			const legacy = `dojo.tournamentFormats.${formatName}`;
			if (has(sub)) return this.$t(sub);
			return has(legacy) ? this.$t(legacy) : formatName;
		},
		async getHistory() {
			try {
				const archive = await DojoService.getTournamentHistory(this.currentPage);
				this.history = archive.history;
				this.totalPages = Math.ceil(archive.count / 10);
				this.loaded = true;
			} catch (e) {
				errorHandler.handle(e, this.$toast);
			}
		},
		async previousPage() {
			if (this.currentPage > 1) {
				try {
					this.currentPage--;
					await this.getHistory();
				} catch (error) {
					errorHandler.handle(error, this.$toast);
					return;
				}
			}
		},
		async nextPage() {
			if (this.currentPage < this.totalPages) {
				try {
					this.currentPage++;
					await this.getHistory();
				} catch (error) {
					errorHandler.handle(error, this.$toast);
					return;
				}
			}
		}
	},
	async mounted() {
		await this.getHistory();
	}
});
</script>

<style lang="scss" scoped>
li {
	list-style-type: none;
}
.icons {
	display: flex;
	justify-content: space-around;
	align-items: center;
	height: 100%;
	padding: 5px;
}
.pagination-controls {
	margin-top: 10px;
	display: flex;
	justify-content: center;
	align-items: center;
	button {
		background-color: transparent;
		margin: 0 10px;
		padding: 5px 10px;
		border: none;
		cursor: pointer;
		&:disabled {
			cursor: not-allowed;
		}
		.left,
		.right {
			height: auto;
			width: 10px;
		}
		.right {
			transform: rotate(180deg);
		}
	}
}
</style>
