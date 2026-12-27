import type { Page } from '@playwright/test';
import { expect, test } from '../support/fixtures.js';

const VILLA_ID = 36;

const portrait = (page: Page) => page.getByRole('img', { name: 'Sofia' });

/** Number of distinct colors: a blank or failed portrait has one at most. */
const countColors = (page: Page) =>
	portrait(page).evaluate((canvas: HTMLCanvasElement) => {
		const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
		const colors = new Set<number>();
		for (let i = 0; i < data.length; i += 4) colors.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
		return colors.size;
	});

test('an NPC has an animated portrait, dressed the same all along the dialog', async ({ page, db, player }) => {
	test.slow();
	await page.emulateMedia({ reducedMotion: 'reduce' });
	// Dinoz sheets need the weekly itinerant merchant place, normally set by a cron job.
	await db.secret.upsert({ where: { key: 'itinerant' }, create: { key: 'itinerant', value: '5' }, update: {} });
	const dinoz = await db.dinoz.create({
		data: {
			name: 'Pépite',
			raceId: 1,
			level: 1,
			nextUpElementId: 1,
			nextUpAltElementId: 2,
			placeId: VILLA_ID,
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
	const requests: string[] = [];
	page.on('request', request => requests.push(request.url()));
	await page.goto(`/dino/${dinoz.id}`);
	await expect(page.getByRole('tab').first()).toBeVisible();
	await page.goto(`/dino/${dinoz.id}/sofia`);

	await expect.poll(() => countColors(page)).toBeGreaterThan(100);
	const image = () => portrait(page).evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
	const first = await image();
	await page.locator('#answer a').first().click();
	await expect(page.locator('#answer a')).not.toHaveCount(1);
	expect(await image()).toBe(first);

	expect(requests.filter(url => /ruffle|\.swf/.test(url))).toEqual([]);
});
