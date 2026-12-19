import type { Locator, Page } from '@playwright/test';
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
			name: 'Clavier',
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

/** Presses Tab until the element has the focus, as a player without a mouse would. */
async function tabTo(page: Page, target: Locator) {
	for (let i = 0; i < 80; i++) {
		if (await target.evaluate(element => element === document.activeElement)) return;
		await page.keyboard.press('Tab');
	}
	throw new Error('The element cannot be reached with Tab');
}

test('a dinoz is bought with the keyboard, after a question telling its price', async ({ page, db, player }) => {
	await page.goto('/shop/dinoz');
	const choose = page.getByRole('button', { name: 'Choisir' }).first();
	await expect(choose).toBeVisible();

	await tabTo(page, choose);
	await page.keyboard.press('Enter');
	const dialog = page.getByRole('alertdialog', { name: 'Attention' });
	await expect(dialog).toContainText(/Acheter ce .+ pour [\d ]+ or \?/);
	const accept = page.getByTestId('confirm-accept');
	const reject = page.getByTestId('confirm-reject');

	// The focus enters the dialog on the safe choice, and stays inside
	await expect(reject).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(accept).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(reject).toBeFocused();
	await page.keyboard.press('Shift+Tab');
	await expect(accept).toBeFocused();

	// Escape cancels and gives the focus back
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
	await expect(choose).toBeFocused();
	expect(await db.dinoz.count({ where: { playerId: player.id } })).toBe(0);

	await page.keyboard.press('Enter');
	await page.keyboard.press('Tab');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/dino\/\d+$/);
	expect(await db.dinoz.count({ where: { playerId: player.id } })).toBe(1);
});

test('the tabs, the map and the actions of a dinoz work with the keyboard', async ({ page, db, player }) => {
	test.slow();
	const dinoz = await createDinoz(db, player);
	await page.goto(`/dino/${dinoz.id}`);

	const inventory = page.getByRole('tab', { name: 'Inventaire' });
	await expect(inventory).toBeVisible();
	await tabTo(page, inventory);
	await page.keyboard.press('Space');
	await expect(inventory).toHaveAttribute('aria-selected', 'true');

	const map = page.getByRole('tab').first();
	await tabTo(page, map);
	await page.keyboard.press('Enter');
	// Only the places within reach are offered
	const places = page.locator('.map_container img.icon[role="button"]');
	await expect(places.first()).toBeVisible();
	expect(await places.count()).toBe(await page.locator('.map_container img.icon.canGo').count());

	await places.first().focus();
	await page.keyboard.press('Enter');
	await expect
		.poll(async () => (await db.dinoz.findUniqueOrThrow({ where: { id: dinoz.id } })).placeId)
		.not.toBe(DINOVILLE_ID);
});
