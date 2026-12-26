import { expect, openSession, test } from '../support/fixtures.js';

const WAR_PLACES = [1, 2, 3, 4, 5, 6, 7, 8];
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

// The backend serves a single active war event
test.describe.configure({ mode: 'serial' });

test('a clan builds its castle, declares a war, sends scouts, then finds the event in the hall of fame', async ({
	page,
	player,
	createPlayer,
	context,
	db
}) => {
	test.setTimeout(90_000);
	const suffix = player.id.slice(0, 8);
	const rival = await createPlayer();
	const now = Date.now();

	const createClan = async (name: string, leaderId: string) => {
		const clan = await db.clan.create({ data: { name, leaderId, treasureValue: 100_000 } });
		await db.clanMember.create({
			data: { clanId: clan.id, playerId: leaderId, rights: [], dateJoin: new Date(now - 10 * DAY) }
		});
		await db.player.update({ where: { id: leaderId }, data: { clanId: clan.id } });
		await db.clanIngredient.create({ data: { clanId: clan.id, ingredientId: 1, quantity: 1000 } });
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
		await page.getByRole('button', { name: 'Oui' }).click();
		await expect.poll(() => db.clanCastle.count({ where: { clanId: clanA.id } })).toBe(1);
		await expect(page.getByText('300', { exact: false }).first()).toBeVisible();

		// The war, declared from the page of the other clan
		await page.goto(`/clan/${clanB.id}/war`);
		await page.getByText('Attaquer ce clan', { exact: true }).click();
		await page.getByRole('button', { name: 'Oui' }).click();
		await expect.poll(() => db.clanWar.count({ where: { attackerClanId: clanA.id } })).toBe(1);
		const war = await db.clanWar.findFirstOrThrow({ where: { attackerClanId: clanA.id } });
		expect(war.assaultsStartAt.getTime() - war.startedAt.getTime()).toBeGreaterThan(5.9 * HOUR);

		// The scouts rule out wrong places only
		await page.goto(`/clan/${clanA.id}/war/${war.id}`);
		await expect(page.getByTestId('war-countdown')).toBeVisible();
		await page.getByText('Envoyer des éclaireurs', { exact: true }).click();
		await page.getByRole('button', { name: 'Oui' }).click();
		await expect
			.poll(async () => (await db.clanWar.findUniqueOrThrow({ where: { id: war.id } })).scoutedPlaces.length)
			.toBeGreaterThan(0);
		const { scoutedPlaces } = await db.clanWar.findUniqueOrThrow({ where: { id: war.id } });
		expect(scoutedPlaces).not.toContain(3);

		// The defender sees the war but nothing about the scouts
		await context.clearCookies();
		await openSession(db, context, rival);
		const details = page.waitForResponse(response => response.url().endsWith(`/details/${war.id}`) && response.ok());
		await page.goto(`/clan/${clanB.id}/war/${war.id}`);
		expect(await (await details).json()).not.toHaveProperty('scouting');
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
