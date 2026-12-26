import { Reward } from '../reward/RewardList.mjs';
import { PlaceEnum } from '../enums/PlaceEnum.mjs';
import { ClanEventType } from '@drpg/prisma/enums';
import type { ClanWarSettings } from './clanWarSettings.mjs';
import type { ChampionshipEpicRewards } from './clanChampionshipRewards.mjs';

export type ClanWarEventConfig = {
	eventType: ClanEventType.war | ClanEventType.mana_war;
	rewards: ClanEventReward;
	fight: ClanEventFight;
	warPlaces: PlaceEnum[];
	/** Rules tuned for this event. Read them with getClanWarSettings, which adds the defaults. */
	settings?: Partial<ClanWarSettings>;
};

export type ChampionshipPhase = 'registration' | 'running' | 'cancelled' | 'finished';

export type ClanChampionshipEventConfig = {
	eventType: ClanEventType.championship;
	places: PlaceEnum[];
	registrationEnd: string; // ISO UTC
	phase: ChampionshipPhase;
	/** Number of Swiss rounds. Absent on a championship drawn as a full round robin (every match created upfront). */
	rounds?: number;
	/** ISO UTC start of round 0: anchor of the slots of the rounds drawn later. */
	firstRoundStart?: string;
	/** Epic rewards set by an admin, paid with the item rewards when the championship finishes. */
	epicRewards?: ChampionshipEpicRewards;
};

export type ClanEventConfig = ClanWarEventConfig | ClanChampionshipEventConfig;

export interface ClanEventReward {
	/** Rank 1 */
	winner: Reward | null;
	/** Ranks 2 and 3 */
	podium: Reward | null;
	/** Every other ranked clan */
	participant: Reward | null;
}

export interface ClanEventFight {
	defenderActiveMax: number;
}

export interface EventForm {
	start: string;
	duration: number;
	places: number[];
	winner: Reward | null;
	podium: Reward | null;
	participant: Reward | null;
	settings?: Partial<ClanWarSettings>;
}

export interface OngoingEvent {
	id: string;
	eventType: ClanEventType;
	endDate: Date | null;
	config: ClanEventConfig;
}
