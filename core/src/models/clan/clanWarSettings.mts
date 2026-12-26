import type { ClanWarEventConfig } from './clanEventConfig.mjs';

/** Rules of a war event an admin can tune. Stored in the config of the event, completed by the defaults. */
export type ClanWarSettings = {
	/** Hours between the declaration and the first possible assault */
	preparationHours: number;
	/** Hours of assaults, after the preparation */
	warHours: number;
	/** Life of a new castle */
	castleLife: number;
	/** Treasure value taken for the first castle of the event */
	castleBuildCost: number;
	/** Life of a rebuilt castle */
	castleRebuildLife: number;
	castleRebuildCost: number;
	/** Hours without a possible declaration against a clan that rebuilt its castle */
	truceHours: number;
	/** Most damage a single assault can deal to a castle */
	maxAssaultDamage: number;
	/** Points of a Prospector visit to a standing castle whose clan fought recently */
	prospectorReward: number;
	/** How recent the last war of the clan must be to get the Prospector reward */
	prospectorActivityHours: number;
	/** Treasure value of one scouting */
	scoutCost: number;
	/** Hours a member waits after joining a clan before attacking for it */
	newMemberHours: number;
	/** Days at the end of the event during which the members of the participating clans cannot change */
	rosterLockDays: number;
};

export const DEFAULT_CLAN_WAR_SETTINGS: ClanWarSettings = {
	preparationHours: 6,
	warHours: 48,
	castleLife: 300,
	castleBuildCost: 8_000,
	castleRebuildLife: 150,
	castleRebuildCost: 8_000,
	truceHours: 12,
	maxAssaultDamage: 50,
	prospectorReward: 20,
	prospectorActivityHours: 72,
	scoutCost: 2_000,
	newMemberHours: 48,
	rosterLockDays: 7
};

/** Accepted bounds of each setting, checked by the server and used by the admin form. */
export const CLAN_WAR_SETTINGS_BOUNDS: Record<keyof ClanWarSettings, { min: number; max: number }> = {
	preparationHours: { min: 0, max: 48 },
	warHours: { min: 1, max: 168 },
	castleLife: { min: 50, max: 5_000 },
	castleBuildCost: { min: 0, max: 1_000_000 },
	castleRebuildLife: { min: 1, max: 5_000 },
	castleRebuildCost: { min: 0, max: 1_000_000 },
	truceHours: { min: 0, max: 72 },
	maxAssaultDamage: { min: 1, max: 5_000 },
	prospectorReward: { min: 0, max: 500 },
	prospectorActivityHours: { min: 1, max: 336 },
	scoutCost: { min: 0, max: 1_000_000 },
	newMemberHours: { min: 0, max: 336 },
	rosterLockDays: { min: 0, max: 60 }
};

/** Settings of an event: those stored in its config, the defaults for the others. */
export function getClanWarSettings(config: Pick<ClanWarEventConfig, 'settings'>): ClanWarSettings {
	return { ...DEFAULT_CLAN_WAR_SETTINGS, ...config.settings };
}

/** Keeps the known settings that are integers within their bounds. Throws on any other value of a known setting. */
export function sanitizeClanWarSettings(input: unknown): Partial<ClanWarSettings> {
	if (typeof input !== 'object' || input === null) return {};
	const result: Partial<ClanWarSettings> = {};
	for (const key of Object.keys(CLAN_WAR_SETTINGS_BOUNDS) as (keyof ClanWarSettings)[]) {
		const value = (input as Record<string, unknown>)[key];
		if (value === undefined || value === null) continue;
		const { min, max } = CLAN_WAR_SETTINGS_BOUNDS[key];
		if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
			throw new RangeError(`Invalid clan war setting ${key}: ${String(value)}`);
		}
		result[key] = value;
	}
	return result;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Start of the period during which the members of the participating clans cannot change. */
export function rosterLockStart(eventEnd: Date | string, settings: ClanWarSettings): Date {
	return new Date(new Date(eventEnd).getTime() - settings.rosterLockDays * DAY_MS);
}

/** Last instant a war can be declared so that it ends before the event. */
export function lastDeclarationDate(eventEnd: Date | string, settings: ClanWarSettings): Date {
	return new Date(new Date(eventEnd).getTime() - (settings.preparationHours + settings.warHours) * 60 * 60 * 1000);
}
