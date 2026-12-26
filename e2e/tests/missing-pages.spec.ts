import type { PrismaClient } from '@drpg/prisma';
import { expect, test, type TestPlayer } from '../support/fixtures.js';

const DINOVILLE_ID = 5;

async function createDinoz(db: PrismaClient, player: TestPlayer) {
	// Dinoz sheets need the weekly itinerant merchant place, normally set by a cron job.
	// Kept afterwards: specs run in parallel and share it
	await db.secret.upsert({
		where: { key: 'itinerant' },
		create: { key: 'itinerant', value: String(DINOVILLE_ID) },
		update: {}
	});
	return db.dinoz.create({
		data: {
			name: 'Perdu',
			raceId: 1,
			level: 1,
			nextUpElementId: 1,
			nextUpAltElementId: 2,
			placeId: DINOVILLE_ID,
			canChangeName: false,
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
}

const MISSING = [
	{ path: '/does/not/exist', text: "Cette page n'existe pas" },
	{ path: '/player/00000000-0000-4000-8000-000000000000', text: "Ce joueur n'existe pas" },
	{ path: '/clan/999999999', text: "Ce clan n'existe pas" },
	{ path: '/clan/abc', text: "Ce clan n'existe pas" },
	{ path: '/dino/999999999', text: "Ce Dinoz n'existe pas" }
];

for (const { path, text } of MISSING) {
	test(`${path} says that there is nothing there`, async ({ page, player: _player }) => {
		await page.goto(path);

		await expect(page.getByTestId('not-found')).toContainText(text);
		await expect(page).toHaveURL(new RegExp(`${path}$`));
		await expect(page.getByText('Rejoindre le clan')).toHaveCount(0);

		await page.getByText("Retour à l'accueil").click();
		await expect(page).toHaveURL(/\/$/);
	});
}

test('an existing dinoz can be opened from a missing one, and its skills have their own page', async ({
	page,
	db,
	player
}) => {
	const dinoz = await createDinoz(db, player);

	await page.goto('/dino/999999999');
	await expect(page.getByTestId('not-found')).toBeVisible();
	await page.locator('#centerHeader').getByText('Perdu').first().click();
	await expect(page).toHaveURL(new RegExp(`/dino/${dinoz.id}$`));
	await expect(page.getByTestId('not-found')).toHaveCount(0);
	await expect(page.locator('.dinozPanels')).toBeVisible();

	await page.goto(`/dino/${dinoz.id}/skills`);
	await expect(page).toHaveTitle(/Arbres de Compétences/);
});

test('the lists without content say so', async ({ page, db, player }) => {
	// Three full page loads, one with the library of the fight animations
	test.slow();
	const clan = await db.clan.create({ data: { name: `clan-${player.name}`, leaderId: player.id } });

	// Another spec may have started a war event on the same server
	await page.route(/\/api\/v1\/clan\/war\/?$/, route => route.fulfill({ body: '' }));
	await page.goto(`/clan/${clan.id}/war`);
	await expect(page.getByText("Aucune guerre de clans n'est en cours")).toBeVisible({ timeout: 20_000 });

	await page.route('**/api/v1/dojo/tournament/**', route => route.fulfill({ json: [] }));
	for (const group of [0, 5]) {
		await page.goto(`/dojo/tournament/00000000-0000-4000-8000-000000000000/${group}`);
		await expect(page.getByText("Aucun combat n'a encore eu lieu ici")).toBeVisible();
		await expect(page.locator('.v-toast__item')).toHaveCount(0);
	}
});

test('the game can be loaded again after a failure', async ({ page, player: _player }) => {
	await page.route('**/player/commondata', route => route.abort());
	await page.goto('/');
	await expect(page.getByText("Le jeu n'a pas pu être chargé")).toBeVisible();

	await page.unroute('**/player/commondata');
	await page.getByText('Réessayer').click();

	await expect(page.locator('#centerContent')).toBeVisible();
});
