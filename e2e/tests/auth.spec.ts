import { expect, test } from '../support/fixtures.js';
import { API_URL, BACKEND_ENV, FRONT_URL } from '../support/env.js';

test('an anonymous visitor is sent to the Eternaltwin login page', async ({ page }) => {
	await page.goto('/ranking/player?page=1');

	await expect(page).toHaveURL(/\/authentication$/);
	await expect(page.getByText('Connexion à Eternaltwin')).toBeVisible();
});

test('a logged-in player lands on the news with their gold', async ({ page, player }) => {
	await page.goto('/');

	await expect(page).toHaveURL(/\/$/);
	await expect(page.locator('#accountList .money')).toHaveText(/1\s000\s000/);
	// The account link lives in the right-hand menu, closed by default.
	await expect(page.locator(`a[href="/player/${player.id}"]`).first()).toBeAttached();
});

test('a player who has not accepted the terms must accept them first', async ({ page, createPlayer, login, db }) => {
	const player = await createPlayer({ tosAccepted: false });
	await login(player);

	await page.goto('/ranking/player?page=1');
	await expect(page).toHaveURL(/\/terms$/);

	await page.getByText("J'accepte").click();

	await expect(page).toHaveURL(/\/$/);
	const saved = await db.player.findUniqueOrThrow({ where: { id: player.id } });
	expect(saved.tosAccepted).toBe(true);
});

test('logging in opens a single notification stream', async ({ page, player }) => {
	const sseAuthentications: string[] = [];
	page.on('request', request => {
		if (request.method() === 'POST' && request.url().endsWith('/server-events/sse/authenticate')) {
			sseAuthentications.push(request.url());
		}
	});

	await page.goto('/');
	await expect(page.locator('#accountList .money')).toBeVisible();
	await page.waitForLoadState('networkidle');

	expect(sseAuthentications).toHaveLength(1);
	await expect(page.getByText('Too many requests')).toHaveCount(0);
});

function countSse(page: import('@playwright/test').Page) {
	const counts = { authentications: 0, streams: 0 };
	page.on('request', request => {
		const url = request.url();
		if (request.method() === 'POST' && url.endsWith('/server-events/sse/authenticate')) counts.authentications++;
		if (request.method() === 'GET' && url.includes('/server-events/events?ticket=')) counts.streams++;
	});
	return counts;
}

test('reloading the page opens the notification stream again', async ({ page, player }) => {
	// The gold can show before the first stream opens: count only once it is open, or its request is counted too.
	const firstStream = page.waitForRequest(
		request => request.method() === 'GET' && request.url().includes('/server-events/events?ticket=')
	);
	await page.goto('/');
	await expect(page.locator('#accountList .money')).toBeVisible();
	await firstStream;

	// The player store survives the reload, so nothing changes in it: the stream must open anyway.
	const counts = countSse(page);
	await page.reload();
	await expect(page.locator('#accountList .money')).toBeVisible();

	await expect.poll(() => counts.streams).toBe(1);
	expect(counts.authentications).toBe(1);
});

test('the notification stream comes back after it drops', async ({ page, player }) => {
	let dropped = 0;
	await page.route('**/server-events/events?ticket=*', async route => {
		if (dropped < 2) {
			dropped++;
			return route.abort();
		}
		return route.continue();
	});
	const counts = countSse(page);

	await page.goto('/');
	await expect(page.locator('#accountList .money')).toBeVisible();

	// Each drop asks for a fresh ticket: the one in the URL of the dropped stream was consumed.
	await expect.poll(() => counts.authentications, { timeout: 15_000 }).toBe(3);
	await expect.poll(() => counts.streams).toBe(3);
});

test('logging out closes the session of this browser only', async ({ page, context, player, db }) => {
	const otherDevice = await db.playerSession.create({
		data: { playerId: player.id, secretHash: player.id.padEnd(64, '0'), expiresAt: new Date(Date.now() + 86_400_000) }
	});
	await page.goto('/');
	await expect(page.locator('#accountList .money')).toBeVisible();
	expect(await page.evaluate(() => document.cookie)).not.toContain('drpg-session');

	await page.locator('a[href="/authentication"]').dispatchEvent('click');

	await expect(page).toHaveURL(/\/authentication$/);
	expect((await context.cookies()).filter(cookie => cookie.name.startsWith('drpg-'))).toEqual([]);
	const left = await db.playerSession.findMany({ where: { playerId: player.id } });
	expect(left.map(session => session.id)).toEqual([otherDevice.id]);
});

/** The authorization loads the whole page three times, several seconds each with the development server. */
const ROUND_TRIP = { timeout: 20_000 };

/**
 * Plays Eternaltwin for an authorization: the player is still signed in there and consented already, so it goes
 * straight back to the callback. The exchange of the code is answered here too, with a new session.
 */
async function answerAuthorization(
	page: import('@playwright/test').Page,
	openSession: () => Promise<void>
): Promise<{ authorizations: string[] }> {
	const authorizations: string[] = [];
	await page.route(`${BACKEND_ENV.ETERNALTWIN_URL}oauth/authorize**`, async route => {
		const url = new URL(route.request().url());
		authorizations.push(url.toString());
		const callback = new URL('/authentication', FRONT_URL);
		callback.searchParams.set('code', 'e2e-code');
		callback.searchParams.set('state', url.searchParams.get('state') ?? '');
		await route.fulfill({
			contentType: 'text/html',
			body: `<script>location.replace(${JSON.stringify(callback.toString())})</script>`
		});
	});
	await page.route('**/oauth/authenticate/eternal-twin?**', async route => {
		await openSession();
		await route.fulfill({
			headers: { 'access-control-allow-origin': FRONT_URL, 'access-control-allow-credentials': 'true' },
			json: {}
		});
	});
	return { authorizations };
}

test('a session closed elsewhere is opened again through Eternaltwin, on the same page', async ({
	page,
	player,
	login,
	db
}) => {
	test.slow();
	await page.goto('/');
	await expect(page.locator('#accountList .money')).toBeVisible();

	await db.playerSession.deleteMany({ where: { playerId: player.id } });
	const { authorizations } = await answerAuthorization(page, () => login(player));
	await page.goto('/ranking/player?page=1');

	// The URL alone would also match before the redirection: the new session tells it came back.
	await expect.poll(() => db.playerSession.count({ where: { playerId: player.id } }), ROUND_TRIP).toBe(1);
	await expect(page).toHaveURL(/\/ranking\/player\?page=1$/, ROUND_TRIP);
	await expect(page.locator('#accountList .money')).toBeVisible();
	expect(authorizations).toHaveLength(1);
	expect(new URL(authorizations[0]).searchParams.get('state')).toBeTruthy();
});

test('a session refused again at once ends on the login page, without a loop', async ({ page, player, login, db }) => {
	test.slow();
	await page.goto('/');
	await expect(page.locator('#accountList .money')).toBeVisible();

	await db.playerSession.deleteMany({ where: { playerId: player.id } });
	const { authorizations } = await answerAuthorization(page, async () => {
		await login(player);
		await db.playerSession.deleteMany({ where: { playerId: player.id } });
	});
	await page.goto('/ranking/player?page=1');

	await expect.poll(() => authorizations.length, ROUND_TRIP).toBe(1);
	await expect(page).toHaveURL(/\/authentication$/, ROUND_TRIP);
	await expect(page.getByText('Connexion à Eternaltwin')).toBeVisible();
	expect(authorizations).toHaveLength(1);
});

test('the forum asks for a new Eternaltwin token and comes back, while the session goes on', async ({
	page,
	player,
	login,
	db
}) => {
	test.slow();
	// The player of the tests has no stored Eternaltwin token: the forum answers `eternaltwinReauthorize`.
	const { authorizations } = await answerAuthorization(page, () => login(player));
	await page.goto('/forum');

	// One more session: the callback was exchanged, not skipped because the player is logged in.
	await expect.poll(() => db.playerSession.count({ where: { playerId: player.id } }), ROUND_TRIP).toBe(2);
	await expect(page).toHaveURL(/\/forum$/, ROUND_TRIP);
	// Still no token (nothing stored by the fake exchange): the notice, and no second redirection.
	await expect(page.locator('.forum .notice')).toBeVisible();
	expect(authorizations).toHaveLength(1);
});

test('the expiry of the session moves while the player keeps coming', async ({ page, context, player, db }) => {
	await db.playerSession.updateMany({
		where: { playerId: player.id },
		data: { expiresAt: new Date(Date.now() + 86_400_000) }
	});
	const renewed = page.waitForResponse(response => response.url().endsWith('/player/commondata'));
	await page.goto('/');
	await renewed;

	const inFiveDays = Date.now() + 5 * 86_400_000;
	const { expiresAt } = await db.playerSession.findFirstOrThrow({ where: { playerId: player.id } });
	expect(expiresAt.getTime()).toBeGreaterThan(inFiveDays);
	const cookie = (await context.cookies()).find(({ name }) => name === 'drpg-session');
	expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax' });
	expect(cookie!.expires * 1000).toBeGreaterThan(inFiveDays);
});

test('the session cookie is ignored on a request from another origin', async ({ page, context, player, db }) => {
	const url = `${API_URL}/api/v1/player/logout`;
	const foreign = await context.request.post(url, { headers: { origin: 'https://emush.eternaltwin.org' } });
	expect(foreign.headers()['set-cookie']).toBeUndefined();
	expect(foreign.headers()['access-control-allow-credentials']).toBeUndefined();
	expect(await db.playerSession.count({ where: { playerId: player.id } })).toBe(1);

	await context.request.post(url, { headers: { origin: FRONT_URL } });
	expect(await db.playerSession.count({ where: { playerId: player.id } })).toBe(0);
});

test('the credentials of the former cookies are erased', async ({ page, context, player }) => {
	await context.addCookies([
		{ name: 'x-drpg-e2e-user', value: player.id, url: FRONT_URL },
		{ name: 'x-drpg-e2e-token', value: 'old', url: FRONT_URL }
	]);
	await page.goto('/');
	await expect(page.locator('#accountList .money')).toBeVisible();
	expect((await context.cookies()).filter(cookie => cookie.name.startsWith('x-drpg-'))).toEqual([]);
});
