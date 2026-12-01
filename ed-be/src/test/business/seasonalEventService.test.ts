import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameEvent } from '@drpg/core/models/event/Events';
import { getSeasonalEvents } from '../../business/seasonalEventService.js';

describe('getSeasonalEvents', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('returns Christmas during December, per the server clock', () => {
		vi.setSystemTime(new Date(2026, 11, 15, 12));
		const events = getSeasonalEvents();
		expect(events.map(e => e.name)).toEqual([GameEvent.CHRISTMAS]);
	});

	it('includes the first and last day of the event', () => {
		vi.setSystemTime(new Date(2026, 11, 1, 0, 0, 1));
		expect(getSeasonalEvents().map(e => e.name)).toEqual([GameEvent.CHRISTMAS]);
		vi.setSystemTime(new Date(2026, 11, 26, 23, 59));
		expect(getSeasonalEvents().map(e => e.name)).toEqual([GameEvent.CHRISTMAS]);
	});

	it('returns Valentine in mid-February', () => {
		vi.setSystemTime(new Date(2027, 1, 14, 12));
		expect(getSeasonalEvents().map(e => e.name)).toEqual([GameEvent.VALENTINE]);
	});

	it('returns nothing outside event periods', () => {
		vi.setSystemTime(new Date(2026, 11, 27, 12));
		expect(getSeasonalEvents()).toEqual([]);
		vi.setSystemTime(new Date(2026, 6, 1, 12));
		expect(getSeasonalEvents()).toEqual([]);
	});

	it('forwards the full event details', () => {
		vi.setSystemTime(new Date(2026, 11, 15, 12));
		const [event] = getSeasonalEvents();
		expect(event).toMatchObject({
			name: GameEvent.CHRISTMAS,
			start: { month: 12, day: 1 },
			end: { month: 12, day: 26 }
		});
	});
});
