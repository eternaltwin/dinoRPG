import { ClanEventType } from '@drpg/prisma';
import {
	ClanEventConfig,
	ClanChampionshipEventConfig,
	ClanWarEventConfig
} from '@drpg/core/models/clan/clanEventConfig';
import { getClanWarSettings, rosterLockStart } from '@drpg/core/models/clan/clanWarSettings';
import { ExpectedError } from '@drpg/core/utils/ExpectedError';
import { prisma, PismaClientLocal } from '../prisma.js';
import translate from '../utils/server/translate.js';
import type { LocalTransactionClient } from '../dao/clansDao.js';

type Tx = PismaClientLocal | LocalTransactionClient;

/** War code must only ever see war events. */
export const WAR_EVENT_TYPES: ClanEventType[] = [ClanEventType.war, ClanEventType.mana_war];

export function parseEventConfig(event: { config: string }): ClanEventConfig {
	return JSON.parse(event.config) as ClanEventConfig;
}

/** War event in progress: startDate <= now < endDate, and not closed. */
export async function findActiveWarEvent(tx: Tx = prisma) {
	const now = new Date();
	return tx.clanEvent.findFirst({
		where: {
			AND: [{ endDate: { gt: now } }, { startDate: { lte: now } }],
			eventType: { in: WAR_EVENT_TYPES },
			closedAt: null
		}
	});
}

/** Latest championship that is still in registration or running phase. */
export async function findActiveChampionshipEvent(tx: Tx = prisma) {
	const event = await tx.clanEvent.findFirst({
		where: { eventType: ClanEventType.championship },
		orderBy: { startDate: 'desc' }
	});
	if (!event) return null;
	const config = parseEventConfig(event) as ClanChampionshipEventConfig;
	return config.phase === 'registration' || config.phase === 'running' ? event : null;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long a finished championship stays visible (board, results). */
export const RESULT_VISIBLE_DAYS = 7;

/** The active championship, else the latest one while its results are still visible. */
export async function findVisibleChampionshipEvent(tx: Tx = prisma) {
	const active = await findActiveChampionshipEvent(tx);
	if (active) return active;
	const latest = await tx.clanEvent.findFirst({
		where: { eventType: ClanEventType.championship },
		orderBy: { startDate: 'desc' }
	});
	if (latest && latest.endDate && latest.endDate.getTime() > Date.now() - RESULT_VISIBLE_DAYS * DAY_MS) return latest;
	return null;
}

/** The war event in progress, else the last closed one while its results are still visible. */
export async function findVisibleWarEvent(tx: Tx = prisma) {
	const active = await findActiveWarEvent(tx);
	if (active) return active;
	return tx.clanEvent.findFirst({
		where: {
			eventType: { in: WAR_EVENT_TYPES },
			closedAt: { not: null },
			endDate: { gt: new Date(Date.now() - RESULT_VISIBLE_DAYS * DAY_MS) }
		},
		orderBy: { endDate: 'desc' }
	});
}

/**
 * True when the members of the clan cannot change any more: it takes part in a war event whose last days
 * (rosterLockDays) have begun. The lock holds until the closure, which pays the members of that moment.
 */
export async function isClanRosterLockedByWar(clanId: number, tx: Tx = prisma): Promise<boolean> {
	const now = new Date();
	const event = await tx.clanEvent.findFirst({
		where: { eventType: { in: WAR_EVENT_TYPES }, startDate: { lte: now }, closedAt: null },
		orderBy: { endDate: 'desc' }
	});
	if (!event) return false;
	const settings = getClanWarSettings(parseEventConfig(event) as ClanWarEventConfig);
	if (settings.rosterLockDays === 0 || now < rosterLockStart(event.endDate, settings)) return false;
	const ranking = await tx.clanWarRanking.findUnique({
		where: { clanId_eventId: { clanId, eventId: event.id } },
		select: { id: true }
	});
	return ranking !== null;
}

/** Shared advisory-lock key serialising every clan event creation (check + create must be atomic). */
export const CLAN_EVENT_CREATION_LOCK = 748201;

/** Takes the transaction-scoped advisory lock guarding clan event creation. */
export async function lockClanEventCreation(tx: LocalTransactionClient): Promise<void> {
	await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CLAN_EVENT_CREATION_LOCK})`;
}

/** War and championship are exclusive: refuse any clan event overlapping or scheduled after `start`. */
export async function assertNoClanEventOverlap(start: Date, tx: Tx = prisma): Promise<void> {
	const other = await tx.clanEvent.findFirst({ where: { endDate: { gt: start } } });
	if (other || (await findActiveChampionshipEvent(tx))) {
		throw new ExpectedError(translate('clanEvent.overlap'));
	}
}
