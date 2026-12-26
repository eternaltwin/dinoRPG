import type { WarEventState } from '../../returnTypes/ClanWar.mjs';
import { ClanLite } from '../clan/clan.mjs';

export interface StoreClan {
	clan?: ClanLite;
	myClan?: ClanLite;
	/** War event in progress, or the last one while its results are shown (`active` false) */
	clanEvent?: WarEventState;
}
