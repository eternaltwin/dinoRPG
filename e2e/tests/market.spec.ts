import type { PrismaClient } from '@drpg/prisma';
import { expect, test, type TestPlayer } from '../support/fixtures.js';

const MARKET_PLACE_ID = 2;
const DINOVILLE_ID = 5;
/** Madame Irma's potion. */
const ITEM_ID = 1;
const DAY = 24 * 60 * 60 * 1000;

async function createDinoz(db: PrismaClient, player: TestPlayer, placeId: number) {
	// Dinoz sheets need the weekly itinerant merchant place, normally set by a cron job.
	// Kept afterwards: specs run in parallel and share it
	await db.secret.upsert({
		where: { key: 'itinerant' },
		create: { key: 'itinerant', value: String(DINOVILLE_ID) },
		update: {}
	});
	return db.dinoz.create({
		data: {
			name: 'Vendeur',
			raceId: 1,
			level: 1,
			nextUpElementId: 1,
			nextUpAltElementId: 2,
			placeId,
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

function createEndedOffer(db: PrismaClient, seller: TestPlayer, winner?: TestPlayer) {
	return db.offer.create({
		data: {
			sellerId: seller.id,
			sellerName: seller.name,
			total: 5000,
			status: 'ENDED',
			endDate: new Date(Date.now() - DAY),
			items: { create: { itemId: ITEM_ID, quantity: 3, isIngredient: false } },
			bids: winner ? { create: { userId: winner.id, userName: winner.name, value: 12 } } : undefined
		}
	});
}

test('without a dinoz at the market, the player is sent back with a single message', async ({ page, db, player }) => {
	const errors: string[] = [];
	page.on('pageerror', error => errors.push(error.message));
	await createDinoz(db, player, DINOVILLE_ID);

	await page.goto('/market/0');

	await expect(page).toHaveURL(/\/$/);
	await expect(page.locator('.v-toast__item')).toHaveText("Vous devez d'abord amener un Dinoz au marché.");
	expect(errors).toEqual([]);
});

test('a player without any dinoz gets the same answer', async ({ page, player: _player }) => {
	await page.goto('/market/0');

	await expect(page).toHaveURL(/\/$/);
	await expect(page.locator('.v-toast__item')).toHaveCount(1);
});

test('a seller sees the sale waiting for its buyer, and the gold to come', async ({
	page,
	db,
	player,
	createPlayer
}) => {
	await createDinoz(db, player, MARKET_PLACE_ID);
	await createEndedOffer(db, player, await createPlayer());

	await page.goto('/market/1');

	await expect(page.getByText("Vos ventes en attente de l'acheteur")).toBeVisible();
	await expect(page.locator('#centerContent')).toContainText(/Vous recevrez 12 000/);
	await expect(page.locator('#centerContent')).toContainText('le vendeur est toujours payé en or');
	await expect(page.locator('#centerContent')).toContainText('7 jours');
});

test('a winner sees until when to collect, and the seller is then paid in gold', async ({
	page,
	db,
	player,
	createPlayer
}) => {
	const seller = await createPlayer({ money: 0 });
	await createDinoz(db, player, MARKET_PLACE_ID);
	const offer = await createEndedOffer(db, seller, player);

	await page.goto('/market/1');
	await expect(page.locator('#centerContent')).toContainText('Récupérez votre lot avant le');
	await page.getByText('Récupérer mes gains').click();

	await expect(page.getByText('Vos gains ont été récupérés')).toBeVisible();
	expect((await db.player.findUniqueOrThrow({ where: { id: seller.id } })).money).toBe(12_000);
	expect((await db.offer.findUniqueOrThrow({ where: { id: offer.id } })).status).toBe('CLAIMED');
	const coupons = await db.playerItem.findMany({ where: { playerId: seller.id } });
	expect(coupons).toEqual([]);
});

test('an unsold offer is announced as such to its seller', async ({ page, db, player }) => {
	await createDinoz(db, player, MARKET_PLACE_ID);
	await createEndedOffer(db, player);

	await page.goto('/market/1');

	await expect(page.getByText('Récupérer ma vente')).toBeVisible();
	await expect(page.locator('td.bid')).toContainText('Invendu');
});

test('the sell tab is kept on reload and explains the sale', async ({ page, db, player }) => {
	await createDinoz(db, player, MARKET_PLACE_ID);

	await page.goto('/market/0');
	await page.getByText('Vendre', { exact: true }).click();
	await expect(page).toHaveURL(/\/market\/2$/);
	await page.reload();

	await expect(page.getByText("Créer l'offre")).toBeVisible();
	await page.locator('img.help').hover();
	await expect(page.getByText('Seul le Dinoz sélectionné peut être mis en vente')).toBeVisible();
});

test('the sell form fits a phone screen', async ({ page, db, player }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await createDinoz(db, player, MARKET_PLACE_ID);

	await page.goto('/market/2');
	const price = page.locator('.total input');
	await price.fill('6500');

	await expect(page.locator('#centerContent')).toContainText('vous recevrez au moins 7 000');
	const box = (await price.boundingBox())!;
	expect(box.x + box.width).toBeLessThanOrEqual(390);
});
