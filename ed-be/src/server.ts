import express from 'express';

import bodyParser from 'body-parser';
import cors from 'cors';
import 'reflect-metadata';
import { scheduleEndedOffersExpiration, scheduleOffersExpiration } from './business/offerService.js';
import { itinerantMerchant } from './cron/itinerantMerchant.js';
import { scheduleProspector } from './cron/clanWarProspector.js';
import { GLOBAL, ServerContext } from './context.js';
import { readyCheck } from './middleware/readyCheck.js';
import initRoutes from './routes/index.js';
import lockMiddleware from './middleware/lock.js';
import { ignoreForeignCookies } from './utils/server/session.js';
import './i18n.js';

import {
	checkIfWsClientsAreAlive,
	connectUserToWsChannel,
	disconnectWsUser,
	processWsIncomingMessage,
	sendWsReady,
	setWebSocketServer,
	setWsConnectionToAlive
} from './business/serverEventService.js';
import { RawData, WebSocketServer } from 'ws';
import { WebSocketCustom } from '@drpg/core/models/serverEvents/WebSocketCustom';
import { WebSocketServerCustom } from '@drpg/core/models/serverEvents/WebSocketServerCustom';
import { IncomingMessage } from 'http';
import { flushAllRuns } from './dao/dungeonRunDao.js';
import { startActivitySync } from './business/eternaltwinActivityService.js';
import { checkBans } from './cron/checkBans.js';
import { purgeFightArchives } from './cron/purgeFightArchives.js';
import { scheduleEventClosure } from './cron/eventClosure.js';
import TournamentManager from './utils/tournamentManager.js';
import { prisma } from './prisma.js';
import { resumeTournaments } from './business/forceBruteService.js';
import { scheduleAtStart } from './business/scheduleService.js';
import { schedulePollExpiration } from './business/newsService.js';
import { scheduleWarExpiration } from './business/clanWar.js';
import { scheduleWarEventClosure } from './business/clanWarClosureService.js';
import { runChampionshipJob, scheduleClanChampionship } from './business/clanChampionshipService.js';
import { championshipTick, startChampionshipTicker } from './business/clanChampionshipMatchService.js';
import { scheduleDinozEndOfUnavailability } from './business/dinozService.js';

// Surcharge les requêtes Express pour avoir le playerId
declare global {
	namespace Express {
		interface User {
			playerId?: string;
			isAdmin?: boolean;
		}

		interface Request {
			auth?: User;
		}
	}
}

export function main(cx: ServerContext) {
	cx.logger.log(`Server started`);

	const app = express();
	const { port, wssPort } = cx.config;

	// The API is public, but only the game itself may send the session cookie along
	app.use(
		cors((req, callback) => {
			const { origin } = cx.config.selfUrl;
			callback(null, req.headers.origin === origin ? { origin, credentials: true } : { origin: '*' });
		})
	);
	app.use(ignoreForeignCookies);
	app.use(bodyParser.json());
	app.use(
		bodyParser.urlencoded({
			extended: true
		})
	);
	app.use(lockMiddleware);
	app.use(readyCheck);

	// Dungeon runs are write-back cached (dungeonRunDao), so a shutdown that skips
	// this rewinds every in-progress run by up to FLUSH_MS of movement.
	for (const signal of ['SIGTERM', 'SIGINT'] as const) {
		process.once(signal, () => {
			flushAllRuns()
				.catch((error: Error) => cx.logger.error(`Failed to flush dungeon runs on ${signal}: ${error}`))
				.finally(() => process.exit(0));
		});
	}

	app.listen(port, () => {
		cx.logger.info(`Server listening on port ${port}`);

		const wss = new WebSocketServer({ port: wssPort });
		setWebSocketServer(wss as WebSocketServerCustom);
		handleWsEvents(wss);

		/*// Trigger daily job
		dailyJob(cx.prisma)().catch((error: Error) => {
			cx.discord.sendError(error);
		});

		// Initialize daily scheduler
		schedule.scheduleJob('0 0 * * *', dailyJob(cx.prisma));

		// Start worker queue
		startJob(cx.prisma).catch((error: Error) => {
			cx.discord.sendError(error);
		});*/
	});

	// Each startup task is awaited by its own catch: one that rejects is logged instead of stopping the server
	const startupTask = (name: string, task: () => unknown) => {
		Promise.resolve()
			.then(task)
			.catch((error: unknown) => cx.logger.error(`Startup task ${name} failed: ${error}`));
	};
	startupTask('scheduleAtStart', () => scheduleAtStart());
	itinerantMerchant().start();
	checkBans().start();
	purgeFightArchives().start();
	startActivitySync();

	startupTask('scheduleDinozEndOfUnavailability', () => scheduleDinozEndOfUnavailability());
	startupTask('scheduleOffersExpiration', () => scheduleOffersExpiration());
	startupTask('scheduleEndedOffersExpiration', () => scheduleEndedOffersExpiration());
	startupTask('schedulePollExpiration', () => schedulePollExpiration());
	startupTask('scheduleWarExpiration', () => scheduleWarExpiration());
	startupTask('scheduleWarEventClosure', () => scheduleWarEventClosure());
	scheduleClanChampionship().catch((error: Error) => {
		cx.discord.sendError(error);
	});
	startChampionshipTicker().start();
	void runChampionshipJob('championshipTick', () => championshipTick())();
	startupTask('scheduleProspector', () => scheduleProspector());
	startupTask('scheduleEventClosure', () => scheduleEventClosure());
	startupTask('TournamentManager.resume', () => TournamentManager.resume(prisma));
	startupTask('resumeTournaments', () => resumeTournaments());

	initRoutes(app, cx.config);
}

/**
 * Initialize the global context, then run `main`
 */
export function mainWrapper() {
	// Note: We don't dispose the global context since the server is expected to
	// run forever
	main(GLOBAL);
}

function handleWsEvents(wss: WebSocketServer) {
	wss.on('connection', async (ws: WebSocketCustom, req: IncomingMessage) => {
		// Before the first await: an unhandled 'error' event would crash the process.
		ws.on('close', () => {
			try {
				disconnectWsUser(ws);
			} catch (err) {
				console.error('Cannot close ws connection.', err);
			}
		});
		ws.on('pong', () => setWsConnectionToAlive(ws));
		ws.on('error', () => disconnectWsUser(ws));

		try {
			await connectUserToWsChannel(ws, req);
		} catch (err) {
			ws.close();
			return;
		}

		ws.on('message', async (data: RawData) => {
			try {
				await processWsIncomingMessage(wss as WebSocketServerCustom, ws.id, data);
			} catch (err) {
				console.error(err);
				disconnectWsUser(ws);
				ws.close();
			}
		});

		// Closed while registering: its close handler ran before there was anything to clean.
		if (ws.readyState !== ws.OPEN) {
			disconnectWsUser(ws);
			return;
		}
		sendWsReady(ws);
	});

	const interval = setInterval(() => checkIfWsClientsAreAlive(wss as WebSocketServerCustom), 30000);

	wss.on('close', () => clearInterval(interval));
}
