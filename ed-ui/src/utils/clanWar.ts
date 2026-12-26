import type { WarEndReason, WarEventState } from '@drpg/core/returnTypes/ClanWar';
import type { ClanLite } from '@drpg/core/models/clan/clan';
import {
	DEFAULT_CLAN_WAR_SETTINGS,
	lastDeclarationDate,
	rosterLockStart
} from '@drpg/core/models/clan/clanWarSettings';
import { placeList } from '@drpg/core/models/place/PlaceList';

/** Event as received or kept in sessionStorage: a session opened before the rework only holds these two fields. */
export type RawWarEvent = Pick<WarEventState, 'id'> & { endDate: Date | string } & Partial<
		Omit<WarEventState, 'id' | 'endDate'>
	>;

/** Completes an event with the default rules, and turns its JSON dates back into dates. */
export function normalizeWarEvent(raw: RawWarEvent | null | undefined | ''): WarEventState | undefined {
	if (!raw || !raw.id) return undefined;
	const endDate = new Date(raw.endDate);
	if (isNaN(endDate.getTime())) return undefined;
	const settings = { ...DEFAULT_CLAN_WAR_SETTINGS, ...raw.settings };
	return {
		id: raw.id,
		startDate: new Date(raw.startDate ?? endDate),
		endDate,
		active: raw.active ?? true,
		settings,
		rosterLockAt: new Date(raw.rosterLockAt ?? rosterLockStart(endDate, settings)),
		lastDeclarationAt: new Date(raw.lastDeclarationAt ?? lastDeclarationDate(endDate, settings))
	};
}

/** Whether the war is being fought. The end is checked too: the state may date from the opening of the session. */
export function isWarActive(event: WarEventState | undefined): event is WarEventState & { active: true } {
	return !!event && event.active && event.endDate.getTime() > Date.now();
}

/** Whether the members of this clan can no longer change (the server checks it too). */
export function isRosterLocked(
	event: WarEventState | undefined,
	clan: Pick<ClanLite, 'clanWarRanking'> | undefined
): event is WarEventState & { active: true } {
	return (
		isWarActive(event) &&
		event.settings.rosterLockDays > 0 &&
		event.rosterLockAt.getTime() <= Date.now() &&
		!!clan?.clanWarRanking?.length
	);
}

const END_REASON_LABELS: Record<WarEndReason, string> = {
	castleDestroyed: 'castleDestroyed',
	forfeit: 'forfeit',
	expiration: 'timeout',
	stolen: 'stolen',
	eventClosed: 'eventClosed'
};

/** Translation key of the result of a war, `null` for a war in progress. */
export function warResultKey(endReason: string | null): string {
	if (endReason === null) return 'ranking.war.ongoing';
	return `ranking.war.${END_REASON_LABELS[endReason as WarEndReason] ?? endReason}`;
}

/** Translation key of the name of a place. */
export function placeNameKey(placeId: number): string {
	return `place.name.${Object.values(placeList).find(place => place.placeId === placeId)?.name}`;
}

export function formatWarDate(date: Date | string, locale: string): string {
	return new Date(date).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' });
}

export function formatWarDay(date: Date | string, locale: string): string {
	return new Date(date).toLocaleDateString(locale, { dateStyle: 'short' });
}

/** Change of the reputation, always with its sign. */
export function signedPoints(points: number): string {
	const rounded = Math.round(points);
	return rounded > 0 ? `+${rounded}` : String(rounded);
}
