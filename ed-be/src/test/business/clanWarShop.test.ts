import { describe, it, expect, vi, beforeEach } from 'vitest';
import { LogType } from '@drpg/prisma';
import { ClanShopItem } from '@drpg/core/models/clan/clanShop';
import { ClanHistoryType } from '@drpg/core/models/enums/ClanHistoryType';
import { makeRequest } from '../helpers/req.js';

vi.mock('../../context.js', () => ({ LOGGER: { log: vi.fn(), error: vi.fn() } }));
vi.mock('../../dao/clansDao.js', () => ({ playerHasRightRequest: vi.fn() }));
vi.mock('../../dao/clanWarDao.js', () => ({
	WAR_TRANSACTION: {},
	consumeTreasure: vi.fn(),
	lockCastles: vi.fn(),
	lockClan: vi.fn()
}));
vi.mock('../../dao/playerDao.js', () => ({ auth: vi.fn() }));
vi.mock('../../dao/logDao.js', () => ({ createLog: vi.fn() }));
vi.mock('../../business/clanWarResolution.js', () => ({ addClanHistory: vi.fn() }));
vi.mock('../../utils/server/translate.js', () => ({ default: (k: string) => k }));
vi.mock('../../prisma.js', () => {
	const client = {
		clanEvent: { findFirst: vi.fn() },
		clan: { findUniqueOrThrow: vi.fn() },
		clanCastle: { update: vi.fn() },
		dinoz: { updateMany: vi.fn() }
	};
	return { prisma: { ...client, $transaction: vi.fn((run: (tx: unknown) => unknown) => run(client)) } };
});

import { prisma } from '../../prisma.js';
import { auth } from '../../dao/playerDao.js';
import { playerHasRightRequest } from '../../dao/clansDao.js';
import { consumeTreasure, lockCastles } from '../../dao/clanWarDao.js';
import { createLog } from '../../dao/logDao.js';
import { addClanHistory } from '../../business/clanWarResolution.js';
import { buyClanShopItem, getClanShop } from '../../business/clanWarShop.js';

const { SHIELD, TELEPORT } = ClanShopItem;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const fromNow = (hours: number) => new Date(Date.now() + hours * HOUR);
const request = (item: string = SHIELD) => makeRequest({ params: { item } });
const event = (warPlaces = [1, 2, 3], endsIn = 240) => ({
	id: 'ev1',
	startDate: new Date(Date.now() - DAY),
	endDate: fromNow(endsIn),
	config: JSON.stringify({ warPlaces })
});
const castle = (overrides = {}) => ({
	id: 7,
	placeId: 2,
	currentLife: 300,
	shieldedUntil: null,
	shieldBoughtAt: null,
	spells: [],
	...overrides
});
const given = (overrides = {}) =>
	vi.mocked(prisma.clan.findUniqueOrThrow).mockResolvedValue({
		castle: castle(),
		ingredients: [{ ingredientId: 1, quantity: 5000 }],
		_count: { attackingWars: 0, defendingWars: 0 },
		...overrides
	} as never);

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(auth).mockResolvedValue({ id: 'p1', name: 'Bob', clanId: 1 } as never);
	vi.mocked(playerHasRightRequest).mockResolvedValue(true as never);
	vi.mocked(consumeTreasure).mockResolvedValue(true);
	vi.mocked(prisma.clanEvent.findFirst).mockResolvedValue(event() as never);
	given();
});

describe('getClanShop', () => {
	it('gives the price of each item', async () => {
		const offers = await getClanShop(request());
		expect(offers.map(({ item, price }) => [item, price])).toEqual([
			['shield', 150_000],
			['teleport', 100_000],
			['healMinor', 5_250],
			['heal', 14_000],
			['healMajor', 35_000],
			['celestial', 17_500],
			['drought', 17_500],
			['surge', 17_500],
			['polarStorm', 17_500],
			['deforestation', 17_500],
			['anticyclone', 17_500],
			['fear', 26_250],
			['monster', 43_750],
			['zodiac', 14_000],
			['mirror', 14_000],
			['beyond', 52_500],
			['reinforced', 105_000],
			['fog', 70_000],
			['wind', 87_500],
			['red', 35_000],
			['black', 87_500]
		]);
		expect(offers[1]).toEqual({
			item: TELEPORT,
			price: 100_000,
			ingredients: [{ ingredientId: 1, quantity: 1000 }],
			blocker: null,
			availableAt: null,
			activeUntil: null
		});
	});
	it('gives the end of the shield, which never covers the last 48 hours', async () => {
		const hoursLeft = async () =>
			((await getClanShop(request()))[0].activeUntil as Date).getTime() / HOUR - Date.now() / HOUR;
		expect(await hoursLeft()).toBeCloseTo(24, 2);
		vi.mocked(prisma.clanEvent.findFirst).mockResolvedValue(event([1, 2], 58) as never);
		expect(await hoursLeft()).toBeCloseTo(10, 2);
	});
	it('gives the end of the wait between two shields', async () => {
		given({ castle: castle({ shieldBoughtAt: fromNow(-30) }) });
		const [offer] = await getClanShop(request());
		expect(offer.blocker).toBe('shieldCooldown');
		expect((offer.availableAt as Date).getTime()).toBeCloseTo(fromNow(6).getTime(), -4);
	});
	it('needs a clan and an event', async () => {
		vi.mocked(prisma.clanEvent.findFirst).mockResolvedValueOnce(null as never);
		await expect(getClanShop(request())).rejects.toThrow('noEvent');
		vi.mocked(auth).mockResolvedValue({ id: 'p1', clanId: null } as never);
		await expect(getClanShop(request())).rejects.toThrow('noClan');
	});
});

describe('blockers, the same for the shop and the purchase', () => {
	const cases: [string, ClanShopItem, () => void][] = [
		['noRight', SHIELD, () => vi.mocked(playerHasRightRequest).mockResolvedValue(false as never)],
		['noCastle', SHIELD, () => given({ castle: null })],
		['noCastle', TELEPORT, () => given({ castle: castle({ currentLife: 0 }) })],
		[
			'alreadyShielded',
			SHIELD,
			() => given({ castle: castle({ shieldedUntil: fromNow(1), shieldBoughtAt: fromNow(-23) }) })
		],
		[
			'shieldCooldown',
			SHIELD,
			() => given({ castle: castle({ shieldedUntil: fromNow(-11), shieldBoughtAt: fromNow(-35) }) })
		],
		// Broken by a declaration of war: the wait goes on
		['shieldCooldown', SHIELD, () => given({ castle: castle({ shieldBoughtAt: fromNow(-2) }) })],
		[
			'eventEnding',
			SHIELD,
			() => vi.mocked(prisma.clanEvent.findFirst).mockResolvedValue(event([1, 2], 47.9) as never)
		],
		['alreadyActive', ClanShopItem.FOG, () => given({ castle: castle({ spells: ['fog'] }) })],
		['noCastle', ClanShopItem.HEAL, () => given({ castle: castle({ currentLife: 0 }) })],
		['atWar', SHIELD, () => given({ _count: { attackingWars: 1, defendingWars: 0 } })],
		['atWar', SHIELD, () => given({ _count: { attackingWars: 0, defendingWars: 1 } })],
		['underAttack', TELEPORT, () => given({ _count: { attackingWars: 0, defendingWars: 1 } })],
		['noOtherPlace', TELEPORT, () => vi.mocked(prisma.clanEvent.findFirst).mockResolvedValue(event([2]) as never)],
		['notEnoughIngredients', SHIELD, () => given({ ingredients: [{ ingredientId: 1, quantity: 1499 }] })],
		['notEnoughIngredients', TELEPORT, () => given({ ingredients: [] })]
	];
	it.each(cases)('%s: %s', async (blocker, item, setup) => {
		setup();
		expect((await getClanShop(request())).find(offer => offer.item === item)!.blocker).toBe(blocker);
		await expect(buyClanShopItem(request(item))).rejects.toThrow(`clanWar.shop.${blocker}`);
		expect(consumeTreasure).not.toHaveBeenCalled();
		expect(prisma.clanCastle.update).not.toHaveBeenCalled();
		expect(createLog).not.toHaveBeenCalled();
	});
});

describe('buyClanShopItem', () => {
	it('shields the clan', async () => {
		await buyClanShopItem(request(SHIELD));
		expect(lockCastles).toHaveBeenCalledWith(expect.anything(), [1]);
		expect(consumeTreasure).toHaveBeenCalledWith(expect.anything(), 1, expect.objectContaining({ trueValue: 150_000 }));
		expect(vi.mocked(prisma.clanCastle.update).mock.calls[0][0].data).toEqual({
			shieldedUntil: expect.any(Date),
			shieldBoughtAt: expect.any(Date)
		});
		expect(prisma.dinoz.updateMany).not.toHaveBeenCalled();
		expect(addClanHistory).toHaveBeenCalledWith(1, 'p1', ClanHistoryType.CASTLE_SHIELD, { name: 'Bob' });
		expect(createLog).toHaveBeenCalledWith(LogType.ClanWarShopPurchase, 'p1', undefined, 1, SHIELD, 150_000);
	});
	it('allows another shield 36 hours after the last one', async () => {
		given({ castle: castle({ shieldedUntil: fromNow(-13), shieldBoughtAt: fromNow(-36.1) }) });
		await buyClanShopItem(request(SHIELD));
		expect(prisma.clanCastle.update).toHaveBeenCalledTimes(1);
	});
	it('adds a spell to the castle, even during a war', async () => {
		given({ castle: castle({ spells: ['heal', 'red'] }), _count: { attackingWars: 1, defendingWars: 2 } });
		const bought = async (item: string) => {
			await buyClanShopItem(request(item));
			return vi.mocked(prisma.clanCastle.update).mock.lastCall![0].data;
		};
		expect(await bought('fog')).toEqual({ spells: { set: ['heal', 'red', 'fog'] } });
		expect(addClanHistory).toHaveBeenLastCalledWith(1, 'p1', ClanHistoryType.CASTLE_SPELL, { spell: 'fog' });
		expect(createLog).toHaveBeenLastCalledWith(LogType.ClanWarShopPurchase, 'p1', undefined, 1, 'fog', 70_000);
		// A colour replaces the other
		expect(await bought('black')).toEqual({ spells: { set: ['heal', 'black'] } });
		expect(prisma.dinoz.updateMany).not.toHaveBeenCalled();
	});
	it('teleports the castle elsewhere and frees its defenders, even while the clan attacks', async () => {
		given({ castle: castle({ shieldedUntil: fromNow(1) }), _count: { attackingWars: 1, defendingWars: 0 } });
		for (let i = 0; i < 20; i++) await buyClanShopItem(request(TELEPORT));
		for (const [{ data }] of vi.mocked(prisma.clanCastle.update).mock.calls) {
			expect([1, 3]).toContain(data.placeId);
			// The shield is kept
			expect(Object.keys(data).sort()).toEqual(['defenseOrder', 'placeId']);
		}
		expect(prisma.dinoz.updateMany).toHaveBeenCalledWith({
			where: { castleId: 7 },
			data: { castleId: null, unavailableReason: null }
		});
		expect(addClanHistory).toHaveBeenCalledWith(1, 'p1', ClanHistoryType.CASTLE_TELEPORT, { name: 'Bob' });
	});
	it('stops when the treasure was spent meanwhile', async () => {
		vi.mocked(consumeTreasure).mockResolvedValue(false);
		await expect(buyClanShopItem(request())).rejects.toThrow('notEnoughIngredients');
		expect(prisma.clanCastle.update).not.toHaveBeenCalled();
	});
	it('refuses an unknown item', async () => {
		await expect(buyClanShopItem(request('dragon'))).rejects.toThrow('invalidShopItem');
	});
});
