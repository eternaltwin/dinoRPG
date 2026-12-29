import type { ClanWarSettings } from './clanWarSettings.mjs';

/** What a clan can buy with its treasure during a war event. The spells are kept in `ClanCastle.spells`. */
export enum ClanShopItem {
	/** Nobody can declare war on the clan for a while */
	SHIELD = 'shield',
	/** Moves the castle to another random place */
	TELEPORT = 'teleport',

	/** Life given back to the surviving defenders after the next fight */
	HEAL_MINOR = 'healMinor',
	HEAL = 'heal',
	HEAL_MAJOR = 'healMajor',
	/** More defenders at the next fight */
	CELESTIAL = 'celestial',
	/** The water element of every fighter is set to zero */
	DROUGHT = 'drought',
	/** The lightning element of every fighter is set to zero */
	SURGE = 'surge',
	/** The fire element of every fighter is set to zero */
	POLAR_STORM = 'polarStorm',
	/** The wood element of every fighter is set to zero */
	DEFORESTATION = 'deforestation',
	/** The air element of every fighter is set to zero */
	ANTICYCLONE = 'anticyclone',
	/** One of the attackers flees */
	FEAR = 'fear',
	/** A monster joins the defenders */
	MONSTER = 'monster',
	/** Cancels the next Scale */
	ZODIAC = 'zodiac',
	/** The next fighter that casts Hypnosis changes side, whatever its side */
	MIRROR = 'mirror',

	/** More places for the defenders of the castle */
	BEYOND = 'beyond',
	/** One more defender at each fight */
	REINFORCED = 'reinforced',
	/** No assault for a moment after each assault */
	FOG = 'fog',
	/** Twice as much reputation for each repelled assault */
	WIND = 'wind',

	/** Colours of the castle: one replaces the other */
	RED = 'red',
	BLACK = 'black'
}

export const CLAN_SHOP_ITEMS = Object.values(ClanShopItem);

/** Sections of the shop. */
export const CLAN_SHOP_SECTIONS = {
	castle: [ClanShopItem.SHIELD, ClanShopItem.TELEPORT],
	/** Used up by the first assault on which they have an effect */
	nextAssault: [
		ClanShopItem.HEAL_MINOR,
		ClanShopItem.HEAL,
		ClanShopItem.HEAL_MAJOR,
		ClanShopItem.CELESTIAL,
		ClanShopItem.DROUGHT,
		ClanShopItem.SURGE,
		ClanShopItem.POLAR_STORM,
		ClanShopItem.DEFORESTATION,
		ClanShopItem.ANTICYCLONE,
		ClanShopItem.FEAR,
		ClanShopItem.MONSTER,
		ClanShopItem.ZODIAC,
		ClanShopItem.MIRROR
	],
	/** Until the end of the event */
	permanent: [ClanShopItem.BEYOND, ClanShopItem.REINFORCED, ClanShopItem.FOG, ClanShopItem.WIND],
	look: [ClanShopItem.RED, ClanShopItem.BLACK]
} as const satisfies Record<string, readonly ClanShopItem[]>;

/** Items that stay on the castle, unlike the shield (a date) and the teleportation (immediate). */
export type CastleSpell = Exclude<ClanShopItem, ClanShopItem.SHIELD | ClanShopItem.TELEPORT>;

/** Prices of the spells. Those of the shield and of the teleportation are settings of the event. */
const SPELL_PRICES: Record<CastleSpell, number> = {
	[ClanShopItem.HEAL_MINOR]: 5_250,
	[ClanShopItem.HEAL]: 14_000,
	[ClanShopItem.HEAL_MAJOR]: 35_000,
	[ClanShopItem.CELESTIAL]: 17_500,
	[ClanShopItem.DROUGHT]: 17_500,
	[ClanShopItem.SURGE]: 17_500,
	[ClanShopItem.POLAR_STORM]: 17_500,
	[ClanShopItem.DEFORESTATION]: 17_500,
	[ClanShopItem.ANTICYCLONE]: 17_500,
	[ClanShopItem.FEAR]: 26_250,
	[ClanShopItem.MONSTER]: 43_750,
	[ClanShopItem.ZODIAC]: 14_000,
	[ClanShopItem.MIRROR]: 14_000,
	[ClanShopItem.BEYOND]: 52_500,
	[ClanShopItem.REINFORCED]: 105_000,
	[ClanShopItem.FOG]: 70_000,
	[ClanShopItem.WIND]: 87_500,
	[ClanShopItem.RED]: 35_000,
	[ClanShopItem.BLACK]: 87_500
};

export function clanShopPrice(item: ClanShopItem, settings: ClanWarSettings): number {
	if (item === ClanShopItem.SHIELD) return settings.shieldCost;
	if (item === ClanShopItem.TELEPORT) return settings.teleportCost;
	return SPELL_PRICES[item];
}

export const SHIELD_HOURS = 24;
/** Wait between two shields, from the purchase of the first */
export const SHIELD_COOLDOWN_HOURS = 36;
/** The shield does not work during the last hours of an event */
export const SHIELD_FORBIDDEN_END_HOURS = 48;

/** Life given to each surviving defender. Several of these spells add up. */
export const SPELL_HEALS: Partial<Record<ClanShopItem, number>> = {
	[ClanShopItem.HEAL_MINOR]: 10,
	[ClanShopItem.HEAL]: 30,
	[ClanShopItem.HEAL_MAJOR]: 100
};
/** Spells that set an element of every fighter to zero, in the order they are announced. */
export const ELEMENT_SPELLS = [
	{ spell: ClanShopItem.DROUGHT, element: 'water' },
	{ spell: ClanShopItem.SURGE, element: 'lightning' },
	{ spell: ClanShopItem.POLAR_STORM, element: 'fire' },
	{ spell: ClanShopItem.DEFORESTATION, element: 'wood' },
	{ spell: ClanShopItem.ANTICYCLONE, element: 'air' }
] as const;
export type MutableElement = (typeof ELEMENT_SPELLS)[number]['element'];
export const CELESTIAL_DEFENDERS = 2;
export const REINFORCED_DEFENDERS = 1;
export const BEYOND_DEFENDER_PLACES = 5;
export const FOG_SECONDS = 30;
export const WIND_REPELLED_POINTS = 2;

/** `color` of the castle in the animation package. */
export function castleColor(spells: readonly string[]): number | undefined {
	if (spells.includes(ClanShopItem.RED)) return 1;
	if (spells.includes(ClanShopItem.BLACK)) return 2;
	return undefined;
}

/** Spells of a castle once this one is bought: a colour replaces the other. */
export function addCastleSpell(spells: readonly string[], spell: ClanShopItem): string[] {
	const colors: readonly string[] = CLAN_SHOP_SECTIONS.look;
	const kept = colors.includes(spell) ? spells.filter(s => !colors.includes(s)) : spells;
	return [...new Set([...kept, spell])];
}

const HOUR_MS = 60 * 60 * 1000;

export function isShielded(castle: { shieldedUntil: Date | string | null }, now = new Date()): boolean {
	return castle.shieldedUntil !== null && new Date(castle.shieldedUntil) > now;
}

/** When the last shield bought allows another. */
export function nextShieldAt(shieldBoughtAt: Date | null): Date | null {
	return shieldBoughtAt && new Date(shieldBoughtAt.getTime() + SHIELD_COOLDOWN_HOURS * HOUR_MS);
}

/** From when the shields no longer work in an event. */
export function lastShieldDate(eventEndDate: Date): Date {
	return new Date(eventEndDate.getTime() - SHIELD_FORBIDDEN_END_HOURS * HOUR_MS);
}

/** End of a shield bought now: it never covers the last hours of the event. */
export function shieldEnd(eventEndDate: Date, now = new Date()): Date {
	return new Date(Math.min(now.getTime() + SHIELD_HOURS * HOUR_MS, lastShieldDate(eventEndDate).getTime()));
}

/** Why an item cannot be bought, in the order they are checked. */
export type ClanShopBlocker =
	| 'noRight'
	| 'noCastle'
	/** The clan already has a shield */
	| 'alreadyShielded'
	/** The shield does not work during the last hours of the event */
	| 'eventEnding'
	/** The previous shield is too recent, see `availableAt` */
	| 'shieldCooldown'
	/** The shield requires no war at all, neither from nor against the clan */
	| 'atWar'
	/** The castle cannot move while a clan attacks it */
	| 'underAttack'
	/** The event has no other place for the castle */
	| 'noOtherPlace'
	/** The castle already has this spell */
	| 'alreadyActive'
	| 'notEnoughIngredients';

/** GET /clan/war/shop : the shop, as seen by a member of the clan. */
export type ClanShopOffer = {
	item: ClanShopItem;
	/** Treasure value */
	price: number;
	/** Ingredients that would be taken from the treasure */
	ingredients: { ingredientId: number; quantity: number }[];
	blocker: ClanShopBlocker | null;
	/** When the `shieldCooldown` ends */
	availableAt: Date | string | null;
	/** End of the shield if it is bought now */
	activeUntil: Date | string | null;
};
