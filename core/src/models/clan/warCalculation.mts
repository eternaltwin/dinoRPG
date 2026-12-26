import { Ingredient, ingredientList } from '../ingredient/ingredientList.mjs';
import {
	REPAIR_BASE_VALUE,
	REPAIR_MAX_HP,
	REPAIR_MAX_TICKS,
	REPAIR_SCALE_FACTOR,
	usefulRepairTicks,
	RepairFrequency,
	WAR_BASE_VALUE,
	WAR_SCALE_PER_100_POINTS,
	WarCost
} from './clanWar.mjs';
import { treasureIngredient } from './clan.mjs';

/** Ingredients to take from the treasure to pay `value`, the cheapest first. */
export function computeTreasureCost(value: number, clanIngredients: treasureIngredient[]): WarCost {
	const sortedIngredients = clanIngredients
		.map(ci => ({
			...ci,
			fiche: ingredientList[ci.ingredientId as Ingredient]
		}))
		.filter(ci => ci.fiche)
		.sort((a, b) => a.fiche.price - b.fiche.price);

	let remainingValue = value;
	let totalValue = 0;
	const ingredients: treasureIngredient[] = [];

	for (const ci of sortedIngredients) {
		if (remainingValue <= 0) break;

		const quantity = Math.min(Math.ceil(remainingValue / ci.fiche.price), ci.quantity);
		if (quantity > 0) {
			ingredients.push({ ingredientId: ci.ingredientId, quantity });
			remainingValue -= quantity * ci.fiche.price;
			totalValue += quantity * ci.fiche.price;
		}
	}

	return { ingredients, trueValue: value, totalValue, canAfford: remainingValue <= 0 };
}

export function computeRepairCost(
	hpPerTick: number,
	frequency: RepairFrequency,
	ticks: number,
	clanIngredients: treasureIngredient[]
): WarCost {
	const hpPerHour = (hpPerTick * 60) / frequency;
	const fullValue = Math.round(REPAIR_BASE_VALUE * Math.pow(hpPerHour, REPAIR_SCALE_FACTOR));
	const billedTicks = usefulRepairTicks(hpPerTick, ticks);
	const value = Math.round((fullValue * billedTicks) / REPAIR_MAX_TICKS);

	return {
		...computeTreasureCost(value, clanIngredients),
		totalHp: Math.min(hpPerTick * ticks, REPAIR_MAX_HP)
	};
}

export function computeWarCost(attackingClanReputation: number, clanIngredients: treasureIngredient[]): WarCost {
	const value = WAR_BASE_VALUE + Math.floor(attackingClanReputation / 100) * WAR_SCALE_PER_100_POINTS;
	return computeTreasureCost(value, clanIngredients);
}
