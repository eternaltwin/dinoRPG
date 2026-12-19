import type { Page, Route } from '@playwright/test';
import { FRONT_URL } from '../support/env.js';
import { expect, test } from '../support/fixtures.js';

/** There is no Eternaltwin in these tests: the answers of our own backend about it are written here. */
const SOCIAL = '**/api/v1/eternaltwin-social';
const CORS = { 'access-control-allow-origin': FRONT_URL, 'access-control-allow-credentials': 'true' };
const PHONE = { width: 360, height: 740 };
const BOBBY = { id: '28dbb0bf-0fdc-40fe-ae5a-dde193f9fea8', name: 'Bobby', isPlayer: false };
const GRAMMAR = { depth: 4, emphasis: true, icons: [], links: ['https'], strong: true };

/** Answers `handler`, and the preflight requests before it. */
async function answer(
	page: Page,
	path: string,
	handler: (route: Route) => { status?: number; json?: unknown; body?: string }
) {
	await page.route(`${SOCIAL}${path}`, async route => {
		if (route.request().method() === 'OPTIONS') return route.fallback();
		await route.fulfill({ headers: CORS, ...handler(route) });
	});
}

test('the top bar lists the games of Eternaltwin, or those it knows without it', async ({ page, player: _player }) => {
	await page.goto('/');
	// Eternaltwin is out of reach
	await expect(page.locator('#topBar a[href="https://myhordes.eu/"]')).toBeVisible();

	await answer(page, '/games?*', () => ({
		json: [
			{
				key: 'new',
				name: 'Nouveau jeu',
				description: 'Tout neuf',
				url: 'https://new.example/',
				favicon: '/missing.ico'
			}
		]
	}));
	await page.reload();
	await expect(page.locator('#topBar a[href="https://new.example/"]')).toBeVisible();
	await expect(page.locator('#topBar a[href="https://myhordes.eu/"]')).toHaveCount(0);
});

test('a player is found from the top bar, with the mouse or the keyboard', async ({ page, player, createPlayer }) => {
	const other = await createPlayer();
	await page.goto('/');
	const bar = page.locator('#topBar');
	const input = bar.getByRole('combobox', { name: 'Rechercher un joueur' });

	await input.fill(other.name.slice(0, -1));
	await bar.getByRole('option', { name: other.name }).click();
	await expect(page).toHaveURL(new RegExp(`/player/${other.id}`));
	await expect(input).toHaveValue('');

	// The whole name and Enter, without waiting for the list
	await input.fill(player.name);
	await input.press('Enter');
	await expect(page).toHaveURL(new RegExp(`/player/${player.id}`));

	// Neither a wildcard nor a path
	await input.fill('%%%/');
	await expect(bar.getByText('Aucun résultat')).toBeVisible();
	await input.press('Escape');
	await expect(bar.getByRole('listbox')).toHaveCount(0);
});

test('on a phone, the search is in the menu', async ({ page, player: _player, createPlayer }) => {
	const other = await createPlayer();
	await page.setViewportSize(PHONE);
	await page.goto('/');
	await expect(page.locator('#topBar').getByRole('combobox')).toBeHidden();
	await page.locator('#topBar .playerBadge').click();
	await page.getByRole('combobox', { name: 'Rechercher un joueur' }).fill(other.name);
	await page.getByRole('option', { name: other.name }).click();
	await expect(page).toHaveURL(new RegExp(`/player/${other.id}`));
});

test('the friends are listed, and a member can be added', async ({ page, player: _player }) => {
	const actions: unknown[] = [];
	await answer(page, '/friends', () => ({ json: [BOBBY] }));
	await answer(page, '/summary', () => ({ json: { unreadThreads: 2, friendRequests: 1 } }));
	await answer(page, '/users?*', () => ({
		json: [{ ...BOBBY, id: 'aaaaaaaa-0000-4000-8000-000000000001', name: 'Zoe' }]
	}));
	await answer(page, '/friends/*', route => {
		actions.push(route.request().postDataJSON());
		return { json: { status: 'RequestSent' } };
	});
	await page.goto('/friends');

	await expect(page.getByTestId(`friend-${BOBBY.id}`)).toContainText('Bobby');
	await expect(page.getByTestId('friend-requests')).toHaveAttribute('href', 'https://eternaltwin.org/friends');
	await expect(page.getByTestId('menu-badge')).toHaveText('3');

	await page.locator('.friends .add .trigger').click();
	await page.getByPlaceholder("Chercher un membre d'Eternaltwin...").fill('zo');
	await page.getByText('Zoe', { exact: true }).click();
	await expect(page.getByText("Demande d'ami envoyée à Zoe.")).toBeVisible();
	expect(actions).toEqual([{ action: 'Request' }]);
});

test('a message is written on Eternaltwin, and what others wrote carries no script', async ({ page, player }) => {
	const me = { id: player.id, name: player.name, isPlayer: true };
	const thread = {
		id: 'bbbbbbbb-0000-4000-8000-000000000001',
		title: 'Salut',
		lastMessageAt: '2026-12-01T10:00:00.000Z',
		messageCount: 1,
		unreadCount: 0,
		isPinned: false,
		isArchived: false,
		participants: [me, BOBBY]
	};
	const created: unknown[] = [];
	await answer(page, '/friends', () => ({ json: [BOBBY] }));
	await answer(page, '/grammar', () => ({ json: GRAMMAR }));
	await answer(page, '/threads*', route => {
		if (route.request().method() === 'GET') {
			return { json: { offset: 0, limit: 20, count: created.length, items: created.length > 0 ? [thread] : [] } };
		}
		created.push(route.request().postDataJSON());
		return { json: { thread, refused: [] } };
	});
	await answer(page, `/threads/${thread.id}`, () => ({
		json: {
			thread,
			pinned: null,
			canWrite: true,
			grammar: GRAMMAR,
			messages: [
				{
					id: 'cccccccc-0000-4000-8000-000000000001',
					number: 1,
					author: BOBBY,
					createdAt: thread.lastMessageAt,
					html: '<strong>Coucou</strong><img src=x onerror="window.hacked = true">'
				}
			]
		}
	}));
	await page.goto('/friends');
	await page.getByTestId(`friend-${BOBBY.id}`).getByRole('button', { name: 'Écrire' }).click();

	const dialog = page.getByRole('dialog');
	await expect(dialog.getByTestId('recipients')).toContainText('Bobby');
	await dialog.getByLabel('Titre de la conversation').fill('Salut');
	await dialog.locator('#message').fill('Coucou');
	await dialog.getByRole('button', { name: 'Envoyer le message' }).click();

	await expect(dialog.getByTestId('etwin-messages').locator('strong')).toHaveText('Coucou');
	await expect(dialog.getByTestId(`thread-${thread.id}`)).toContainText('Bobby');
	expect(created).toEqual([{ title: 'Salut', body: 'Coucou', recipients: [BOBBY.id] }]);
	expect(await page.evaluate(() => 'hacked' in window)).toBe(false);
});

test('the conversations of the game can still be read, not answered', async ({ page, db, player, createPlayer }) => {
	const other = await createPlayer();
	await db.conversation.create({
		data: {
			title: 'Vieux souvenirs',
			createdById: other.id,
			createdByName: other.name,
			participants: { create: [player, other].map(({ id, name }) => ({ playerId: id, playerName: name })) },
			messages: { create: { content: 'Bonjour à tous', senderId: other.id, senderName: other.name } }
		}
	});
	// No token of Eternaltwin for the players of the tests: its tab asks to sign in, the old one does not need it
	await answer(page, '/threads*', () => ({ status: 403, body: 'eternaltwinReauthorize' }));
	await page.goto('/');
	await page.locator('#topBar .playerBadge').click();
	await page.getByTestId('menu-messages').click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByTestId('social-notice')).toBeVisible();

	await dialog.getByTestId('old-messages').click();
	await dialog.getByText('Vieux souvenirs').click();
	await expect(dialog.getByText('Bonjour à tous')).toBeVisible();
	await expect(dialog.getByText('Répondre', { exact: true })).toHaveCount(0);
	await expect(dialog.getByText('Écrire', { exact: true })).toHaveCount(0);
});
