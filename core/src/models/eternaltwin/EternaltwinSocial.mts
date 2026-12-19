import type { MarktwinGrammar } from '../../utils/marktwin.mjs';

/** A game of the Eternaltwin top bar, in the language asked for. */
export interface EternaltwinGame {
	key: string;
	name: string;
	description: string | null;
	url: string;
	favicon: string;
}

/** A member of Eternaltwin. */
export interface EternaltwinUser {
	id: string;
	name: string;
	/** Whether they have a DinoRPG account, hence a profile in the game. */
	isPlayer: boolean;
}

/** What awaits the player on Eternaltwin; `null` when the game may not know it. */
export interface EternaltwinSummary {
	unreadThreads: number | null;
	friendRequests: number | null;
}

export type FriendAction = 'Request' | 'Cancel';

/** Relation with another member, as Eternaltwin tells it to an application. */
export type FriendStatus = 'None' | 'RequestSent' | 'RequestReceived' | 'Friend' | 'Blocked';

export interface EternaltwinThread {
	id: string;
	title: string;
	lastMessageAt: string;
	messageCount: number;
	unreadCount: number;
	isPinned: boolean;
	isArchived: boolean;
	/** The members of the thread, those removed from it left out. */
	participants: EternaltwinUser[];
}

export interface EternaltwinThreadListing {
	offset: number;
	limit: number;
	count: number;
	items: EternaltwinThread[];
}

export interface EternaltwinMessage {
	id: string;
	/** Position in the thread, from 1. */
	number: number;
	/** `null` for a deleted account. */
	author: EternaltwinUser | null;
	createdAt: string;
	/** Rendered Marktwin, `null` when a moderator hid the message. */
	html: string | null;
}

export interface EternaltwinThreadPage {
	thread: EternaltwinThread;
	pinned: EternaltwinMessage | null;
	/** From the oldest to the most recent. */
	messages: EternaltwinMessage[];
	canWrite: boolean;
	grammar: MarktwinGrammar;
}

export interface CreatedEternaltwinThread {
	thread: EternaltwinThread;
	/** Recipients left out: they blocked the player, or only accept their friends. */
	refused: EternaltwinUser[];
}

/** What Eternaltwin accepts in a private message (`docs/api/v1/messages` there). */
export const ETERNALTWIN_MESSAGE_LIMITS = {
	titleMin: 3,
	titleMax: 64,
	bodyMin: 2,
	bodyMax: 16384,
	/** Members of a thread, its founder included. */
	members: 100
} as const;

/**
 * Prefix of the refusals of the friends and messages sent to the interface, before an
 * {@link EternaltwinSocialError}.
 */
export const ETERNALTWIN_SOCIAL_ERROR_PREFIX = 'eternaltwinSocial:';

export const ETERNALTWIN_SOCIAL_ERRORS = [
	/** The game does not ask for the OAuth scope: `ETERNALTWIN_SCOPE`. */
	'disabled',
	/** Eternaltwin does not answer. */
	'unavailable',
	'forbidden',
	'notFound',
	'self',
	'friendRefused',
	'friendBlocked',
	'tooManyRequests',
	'messageRefused',
	'tooFast',
	'tooManyRecipients',
	'invalidTitle',
	'invalidBody',
	'muted',
	'removed'
] as const;

export type EternaltwinSocialError = (typeof ETERNALTWIN_SOCIAL_ERRORS)[number];
