import { ServerAction } from '@drpg/prisma';
import { SseChannel } from '@drpg/core/models/serverEvents/SseChannel';
import { SseDataEnum } from '@drpg/core/models/serverEvents/SseData';
import type { ClanWarSettings } from '@drpg/core/models/clan/clanWarSettings';
import { scheduleJob } from '../utils/server/safeSchedule.js';
import { prisma } from '../prisma.js';
import { LOGGER } from '../context.js';
import { findActiveWarEvent } from '../business/clanEventService.js';
import { parseWarEvent } from '../business/clanWarEvent.js';
import { sendSseMessageToUserInChannel } from '../business/serverEventService.js';
import { getClansAtWarSince, getProspectorRankings, saveRanking, WAR_TRANSACTION } from '../dao/clanWarDao.js';
import { computeProspectorUpdate } from '../utils/warCalculation.js';
import { computeNextProspectorRun } from '../utils/date.js';

/**
 * Inspects the castle of every clan of an event. The rankings stay locked from their reading to their writing, so that
 * a war resolved meanwhile is not lost.
 */
async function visitCastles(eventId: string, settings: ClanWarSettings) {
	const activeSince = new Date(Date.now() - settings.prospectorActivityHours * 60 * 60 * 1000);
	return prisma.$transaction(async tx => {
		const rankings = await getProspectorRankings(tx, eventId);
		const activeClans = await getClansAtWarSince(tx, eventId, activeSince);
		const visits = [];
		for (const { clan, clanId, ...ranking } of rankings) {
			const standing = (clan.castle?.currentLife ?? 0) > 0;
			const update = computeProspectorUpdate(ranking, {
				standing,
				active: activeClans.has(clanId),
				reward: settings.prospectorReward
			});
			await saveRanking(tx, clanId, eventId, update);
			visits.push({ standing, reputation: update.reputation, members: clan.members });
		}
		return visits;
	}, WAR_TRANSACTION);
}

/**
 * The Prospector inspects every clan castle during an active war event. A standing castle earns a flat reputation
 * reward if its clan fought recently, a destroyed one an escalating penalty. It visits twice a day at a random time
 * inside a morning and an evening window, persisting its next visit in ServerState so it resumes across reboots.
 */
const prospector = async () => {
	const nextRun = computeNextProspectorRun();
	try {
		const event = await findActiveWarEvent();
		if (event) {
			const visits = await visitCastles(event.id, parseWarEvent(event).settings);
			for (const { standing, reputation, members } of visits) {
				for (const member of members) {
					sendSseMessageToUserInChannel(member.playerId, SseChannel.NOTIFICATION, {
						type: SseDataEnum.CLAN_PROSPECTOR,
						prospector: { standing, reputation }
					});
				}
			}

			LOGGER.log(`Prospector visited ${visits.length} castle(s)`);
		}

		await prisma.serverState.upsert({
			where: { action: ServerAction.prospector },
			update: { nextCheck: nextRun },
			create: { action: ServerAction.prospector, nextCheck: nextRun }
		});
	} catch (err) {
		LOGGER.error(`Prospector visit failed: ${err}`);
	}
	scheduleJob('prospector', nextRun, () => prospector());
};

/**
 * Resumes the Prospector at boot: runs immediately if its persisted visit is missing or overdue,
 * otherwise reschedules it for the stored time.
 */
const scheduleProspector = async () => {
	const state = await prisma.serverState.findUnique({ where: { action: ServerAction.prospector } });
	if (!state || state.nextCheck < new Date()) {
		await prospector();
	} else {
		scheduleJob('prospector', state.nextCheck, () => prospector());
	}
};

export { prospector, scheduleProspector };
