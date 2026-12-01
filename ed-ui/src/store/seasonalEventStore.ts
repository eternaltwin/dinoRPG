import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { SeasonalEvents, SeasonalEventService } from '../services/SeasonalEventService.js';

/**
 * Seasonal events active according to the server, fetched once per page load (not persisted):
 * the browser clock can be on another day than the server in other timezones.
 */
export const useSeasonalEventStore = defineStore('seasonalEvent', () => {
	const events = ref<SeasonalEvents>([]);
	let loading: Promise<void> | undefined;

	const eventInProgress = computed((): boolean => events.value.length > 0);

	const load = (): Promise<void> => {
		loading ??= SeasonalEventService.getSeasonalEvents()
			.then(result => {
				events.value = result;
			})
			.catch(() => {
				// Retry on next call, keep "no event" meanwhile
				loading = undefined;
			});
		return loading;
	};

	return { events, eventInProgress, load };
});
