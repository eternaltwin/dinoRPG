import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { test as base, expect, type BrowserContext } from '@playwright/test';
import { PrismaClient } from '@drpg/prisma';
import { PrismaPg } from '@prisma/adapter-pg';
import { DATABASE_URL, FRONT_URL } from './env.js';

export type TestPlayer = {
	id: string;
	name: string;
};

type PlayerOptions = {
	tosAccepted?: boolean;
	money?: number;
};

type Fixtures = {
	db: PrismaClient;
	createPlayer: (options?: PlayerOptions) => Promise<TestPlayer>;
	/** A fresh player that has accepted the terms, with the browser already logged in as them. */
	player: TestPlayer;
	login: (player: TestPlayer) => Promise<void>;
};

/** Same session as a login: see ed-be/src/dao/sessionDao.ts and ed-be/src/utils/server/session.ts. */
export async function openSession(db: PrismaClient, context: BrowserContext, player: TestPlayer): Promise<void> {
	const secret = randomBytes(32).toString('base64url');
	await db.playerSession.create({
		data: {
			playerId: player.id,
			secretHash: createHash('sha256').update(secret).digest('hex'),
			expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
		}
	});
	await context.addCookies([
		{ name: 'drpg-session', value: `${player.id}.${secret}`, url: FRONT_URL, httpOnly: true },
		{ name: 'drpg-logged', value: '1', url: FRONT_URL }
	]);
}

export const test = base.extend<Fixtures, { workerDb: PrismaClient }>({
	workerDb: [
		async ({}, use) => {
			const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: DATABASE_URL }) });
			await use(db);
			await db.$disconnect();
		},
		{ scope: 'worker' }
	],

	db: async ({ workerDb }, use) => {
		await use(workerDb);
	},

	// Same rows as the OAuth sign-up in ed-be/src/business/oauthService.ts, minus the Eternaltwin token.
	// Players are left in place: logs and fight archives do not cascade, and each test gets its own player anyway.
	createPlayer: async ({ db }, use) => {
		await use(async ({ tosAccepted = true, money = 1_000_000 } = {}) => {
			const id = randomUUID();
			const player = await db.player.create({
				data: {
					id,
					name: `e2e-${id.slice(0, 8)}`,
					money,
					quetzuBought: 0,
					tosAccepted,
					ranking: { create: {} }
				}
			});
			return { id: player.id, name: player.name };
		});
	},

	login: async ({ context, db }, use) => {
		await use(player => openSession(db, context, player));
	},

	player: async ({ createPlayer, login }, use) => {
		const player = await createPlayer();
		await login(player);
		await use(player);
	}
});

export { expect };
