import { $ForumGrammar } from '@eternaltwin/core/forum/forum-grammar';
import { $FriendActionResponse, $FriendsForApp } from '@eternaltwin/core/friend/friend';
import {
	$CreatedMessageThread,
	$MessageThreadListing,
	$MessageThreadPage,
	$PrivateMessage,
	BODY_MAX_LENGTH,
	BODY_MIN_LENGTH,
	MAX_PARTICIPANTS,
	TITLE_MAX_LENGTH,
	TITLE_MIN_LENGTH
} from '@eternaltwin/core/message/message';
import { $TopbarGames, $TopbarMe, $TopbarUsers, TOPBAR_USERS_MIN_LENGTH } from '@eternaltwin/core/topbar/topbar';
import { Request, Response, Router } from 'express';
import { body, param, query, validationResult, type ValidationChain } from 'express-validator';
import type { IoType } from 'kryo';
import { JSON_WRITER } from 'kryo-json/json-writer';
import { getEternaltwinProfile } from '../business/eternaltwinProfileService.js';
import {
	createMessage,
	createThread,
	getFriends,
	getGrammar,
	getSummary,
	getThread,
	getThreads,
	searchUsers,
	updateFriend
} from '../business/eternaltwinSocialService.js';
import { getGames } from '../business/eternaltwinTopbarService.js';
import { apiRoutes } from '../constants/index.js';
import sendError from '../utils/server/sendErrors.js';

const routes: Router = Router();

const commonPath: string = apiRoutes.eternaltwinSocial;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The wire format of Eternaltwin, that the interface reads with the same types. */
const toWire = <T>(type: IoType<T>, value: T): unknown => JSON.parse(type.write(JSON_WRITER, value));

/** A handler that answers in the wire format of Eternaltwin. */
const encode =
	<T>(type: IoType<T>, handler: (req: Request) => Promise<T>) =>
	async (req: Request): Promise<unknown> =>
		toWire(type, await handler(req));

/** Runs the validators, then answers with what `handler` returns. */
function route(
	method: 'get' | 'post',
	path: string,
	validators: ValidationChain[],
	handler: (req: Request) => Promise<unknown>
) {
	routes[method](`${commonPath}${path}`, validators, async (req: Request, res: Response) => {
		if (!validationResult(req).isEmpty()) {
			return res.status(400).json({ errors: validationResult(req) });
		}
		try {
			return res.status(200).json(await handler(req));
		} catch (err) {
			sendError(res, err);
		}
	});
}

// Public, shown to the visitors too. The languages of the game only: the answers are cached by language.
route(
	'get',
	'/games',
	[query('locale').isIn(['fr', 'en', 'de', 'es'])],
	encode($TopbarGames, req => getGames(String(req.query.locale)))
);

route('get', '/summary', [], async req => {
	const me = await getSummary(req);
	return me === null ? null : toWire($TopbarMe, me);
});

route(
	'get',
	'/users',
	[query('q').isString().trim().isLength({ min: TOPBAR_USERS_MIN_LENGTH, max: 64 })],
	encode($TopbarUsers, searchUsers)
);

route('get', '/users/:userId/profile', [param('userId').matches(UUID)], getEternaltwinProfile);

route('get', '/friends', [], encode($FriendsForApp, getFriends));

route(
	'post',
	'/friends/:userId',
	// The only actions Eternaltwin takes from an application
	[param('userId').matches(UUID), body('action').isIn(['Request', 'Cancel'])],
	encode($FriendActionResponse, updateFriend)
);

route('get', '/grammar', [], encode($ForumGrammar, getGrammar));

route(
	'get',
	'/threads',
	[
		query('title').optional().isString().trim().isLength({ max: TITLE_MAX_LENGTH }),
		query('offset').optional().isInt({ min: 0 })
	],
	encode($MessageThreadListing, getThreads)
);

route(
	'post',
	'/threads',
	[
		body('title').isString().trim().isLength({ min: TITLE_MIN_LENGTH, max: TITLE_MAX_LENGTH }),
		body('body').isString().isLength({ min: BODY_MIN_LENGTH, max: BODY_MAX_LENGTH }),
		body('recipients').isArray({ min: 1, max: MAX_PARTICIPANTS - 1 }),
		body('recipients.*').isString().matches(UUID)
	],
	encode($CreatedMessageThread, createThread)
);

route(
	'get',
	'/threads/:threadId',
	[param('threadId').matches(UUID), query('before').optional().isInt({ min: 1 })],
	async req => {
		const { page, players } = await getThread(req);
		return { page: toWire($MessageThreadPage, page), players };
	}
);

route(
	'post',
	'/threads/:threadId/messages',
	[param('threadId').matches(UUID), body('body').isString().isLength({ min: BODY_MIN_LENGTH, max: BODY_MAX_LENGTH })],
	encode($PrivateMessage, createMessage)
);

export default routes;
