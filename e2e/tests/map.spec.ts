import type { PrismaClient } from '@drpg/prisma';
import type { Page } from '@playwright/test';
import { expect, test, type TestPlayer } from '../support/fixtures.js';

const DINOVILLE_ID = 5;

async function openMap(page: Page, db: PrismaClient, player: TestPlayer): Promise<void> {
	// Dinoz sheets need the weekly itinerant merchant place, normally set by a cron job.
	// Kept afterwards: specs run in parallel and share it
	await db.secret.upsert({ where: { key: 'itinerant' }, create: { key: 'itinerant', value: '5' }, update: {} });
	const dinoz = await db.dinoz.create({
		data: {
			name: 'Pépite',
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
	await page.goto(`/dino/${dinoz.id}`);
	await page.getByRole('tab').first().click();
	await expect(page.locator('.map_container .icon.myPos')).toBeVisible();
}

const mapPosition = (page: Page) =>
	page.locator('.full_map').evaluate(map => {
		const { m41, m42 } = new DOMMatrix(getComputedStyle(map).transform);
		return { x: -m41, y: -m42 };
	});

test('the map names the places and draws a dotted path to those within reach', async ({ page, db, player }) => {
	test.slow();
	await openMap(page, db, player);
	const lines = page.locator('.map_container .paths line');
	const dots = page.locator('.map_container .paths image');
	const infos = page.locator('.map_container .infos');
	await expect(lines).toHaveCount(await page.locator('.map_container .icon.canGo').count());
	await expect(infos).toHaveCount(0);

	await page.locator('.map_container .icon.canGo').first().hover();
	await expect(infos).toBeVisible();
	expect(await dots.count()).toBeGreaterThan(2);
	const map = (await page.locator('.map_container').boundingBox())!;
	const name = (await infos.boundingBox())!;
	expect(name.x).toBeGreaterThanOrEqual(map.x);
	expect(name.x + name.width).toBeLessThanOrEqual(map.x + map.width + 1);

	// The dinoz is already there: a name, but no path
	await page.locator('.map_container .icon.myPos').hover();
	await expect(infos).toHaveText('Dinoville');
	await expect(dots).toHaveCount(0);
});

test('the map follows the mouse and shows the place focused with the keyboard', async ({ page, db, player }) => {
	test.slow();
	// The whole map fits in the window
	await page.setViewportSize({ width: 1280, height: 900 });
	await openMap(page, db, player);
	const map = (await page.locator('.map_container').boundingBox())!;

	await page.mouse.move(map.x + 5, map.y + 5);
	await page.waitForTimeout(800);
	const start = await mapPosition(page);
	await page.mouse.move(map.x + map.width - 5, map.y + map.height - 5);
	await expect.poll(async () => (await mapPosition(page)).y).toBeGreaterThan(start.y + 10);

	await page.locator('.map_container .icon.canGo').last().focus();
	await page.keyboard.press('Shift+Tab');
	await expect(page.locator('.map_container .infos')).toBeVisible();
	await page.waitForTimeout(800);
	const place = (await page.locator('.map_container .icon:focus').boundingBox())!;
	expect(place.x).toBeGreaterThanOrEqual(map.x);
	expect(place.y).toBeGreaterThanOrEqual(map.y);
	expect(place.x + place.width).toBeLessThanOrEqual(map.x + map.width);
	expect(place.y + place.height).toBeLessThanOrEqual(map.y + map.height);
});
