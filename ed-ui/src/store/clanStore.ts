import { defineStore } from 'pinia';
import { StoreClan } from '@drpg/core/models/store/StoreClan';
import { ClanService } from '../services';
import { LocalesEnum } from '../i18n';
import { playerStore } from './playerStore';
import { Player } from '@drpg/prisma';
import { isRosterLocked, isWarActive, normalizeWarEvent, type RawWarEvent } from '../utils/clanWar';

export const clanStore = defineStore('clanStore', {
	state: (): StoreClan => ({
		clan: undefined,
		myClan: undefined,
		clanEvent: undefined
	}),
	getters: {
		getClan: (state: StoreClan) => state.clan,
		getMyclan: (state: StoreClan) => state.myClan,
		getClanId: (state: StoreClan) => state.clan?.id ?? 0,
		/** War event in progress or whose results are still shown. The persisted state may lack the latest fields. */
		getWarEvent: (state: StoreClan) => normalizeWarEvent(state.clanEvent)
	},
	actions: {
		async loadClan(clanId: number) {
			this.clan = undefined;
			this.clan = await ClanService.getClan(clanId);
			if (this.clan.id === playerStore().clanId) {
				this.myClan = this.clan;
			}
		},
		async updateLang(clanId: number, languages: LocalesEnum[]) {
			if (this.clan) {
				this.clan.langs.splice(0);
				this.clan.langs.push(...(await ClanService.updateClanLangs(clanId, languages)));
			}
		},
		async updateLeader(newLeaderMemberId: number, player: Pick<Player, 'id' | 'name'>) {
			await ClanService.transferLeadership(newLeaderMemberId);
			if (this.clan) {
				this.clan.leader = player;
			}
		},
		updateBanner(bannerUrl: string): void {
			if (!this.clan) return;
			this.clan.bannerUrl = bannerUrl;
		},
		setClanEvent(clanEvent: RawWarEvent | null | undefined | ''): void {
			this.clanEvent = normalizeWarEvent(clanEvent);
		},
		/** The event may have started or ended since the session was opened. */
		async loadClanEvent(): Promise<void> {
			this.setClanEvent(await ClanService.getWarEvent());
		},
		// Both depend on the clock: a getter would keep its first answer
		isWarActive(): boolean {
			return isWarActive(this.getWarEvent);
		},
		/** Whether the members of the clan shown can no longer change until the end of the war event. */
		isRosterLocked(): boolean {
			return isRosterLocked(this.getWarEvent, this.clan);
		}
	},
	persist: {
		storage: window.sessionStorage
	}
});
