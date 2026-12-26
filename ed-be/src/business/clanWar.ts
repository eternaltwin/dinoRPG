import { ClanMemberRight } from '@drpg/core/models/enums/ClanMemberRight';
import { WAR_ENDING_ALERT_HOURS } from '@drpg/core/models/clan/clanWar';
import { ExpectedError } from '@drpg/core/utils/ExpectedError';
import { LogType } from '@drpg/prisma';
import { UnavailableReason } from '@drpg/prisma/enums';
import { Request } from 'express';
import { LOGGER } from '../context.js';
import { playerHasRightRequest } from '../dao/clansDao.js';
import { createLog } from '../dao/logDao.js';
import { auth } from '../dao/playerDao.js';
import { prisma } from '../prisma.js';
import translate from '../utils/server/translate.js';
import { currentWar } from './clanWarEvent.js';
import { resumeRepairs } from './clanWarRepair.js';
import { alertWarEnding, resolveClanWar, resolveExpiredWar, scheduleWarJobs } from './clanWarResolution.js';

// Entry point of the war of the clans, split by subject
export { attackCastle, computeDefenderTeam } from './clanWarAssault.js';
export {
	addDefender,
	buildClanCastle,
	castleStatus,
	getSortedDefenders,
	removeDefender,
	updateDefenseOrder
} from './clanWarCastle.js';
export { declareWar, previewWar } from './clanWarDeclaration.js';
export { buyClanShopItem, getClanShop } from './clanWarShop.js';
export { getWarDetails } from './clanWarDetails.js';
export { currentWar, eventState } from './clanWarEvent.js';
export { repairCastle } from './clanWarRepair.js';
export { closeEventWars } from './clanWarResolution.js';

/** Resumes at boot everything the war planned in memory: attack cooldowns, ends of war, alerts and repairs. */
export async function scheduleWarExpiration() {
	// The timers of the cooldowns are lost, whatever happened to the event since
	const dinozResting = await prisma.dinoz.updateMany({
		where: { unavailableReason: UnavailableReason.restingAttack },
		data: { unavailableReason: null }
	});
	LOGGER.log(`Reset attack timers for ${dinozResting.count} dinoz.`);

	// Even when no event is active any more: a war that expired while the server was down is resolved now
	// (node-schedule never fires a date already passed), the others are planned
	const unresolvedWars = await prisma.clanWar.findMany({ where: { winnerClanId: null } });

	const now = new Date();
	const alertLimit = new Date(now.getTime() + WAR_ENDING_ALERT_HOURS * 60 * 60 * 1000);
	for (const war of unresolvedWars) {
		if (war.endsAt <= now) {
			LOGGER.log(`War ${war.id} expired at ${war.endsAt}, resolving it now.`);
			await resolveExpiredWar(war.id);
			continue;
		}
		scheduleWarJobs(war.id, war.endsAt);
		LOGGER.log(`Scheduling war ${war.id} expiration at ${war.endsAt}`);
		if (war.endsAt <= alertLimit && !war.endingAlertSent) {
			await alertWarEnding(war.id).catch(err => LOGGER.error(`Cannot alert the end of war ${war.id}: ${err}`));
		}
	}

	await resumeRepairs();
}

/** Open wars of a clan (AttackStatus once serialized). */
export async function warStatus(req: Request) {
	const clanId = +req.params.clanId;

	return await prisma.clanWar.findMany({
		where: {
			OR: [{ attackerClanId: clanId }, { defenderClanId: clanId }],
			endsAt: { gt: new Date() },
			winnerClanId: null
		},
		select: {
			id: true,
			attacker: { select: { id: true, name: true } },
			defender: { select: { id: true, name: true } },
			assaultsStartAt: true,
			endsAt: true
		}
	});
}

export async function forfeitWar(req: Request) {
	const authed = await auth(req);
	await currentWar(authed);
	if (!authed.clanId) {
		throw new ExpectedError(translate('noClan', authed));
	}
	const hasRight = await playerHasRightRequest(authed.clanId, authed.id, ClanMemberRight.WAR_OFFICER);

	if (!hasRight) {
		throw new ExpectedError(translate('noRight', authed));
	}

	const war = await prisma.clanWar.findUnique({
		where: { id: req.params.warId, winnerClanId: null },
		select: { attackerClanId: true }
	});

	// Only the attacking clan can forfeit (forfeiting awards the win to the defender).
	if (!war || war.attackerClanId !== authed.clanId || !(await resolveClanWar(req.params.warId, 'forfeit'))) {
		throw new ExpectedError(translate('clanWar.notWar', authed));
	}
	await createLog(LogType.ClanWarForfeited, authed.id, undefined, req.params.warId, authed.clanId);
}
