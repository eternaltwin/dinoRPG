import { prisma } from '../prisma.js';
import { createSessionSecret, hashSessionSecret, SessionCredentials } from '../utils/server/session.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** A session ends after this long without playing... */
const IDLE_MS = 7 * DAY_MS;
/** ...and in any case this long after the login. */
const MAX_AGE_MS = 90 * DAY_MS;
/** The expiry moves at most once per this period, to spare a write per page. */
const RENEW_EVERY_MS = DAY_MS;

/** Opens a session: one per login, so each device has its own. Only the hash of the secret is stored. */
export async function createSession(playerId: string) {
	const now = new Date();
	// Logins are rare enough to carry the cleaning of the expired sessions of everyone
	await prisma.playerSession.deleteMany({ where: { expiresAt: { lte: now } } });
	const secret = createSessionSecret();
	const expiresAt = new Date(now.getTime() + IDLE_MS);
	await prisma.playerSession.create({ data: { playerId, secretHash: hashSessionSecret(secret), expiresAt } });
	return { credentials: { playerId, secret }, expiresAt };
}

/**
 * Pushes back the expiry of a session in use.
 * @returns the new expiry, or `null` if it did not move (renewed recently, at its maximum age, or closed)
 */
export async function renewSession({ playerId, secret }: SessionCredentials): Promise<Date | null> {
	const secretHash = hashSessionSecret(secret);
	const session = await prisma.playerSession.findUnique({ where: { secretHash, playerId } });
	if (!session) return null;
	const expiresAt = new Date(Math.min(Date.now() + IDLE_MS, session.createdAt.getTime() + MAX_AGE_MS));
	if (expiresAt.getTime() - session.expiresAt.getTime() < RENEW_EVERY_MS) return null;
	// Matches nothing if a logout closed the session meanwhile
	const { count } = await prisma.playerSession.updateMany({ where: { id: session.id }, data: { expiresAt } });
	return count === 1 ? expiresAt : null;
}

/** Closes one session (logout). The other devices of the player stay logged in. */
export async function deleteSession({ playerId, secret }: SessionCredentials): Promise<void> {
	await prisma.playerSession.deleteMany({ where: { playerId, secretHash: hashSessionSecret(secret) } });
}

/** Closes every session of a player, on every device. */
export async function deletePlayerSessions(playerId: string): Promise<void> {
	await prisma.playerSession.deleteMany({ where: { playerId } });
}
