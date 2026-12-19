import { OauthService } from '../services/OauthService.js';

/**
 * Sends the player through the Eternaltwin authorization again when their session or their token
 * stopped working (Eternaltwin answered 401: token expired after 90 days, revoked, or the session of
 * the game is over).
 *
 * A player still signed in to Eternaltwin who already consented is sent straight back to the
 * callback, without a click: the session comes back on its own. The page they were on waits in
 * `sessionStorage` (this tab only) and the callback returns to it.
 */

/** Page to come back to after the callback. */
const RETURN_STORAGE_KEY = 'drpg-oauth-return';
/** Time of the last automatic authorization in this tab. */
const LAST_AUTO_STORAGE_KEY = 'drpg-oauth-auto';
/**
 * At most one automatic authorization per tab in this delay. Past one, something is wrong (a refused
 * code, a ban, a session refused at once): the player is left on the login page instead of looping.
 */
export const AUTO_REAUTHORIZE_DELAY_MS = 2 * 60_000;

/** A path of this site, to come back to. Anything else (`//host`, the login page itself) is dropped. */
function isReturnPath(path: string | null): path is string {
	return (
		typeof path === 'string' &&
		path.startsWith('/') &&
		!path.startsWith('//') &&
		!path.startsWith('/\\') &&
		!path.startsWith('/authentication')
	);
}

/** The authorization being started: requests refused together share it instead of starting one each. */
let pending: Promise<boolean> | null = null;

/**
 * Starts the authorization again, unless one was started automatically a moment ago in this tab.
 *
 * @param returnTo Path to come back to after the callback, by default the current page
 * @param manual The player asked for it: the delay between two automatic ones does not matter
 * @returns `false` if nothing was started: the caller falls back to the login page
 */
export function reauthorize(
	returnTo: string = window.location.pathname + window.location.search + window.location.hash,
	manual = false
): Promise<boolean> {
	pending ??= start(returnTo, manual).then(started => {
		// Once started, the page is being left: late callers must not start or cancel anything.
		if (!started) pending = null;
		return started;
	});
	return pending;
}

async function start(returnTo: string, manual: boolean): Promise<boolean> {
	const last = Number(sessionStorage.getItem(LAST_AUTO_STORAGE_KEY));
	if (!manual && Number.isFinite(last) && Date.now() - last < AUTO_REAUTHORIZE_DELAY_MS) {
		return false;
	}
	let url: string;
	try {
		({ url } = await OauthService.getRedirectUri());
	} catch {
		return false;
	}
	sessionStorage.setItem(LAST_AUTO_STORAGE_KEY, String(Date.now()));
	if (isReturnPath(returnTo)) {
		sessionStorage.setItem(RETURN_STORAGE_KEY, returnTo);
	} else {
		sessionStorage.removeItem(RETURN_STORAGE_KEY);
	}
	window.location.assign(url);
	return true;
}

/** The page to go back to once the callback opened the session, or `null`; spent either way. */
export function takeReturnPath(): string | null {
	const path = sessionStorage.getItem(RETURN_STORAGE_KEY);
	sessionStorage.removeItem(RETURN_STORAGE_KEY);
	return isReturnPath(path) ? path : null;
}

/** A login started by hand forgets the page an automatic one was meant to return to. */
export function forgetReturnPath(): void {
	sessionStorage.removeItem(RETURN_STORAGE_KEY);
}
