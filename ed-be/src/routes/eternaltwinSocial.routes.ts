import { ETERNALTWIN_MESSAGE_LIMITS as LIMITS } from '@drpg/core/models/eternaltwin/EternaltwinSocial';
import { Request, Response, Router } from 'express';
import { body, param, query, validationResult, type ValidationChain } from 'express-validator';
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
route('get', '/games', [query('locale').isIn(['fr', 'en', 'de', 'es'])], req => getGames(String(req.query.locale)));

route('get', '/summary', [], getSummary);

route('get', '/users', [query('q').isString().trim().isLength({ min: 2, max: 64 })], searchUsers);

route('get', '/friends', [], getFriends);

route(
	'post',
	'/friends/:userId',
	// The only actions Eternaltwin takes from an application
	[param('userId').matches(UUID), body('action').isIn(['Request', 'Cancel'])],
	updateFriend
);

route('get', '/grammar', [], getGrammar);

route(
	'get',
	'/threads',
	[
		query('title').optional().isString().trim().isLength({ max: LIMITS.titleMax }),
		query('offset').optional().isInt({ min: 0 })
	],
	getThreads
);

route(
	'post',
	'/threads',
	[
		body('title').isString().trim().isLength({ min: LIMITS.titleMin, max: LIMITS.titleMax }),
		body('body').isString().isLength({ min: LIMITS.bodyMin, max: LIMITS.bodyMax }),
		body('recipients').isArray({ min: 1, max: LIMITS.members - 1 }),
		body('recipients.*').isString().matches(UUID)
	],
	createThread
);

route(
	'get',
	'/threads/:threadId',
	[param('threadId').matches(UUID), query('before').optional().isInt({ min: 1 })],
	getThread
);

route(
	'post',
	'/threads/:threadId/messages',
	[param('threadId').matches(UUID), body('body').isString().isLength({ min: LIMITS.bodyMin, max: LIMITS.bodyMax })],
	createMessage
);

export default routes;
