import { randomUUID } from 'crypto';
import { prisma } from '../prisma.js';
import { runInTransaction } from './transaction.js';

export async function upsertToken(playerId: string, accessToken: string, scope: string, expiresAt: Date | null) {
	// The token was just confirmed by `auth/self` during the login: it counts as checked.
	const now = new Date();
	return prisma.playerEternaltwinToken.upsert({
		where: { playerId },
		create: { playerId, accessToken, scope, expiresAt, checkedAt: now },
		update: { accessToken, scope, expiresAt, obtainedAt: now, checkedAt: now }
	});
}

export type EternaltwinToken = Awaited<ReturnType<typeof getToken>>;
export async function getToken(playerId: string) {
	return prisma.playerEternaltwinToken.findUnique({ where: { playerId } });
}

export async function deleteToken(playerId: string) {
	await prisma.playerEternaltwinToken.deleteMany({ where: { playerId } });
}

/**
 * Takes the right to check the token of a player against Eternaltwin, if it was not checked since
 * `checkedBefore`. Only one of several concurrent requests matches, so Eternaltwin is asked once.
 * @returns the access token to check, or `null` if another request already took the check (or there is no token)
 */
export async function claimTokenCheck(playerId: string, checkedBefore: Date): Promise<string | null> {
	const { count } = await prisma.playerEternaltwinToken.updateMany({
		where: { playerId, OR: [{ checkedAt: null }, { checkedAt: { lt: checkedBefore } }] },
		data: { checkedAt: new Date() }
	});
	if (count !== 1) {
		return null;
	}
	return (await getToken(playerId))?.accessToken ?? null;
}

/**
 * Eternaltwin rejected `accessToken`: forgets it and revokes every session of the player, as a
 * logout does. Nothing is revoked if a different token replaced it meanwhile (the player logged in
 * again); it is revoked if the token is already gone (e.g. dropped by the forum client on a 401).
 * @returns `true` if the sessions were revoked
 */
export async function revokeSessionForRejectedToken(playerId: string, accessToken: string): Promise<boolean> {
	return runInTransaction(async tx => {
		await tx.playerEternaltwinToken.deleteMany({ where: { playerId, accessToken } });
		if (await tx.playerEternaltwinToken.findUnique({ where: { playerId }, select: { playerId: true } })) {
			return false;
		}
		await tx.player.update({ where: { id: playerId }, data: { connexionToken: randomUUID() } });
		return true;
	});
}
