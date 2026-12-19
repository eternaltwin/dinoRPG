import { Request } from 'express';
import { auth } from '../dao/playerDao.js';
import { getConversation, getConversationsWithPlayer, getMoreMessages } from '../dao/messagerieDao.js';
import { ExpectedError } from '@drpg/core/utils/ExpectedError';
import translate from '../utils/server/translate.js';
import { readNotificationFromMessages } from '../dao/notificationDao.js';

/**
 * The conversations written in the game before it used the private messages of Eternaltwin
 * (`eternaltwinSocialService.ts`). They can only be read.
 */

export async function getMyConversation(req: Request) {
	const authed = await auth(req);
	return await getConversationsWithPlayer(authed.id);
}

export async function getFullConversattion(req: Request) {
	const authed = await auth(req);
	const conversation = await getConversation(req.params.thread);

	if (!conversation.participants.map(p => p.player?.id).includes(authed.id)) {
		throw new ExpectedError(translate(`notInConversation`, authed));
	}

	await readNotificationFromMessages(authed.id, conversation.id);

	return conversation;
}

export async function loadMessages(req: Request) {
	const authed = await auth(req);
	const conversation = await getMoreMessages(req.params.thread, +req.params.page);

	if (!conversation.participants.map(p => p.playerId).includes(authed.id)) {
		throw new ExpectedError(translate(`notInConversation`, authed));
	}

	return conversation;
}
