import { currentEvents } from '@drpg/core/models/event/Events';

export type SeasonalEvents = ReturnType<typeof currentEvents>;

/**
 * Seasonal events (Christmas, Valentine...) active right now according to the server clock.
 * The front relies on this instead of its own clock so every player sees the same events
 * on the same days, whatever their timezone.
 */
export function getSeasonalEvents(): SeasonalEvents {
	return currentEvents();
}
