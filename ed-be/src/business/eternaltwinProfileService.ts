import type { EternaltwinProfile } from '@drpg/core/models/eternaltwin/EternaltwinProfile';
import { $UserActivity } from '@eternaltwin/core/activity/activity';
import { $User } from '@eternaltwin/core/user/user';
import { Request } from 'express';
import { LOGGER } from '../context.js';
import { auth } from '../dao/playerDao.js';
import { getPublic, isWebUrl } from './eternaltwinPublicApi.js';

/** Only decorates a profile: without an answer from Eternaltwin, it is shown without. */
async function orNull<T>(what: string, value: Promise<T | null>): Promise<T | null> {
	try {
		return await value;
	} catch (error) {
		LOGGER.error(`Failed to read the ${what} of a member of Eternaltwin: ${error}`);
		return null;
	}
}

async function getAvatarUrl(userId: string): Promise<string | null> {
	const { avatarUrl } = await getPublic(`api/v1/users/${userId}`, $User);
	return avatarUrl !== undefined && isWebUrl(avatarUrl) ? avatarUrl : null;
}

/** Without a token, Eternaltwin only gives the title of the members who show it to everyone. */
async function getTitle(userId: string): Promise<Record<string, string> | null> {
	const { title } = await getPublic(`api/v1/activity/users/${userId}`, $UserActivity);
	return title === null ? null : Object.fromEntries(title);
}

/** The avatar and the title that a player chose on Eternaltwin: their id is the same there. */
export async function getEternaltwinProfile(req: Request): Promise<EternaltwinProfile> {
	await auth(req);
	const { userId } = req.params;
	const [avatarUrl, title] = await Promise.all([
		orNull('avatar', getAvatarUrl(userId)),
		orNull('title', getTitle(userId))
	]);
	return { avatarUrl, title };
}
