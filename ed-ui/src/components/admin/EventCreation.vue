<template>
	<DZTable>
		<tr>
			<th class="dinoz-header">ID</th>
			<th class="items-header">type</th>
			<th class="items-header">endDate</th>
			<th class="items-header">Config</th>
		</tr>
		<tr v-for="event in ongoing" :key="event.id">
			<td>{{ event.id }}</td>
			<td>{{ event.eventType }}</td>
			<td>{{ event.endDate }}</td>
			<td>{{ describeConfig(event.config) }}</td>
		</tr>
	</DZTable>
	<form @submit.prevent="handleSubmit">
		<fieldset>
			<legend>Details</legend>
			<div>
				<label>Date de début</label>
				<input type="date" v-model="form.start" required />
			</div>
			<div>
				<label>Durée (semaines)</label>
				<input type="number" v-model.number="form.duration" min="1" max="52" required />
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

		<fieldset>
			<legend>Récompenses</legend>
			<p class="hint">
				Non cumulables : chaque clan classé reçoit la récompense de son rang, versée à ses membres à la clôture de la
				guerre.
			</p>
			<div v-for="tier in rewardTiers" :key="tier.key">
				<span class="title">{{ tier.label }}</span>
				<select v-model="form[tier.key]">
					<option :value="null">Aucune</option>
					<option v-for="reward in rewardsList" :key="reward.id" :value="reward.id">
						{{ $t(`rewards.name.${reward.name}`) }}
					</option>
				</select>
			</div>
		</fieldset>

		<details>
			<summary>Règles de la guerre{{ changedCount > 0 ? ` (${changedCount} modifiée(s))` : '' }}</summary>
			<p class="hint">Seules les valeurs différentes du défaut sont enregistrées avec l'événement.</p>
			<div v-for="field in settingFields" :key="field.key">
				<label :for="`setting-${field.key}`">{{ field.label }}</label>
				<input
					:id="`setting-${field.key}`"
					type="number"
					step="1"
					v-model.number="settings[field.key]"
					:min="bounds[field.key].min"
					:max="bounds[field.key].max"
				/>
				<span class="hint">
					Défaut : {{ defaults[field.key] }} (de {{ bounds[field.key].min }} à {{ bounds[field.key].max }})
				</span>
			</div>
		</details>

		<input type="submit" value="Créer l'événement" :disabled="submitting" />
	</form>
</template>

<script lang="ts">
import { defineComponent } from 'vue';
import { AdminService } from '../../services';
import { errorHandler } from '../../utils';
import { rewardList } from '@drpg/core/models/reward/RewardList';
import { RewardType } from '@drpg/core/models/reward/EpicReward';
import { placeList } from '@drpg/core/models/place/PlaceList';
import { ClanEventConfig, EventForm, OngoingEvent } from '@drpg/core/models/clan/clanEventConfig';
import {
	CLAN_WAR_SETTINGS_BOUNDS,
	ClanWarSettings,
	DEFAULT_CLAN_WAR_SETTINGS
} from '@drpg/core/models/clan/clanWarSettings';
import { ClanEventType } from '@drpg/prisma/enums';
import DZTable from '../common/DZTable.vue';

export default defineComponent({
	name: 'EventCreation',
	components: { DZTable },
	data() {
		return {
			rewardsList: Object.values(rewardList).filter(r => r.type === RewardType.WAR),
			placesList: Object.values(placeList).filter(r => r.warPlace),
			form: {
				start: '',
				duration: 1,
				places: [],
				winner: null,
				podium: null,
				participant: null
			} as EventForm,
			rewardTiers: [
				{ key: 'winner', label: 'Vainqueur (rang 1)' },
				{ key: 'podium', label: 'Podium (rangs 2 et 3)' },
				{ key: 'participant', label: 'Participants (autres clans classés)' }
			] as { key: 'winner' | 'podium' | 'participant'; label: string }[],
			settingFields: [
				{ key: 'preparationHours', label: 'Préparation avant les assauts (heures)' },
				{ key: 'warHours', label: "Durée des assauts d'une guerre (heures)" },
				{ key: 'castleLife', label: "Vie d'un château neuf" },
				{ key: 'castleBuildCost', label: 'Prix du premier château (or)' },
				{ key: 'castleRebuildLife', label: "Vie d'un château reconstruit (au plus celle d'un château neuf)" },
				{ key: 'castleRebuildCost', label: "Prix d'une reconstruction (or)" },
				{ key: 'truceHours', label: 'Trêve après une reconstruction (heures)' },
				{ key: 'maxAssaultDamage', label: "Dégâts maximum d'un assaut" },
				{ key: 'prospectorReward', label: "Points d'une visite du Prospecteur" },
				{ key: 'prospectorActivityHours', label: 'Dernière guerre exigée par le Prospecteur (heures)' },
				{ key: 'scoutCost', label: "Prix d'un envoi d'éclaireurs (or)" },
				{ key: 'newMemberHours', label: 'Attente des nouveaux membres avant un assaut (heures)' },
				{ key: 'rosterLockDays', label: "Gel des membres avant la fin de l'événement (jours, 0 : aucun)" }
			] as { key: keyof ClanWarSettings; label: string }[],
			settings: { ...DEFAULT_CLAN_WAR_SETTINGS } as ClanWarSettings,
			defaults: DEFAULT_CLAN_WAR_SETTINGS,
			bounds: CLAN_WAR_SETTINGS_BOUNDS,
			submitting: false as boolean,
			ongoing: [] as OngoingEvent[]
		};
	},
	computed: {
		/** Only the settings changed from the default. An emptied field keeps the default. */
		changedSettings(): Partial<ClanWarSettings> {
			return Object.fromEntries(
				Object.entries(this.settings).filter(
					([key, value]) => typeof value === 'number' && value !== this.defaults[key as keyof ClanWarSettings]
				)
			);
		},
		changedCount(): number {
			return Object.keys(this.changedSettings).length;
		}
	},
	methods: {
		describeConfig(config: ClanEventConfig): string {
			if (config.eventType === ClanEventType.championship) {
				return `${config.eventType} - ${config.phase} (inscriptions jusqu'au ${config.registrationEnd})`;
			}
			return JSON.stringify(config);
		},
		async handleSubmit() {
			if (this.submitting) return;
			this.submitting = true;
			try {
				await AdminService.startClanWarEvent({
					start: this.form.start,
					duration: this.form.duration,
					places: this.form.places,
					winner: this.form.winner,
					podium: this.form.podium,
					participant: this.form.participant,
					settings: this.changedSettings
				});
				this.ongoing = await AdminService.getOngoingEvent();
			} catch (e) {
				errorHandler.handle(e, this.$toast);
			} finally {
				this.submitting = false;
			}
		}
	},
	async mounted() {
		try {
			this.ongoing = await AdminService.getOngoingEvent();
		} catch (e) {
			errorHandler.handle(e, this.$toast);
		}
	}
});
</script>

<style lang="scss" scoped>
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
		padding-left: 8px;
		padding-right: 8px;
		padding-bottom: 8px;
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
	input[type='text'],
	input[type='number'],
	input[type='date'],
	select {
		width: calc(100% - 20px);
		padding: 5px;
		margin-top: 5px;
		margin-bottom: 10px;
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
.hint {
	font-size: 9pt;
	color: #710;
}
details {
	width: 90%;
	margin: 15px 0;

	summary {
		cursor: pointer;
		color: #710;
		font-weight: bold;
	}
}
.radio {
	padding-right: 10px;
	margin-left: 3px;
	margin-top: 3px;
}
.canChangeName,
.unavailableReason,
.statuses,
.skills {
	align-items: center;
	display: flex;
	flex-direction: row;
	flex-wrap: wrap;
	gap: 5px;
	margin-bottom: 5px;
}
.unlockable_skills {
	align-items: center;
	display: flex;
	flex-direction: row;
	flex-wrap: wrap;
	gap: 5px;
	margin-bottom: 5px;
}
.title {
	text-transform: uppercase;
	font-weight: bold;
	margin-top: 5px;
}
</style>
