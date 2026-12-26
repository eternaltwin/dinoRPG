import { expect as baseExpect, openSession, test } from '../support/fixtures.js';

// Whole pages are loaded several times, several seconds each with the development server
const expect = baseExpect.configure({ timeout: 20_000 });

const WAR_PLACES = [1, 2, 3, 4, 5, 6, 7, 8];
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

// The backend serves a single active war event
test.describe.configure({ mode: 'serial' });

test('a clan builds its castle, uses the clan shop, declares a war, then finds the event in the hall of fame', async ({
	page,
	player,
	createPlayer,
	context,
	db
}) => {
	test.setTimeout(240_000);
	const suffix = player.id.slice(0, 8);
	const rival = await createPlayer();
	const now = Date.now();

	const createClan = async (name: string, leaderId: string) => {
		const clan = await db.clan.create({ data: { name, leaderId, treasureValue: 500_000 } });
		await db.clanMember.create({
			data: { clanId: clan.id, playerId: leaderId, rights: [], dateJoin: new Date(now - 10 * DAY) }
		});
		await db.player.update({ where: { id: leaderId }, data: { clanId: clan.id } });
		await db.clanIngredient.create({ data: { clanId: clan.id, ingredientId: 1, quantity: 5000 } });
		return clan;
	};
	const clanA = await createClan(`e2e-WA-${suffix}`, player.id);
	const clanB = await createClan(`e2e-WB-${suffix}`, rival.id);
	const event = await db.clanEvent.create({
		data: {
			eventType: 'war',
			startDate: new Date(now - DAY),
			endDate: new Date(now + 20 * DAY),
			config: JSON.stringify({
				eventType: 'war',
				rewards: { winner: null, podium: null, participant: null },
				fight: { defenderActiveMax: 50 },
				warPlaces: WAR_PLACES
			})
		}
	});
	await db.clanCastle.create({ data: { clanId: clanB.id, placeId: 3, currentLife: 300, maxLife: 300 } });
	const errors: string[] = [];
	page.on('pageerror', error => errors.push(error.message));

	try {
		// The castle, paid by the treasure
		await page.goto(`/clan/${clanA.id}/war`);
		await page.getByText('Construire votre château', { exact: true }).click();
		await page.getByTestId('confirm-accept').click();
		await expect.poll(() => db.clanCastle.count({ where: { clanId: clanA.id } })).toBe(1);
		await expect(page.getByText('300', { exact: false }).first()).toBeVisible();

		// The shop: the castle moves, then a shield protects it
		const castle = () => db.clanCastle.findUniqueOrThrow({ where: { clanId: clanA.id } });
		const { placeId } = await castle();
		await page.getByTestId('shop-teleport').getByText('Acheter', { exact: true }).click();
		await page.getByTestId('confirm-accept').click();
		await expect.poll(async () => (await castle()).placeId).not.toBe(placeId);
		await page.getByTestId('shop-shield').getByText('Acheter', { exact: true }).click();
		await page.getByTestId('confirm-accept').click();
		await expect.poll(async () => (await castle()).shieldedUntil).not.toBeNull();
		await expect(page.getByTestId('shop-shield').getByText('Actif', { exact: true })).toBeVisible();
		for (const spell of ['fog', 'red']) {
			await page.getByTestId(`shop-${spell}`).getByText('Acheter', { exact: true }).click();
			await page.getByTestId('confirm-accept').click();
			await expect(page.getByTestId(`shop-${spell}`).getByText('Actif', { exact: true })).toBeVisible();
		}
		expect((await castle()).spells).toEqual(['fog', 'red']);

		// Another clan cannot declare war on it
		await context.clearCookies();
		await openSession(db, context, rival);
		await page.goto(`/clan/${clanA.id}/war`);
		await expect(page.getByText('Un bouclier protège ce clan', { exact: false })).toBeVisible();
		await context.clearCookies();
		await openSession(db, context, player);

		// The war, declared from the page of the other clan
		await page.goto(`/clan/${clanB.id}/war`);
		await page.getByText('Attaquer ce clan', { exact: true }).click();
		await page.getByTestId('confirm-accept').click();
		await expect.poll(() => db.clanWar.count({ where: { attackerClanId: clanA.id } })).toBe(1);
		const war = await db.clanWar.findFirstOrThrow({ where: { attackerClanId: clanA.id } });
		expect(war.assaultsStartAt.getTime() - war.startedAt.getTime()).toBeGreaterThan(5.9 * HOUR);
		expect(war.endsAt.getTime() - war.assaultsStartAt.getTime()).toBe(24 * HOUR);
		// The shield breaks
		expect((await castle()).shieldedUntil).toBeNull();

		// Both clans can follow it
		await page.goto(`/clan/${clanA.id}/war/${war.id}`);
		await expect(page.getByTestId('war-countdown')).toBeVisible();
		await context.clearCookies();
		await openSession(db, context, rival);
		await page.goto(`/clan/${clanB.id}/war/${war.id}`);
		await expect(page.getByTestId('war-countdown')).toBeVisible();

		// Closed event: the hall of fame
		await db.clanWar.update({ where: { id: war.id }, data: { winnerClanId: clanB.id, endReason: 'eventClosed' } });
		await db.clanEvent.update({
			where: { id: event.id },
			data: { endDate: new Date(now - HOUR), closedAt: new Date() }
		});
		await page.goto(`/clan/${clanA.id}/war/${war.id}`);
		await expect(page.getByTestId('war-result')).toBeVisible();
		await page.goto('/ranking/clans?type=war_hall');
		await expect(page.getByRole('link', { name: clanA.name })).toBeVisible();
		expect(errors).toEqual([]);
	} finally {
		const clanIds = [clanA.id, clanB.id];
		await db.clanWar.deleteMany({ where: { eventId: event.id } });
		await db.clanWarRanking.deleteMany({ where: { eventId: event.id } });
		await db.clanEvent.delete({ where: { id: event.id } });
		await db.clanCastle.deleteMany({ where: { clanId: { in: clanIds } } });
		await db.clanHistory.deleteMany({ where: { clanId: { in: clanIds } } });
		await db.clanIngredient.deleteMany({ where: { clanId: { in: clanIds } } });
		await db.player.updateMany({ where: { id: { in: [player.id, rival.id] } }, data: { clanId: null } });
		await db.clanMember.deleteMany({ where: { clanId: { in: clanIds } } });
		await db.clan.deleteMany({ where: { id: { in: clanIds } } });
	}
});
