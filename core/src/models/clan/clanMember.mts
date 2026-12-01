import { Clan, EventClanContribution, Player } from '@drpg/prisma';

export interface ClanMember {
	id: number;
	dateJoin: Date;
	nickname: string | null;
	rights: string[];
	donation: number;
	player: Pick<Player, 'id' | 'name' | 'lastLogin'> & { leaderOf: Pick<Clan, 'id'> | null } & {
		/** Points this member scored for this clan during the current event (at most one row). */
		eventClanContributions: Pick<EventClanContribution, 'points'>[];
	};
	clan: Pick<Clan, 'id'>;
}
