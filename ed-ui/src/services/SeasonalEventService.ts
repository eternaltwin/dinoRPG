import { http } from '../utils/index.js';
import type { currentEvents } from '@drpg/core/models/event/Events';

export type SeasonalEvents = ReturnType<typeof currentEvents>;

export const SeasonalEventService = {
	// Seasonal events active according to the server clock (not the browser's)
	async getSeasonalEvents(): Promise<SeasonalEvents> {
		const res = await http().get(`/events/seasonal`, { silent: true });
		return res.data;
	}
};
