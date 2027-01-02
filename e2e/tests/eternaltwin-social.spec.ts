import type { Page, Route } from '@playwright/test';
import { FRONT_URL } from '../support/env.js';
import { expect, test } from '../support/fixtures.js';

/** There is no Eternaltwin in these tests: the answers of our own backend about it are written here. */
const SOCIAL = '**/api/v1/eternaltwin-social';
const CORS = { 'access-control-allow-origin': FRONT_URL, 'access-control-allow-credentials': 'true' };
const PHONE = { width: 360, height: 740 };
const user = (id: string, name: string) => ({ type: 'User', id, display_name: { current: { value: name } } });
const BOBBY = user('28dbb0bf-0fdc-40fe-ae5a-dde193f9fea8', 'Bobby');
const FRIENDS = { items: [{ user: BOBBY, created_at: '2026-12-01T10:00:00.000Z', uses_app: false }] };
const GRAMMAR = {
	...Object.fromEntries(
		'admin animation announcement bad big code collapse emphasis list mod quote rp sidenote spoiler strong strikethrough underline user'
			.split(' ')
			.map(flag => [flag, true])
	),
	depth: 4,
	icons: [],
	links: ['https']
};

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

test('a profile shows the avatar and the title of Eternaltwin, or neither without it', async ({ page, player }) => {
	await page.goto(`/player/${player.id}`);
	const card = page.locator('.profil').filter({ hasText: 'Profil DinoRPG' });
	const identity = card.getByTestId('eternaltwin-identity');
	// Eternaltwin is out of reach
	await expect(card).toContainText(player.name);
	await expect(identity).toHaveCount(0);

	const avatar = `https://eternaltwin.org/avatars/${player.id}`;
	await page.route(`${avatar}?size=200`, route =>
		route.fulfill({
			contentType: 'image/svg+xml',
			body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200"/></svg>'
		})
	);
	await answer(page, `/users/${player.id}/profile`, () => ({
		json: { avatarUrl: avatar, title: { 'fr-FR': 'Grand éleveur', 'en-US': 'Great breeder' } }
	}));
	await page.reload();
	await expect(identity.getByText('Grand éleveur')).toBeVisible();
	await expect(identity.getByRole('img')).toHaveAttribute('src', `${avatar}?size=200`);
	await expect(identity.getByRole('link')).toHaveAttribute('href', `https://eternaltwin.org/users/${player.id}`);
	await expect(identity.getByRole('img')).toHaveCSS('width', '100px');

	// The menu of a player has them too, smaller
	await card.locator('.user-component').click();
	const menu = page.locator('.player-menu');
	await expect(menu.getByText('Grand éleveur')).toBeVisible();
	const small = menu.getByTestId('eternaltwin-identity').getByRole('img');
	await expect(small).toHaveAttribute('src', `${avatar}?size=200`);
	await expect(small).toHaveCSS('width', '50px');
});

test('the friends are listed, and a member can be added', async ({ page, player: _player }) => {
	const actions: unknown[] = [];
	await answer(page, '/friends', () => ({ json: FRIENDS }));
	await answer(page, '/summary', () => ({
		json: {
			user: { ...BOBBY, url: 'https://eternaltwin.org/users/x' },
			notifications: null,
			messages: { unread_thread_count: 2, url: 'https://eternaltwin.org/messages' },
			friends: { received_request_count: 1, url: 'https://eternaltwin.org/friends' }
		}
	}));
	await answer(page, '/users?*', () => ({
		json: [{ id: 'aaaaaaaa-0000-4000-8000-000000000001', name: 'Zoe', url: 'https://eternaltwin.org/users/x' }]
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
	const thread = {
		id: 'bbbbbbbb-0000-4000-8000-000000000001',
		title: 'Salut',
		created_at: '2026-12-01T10:00:00.000Z',
		last_message_at: '2026-12-01T10:00:00.000Z',
		message_count: 1,
		// Not the name of the player: `-` is not allowed in those of Eternaltwin
		participants: [user(player.id, 'Alice'), BOBBY].map((member, i) => ({
			user: member,
			is_founder: i === 0,
			is_removed: false
		})),
		self: { is_founder: true, is_removed: false, is_archived: false, is_pinned: false, unread_count: 0 }
	};
	const created: unknown[] = [];
	await answer(page, '/friends', () => ({ json: FRIENDS }));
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
			players: [player.id],
			page: {
				thread,
				pinned: null,
				can_write: true,
				grammar: GRAMMAR,
				messages: [
					{
						id: 'cccccccc-0000-4000-8000-000000000001',
						number: 1,
						author: BOBBY,
						created_at: thread.last_message_at,
						html: '<strong>Coucou</strong><img src=x onerror="window.hacked = true">',
						is_pinned: false,
						is_collapsed: false
					}
				]
			}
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
