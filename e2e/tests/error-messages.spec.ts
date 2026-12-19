import { expect, test } from '../support/fixtures.js';

test('a new player reaches the terms without any error', async ({ page, createPlayer, login }) => {
	const player = await createPlayer({ tosAccepted: false });
	await login(player);

	await page.goto('/');
	await expect(page).toHaveURL(/\/terms$/);
	await page.waitForLoadState('networkidle');
	await expect(page.locator('.v-toast__item')).toHaveCount(0);

	await page.getByText("J'accepte").click();
	await expect(page).toHaveURL(/\/$/);
	await page.waitForLoadState('networkidle');
	await expect(page.locator('.v-toast__item')).toHaveCount(0);
});

test('an invalid form is refused with a readable message', async ({ page, player: _player }) => {
	await page.goto('/createclan');
	await expect(page.getByText('au moins 15 points')).toBeVisible();

	await page.getByText('Créer le Clan').click();

	await expect(page.locator('.v-toast__item')).toContainText('Certaines informations sont manquantes');
});

test('a player who cannot create a clan is told why', async ({ page, player: _player }) => {
	await page.goto('/createclan');
	await page.locator('#chooseClanName input[type="text"]').fill('Clan refuse');
	await page.locator('#chooseClanName textarea').fill('Description');

	await page.getByText('Créer le Clan').click();

	await expect(page.locator('.v-toast__item')).toContainText('il vous faut au moins 15 points');
});

test('an action without connection says that the server does not answer', async ({
	page,
	context,
	player: _player
}) => {
	await page.goto('/createclan');
	await page.waitForLoadState('networkidle');
	await context.setOffline(true);

	await page.getByText('Créer le Clan').click();

	await expect(page.locator('.v-toast__item')).toContainText('Le serveur ne répond pas');
});

test('the treasure of another clan sends back to the pages of the clan', async ({
	page,
	db,
	createPlayer,
	player: _player
}) => {
	const leader = await createPlayer();
	const clan = await db.clan.create({ data: { name: `clan-${leader.name}`, leaderId: leader.id, langs: [] } });

	await page.goto(`/clan/${clan.id}/treasure`);

	await expect(page).not.toHaveURL(/treasure/);
	await expect(page.locator('.v-toast__item')).toHaveCount(0);
});
