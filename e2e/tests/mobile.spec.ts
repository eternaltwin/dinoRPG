import { expect, test } from '../support/fixtures.js';

const PHONE = { width: 360, height: 740 };

test('a phone shows the gold and the dinoz menu in the top bar, without overflow', async ({
	page,
	player: _player
}) => {
	await page.setViewportSize(PHONE);
	await page.goto('/');

	await expect(page.getByTestId('top-bar-gold')).toContainText('1 000 000');
	await expect(page.locator('#topBar').getByText('Mes Dinoz')).toBeVisible();
	const menu = (await page.locator('#topBar .playerBadge').boundingBox())!;
	expect(menu.x + menu.width).toBeLessThanOrEqual(PHONE.width);
	expect(await page.locator('#topBar').evaluate(bar => bar.scrollWidth - bar.clientWidth)).toBeLessThanOrEqual(0);

	// The title of the pages starts higher than the news of the home page
	const home = (await page.locator('#centerContent').boundingBox())!.y;
	await page.goto('/clans');
	expect((await page.locator('#centerContent').boundingBox())!.y).toBeLessThan(home - 40);
});

test('the new dinoz is named with Enter, the rule being displayed', async ({ page, db, player }) => {
	// Dinoz sheets need the weekly itinerant merchant place, normally set by a cron job.
	// Kept afterwards: specs run in parallel and share it
	await db.secret.upsert({ where: { key: 'itinerant' }, create: { key: 'itinerant', value: '5' }, update: {} });
	const dinoz = await db.dinoz.create({
		data: {
			name: '?',
			raceId: 1,
			level: 1,
			nextUpElementId: 1,
			nextUpAltElementId: 2,
			placeId: 5,
			canChangeName: true,
			display: 'A093Rmo7JM3f2000',
			life: 100,
			maxLife: 100,
			experience: 0,
			nbrUpFire: 0,
			nbrUpWood: 0,
			nbrUpWater: 0,
			nbrUpLightning: 0,
			nbrUpAir: 0,
			playerId: player.id
		}
	});
	await page.goto(`/dino/${dinoz.id}`);

	await expect(page.getByText('Entre 3 et 16 caractères')).toBeVisible();
	await page.getByLabel('Nom du Dinoz').fill('Pépite');
	await page.keyboard.press('Enter');

	await expect(page.locator('.dinozPanels')).toBeVisible();
	expect((await db.dinoz.findUniqueOrThrow({ where: { id: dinoz.id } })).name).toBe('Pépite');
});

for (const { locale, lang, login } of [
	{ locale: 'es-MX', lang: 'es', login: 'Acceder' },
	{ locale: 'pt-BR', lang: 'fr', login: 'Connexion' }
]) {
	test(`the first visit with a browser in ${locale} is in ${lang}`, async ({ browser }) => {
		const context = await browser.newContext({ locale });
		const page = await context.newPage();

		await page.goto('/');

		await expect(page.locator('html')).toHaveAttribute('lang', lang);
		await expect(page.locator('#topBar .connectBadge')).toHaveText(login);
		await context.close();
	});
}
