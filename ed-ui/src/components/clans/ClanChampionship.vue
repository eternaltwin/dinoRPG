<template>
	<div class="clan_wrapper" v-if="championship">
		<DZDisclaimer round :content="$t(`clanChampionship.phase.${championship.phase}`)" />
		<p v-if="championship.phase === 'registration' && !registrationStarted">
			{{ $t('clanChampionship.registrationStart', { date: formatDate(championship.registrationStart) }) }}
		</p>
		<p v-else-if="championship.phase === 'registration'">
			{{ $t('clanChampionship.registrationEnd', { date: formatDate(championship.registrationEnd) }) }}
		</p>
		<p v-if="championship.phase === 'running' || championship.phase === 'finished'">
			{{ $t('clanChampionship.endDate', { date: formatDate(championship.endDate) }) }}
		</p>

		<DZButton v-if="canViewBoard && nextMatch?.status !== 'live'" :to="{ name: 'ClanChampionshipMatch' }">{{
			$t('clanChampionship.viewBoard')
		}}</DZButton>

		<template v-if="nextMatchVisible">
			<h3>{{ $t('clanChampionship.nextMatch') }}</h3>
			<ChampionshipNextMatch v-if="nextMatch" :match="nextMatch" :clanId="viewedClanId" />
			<p v-else>{{ $t('clanChampionship.noNextMatch') }}</p>
		</template>

		<div v-if="canRegister">
			<DZButton v-if="championship.myClanRegistered" :off="loading" @click="unregister">{{
				$t('clanChampionship.unregister')
			}}</DZButton>
			<DZButton v-else :off="loading" @click="register">{{ $t('clanChampionship.register') }}</DZButton>
		</div>

		<template v-if="rounds.length > 0">
			<h3>{{ $t('clanChampionship.calendar') }}</h3>
			<DZTable v-for="round in rounds" :key="round.round">
				<tr
					class="round-header"
					data-testid="championship-round-header"
					@click="toggleRound(round.round)"
					v-press.plain
				>
					<th class="dinoz-header" colspan="4">
						<span class="round-toggle">{{ isCollapsed(round.round) ? '▸' : '▾' }}</span>
						{{
							championship.totalRounds
								? $t('clanChampionship.roundOf', {
										round: round.round + 1,
										total: championship.totalRounds,
										endDate: formatDate(round.matches[0].endsAt)
									})
								: $t('clanChampionship.round', { round: round.round + 1 })
						}}
					</th>
				</tr>
				<template v-if="!isCollapsed(round.round)">
					<tr v-for="m in round.matches" :key="m.id" :class="{ mine: isMine(m) }">
						<td>
							<RouterLink v-if="m.homeClan.id !== null" :to="{ name: 'Clan', params: { id: m.homeClan.id } }">{{
								m.homeClan.name
							}}</RouterLink>
							<span v-else>{{ m.homeClan.name }}</span>
							{{ $t('clanChampionship.versus') }}
							<RouterLink v-if="m.awayClan.id !== null" :to="{ name: 'Clan', params: { id: m.awayClan.id } }">{{
								m.awayClan.name
							}}</RouterLink>
							<span v-else>{{ m.awayClan.name }}</span>
							<div v-if="isMine(m) && m.placeId !== null" class="place">{{ placeName(m.placeId) }}</div>
						</td>
						<td>
							<span>{{ $t(`clanChampionship.status.${m.status}`) }}</span>
							<span v-if="m.status !== 'scheduled'"> · {{ m.homeScore }} – {{ m.awayScore }}</span>
							<div v-if="canReplay(m)">
								<RouterLink
									:to="{ name: 'ClanChampionshipReplay', params: { id: viewedClanId, matchId: m.id } }"
									data-testid="match-replay-link"
									>{{ $t('clanChampionship.replayMatch') }}</RouterLink
								>
							</div>
							<div v-else-if="canWatchLive(m)">
								<RouterLink
									:to="{ name: 'ClanChampionshipReplay', params: { id: viewedClanId, matchId: m.id } }"
									data-testid="match-live-link"
									>{{ $t('clanChampionship.watchLive') }}</RouterLink
								>
							</div>
						</td>
					</tr>
					<tr v-for="b in byesOf(round.round)" :key="`bye-${b.clanName}`" :class="{ mine: b.clanId === viewedClanId }">
						<td colspan="4" data-testid="championship-bye">{{ $t('clanChampionship.bye', { clan: b.clanName }) }}</td>
					</tr>
				</template>
			</DZTable>
			<p v-if="nextRoundPending">{{ $t('clanChampionship.nextRoundPending') }}</p>
		</template>
	</div>
</template>

<script lang="ts">
import { defineComponent } from 'vue';
import DZButton from '../common/DZButton.vue';
import DZDisclaimer from '../common/DZDisclaimer.vue';
import DZTable from '../common/DZTable.vue';
import ChampionshipNextMatch from './championship/ChampionshipNextMatch.vue';
import { ClanChampionshipService } from '../../services';
import { clanSocket } from '../../services/clanSocket';
import { errorHandler } from '../../utils';
import { playerStore } from '../../store';
import { ClanChampionshipDTO, ClanChampionshipMatchDTO } from '@drpg/core/models/clan/clanChampionship';
import { placeList } from '@drpg/core/models/place/PlaceList';

export default defineComponent({
	name: 'ClanChampionship',
	components: { ChampionshipNextMatch, DZButton, DZDisclaimer, DZTable },
	data() {
		return {
			playerStore: playerStore(),
			championship: null as ClanChampionshipDTO | null,
			loading: false as boolean,
			// Rounds the player folded or unfolded by hand, which override the default (finished rounds folded)
			roundToggles: {} as Record<number, boolean>,
			stopListening: undefined as (() => void) | undefined,
			stopWaitingForReady: undefined as (() => void) | undefined
		};
	},
	computed: {
		viewedClanId(): number {
			return +this.$route.params.id;
		},
		registrationStarted(): boolean {
			return !!this.championship && new Date() >= new Date(this.championship.registrationStart);
		},
		canRegister(): boolean {
			return (
				!!this.championship &&
				this.championship.canManageRegistration &&
				this.championship.phase === 'registration' &&
				this.registrationStarted &&
				this.playerStore.clanId === this.viewedClanId
			);
		},
		canViewBoard(): boolean {
			return (
				!!this.championship &&
				(this.championship.phase === 'running' || this.championship.phase === 'finished') &&
				this.playerStore.clanId === this.viewedClanId
			);
		},
		nextMatchVisible(): boolean {
			return (
				!!this.championship && this.championship.phase === 'running' && this.playerStore.clanId === this.viewedClanId
			);
		},
		nextMatch(): ClanChampionshipMatchDTO | null {
			return (
				(this.championship?.matches ?? [])
					.filter(m => this.isMine(m) && m.status !== 'finished')
					.sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime())[0] ?? null
			);
		},
		rounds(): { round: number; matches: ClanChampionshipMatchDTO[] }[] {
			const byRound = new Map<number, ClanChampionshipMatchDTO[]>();
			for (const m of this.championship?.matches ?? []) {
				byRound.set(m.round, [...(byRound.get(m.round) ?? []), m]);
			}
			return [...byRound.entries()].sort((a, b) => a[0] - b[0]).map(([round, matches]) => ({ round, matches }));
		},
		/** Swiss rounds are drawn one at a time: announce the next one until the last is drawn. */
		nextRoundPending(): boolean {
			const c = this.championship;
			return !!c && c.phase === 'running' && c.totalRounds !== null && this.rounds.length < c.totalRounds;
		}
	},
	methods: {
		isCollapsed(round: number): boolean {
			return this.roundToggles[round] ?? this.isRoundFinished(round);
		},
		isRoundFinished(round: number): boolean {
			const matches = this.rounds.find(r => r.round === round)?.matches ?? [];
			return matches.length > 0 && matches.every(m => m.status === 'finished');
		},
		toggleRound(round: number) {
			this.roundToggles = { ...this.roundToggles, [round]: !this.isCollapsed(round) };
		},
		byesOf(round: number): ClanChampionshipDTO['byes'] {
			return (this.championship?.byes ?? []).filter(b => b.round === round);
		},
		/** The replay of a finished match, omniscient, is open to every player. */
		canReplay(m: ClanChampionshipMatchDTO): boolean {
			return m.status === 'finished';
		},
		/** A live match is watched from its board by its clans, and from the replay (no life nor AP) by the others. */
		canWatchLive(m: ClanChampionshipMatchDTO): boolean {
			const clanId = this.playerStore.clanId;
			return m.status === 'live' && (clanId === undefined || (m.homeClan.id !== clanId && m.awayClan.id !== clanId));
		},
		formatDate(d: Date | string): string {
			return new Date(d).toLocaleString(this.$i18n.locale, { dateStyle: 'short', timeStyle: 'short' });
		},
		placeName(placeId: number): string {
			const place = Object.values(placeList).find(p => p.placeId === placeId);
			return place ? this.$t(`place.name.${place.name}`) : '?';
		},
		isMine(m: ClanChampionshipMatchDTO): boolean {
			return m.homeClan.id === this.viewedClanId || m.awayClan.id === this.viewedClanId;
		},
		async load() {
			try {
				this.championship = await ClanChampionshipService.getCurrent();
			} catch (e) {
				errorHandler.handle(e, this.$toast);
			}
		},
		async register() {
			await this.change(() => ClanChampionshipService.register());
		},
		async unregister() {
			await this.change(() => ClanChampionshipService.unregister());
		},
		async change(action: () => Promise<void>) {
			this.loading = true;
			try {
				await action();
			} catch (e) {
				errorHandler.handle(e, this.$toast);
			} finally {
				await this.load();
				this.loading = false;
			}
		}
	},
	async mounted() {
		this.stopListening = clanSocket.onMessage(message => {
			if (message.type === 'championshipChanged') void this.load();
		});
		// Pushes may have been missed while the connection was down
		this.stopWaitingForReady = clanSocket.onReady(() => void this.load());
		await this.load();
	},
	beforeUnmount() {
		this.stopListening?.();
		this.stopWaitingForReady?.();
	}
});
</script>

<style lang="scss" scoped>
.clan_wrapper {
	width: 95%;
	margin: 0 auto;
	display: flex;
	flex-direction: column;
	gap: 8px;
	padding-bottom: 5px;
}
h3 {
	color: #874a16;
	text-transform: uppercase;
	font-size: 0.9em;
	letter-spacing: 1px;
}
.registrations {
	columns: 2;
	li.mine a {
		font-weight: bold;
	}
}
.place {
	font-weight: normal;
	font-size: 0.85em;
}
tr.round-header {
	cursor: pointer;
	user-select: none;
}
.round-toggle {
	display: inline-block;
	width: 1em;
}
tr.mine td {
	background-color: #f3ca92;
	font-weight: bold;
}
</style>
