import { ExpectedError } from '@drpg/core/utils/ExpectedError';
import type { Request, Response, NextFunction } from 'express';
import sendError from '../utils/server/sendErrors.js';
import { readSessionCredentials } from '../utils/server/session.js';

const locks = new Map<string, NodeJS.Timeout>();

function deleteLock(key: string) {
	if (locks.has(key)) {
		clearTimeout(locks.get(key));
		locks.delete(key);
	}
}

/**
 * Key of the anti-burst lock. Built from what identifies the action, not from how the request spells it:
 * Express routes ignore the case of the path and accept `01` for `1` in numeric parameters, Postgres compares
 * UUIDs without case and HEAD runs the GET handler. Without this, each spelling got its own lock.
 * This lock only blunts bursts; concurrent requests are settled by the conditional writes of each action.
 */
export function lockKey(method: string, path: string, playerId: string) {
	const normalizedMethod = method.toUpperCase() === 'HEAD' ? 'GET' : method.toUpperCase();
	const normalizedPath = path
		.toLowerCase()
		.split('/')
		.filter(segment => segment.length > 0)
		.map(segment => (/^\d+$/.test(segment) ? String(Number(segment)) : segment))
		.join('/');
	return `${normalizedMethod}:${normalizedPath}:${playerId.trim().toLowerCase()}`;
}

export default function lockMiddleware(req: Request, res: Response, next: NextFunction) {
	const { method, path } = req;

	const credentials = readSessionCredentials(req);

	if (credentials) {
		const key = lockKey(method, path, credentials.playerId);

		if (locks.has(key)) {
			return sendError(res, new ExpectedError('Too many requests'));
		}

		locks.set(
			key,
			setTimeout(() => {
				deleteLock(key);
			}, 10000)
		);

		res.on('close', () => {
			deleteLock(key);
		});

		res.on('error', () => {
			deleteLock(key);
		});

		res.on('finish', () => {
			deleteLock(key);
		});
	}

	return next();
}
