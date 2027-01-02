import type { EternaltwinProfile } from '@drpg/core/models/eternaltwin/EternaltwinProfile';
import { $UserActivity } from '@eternaltwin/core/activity/activity';
import { Request } from 'express';
import urlJoin from 'url-join';
import { GLOBAL, LOGGER } from '../context.js';
import { auth } from '../dao/playerDao.js';
import { getPublic } from './eternaltwinPublicApi.js';

/**
 * Without a token, Eternaltwin only gives the title of the members who show it to everyone.
 * It only decorates a profile: without an answer, the profile is shown without.
 */
async function getTitle(userId: string): Promise<Record<string, string> | null> {
	try {
		const { title } = await getPublic(`api/v1/activity/users/${userId}`, $UserActivity);
		return title === null ? null : Object.fromEntries(title);
	} catch (error) {
		LOGGER.error(`Failed to read the title of a member of Eternaltwin: ${error}`);
		return null;
	}
}

/**
 * The avatar and the title that a player chose on Eternaltwin: their id is the same there.
 *
 * The address of an avatar is fixed and made from the id, as Eternaltwin documents it: the `avatar_url` of its
 * API is the same one, but came in a later version than the avatars.
 */
export async function getEternaltwinProfile(req: Request): Promise<EternaltwinProfile> {
	await auth(req);
	const { userId } = req.params;
	return {
		avatarUrl: urlJoin(GLOBAL.config.eternaltwin.publicUrl, 'avatars', userId),
		title: await getTitle(userId)
	};
}
