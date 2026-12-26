import type { ClanWarSettings } from '../models/clan/clanWarSettings.mjs';
import type { Reward } from '../models/reward/RewardList.mjs';

/** GET /clan/war/ : the war event in progress, else the last closed one while its results are shown (7 days). */
export type WarEventState = {
	id: string;
	startDate: Date;
	endDate: Date;
	/** False once the event is over: only its results can be read */
	active: boolean;
	settings: ClanWarSettings;
	/** From this date the members of the participating clans cannot change */
	rosterLockAt: Date;
	/** After this date no war can be declared */
	lastDeclarationAt: Date;
};

export type WarSide = { id: number; name: string };

export type WarEndReason = 'castleDestroyed' | 'expiration' | 'forfeit' | 'stolen' | 'eventClosed';

export type WarAssault = {
	id: number;
	playerId: string | null;
	playerName: string;
	victory: boolean;
	damage: number;
	castleLifeAfter: number;
	/** Null when the fight was purged */
	archiveId: string | null;
	createdAt: Date;
};

/** Scouting of the attacking clan. Never sent to anyone else. */
export type WarScouting = {
	/** Places that may still hold the castle */
	candidates: number[];
	/** Places ruled out by the scouts */
	eliminated: number[];
	cost: number;
	canScout: boolean;
};

/** GET /clan/war/details/:warId : readable by any player, except `scouting`. */
export type WarDetails = {
	id: string;
	eventId: string;
	attacker: WarSide;
	defender: WarSide;
	/** Null when the clan has no castle any more, or once the war is over. Never gives the place. */
	attackerCastle: { currentLife: number; maxLife: number } | null;
	defenderCastle: { currentLife: number; maxLife: number } | null;
	startedAt: Date;
	assaultsStartAt: Date;
	endsAt: Date;
	winnerClanId: number | null;
	endReason: WarEndReason | null;
	/** Reputation points won by each side */
	attackerPoints: number;
	defenderPoints: number;
	/** Oldest first */
	assaults: WarAssault[];
	totalDamage: number;
	scouting?: WarScouting;
};

/** Why a clan cannot declare war on another, in the order they are checked. */
export type DeclareWarBlocker =
	| 'noEvent'
	| 'noClan'
	| 'sameClan'
	| 'noRight'
	| 'tooLate'
	| 'noCastle'
	| 'alreadyAtWar'
	| 'noCastleOpponent'
	| 'truce'
	| 'defenderAlreadyUnderAttack'
	| 'notEnoughIngredients';

/** GET /clan/war/preview/:clanId : what a declaration of my clan on this one would cost and bring. */
export type DeclareWarPreview = {
	blocker: DeclareWarBlocker | null;
	/** Treasure value */
	cost: number;
	ingredients: { ingredientId: number; quantity: number }[];
	/** Change of the reputation of my clan if it destroys the castle alone */
	reputationIfWon: number;
	/** Change of the reputation of my clan if it fails (negative) */
	reputationIfLost: number;
	/** 1, 0.5 or 0.25: reduction for the wars already won against this clan during the last 7 days */
	repeatFactor: number;
	truceUntil: Date | null;
};

export type WarHallClan = { clanId: number; clanName: string; rank: number; reputation: number };

/** Hall of fame of one war event. Names are snapshots: they survive the deletion of a clan. */
export type WarHallOfFame = {
	ranking: WarHallClan[];
	/** Longest time a war was held by a castle that was not destroyed */
	longestSiege: { clanName: string; opponentName: string; warId: string; assaults: number } | null;
	biggestAssault: { playerName: string; clanName: string; warId: string; damage: number } | null;
	bestAttacker: { playerName: string; clanName: string; damage: number } | null;
	bestDefender: { playerName: string; repelled: number } | null;
	wars: number;
	assaults: number;
};

/** GET /clan/war/hall : war events that are over, latest first. */
export type WarHallEvent = {
	id: string;
	startDate: Date;
	endDate: Date;
	rewards: { winner: Reward | null; podium: Reward | null; participant: Reward | null };
	results: WarHallOfFame;
};

/** GET /clan/war/titles/:clanId : podiums of a clan in the past war events (badges of its page). */
export type ClanWarTitle = { eventId: string; endDate: Date; rank: number };
