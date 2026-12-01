import { closeEndedEvents } from '../business/eventClosureService.js';
import { scheduleJob } from '../utils/server/safeSchedule.js';

/**
 * Closes the seasonal events that are over (ranking archived, rewards paid, news published): every day at 00:05
 * server time, so Christmas closes on December 27 just after midnight, and once at startup to catch up a night
 * the server was down. Closing is idempotent, so both runs (and several instances) are safe.
 */
const scheduleEventClosure = async () => {
	scheduleJob('eventClosure', '5 0 * * *', () => closeEndedEvents());
	await closeEndedEvents();
};

export { scheduleEventClosure };
