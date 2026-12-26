import { ClanMemberRight } from '@drpg/core/models/enums/ClanMemberRight';
import { ClanHistoryType } from '@drpg/core/models/enums/ClanHistoryType';
import { ExpectedError } from '@drpg/core/utils/ExpectedError';
import { MAX_SIMULTANEOUS_ATTACKERS, WarCost } from '@drpg/core/models/clan/clanWar';
import { lastDeclarationDate } from '@drpg/core/models/clan/clanWarSettings';
import { computeWarCost } from '@drpg/core/models/clan/warCalculation';
import type { DeclareWarBlocker, DeclareWarPreview } from '@drpg/core/returnTypes/ClanWar';
import { LogType, Player } from '@drpg/prisma';
import { Request } from 'express';
import { type LocalTransactionClient, playerHasRightRequest } from '../dao/clansDao.js';
import {
	consumeTreasure,
	countRecentVictories,
	ensureWarRankings,
	getRankingOrDefault,
	lockCastles,
	lockClan,
	WAR_TRANSACTION
} from '../dao/clanWarDao.js';
import { createLog } from '../dao/logDao.js';
import { auth } from '../dao/playerDao.js';
import { prisma } from '../prisma.js';
import translate from '../utils/server/translate.js';
import {
	applyRankingChange,
	computeCastleDestroyedResult,
	computeDefendedResult,
	computeRepeatFactor
} from '../utils/warCalculation.js';
import { findActiveWarEvent } from './clanEventService.js';
import { CurrentWarEvent, parseWarEvent } from './clanWarEvent.js';
import { addClanHistory, notifyMembers, repeatWarSince, scheduleWarJobs } from './clanWarResolution.js';

const HOUR_MS = 60 * 60 * 1000;

const clanSelect = {
	id: true,
	name: true,
	castle: { select: { id: true, currentLife: true, protectedUntil: true } },
	members: { select: { playerId: true } }
} as const;

/** Everything a declaration depends on, read the same way by the declaration and its preview. */
async function loadDeclaration(
	client: LocalTransactionClient,
	params: { event: CurrentWarEvent | null; clanId: number | null; targetClanId: number; hasRight: boolean }
) {
	const { event, clanId, targetClanId, hasRight } = params;
	const attacker =
		clanId === null
			? null
			: await client.clan.findUnique({
					where: { id: clanId },
					select: {
						...clanSelect,
						ingredients: { select: { ingredientId: true, quantity: true } },
						_count: { select: { attackingWars: { where: { winnerClanId: null } } } }
					}
				});
	const defender = await client.clan.findUnique({
		where: { id: targetClanId },
		select: { ...clanSelect, _count: { select: { defendingWars: { where: { winnerClanId: null } } } } }
	});
	const ranking = event && attacker ? await getRankingOrDefault(client, attacker.id, event.id) : null;
	const cost: WarCost | null = attacker && ranking ? computeWarCost(ranking.reputation, attacker.ingredients) : null;
	return { event, attacker, defender, targetClanId, hasRight, ranking, cost };
}

export type Declaration = Awaited<ReturnType<typeof loadDeclaration>>;

/** The first reason that prevents a declaration of war, null when it is possible. */
export function findDeclareWarBlocker(declaration: Declaration, now = new Date()): DeclareWarBlocker | null {
	const { event, attacker, defender, targetClanId, hasRight, cost } = declaration;
	if (!event) return 'noEvent';
	if (!attacker || !cost) return 'noClan';
	if (attacker.id === targetClanId) return 'sameClan';
	if (!hasRight) return 'noRight';
	if (now > lastDeclarationDate(event.endDate, event.settings)) return 'tooLate';
	if (!attacker.castle || attacker.castle.currentLife <= 0) return 'noCastle';
	if (attacker._count.attackingWars > 0) return 'alreadyAtWar';
	if (!defender?.castle || defender.castle.currentLife <= 0) return 'noCastleOpponent';
	if (defender.castle.protectedUntil && defender.castle.protectedUntil > now) return 'truce';
	if (defender._count.defendingWars >= MAX_SIMULTANEOUS_ATTACKERS) return 'defenderAlreadyUnderAttack';
	if (!cost.canAfford) return 'notEnoughIngredients';
	return null;
}

function blockerError(blocker: DeclareWarBlocker, declaration: Declaration, user: Pick<Player, 'lang'>) {
	const key = blocker === 'noClan' || blocker === 'noRight' ? blocker : `clanWar.${blocker}`;
	const truceUntil = declaration.defender?.castle?.protectedUntil?.getTime() ?? 0;
	return new ExpectedError(
		translate(key, user, {
			cost: declaration.cost?.trueValue,
			hours: Math.max(1, Math.ceil((truceUntil - Date.now()) / HOUR_MS))
		})
	);
}

async function readDeclarationParams(req: Request) {
	const authed = await auth(req);
	const event = await findActiveWarEvent();
	return {
		authed,
		params: {
			event: event && parseWarEvent(event),
			clanId: authed.clanId,
			targetClanId: +req.params.clanId,
			hasRight:
				authed.clanId !== null && (await playerHasRightRequest(authed.clanId, authed.id, ClanMemberRight.WAR_OFFICER))
		}
	};
}

export async function declareWar(req: Request) {
	const { authed, params } = await readDeclarationParams(req);

	const { war, attacker, defender } = await prisma.$transaction(async tx => {
		// The lock of both castles makes the simultaneous declarations of a clan, or on a clan, wait for each other
		if (params.clanId !== null) {
			await lockCastles(tx, [params.clanId, params.targetClanId]);
			await lockClan(tx, params.clanId);
		}
		const declaration = await loadDeclaration(tx, params);
		const { event, attacker, defender, cost } = declaration;
		const blocker = findDeclareWarBlocker(declaration);
		if (blocker || !event || !attacker?.castle || !defender || !cost) {
			throw blockerError(blocker ?? 'noCastleOpponent', declaration, authed);
		}

		if (!(await consumeTreasure(tx, attacker.id, cost))) {
			throw blockerError('notEnoughIngredients', declaration, authed);
		}
		// Both clans get their ranking of this event, which the resolution of the war updates
		await ensureWarRankings(tx, [attacker.id, defender.id], event.id);
		// A clan that attacks gives up its own truce
		await tx.clanCastle.update({
			where: { id: attacker.castle.id },
			data: { protectedUntil: null },
			select: { id: true }
		});

		const assaultsStartAt = new Date(Date.now() + event.settings.preparationHours * HOUR_MS);
		const war = await tx.clanWar.create({
			data: {
				assaultsStartAt,
				endsAt: new Date(assaultsStartAt.getTime() + event.settings.warHours * HOUR_MS),
				attackerClanId: attacker.id,
				defenderClanId: defender.id,
				eventId: event.id,
				cost: cost.totalValue
			},
			select: { id: true, endsAt: true }
		});
		return { war, attacker, defender };
	}, WAR_TRANSACTION);

	scheduleWarJobs(war.id, war.endsAt);

	await createLog(
		LogType.ClanWarDeclared,
		authed.id,
		undefined,
		war.id,
		attacker.id,
		defender.id,
		war.endsAt.toISOString()
	);
	await addClanHistory(attacker.id, authed.id, ClanHistoryType.WAR_START, { name: defender.name });
	await addClanHistory(defender.id, authed.id, ClanHistoryType.WAR_ATTACKED, { name: attacker.name });
	await Promise.all([
		notifyMembers(attacker, { clanEvent: ClanHistoryType.WAR_START, targetClan: defender.name }),
		notifyMembers(defender, { clanEvent: ClanHistoryType.WAR_ATTACKED, targetClan: attacker.name })
	]);
}

/** What a declaration on a clan would cost and bring, with what prevents it. */
export async function previewWar(req: Request): Promise<DeclareWarPreview> {
	const { params } = await readDeclarationParams(req);
	const declaration = await loadDeclaration(prisma, params);
	const { event, attacker, defender, ranking, cost } = declaration;
	const now = new Date();
	const truceUntil = defender?.castle?.protectedUntil ?? null;
	const preview: DeclareWarPreview = {
		blocker: findDeclareWarBlocker(declaration, now),
		cost: cost?.trueValue ?? 0,
		ingredients: cost?.ingredients ?? [],
		reputationIfWon: 0,
		reputationIfLost: 0,
		repeatFactor: 1,
		truceUntil: truceUntil && truceUntil > now ? truceUntil : null
	};
	if (!event || !attacker || !ranking || !defender || attacker.id === defender.id) return preview;

	const defenderReputation = (await getRankingOrDefault(prisma, defender.id, event.id)).reputation;
	const repeatFactor = computeRepeatFactor(
		await countRecentVictories(prisma, attacker.id, defender.id, repeatWarSince(now))
	);
	return { ...preview, repeatFactor, ...computeDeclarationStakes(ranking, defenderReputation, repeatFactor) };
}

/** Change of the reputation of the attacker if it destroys the castle alone, and if it fails. */
export function computeDeclarationStakes(
	ranking: Parameters<typeof applyRankingChange>[0] & { reputation: number },
	defenderReputation: number,
	repeatFactor: number
): Pick<DeclareWarPreview, 'reputationIfWon' | 'reputationIfLost'> {
	const { reputation } = ranking;
	const pWin = computeCastleDestroyedResult(
		defenderReputation,
		[{ warId: 'preview', reputation, share: 1, repeatFactor }],
		'preview'
	).points.get('preview');
	const pLost = computeDefendedResult({
		attackerReputation: reputation,
		defenderReputation,
		hasAssaults: false,
		repeatFactor: 1
	}).attackerLoss;
	return {
		reputationIfWon: Math.round(applyRankingChange(ranking, { pWin }).reputation - reputation),
		reputationIfLost: Math.round(applyRankingChange(ranking, { pLost }).reputation - reputation)
	};
}
