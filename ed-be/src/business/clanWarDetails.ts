import type { WarDetails, WarEndReason } from '@drpg/core/returnTypes/ClanWar';
import { ExpectedError } from '@drpg/core/utils/ExpectedError';
import { Request } from 'express';
import { auth } from '../dao/playerDao.js';
import { prisma } from '../prisma.js';
import translate from '../utils/server/translate.js';

const sideSelect = {
	select: { id: true, name: true, castle: { select: { currentLife: true, maxLife: true } } }
} as const;

/** Page of a war, readable by any player. */
export async function getWarDetails(req: Request): Promise<WarDetails> {
	const authed = await auth(req);
	const war = await prisma.clanWar.findUnique({
		where: { id: req.params.warId },
		include: {
			event: { select: { id: true, closedAt: true } },
			attacker: sideSelect,
			defender: sideSelect,
			assaults: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }
		}
	});
	if (!war) {
		throw new ExpectedError(translate('clanWar.warNotFound', authed));
	}

	const archiveIds = war.assaults.map(assault => assault.archiveId).filter(id => id !== null);
	const archives = await prisma.fightArchive.findMany({ where: { id: { in: archiveIds } }, select: { id: true } });
	const existingArchives = new Set(archives.map(archive => archive.id));

	const isOver = war.winnerClanId !== null;
	const { attacker, defender } = war;
	// A fight shows where it took place, and a destroyed castle is rebuilt there: until the event is over, only the two
	// clans can open it
	const canOpenFights = !!war.event.closedAt || authed.clanId === attacker.id || authed.clanId === defender.id;
	return {
		id: war.id,
		eventId: war.eventId,
		attacker: { id: attacker.id, name: attacker.name },
		defender: { id: defender.id, name: defender.name },
		attackerCastle: isOver ? null : attacker.castle,
		defenderCastle: isOver ? null : defender.castle,
		startedAt: war.startedAt,
		assaultsStartAt: war.assaultsStartAt,
		endsAt: war.endsAt,
		winnerClanId: war.winnerClanId,
		endReason: war.endReason as WarEndReason | null,
		attackerPoints: war.attackerPoints,
		defenderPoints: war.defenderPoints,
		assaults: war.assaults.map(assault => ({
			id: assault.id,
			playerId: assault.playerId,
			playerName: assault.playerName,
			victory: assault.victory,
			damage: assault.damage,
			castleLifeAfter: assault.castleLifeAfter,
			archiveId:
				canOpenFights && assault.archiveId && existingArchives.has(assault.archiveId) ? assault.archiveId : null,
			createdAt: assault.createdAt
		})),
		totalDamage: war.assaults.reduce((sum, assault) => sum + assault.damage, 0)
	};
}
