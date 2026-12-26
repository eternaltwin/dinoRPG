import type { ClanEvent, Player } from '@drpg/prisma';
import type { ClanWarEventConfig } from '@drpg/core/models/clan/clanEventConfig';
import { getClanWarSettings, lastDeclarationDate, rosterLockStart } from '@drpg/core/models/clan/clanWarSettings';
import type { WarEventState } from '@drpg/core/returnTypes/ClanWar';
import { ExpectedError } from '@drpg/core/utils/ExpectedError';
import translate from '../utils/server/translate.js';
import { findActiveWarEvent, findVisibleWarEvent } from './clanEventService.js';

/** War event to show: the one in progress, else the last one while its results are shown. */
export async function eventState(): Promise<WarEventState | undefined> {
	const event = await findVisibleWarEvent();
	if (!event) {
		return undefined;
	}
	const { settings } = parseWarEvent(event);
	const now = new Date();
	return {
		id: event.id,
		startDate: event.startDate,
		endDate: event.endDate,
		active: !event.closedAt && event.startDate <= now && now < event.endDate,
		settings,
		rosterLockAt: rosterLockStart(event.endDate, settings),
		lastDeclarationAt: lastDeclarationDate(event.endDate, settings)
	};
}

export type CurrentWarEvent = ReturnType<typeof parseWarEvent>;

export function parseWarEvent(event: Pick<ClanEvent, 'id' | 'endDate' | 'config'>) {
	const config = JSON.parse(event.config) as ClanWarEventConfig;
	return { id: event.id, endDate: event.endDate, config, settings: getClanWarSettings(config) };
}

/** The war event in progress, required by every action of the war. */
export async function currentWar(user?: Pick<Player, 'lang'>): Promise<CurrentWarEvent> {
	const event = await findActiveWarEvent();
	if (!event) {
		throw new ExpectedError(translate('clanWar.noEvent', user));
	}
	return parseWarEvent(event);
}
