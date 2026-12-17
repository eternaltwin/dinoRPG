import { createHash, randomBytes } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { GLOBAL } from '../../context.js';

/**
 * Browser side of a session: two cookies, set by the server only.
 *
 * - the session cookie holds `<playerId>.<secret>`. It is `HttpOnly`: no script can read it.
 * - the marker cookie holds nothing secret. It tells the front that a session exists.
 *
 * Over HTTPS both names take the `__Host-` prefix: browsers then refuse a `Domain`, so the other games of
 * eternaltwin.org neither receive these cookies nor can plant theirs. Local development runs on plain HTTP, where
 * the prefix is not allowed.
 */
const SESSION_COOKIE = 'drpg-session';
const MARKER_COOKIE = 'drpg-logged';

export interface SessionCredentials {
	/** Not trusted until the session is found in database. */
	playerId: string;
	secret: string;
}

function isHttps(): boolean {
	return GLOBAL.config.selfUrl.protocol === 'https:';
}

function cookieName(name: string): string {
	return isHttps() ? `__Host-${name}` : name;
}

function readCookie(request: Request, name: string): string | undefined {
	for (const pair of (request.headers.cookie ?? '').split(';')) {
		const separator = pair.indexOf('=');
		if (separator !== -1 && pair.slice(0, separator).trim() === name) {
			return pair.slice(separator + 1).trim();
		}
	}
	return undefined;
}

/** The credentials sent by the browser, `null` if there is no (well-formed) session cookie. */
export function readSessionCredentials(request: Request): SessionCredentials | null {
	if (!request.headers.cookie) return null;
	const [playerId, secret, ...rest] = (readCookie(request, cookieName(SESSION_COOKIE)) ?? '').split('.');
	return playerId && secret && rest.length === 0 ? { playerId, secret } : null;
}

export function createSessionSecret(): string {
	return randomBytes(32).toString('base64url');
}

/** The secret has 256 bits of entropy: a plain hash is enough, there is nothing to brute force. */
export function hashSessionSecret(secret: string): string {
	return createHash('sha256').update(secret).digest('hex');
}

export function setSessionCookies(res: Response, { playerId, secret }: SessionCredentials, expires: Date): void {
	const options = { path: '/', sameSite: 'lax', secure: isHttps(), expires } as const;
	res.cookie(cookieName(SESSION_COOKIE), `${playerId}.${secret}`, { ...options, httpOnly: true });
	res.cookie(cookieName(MARKER_COOKIE), '1', options);
}

export function clearSessionCookies(res: Response): void {
	const options = { path: '/', sameSite: 'lax', secure: isHttps() } as const;
	res.clearCookie(cookieName(SESSION_COOKIE), { ...options, httpOnly: true });
	res.clearCookie(cookieName(MARKER_COOKIE), options);
}

/**
 * Whether a request comes from the game itself. `SameSite=Lax` does not settle it: the other games are subdomains
 * of eternaltwin.org too, so a request sent by one of their pages is "same-site" and carries the cookie.
 *
 * Browsers always send `Origin` on a write. On a read they may not: `Sec-Fetch-Site` then tells the requests of
 * another site (`none` is an address typed by the player).
 */
export function isOwnRequest(request: Request): boolean {
	const { origin } = request.headers;
	if (origin !== undefined) return origin === GLOBAL.config.selfUrl.origin;
	if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return false;
	const site = request.headers['sec-fetch-site'];
	return site === undefined || site === 'same-origin' || site === 'none';
}

/** Anti-CSRF: the cookies of a request sent by another site are ignored, it is handled as an anonymous one. */
export function ignoreForeignCookies(req: Request, _res: Response, next: NextFunction): void {
	if (req.headers.cookie && !isOwnRequest(req)) {
		delete req.headers.cookie;
	}
	next();
}
