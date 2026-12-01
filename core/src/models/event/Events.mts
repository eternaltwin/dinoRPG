export enum GameEvent {
	CHRISTMAS = 'CHRISTMAS',
	VALENTINE = 'VALENTINE'
}

export type EventDetails = {
	name: GameEvent;
	start: {
		month: number;
		day: number;
	};
	end: {
		month: number;
		day: number;
	};
	softCap: number;
};

export const Events: Record<GameEvent, EventDetails> = {
	[GameEvent.CHRISTMAS]: {
		name: GameEvent.CHRISTMAS,
		start: {
			month: 12,
			day: 1
		},
		end: {
			month: 12,
			day: 26
		},
		softCap: 100
	},
	[GameEvent.VALENTINE]: {
		name: GameEvent.VALENTINE,
		start: {
			month: 2,
			day: 13
		},
		end: {
			month: 2,
			day: 15
		},
		softCap: 100
	}
};

/** An active event occurrence, tagged with the season (year) it started in. */
export type ActiveEvent = EventDetails & { season: number };

const monthDay = (month: number, day: number) => month * 100 + day;

const resolveEvent = (event: GameEvent | EventDetails): EventDetails =>
	typeof event === 'string' ? Events[event] : event;

/** True when the event window goes past December 31st (e.g. Dec 20 → Jan 5). */
const crossesYear = (event: EventDetails) =>
	monthDay(event.end.month, event.end.day) < monthDay(event.start.month, event.start.day);

/**
 * Season of an event occurrence: the year in which the occurrence containing (or, for a window inside a
 * single year, the occurrence of the year of) `date` started. For a window crossing the year, a date in
 * January belongs to the season that started the previous December.
 * Uses the server local time, like `currentEvents`.
 */
export function getEventSeason(event: GameEvent | EventDetails, date: Date = new Date()): number {
	const details = resolveEvent(event);
	const year = date.getFullYear();
	if (!crossesYear(details)) {
		return year;
	}
	const today = monthDay(date.getMonth() + 1, date.getDate());
	return today >= monthDay(details.start.month, details.start.day) ? year : year - 1;
}

/** True when `date` (server local time) is inside the event window, bounds included. */
export function isEventActive(event: GameEvent | EventDetails, date: Date = new Date()): boolean {
	const details = resolveEvent(event);
	const today = monthDay(date.getMonth() + 1, date.getDate());
	const start = monthDay(details.start.month, details.start.day);
	const end = monthDay(details.end.month, details.end.day);
	if (crossesYear(details)) {
		return today >= start || today <= end;
	}
	return today >= start && today <= end;
}

/** Events active at `date` (server local time), each with the season of its current occurrence. */
export const currentEvents = (date: Date = new Date()): ActiveEvent[] =>
	Object.values(Events)
		.filter(event => isEventActive(event, date))
		.map(event => ({ ...event, season: getEventSeason(event, date) }));

/**
 * First instant after the occurrence of `season`: midnight (server local time) of the day following the
 * last day of the window, e.g. Dec 27 00:00 for the Christmas occurrence of that year.
 */
export function getEventClosureDate(event: GameEvent | EventDetails, season: number): Date {
	const details = resolveEvent(event);
	const endYear = crossesYear(details) ? season + 1 : season;
	// Date rolls the day over to the next month/year when needed
	return new Date(endYear, details.end.month - 1, details.end.day + 1);
}
