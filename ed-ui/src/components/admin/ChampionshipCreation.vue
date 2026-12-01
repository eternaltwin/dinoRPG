<template>
	<DZTable v-if="current">
		<tr>
			<th class="dinoz-header">ID</th>
			<th class="items-header">Phase</th>
			<th class="items-header">Début des inscriptions</th>
			<th class="items-header">Fin des inscriptions</th>
			<th class="items-header">Clans inscrits</th>
			<th class="items-header">Fin</th>
		</tr>
		<tr>
			<td>{{ current.id }}</td>
			<td>{{ current.phase }}</td>
			<td>{{ new Date(current.registrationStart).toLocaleString($i18n.locale) }}</td>
			<td>{{ new Date(current.registrationEnd).toLocaleString($i18n.locale) }}</td>
			<td>{{ current.registrations.length }}</td>
			<td>{{ new Date(current.endDate).toLocaleString($i18n.locale) }}</td>
		</tr>
	</DZTable>
	<div v-if="current && current.phase === 'registration'" class="championship-actions">
		<button v-if="!registrationsOpen" type="button" :disabled="submitting" @click="openRegistrations">
			Ouvrir les inscriptions maintenant
		</button>
		<button v-else type="button" :disabled="submitting" @click="startMatches">
			Clore les inscriptions et démarrer les matchs
		</button>
	</div>
	<form v-if="current && isActive" @submit.prevent="saveEpicRewards">
		<fieldset>
			<legend>Récompenses épiques</legend>
			<p class="hint">
				Cumulables : le 1er reçoit les trois, les 2e à 5e « Top 5 » et « Participants », les autres clans « Participants
				». Versées à chaque membre à la fin du championnat, avec les objets.
			</p>
			<div v-for="tier in epicTiers" :key="tier.key">
				<span class="title">{{ tier.label }}</span>
				<select v-model="epicRewards[tier.key]">
					<option :value="null">Aucune</option>
					<option v-for="reward in rewardsList" :key="reward.id" :value="reward.id">
						{{ $t(`rewards.name.${reward.name}`) }}
					</option>
				</select>
			</div>
		</fieldset>
		<input type="submit" value="Enregistrer les récompenses épiques" :disabled="submitting" />
	</form>
	<form v-if="current && isActive" @submit.prevent="saveItemRewards">
		<fieldset>
			<legend>Objets par classement</legend>
			<p class="hint">
				Non cumulables : chaque clan reçoit uniquement les objets de la tranche de son rang final, versés à chacun de
				ses membres à la fin du championnat. Laisser le dernier rang vide pour couvrir tous les rangs suivants ; un rang
				hors de toute tranche ne reçoit rien.
			</p>
			<RankRewardTiersEditor v-model="itemRewards" />
		</fieldset>
		<input type="submit" value="Enregistrer les objets" :disabled="submitting" />
	</form>
	<form @submit.prevent="handleSubmit">
		<fieldset>
			<legend>Championnat des clans</legend>
			<div>
				<label>Date de début (un lundi)</label>
				<input type="date" v-model="form.start" required />
			</div>
		</fieldset>

		<fieldset>
			<legend>Places</legend>
			<div class="statuses">
				<label v-for="(value, key) in placesList" :key="key">
					<input type="checkbox" class="radio" :value="value.placeId" v-model="form.places" />
					{{ $t(`place.name.${value.name}`) }}
				</label>
			</div>
		</fieldset>

		<input type="submit" value="Lancer le championnat" :disabled="submitting" />
	</form>
</template>

<script lang="ts">
import { defineComponent } from 'vue';
import { AdminService, ClanChampionshipService } from '../../services';
import { errorHandler } from '../../utils';
import { placeList } from '@drpg/core/models/place/PlaceList';
import { ChampionshipForm, ClanChampionshipDTO } from '@drpg/core/models/clan/clanChampionship';
import DZTable from '../common/DZTable.vue';
import RankRewardTiersEditor from './RankRewardTiersEditor.vue';
import { RankRewardTier } from '@drpg/core/models/reward/rankRewards';
import { rewardList } from '@drpg/core/models/reward/RewardList';
import { RewardType } from '@drpg/core/models/reward/EpicReward';
import { ChampionshipEpicRewards, NO_CHAMPIONSHIP_EPIC_REWARDS } from '@drpg/core/models/clan/clanChampionshipRewards';

export default defineComponent({
	name: 'ChampionshipCreation',
	components: { DZTable, RankRewardTiersEditor },
	data() {
		return {
			placesList: Object.values(placeList).filter(r => r.warPlace),
			form: { start: '', places: [] } as ChampionshipForm,
			rewardsList: Object.values(rewardList).filter(r => r.type === RewardType.CDC),
			epicTiers: [
				{ key: 'winner', label: 'Vainqueur' },
				{ key: 'top5', label: 'Top 5' },
				{ key: 'participant', label: 'Participants' }
			] as { key: keyof ChampionshipEpicRewards; label: string }[],
			epicRewards: { ...NO_CHAMPIONSHIP_EPIC_REWARDS } as ChampionshipEpicRewards,
			itemRewards: [] as RankRewardTier[],
			current: null as ClanChampionshipDTO | null,
			submitting: false as boolean
		};
	},
	computed: {
		isActive(): boolean {
			return !!this.current && (this.current.phase === 'registration' || this.current.phase === 'running');
		},
		registrationsOpen(): boolean {
			return !!this.current && new Date(this.current.registrationStart).getTime() <= Date.now();
		}
	},
	methods: {
		async runAction(message: string, action: () => Promise<void>) {
			if (this.submitting) return;
			const confirmed: boolean = await this.$confirm({
				message,
				header: this.$t('popup.attention'),
				acceptLabel: this.$t('popup.accept'),
				rejectLabel: this.$t('popup.reject'),
				icon: 'pi pi-exclamation-triangle'
			});
			if (!confirmed) return;
			this.submitting = true;
			try {
				await action();
				await this.loadCurrent();
			} catch (e) {
				errorHandler.handle(e, this.$toast);
			} finally {
				this.submitting = false;
			}
		},
		async openRegistrations() {
			await this.runAction('Ouvrir dès maintenant les inscriptions du championnat ?', () =>
				AdminService.openChampionshipRegistrations()
			);
		},
		async startMatches() {
			await this.runAction(
				'Clore les inscriptions et démarrer la première journée immédiatement ? Cette action est définitive.',
				() => AdminService.startChampionshipMatches()
			);
		},
		async saveEpicRewards() {
			await this.runAction('Enregistrer les récompenses épiques du championnat en cours ?', async () => {
				await AdminService.updateChampionshipEpicRewards(this.epicRewards);
				this.$toast.success('Récompenses enregistrées');
			});
		},
		async saveItemRewards() {
			await this.runAction('Enregistrer les objets du championnat en cours ?', async () => {
				await AdminService.updateChampionshipItemRewards(this.itemRewards);
				this.$toast.success('Objets enregistrés');
			});
		},
		async loadCurrent() {
			try {
				this.current = await ClanChampionshipService.getCurrent();
				this.epicRewards = { ...(this.current?.epicRewards ?? NO_CHAMPIONSHIP_EPIC_REWARDS) };
				this.itemRewards = this.current?.itemRewards ?? [];
			} catch (e) {
				errorHandler.handle(e, this.$toast);
			}
		},
		async handleSubmit() {
			if (this.submitting) return;
			this.submitting = true;
			try {
				await AdminService.startClanChampionship({ start: this.form.start, places: this.form.places });
				await this.loadCurrent();
			} catch (e) {
				errorHandler.handle(e, this.$toast);
			} finally {
				this.submitting = false;
			}
		}
	},
	async mounted() {
		await this.loadCurrent();
	}
});
</script>

<style lang="scss" scoped>
.championship-actions {
	margin-top: 10px;
	button {
		background-color: #c64e36;
		color: #fffdba;
		border: none;
		padding: 10px 20px;
		cursor: pointer;
		border-radius: 5px;
	}
}
form {
	width: 100%;
	margin-top: 20px;
	margin-bottom: 10px;
	background-color: #ecbd84;
	border-spacing: 2px;
	padding: 5px;
	fieldset {
		border: 2px solid #bc683c;
		margin: 15px 0;
		padding: 20px;
		width: 90%;
	}
	legend {
		font-size: 13pt;
		text-shadow: 1px 1px 0px #356847;
		padding: 0 8px 8px;
		height: 41px;
		color: #fffdba;
		text-transform: uppercase;
		font-weight: bold;
		letter-spacing: 1.5pt;
		text-align: left;
		border: 1px solid #356847;
		background-color: #c64e36;
		background-image: url('../../assets/background/table_header.webp');
		background-position: left bottom;
		width: 60%;
	}
	div {
		align-items: flex-start;
		display: flex;
		flex-direction: column;
	}
	label {
		display: block;
		margin-bottom: 5px;
		color: #710;
		font-size: 9pt;
	}
	.hint {
		color: #710;
		font-size: 9pt;
		margin-bottom: 10px;
	}
	select,
	input[type='date'] {
		width: calc(100% - 20px);
		padding: 5px;
		margin: 5px 0 10px;
		border: 1px solid #c88f44;
		background-color: #f3ca92;
		color: #710;
	}
	input[type='submit'] {
		margin-top: 20px;
		background-color: #c64e36;
		color: #fffdba;
		border: none;
		padding: 10px 20px;
		cursor: pointer;
		border-radius: 5px;
	}
}
.radio {
	padding-right: 10px;
	margin-left: 3px;
	margin-top: 3px;
}
.title {
	text-transform: uppercase;
	font-weight: bold;
	margin-top: 5px;
}
.statuses {
	align-items: center;
	display: flex;
	flex-direction: row;
	flex-wrap: wrap;
	gap: 5px;
	margin-bottom: 5px;
}
</style>
