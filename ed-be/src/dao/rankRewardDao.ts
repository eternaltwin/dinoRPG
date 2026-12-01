import { RankRewardTier, validateRankRewardTiers } from '@drpg/core/models/reward/rankRewards';
import { Prisma, RankRewardScope } from '@drpg/prisma';
import { prisma } from '../prisma.js';
import type { TxClient } from './transaction.js';

/**
 * Rank reward grid of an owner (sorted by `fromRank`), empty when none is stored. Generic: any ranked event stores
 * its grid under its own scope.
 */
export async function getRankRewardTiers(
	scope: RankRewardScope,
	ownerId: string,
	tx: TxClient = prisma
): Promise<RankRewardTier[]> {
	const rows = await tx.rankRewardTier.findMany({ where: { scope, ownerId }, orderBy: { fromRank: 'asc' } });
	// Re-checked on read: the grid drives the payout, a row edited by hand must not pay anything unexpected
	return validateRankRewardTiers(rows.map(r => ({ fromRank: r.fromRank, toRank: r.toRank, rewards: r.rewards })));
}

/** Replaces the whole grid of an owner (validate it first, see validateRankRewardTiers). */
export async function replaceRankRewardTiers(
	scope: RankRewardScope,
	ownerId: string,
	tiers: RankRewardTier[],
	tx: TxClient = prisma
): Promise<void> {
	await tx.rankRewardTier.deleteMany({ where: { scope, ownerId } });
	if (tiers.length === 0) return;
	await tx.rankRewardTier.createMany({
		data: tiers.map(tier => ({
			scope,
			ownerId,
			fromRank: tier.fromRank,
			toRank: tier.toRank,
			rewards: tier.rewards as unknown as Prisma.InputJsonValue
		}))
	});
}
