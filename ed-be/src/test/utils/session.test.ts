import { beforeEach, describe, expect, it, vi } from 'vitest';

const config = vi.hoisted(() => ({ selfUrl: new URL('https://dinorpg.eternaltwin.org/') }));
vi.mock('../../context.js', () => ({ GLOBAL: { config } }));

import { ignoreForeignCookies, readSessionCredentials, setSessionCookies } from '../../utils/server/session.js';

const request = (method: string, headers: Record<string, string>) => ({ method, headers }) as never;

beforeEach(() => {
	config.selfUrl = new URL('https://dinorpg.eternaltwin.org/');
});

describe('session cookies', () => {
	it('are bound to the host over HTTPS, and only the marker is readable by scripts', () => {
		const cookie = vi.fn();
		setSessionCookies({ cookie } as never, { playerId: 'p1', secret: 's' }, new Date());
		const [[sessionName, value, session], [markerName, marker, options]] = cookie.mock.calls;
		expect([sessionName, value]).toEqual(['__Host-drpg-session', 'p1.s']);
		expect(session).toMatchObject({ httpOnly: true, secure: true, sameSite: 'lax', path: '/' });
		expect(session).not.toHaveProperty('domain');
		expect([markerName, marker]).toEqual(['__Host-drpg-logged', '1']);
		expect(options).not.toHaveProperty('httpOnly');
	});

	it('ignores over HTTPS the unprefixed name, which another subdomain can set', () => {
		expect(readSessionCredentials(request('GET', { cookie: 'drpg-session=evil.s' }))).toBeNull();
		expect(readSessionCredentials(request('GET', { cookie: 'drpg-session=evil.s; __Host-drpg-session=p1.s' }))).toEqual(
			{ playerId: 'p1', secret: 's' }
		);
	});

	it('drops the prefix over HTTP (local development)', () => {
		config.selfUrl = new URL('http://localhost:8080/');
		expect(readSessionCredentials(request('GET', { cookie: 'drpg-session=p1.s' }))).not.toBeNull();
	});
});

describe('ignoreForeignCookies', () => {
	const own = 'https://dinorpg.eternaltwin.org';
	const keepsCookie = (method: string, headers: Record<string, string>) => {
		const req = { method, headers: { ...headers, cookie: 'c=1' } as Record<string, string> };
		const next = vi.fn();
		ignoreForeignCookies(req as never, {} as never, next);
		expect(next).toHaveBeenCalled();
		return 'cookie' in req.headers;
	};

	it.each([
		['POST', { origin: own }, true],
		['POST', { origin: 'https://emush.eternaltwin.org', 'sec-fetch-site': 'same-site' }, false],
		['POST', { origin: 'null' }, false],
		['DELETE', {}, false],
		['GET', { 'sec-fetch-site': 'same-origin' }, true],
		['GET', { 'sec-fetch-site': 'none' }, true],
		['GET', {}, true],
		['GET', { 'sec-fetch-site': 'same-site' }, false],
		['GET', { 'sec-fetch-site': 'cross-site' }, false],
		['GET', { origin: 'https://emush.eternaltwin.org' }, false]
	])('%s %j: cookie kept = %s', (method, headers, kept) => {
		expect(keepsCookie(method, headers as Record<string, string>)).toBe(kept);
	});
});
