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
