import { ExpectedError } from '@drpg/core/utils/ExpectedError';
import { type IoType, readOrThrow } from 'kryo';
import { JSON_READER } from 'kryo-json/json-reader';
import urlJoin from 'url-join';
import { GLOBAL } from '../context.js';
import { deleteToken } from '../dao/eternaltwinTokenDao.js';

/**
 * The stored token no longer authenticates. There is no refresh flow to fall back on: the only
 * cure is to send the player through authorization again.
 */
export class EternaltwinAuthError extends ExpectedError {}

/**
 * The server refused the action (403). It covers three causes that are indistinguishable from
 * here — a token without the right scope, a player without the role, a player who is muted — and
 * none of them is repaired by trying again.
 */
export class EternaltwinForbiddenError extends ExpectedError {}

/** Nonexistent, or hidden from this player. Either way: absent. */
export class EternaltwinNotFoundError extends ExpectedError {}

/** Already in the requested state; re-read the resource. */
export class EternaltwinConflictError extends ExpectedError {}

/**
 * Calls the Eternaltwin API with the access token of a player, over plain HTTP.
 *
 * It must only ever run on the server: Eternaltwin's CORS policy allows a single fixed origin, so
 * a call from a player's browser is blocked before it leaves, and the access token has no business
 * on the client anyway.
 */
export abstract class EternaltwinApiClient {
	protected readonly origin: string;

	protected readonly accessToken: string;

	protected readonly playerId: string;

	public constructor(playerId: string, accessToken: string, origin: string = GLOBAL.config.eternaltwin.url) {
		this.playerId = playerId;
		this.accessToken = accessToken;
		this.origin = origin;
	}

	protected async request<T>(path: string, resType: IoType<T>, init: RequestInit = {}): Promise<T> {
		const uri = new URL(urlJoin(this.origin, path));

		const response = await fetch(uri, {
			...init,
			headers: {
				Accept: 'application/json',
				'Content-Type': 'application/json',
				Authorization: `Bearer ${this.accessToken}`,
				...init.headers
			}
		});

		if (!response.ok) {
			await this.throwForStatus(response, uri);
		}

		return readOrThrow(resType, JSON_READER, await response.text());
	}

	protected async throwForStatus(response: Response, uri: URL): Promise<never> {
		// The body is best-effort: refusals do not follow RFC 6749, and some carry no body at all.
		const detail = await response.text().catch(() => '');
		const suffix = detail ? `: ${detail}` : '';

		switch (response.status) {
			case 401:
				// Unreadable credentials. Drop the token so the next attempt starts a fresh
				// authorization instead of replaying something the server already rejected.
				await deleteToken(this.playerId);
				throw new EternaltwinAuthError(`eternaltwinReauthorize${suffix}`);
			case 403:
				throw new EternaltwinForbiddenError(`eternaltwinForbidden${suffix}`);
			case 404:
				throw new EternaltwinNotFoundError(`eternaltwinNotFound${suffix}`);
			case 409:
				throw new EternaltwinConflictError(`eternaltwinConflict${suffix}`);
			default:
				throw new Error(`Eternaltwin request failed (${response.status}) on ${uri.pathname}${suffix}`);
		}
	}
}
