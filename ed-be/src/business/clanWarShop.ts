import {
	addCastleSpell,
	CLAN_SHOP_ITEMS,
	type ClanShopBlocker,
	ClanShopItem,
	type ClanShopOffer,
	clanShopPrice,
	isShielded,
	lastShieldDate,
	nextShieldAt,
	shieldEnd
} from '@drpg/core/models/clan/clanShop';
import type { WarCost } from '@drpg/core/models/clan/clanWar';
import { computeTreasureCost } from '@drpg/core/models/clan/warCalculation';
import { ClanHistoryType } from '@drpg/core/models/enums/ClanHistoryType';
import { ClanMemberRight } from '@drpg/core/models/enums/ClanMemberRight';
import { ExpectedError } from '@drpg/core/utils/ExpectedError';
import { LogType } from '@drpg/prisma';
import { Request } from 'express';
import { type LocalTransactionClient, playerHasRightRequest } from '../dao/clansDao.js';
import { consumeTreasure, lockCastles, lockClan, WAR_TRANSACTION } from '../dao/clanWarDao.js';
import { createLog } from '../dao/logDao.js';
import { type Auth, auth } from '../dao/playerDao.js';
import { prisma } from '../prisma.js';
import translate from '../utils/server/translate.js';
import { getRandomArrayElement } from '../utils/tools.js';
import { type CurrentWarEvent, currentWar } from './clanWarEvent.js';
import { addClanHistory } from './clanWarResolution.js';

/** Everything a purchase depends on, read the same way by the shop and by the purchase. */
async function loadCustomer(client: LocalTransactionClient, clanId: number, hasRight: boolean) {
	const openWars = { where: { winnerClanId: null } };
	const clan = await client.clan.findUniqueOrThrow({
		where: { id: clanId },
		select: {
			castle: {
				select: {
					id: true,
					placeId: true,
					currentLife: true,
					shieldedUntil: true,
					shieldBoughtAt: true,
					spells: true
				}
			},
			ingredients: { select: { ingredientId: true, quantity: true } },
			_count: { select: { attackingWars: openWars, defendingWars: openWars } }
		}
	});
	return { ...clan, hasRight };
}

type Customer = Awaited<ReturnType<typeof loadCustomer>>;

/** The first reason that prevents a purchase, null when it is possible. */
export function findShopBlocker(
	item: ClanShopItem,
	{ castle, _count, hasRight }: Customer,
	cost: WarCost,
	event: Pick<CurrentWarEvent, 'config' | 'endDate'>,
	now = new Date()
): ClanShopBlocker | null {
	if (!hasRight) return 'noRight';
	if (!castle || castle.currentLife <= 0) return 'noCastle';
	if (item === ClanShopItem.SHIELD) {
		if (isShielded(castle, now)) return 'alreadyShielded';
		if (now >= lastShieldDate(event.endDate)) return 'eventEnding';
		const availableAt = nextShieldAt(castle.shieldBoughtAt);
		if (availableAt && availableAt > now) return 'shieldCooldown';
		if (_count.attackingWars + _count.defendingWars > 0) return 'atWar';
	} else if (item === ClanShopItem.TELEPORT) {
		if (_count.defendingWars > 0) return 'underAttack';
		if (!event.config.warPlaces.some(place => place !== castle.placeId)) return 'noOtherPlace';
	} else if (castle.spells.includes(item)) {
		return 'alreadyActive';
	}
	return cost.canAfford ? null : 'notEnoughIngredients';
}

async function identifyCustomer(req: Request): Promise<{
	authed: Auth;
	event: CurrentWarEvent;
	clanId: number;
	hasRight: boolean;
}> {
	const authed = await auth(req);
	const event = await currentWar(authed);
	if (!authed.clanId) {
		throw new ExpectedError(translate('noClan', authed));
	}
	const hasRight = !!(await playerHasRightRequest(authed.clanId, authed.id, ClanMemberRight.WAR_OFFICER));
	return { authed, event, clanId: authed.clanId, hasRight };
}

/** The items of the clan shop, with what prevents each purchase. */
export async function getClanShop(req: Request): Promise<ClanShopOffer[]> {
	const { event, clanId, hasRight } = await identifyCustomer(req);
	const customer = await loadCustomer(prisma, clanId, hasRight);
	return CLAN_SHOP_ITEMS.map(item => {
		const cost = computeTreasureCost(clanShopPrice(item, event.settings), customer.ingredients);
		const blocker = findShopBlocker(item, customer, cost, event);
		return {
			item,
			price: cost.trueValue,
			ingredients: cost.canAfford ? cost.ingredients : [],
			blocker,
			availableAt: blocker === 'shieldCooldown' ? nextShieldAt(customer.castle?.shieldBoughtAt ?? null) : null,
			activeUntil: item === ClanShopItem.SHIELD && !blocker ? shieldEnd(event.endDate) : null
		};
	});
}

/** Buys an item with the treasure of the clan. It takes effect at once. */
export async function buyClanShopItem(req: Request): Promise<void> {
	const item = req.params.item as ClanShopItem;
	if (!CLAN_SHOP_ITEMS.includes(item)) {
		throw new ExpectedError('invalidShopItem');
	}
	const { authed, event, clanId, hasRight } = await identifyCustomer(req);
	const price = clanShopPrice(item, event.settings);

	await prisma.$transaction(async tx => {
		// A declaration of war locks the castles of both clans: none can start during the purchase
		await lockCastles(tx, [clanId]);
		await lockClan(tx, clanId);
		const customer = await loadCustomer(tx, clanId, hasRight);
		const cost = computeTreasureCost(price, customer.ingredients);
		const blocker = findShopBlocker(item, customer, cost, event);
		if (blocker || !customer.castle || !(await consumeTreasure(tx, clanId, cost))) {
			throw new ExpectedError(translate(`clanWar.shop.${blocker ?? 'notEnoughIngredients'}`, authed, { cost: price }));
		}

		const { castle } = customer;
		if (item !== ClanShopItem.TELEPORT) {
			const now = new Date();
			await tx.clanCastle.update({
				where: { id: castle.id },
				data:
					item === ClanShopItem.SHIELD
						? { shieldedUntil: shieldEnd(event.endDate, now), shieldBoughtAt: now }
						: { spells: { set: addCastleSpell(castle.spells, item) } },
				select: { id: true }
			});
			return;
		}
		// The defenders stay where the castle was
		await tx.dinoz.updateMany({
			where: { castleId: castle.id },
			data: { castleId: null, unavailableReason: null }
		});
		await tx.clanCastle.update({
			where: { id: castle.id },
			data: {
				placeId: getRandomArrayElement(event.config.warPlaces.filter(place => place !== castle.placeId)),
				defenseOrder: []
			},
			select: { id: true }
		});
	}, WAR_TRANSACTION);

	if (item === ClanShopItem.SHIELD || item === ClanShopItem.TELEPORT) {
		const type = item === ClanShopItem.SHIELD ? ClanHistoryType.CASTLE_SHIELD : ClanHistoryType.CASTLE_TELEPORT;
		await addClanHistory(clanId, authed.id, type, { name: authed.name });
	} else {
		await addClanHistory(clanId, authed.id, ClanHistoryType.CASTLE_SPELL, { spell: item });
	}
	await createLog(LogType.ClanWarShopPurchase, authed.id, undefined, clanId, item, price);
}
