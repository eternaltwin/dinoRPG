import { type IoType, readOrThrow } from 'kryo';
import { JSON_READER } from 'kryo-json/json-reader';
import urlJoin from 'url-join';
import { GLOBAL } from '../context.js';

/** The player would otherwise wait for as long as Eternaltwin hangs. */
const TIMEOUT_MS = 5_000;

/** Reads what Eternaltwin shows to everyone: no token is sent. */
export async function getPublic<T>(path: string, resType: IoType<T>): Promise<T> {
	const uri = new URL(urlJoin(GLOBAL.config.eternaltwin.url, path));
	const response = await fetch(uri, {
		headers: { Accept: 'application/json' },
		signal: AbortSignal.timeout(TIMEOUT_MS)
	});
	if (!response.ok) {
		throw new Error(`Eternaltwin request failed (${response.status}) on ${uri.pathname}`);
	}
	return readOrThrow(resType, JSON_READER, await response.text());
}

/** For the addresses that end up in links and images of the page. */
export function isWebUrl(url: string): boolean {
	return /^https?:\/\//i.test(url);
}
