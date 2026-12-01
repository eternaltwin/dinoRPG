import { describe, it, expect, vi, afterEach } from 'vitest';
import {
	currentEvents,
	EventDetails,
	Events,
	GameEvent,
	getEventSeason,
	isEventActive
} from '@drpg/core/models/event/Events';

// Server local time, like the code under test
const at = (year: number, month: number, day: number) => new Date(year, month - 1, day, 12);

// Synthetic window crossing the year (Dec 20 → Jan 5)
const newYear: EventDetails = {
	name: GameEvent.CHRISTMAS,
	start: { month: 12, day: 20 },
	end: { month: 1, day: 5 },
	softCap: 100
};

afterEach(() => {
	vi.useRealTimers();
});

describe('getEventSeason', () => {
	it('is the current year for a window inside the year', () => {
		expect(getEventSeason(GameEvent.CHRISTMAS, at(2025, 12, 10))).toBe(2025);
		expect(getEventSeason(GameEvent.CHRISTMAS, at(2026, 12, 1))).toBe(2026);
		expect(getEventSeason(GameEvent.VALENTINE, at(2026, 2, 14))).toBe(2026);
		expect(getEventSeason(Events[GameEvent.VALENTINE], at(2027, 2, 13))).toBe(2027);
	});

	it('is the start year for a window crossing the year', () => {
		expect(getEventSeason(newYear, at(2026, 12, 20))).toBe(2026);
		expect(getEventSeason(newYear, at(2026, 12, 31))).toBe(2026);
		expect(getEventSeason(newYear, at(2027, 1, 1))).toBe(2026);
		expect(getEventSeason(newYear, at(2027, 1, 5))).toBe(2026);
	});

	it('defaults to now', () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(at(2027, 12, 5));
		expect(getEventSeason(GameEvent.CHRISTMAS)).toBe(2027);
	});
});

describe('isEventActive', () => {
	it('includes both bounds of a window inside the year', () => {
		expect(isEventActive(GameEvent.CHRISTMAS, at(2026, 11, 30))).toBe(false);
		expect(isEventActive(GameEvent.CHRISTMAS, at(2026, 12, 1))).toBe(true);
		expect(isEventActive(GameEvent.CHRISTMAS, at(2026, 12, 26))).toBe(true);
		expect(isEventActive(GameEvent.CHRISTMAS, at(2026, 12, 27))).toBe(false);
	});

	it('handles a window crossing the year', () => {
		expect(isEventActive(newYear, at(2026, 12, 19))).toBe(false);
		expect(isEventActive(newYear, at(2026, 12, 20))).toBe(true);
		expect(isEventActive(newYear, at(2027, 1, 5))).toBe(true);
		expect(isEventActive(newYear, at(2027, 1, 6))).toBe(false);
		expect(isEventActive(newYear, at(2027, 6, 1))).toBe(false);
	});
});

describe('currentEvents', () => {
	it('returns the active events with their season', () => {
		expect(currentEvents(at(2026, 12, 10))).toEqual([{ ...Events[GameEvent.CHRISTMAS], season: 2026 }]);
		expect(currentEvents(at(2027, 2, 14))).toEqual([{ ...Events[GameEvent.VALENTINE], season: 2027 }]);
	});

	it('returns nothing outside every window', () => {
		expect(currentEvents(at(2026, 7, 14))).toEqual([]);
	});

	it('uses the current date by default', () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(at(2025, 12, 24));
		expect(currentEvents()).toEqual([{ ...Events[GameEvent.CHRISTMAS], season: 2025 }]);
	});
});
