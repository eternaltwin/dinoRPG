import {
	castleColor,
	type CastleSpell,
	CELESTIAL_DEFENDERS,
	ClanShopItem,
	FOG_SECONDS,
	REINFORCED_DEFENDERS,
	SPELL_HEALS
} from '@drpg/core/models/clan/clanShop';
import { ClanHistoryType } from '@drpg/core/models/enums/ClanHistoryType';
import { StatTracking } from '@drpg/core/models/enums/statTracking';
import {
	ClanWarAlert,
	computeAssaultDamage,
	DEFEATED_DEFENDER_XP_FACTOR,
	RESTING_ATTACK_TIMER
} from '@drpg/core/models/clan/clanWar';
import { Skill } from '@drpg/core/models/dinoz/SkillList';
import { CLAN_WAR_PVP_RULES } from '@drpg/core/models/fight/FightConfiguration';
import { FightOutcome } from '@drpg/core/models/fight/FightResult';
import { LifeEffect } from '@drpg/core/models/fight/transpiler';
import { Item } from '@drpg/core/models/item/ItemList';
import { SseChannel } from '@drpg/core/models/serverEvents/SseChannel';
import { SseDataEnum } from '@drpg/core/models/serverEvents/SseData';
import { calculateXPBonus, getMaxXp } from '@drpg/core/utils/DinozUtils';
import { ExpectedError } from '@drpg/core/utils/ExpectedError';
import { LogType } from '@drpg/prisma';
import { UnavailableReason } from '@drpg/prisma/enums';
import { Request } from 'express';
import { LOGGER } from '../context.js';
import { archiveFight } from '../dao/archiveDao.js';
import type { LocalTransactionClient } from '../dao/clansDao.js';
import { addRepelledPoints, changeCastleLife, lockCastles, lockWar, WAR_TRANSACTION } from '../dao/clanWarDao.js';
import { getDinozFightClanDataRequest, updateDinoz } from '../dao/dinozDao.js';
import { removeItemFromDinoz } from '../dao/dinozItemDao.js';
import { createLog } from '../dao/logDao.js';
import { auth } from '../dao/playerDao.js';
import { setSpecificStat } from '../dao/trackingDao.js';
import { prisma } from '../prisma.js';
import { computePvpXp } from '../utils/fight/pvpXp.js';
import { gameConfig } from '../utils/gameConfig.js';
import { scheduleJob } from '../utils/server/safeSchedule.js';
import translate from '../utils/server/translate.js';
import { countFightingDefenders, crossedCastleAlerts, splitAssaultDamage } from '../utils/warCalculation.js';
import { getSortedDefenders } from './clanWarCastle.js';
import { currentWar } from './clanWarEvent.js';
import {
	addClanHistory,
	announceResolution,
	computeRepelledPoints,
	notifyMembers,
	resolveDestroyedCastle
} from './clanWarResolution.js';
import { calculateFightBetweenPlayers } from './fightService.js';
import { sendSseMessageToUserInChannel } from './serverEventService.js';

const HOUR_MS = 60 * 60 * 1000;

/** The open war of a clan with what an assault needs of it. */
function findAttackingWar(client: LocalTransactionClient, clanId: number, eventId: string) {
	return client.clanWar.findFirst({
		where: { attackerClanId: clanId, eventId, winnerClanId: null, endsAt: { gt: new Date() } },
		select: {
			id: true,
			eventId: true,
			assaultsStartAt: true,
			attacker: { select: { id: true, name: true, castle: { select: { currentLife: true } } } },
			defender: {
				select: {
					id: true,
					name: true,
					members: { select: { playerId: true } },
					castle: {
						select: {
							id: true,
							placeId: true,
							currentLife: true,
							maxLife: true,
							defenseOrder: true,
							alertsSent: true,
							spells: true,
							_count: { select: { repairs: { where: { finishedAt: null } } } }
						}
					}
				}
			}
		}
	});
}

export async function attackCastle(req: Request) {
	const dinozId = +req.params.dinozId;
	const authed = await auth(req);

	if (!authed.clanId) {
		throw new ExpectedError(translate('noClan', authed));
	}
	const clanId = authed.clanId;
	const event = await currentWar(authed);

	/** The war and both castles, or the reason why they cannot fight. Checked again under the lock of the castle. */
	const getFightableWar = async (client: LocalTransactionClient) => {
		const war = await findAttackingWar(client, clanId, event.id);
		if (!war?.defender.castle) {
			throw new ExpectedError(translate('clanWar.notWar', authed));
		}
		if (war.assaultsStartAt > new Date()) {
			const hours = Math.ceil((war.assaultsStartAt.getTime() - Date.now()) / HOUR_MS);
			throw new ExpectedError(translate('clanWar.assaultsNotStarted', authed, { hours }));
		}
		if (!war.attacker.castle || war.attacker.castle.currentLife <= 0) {
			throw new ExpectedError(translate('clanWar.noCastle', authed));
		}
		if (war.defender.castle.currentLife <= 0) {
			throw new ExpectedError(translate('clanWar.castleDestroyed', authed));
		}
		if (war.defender.castle.spells.includes(ClanShopItem.FOG)) {
			const seconds = await getFogSeconds(client, war.defender.id);
			if (seconds > 0) throw new ExpectedError(translate('clanWar.fog', authed, { seconds }));
		}
		return { war, castle: war.defender.castle };
	};

	const { war: activeWar, castle: enemyCastle } = await getFightableWar(prisma);

	const member = await prisma.clanMember.findUnique({
		where: { playerId: authed.id },
		select: { dateJoin: true }
	});
	const canAttackAt = (member?.dateJoin.getTime() ?? Date.now()) + event.settings.newMemberHours * HOUR_MS;
	if (canAttackAt > Date.now()) {
		const hours = Math.ceil((canAttackAt - Date.now()) / HOUR_MS);
		throw new ExpectedError(translate('clanWar.newMember', authed, { hours }));
	}

	const player = await getDinozFightClanDataRequest(dinozId, authed.id);

	if (!player) {
		throw new ExpectedError(translate('playerNotFound', authed, { id: authed.id }));
	}

	const dinoz = player.dinoz.find(d => d.id === dinozId);
	if (!dinoz) {
		throw new ExpectedError(translate('dinozNotFound', authed, { id: dinozId }));
	}
	if (player.dinoz.some(d => d.placeId !== enemyCastle.placeId)) {
		throw new ExpectedError(translate('error.dinozWrongLocation', authed));
	}

	// The leading dinoz must be alive, available and have paid the fight fee.
	if (dinoz.life <= 0 || dinoz.unavailableReason !== null) {
		throw new ExpectedError(translate('DinozIsDead', authed));
	}
	if (!dinoz.fight) {
		throw new ExpectedError(translate('missingIrma', authed));
	}

	// Dead or unavailable followers are removed from the team instead of blocking the attack.
	for (const d of player.dinoz.filter(d => d.life <= 0 || d.unavailableReason !== null)) {
		await updateDinoz(d.id, { leader: { disconnect: true } });
	}
	// Followers that did not pay the fight fee stay followers but do not join the fight.
	const team = player.dinoz.filter(d => d.life > 0 && d.unavailableReason === null && d.fight);
	const attackersTeamLevel = team.reduce((acc, dinoz) => acc + dinoz.level, 0);

	// The lock of the castle makes simultaneous assaults wait for each other: each one fights the defenders and the
	// castle the previous one left, and only one destroys it. Nothing in it may use another connection.
	const assault = await prisma.$transaction(async tx => {
		await lockCastles(tx, [activeWar.defender.id]);
		await lockWar(tx, activeWar.id);
		const { war, castle } = await getFightableWar(tx);

		// The dinoz are engaged once: a second request with the same team stops here
		const engaged = await tx.dinoz.updateMany({
			where: {
				id: { in: team.map(d => d.id) },
				fight: true,
				unavailableReason: null,
				life: { gt: 0 },
				placeId: castle.placeId
			},
			data: { fight: false, unavailableReason: UnavailableReason.restingAttack }
		});
		if (engaged.count !== team.length) {
			throw new ExpectedError(translate('DinozIsDead', authed));
		}

		const spells = castle.spells as CastleSpell[];
		const { defenders, celestialUsed } = await computeDefenderTeam(attackersTeamLevel, castle.id, tx, spells);
		const fight = calculateFightBetweenPlayers(
			CLAN_WAR_PVP_RULES,
			team,
			player.cooker,
			defenders,
			defenders.some(d => d.skills.some(s => s.skillId === Skill.CUISINIER)),
			castle.placeId,
			undefined,
			undefined,
			spells
		);
		const victory = fight.outcome === FightOutcome.AttackerWin;
		// The castle is attacked if and only if all the defenders were eliminated
		const survivors = victory ? fight.fighters.filter(f => f.attacker && f.survived && !f.escaped) : [];
		const wantedDamage = computeAssaultDamage(
			survivors.map(f => f.level),
			event.settings.maxAssaultDamage,
			castle.currentLife
		);
		const castleLife = wantedDamage > 0 ? await changeCastleLife(tx, castle.id, -wantedDamage) : castle.currentLife;
		const damage = castle.currentLife - castleLife;

		fight.steps.unshift({
			action: 'addCastle',
			castle: {
				life: castle.currentLife,
				maxLife: castle.maxLife,
				repair: castle._count.repairs,
				color: castleColor(spells)
			}
		});
		const { heals, spellsUsed: healsUsed } = healDefenders(spells, defenders, fight);
		for (const { survivor, damage: damages } of splitAssaultDamage(survivors, damage)) {
			fight.steps.push({ action: 'attackCastle', fid: survivor.id, damages });
		}
		const archive = await archiveFight(
			fight,
			victory,
			authed.id,
			null,
			JSON.stringify({ placeId: castle.placeId, rightClanName: war.defender.name }),
			tx
		);

		const previousAssaults = await tx.clanWarAssault.groupBy({
			by: ['victory'],
			where: { warId: war.id },
			_count: true,
			_sum: { repelledPoints: true }
		});
		const pointsWon = previousAssaults.reduce((sum, group) => sum + (group._sum.repelledPoints ?? 0), 0);
		const repelledPoints = victory ? 0 : computeRepelledPoints(pointsWon, spells);
		await tx.clanWarAssault.create({
			data: {
				warId: war.id,
				playerId: authed.id,
				playerName: authed.name,
				victory,
				damage,
				castleLifeAfter: castleLife,
				repelledPoints,
				archiveId: archive.id,
				defenderIds: [...new Set(defenders.map(d => d.playerId).filter(id => id !== null))]
			},
			select: { id: true }
		});

		// Several thresholds passed at once make a single alert, for the lowest
		const alerts = crossedCastleAlerts(castle.currentLife, castleLife, castle.maxLife, castle.alertsSent);

		const attackerResults = [];
		for (const d of team) {
			const fighter = fight.attackers.find(a => a.dinozId === d.id);
			if (!fighter) {
				throw new ExpectedError(`Attacker ${d.id} doesn't exist.`);
			}
			const opponents = defenders.map(defender => ({
				...defender,
				escaped: fight.defenders.find(def => def.dinozId === defender.id)?.escaped ?? false
			}));
			// Take into account bonuses and apply rounding.
			const wonXp = calculateXPBonus(d, computePvpXp(d, opponents, attackersTeamLevel), player);
			// No xp if the dinoz was already at max, else xp overflow is allowed (should happen only once)
			const max = getMaxXp(d, gameConfig());
			const xp = d.experience >= max ? 0 : wonXp;
			// Xp only if the attackers won and the fighter did not escape.
			const earnedXp = victory && !fighter.escaped ? xp : 0;
			await tx.dinoz.update({
				where: { id: d.id },
				data: { life: { decrement: fighter.hpLost }, experience: { increment: earnedXp } },
				select: { id: true }
			});
			attackerResults.push({
				id: d.id,
				xp,
				earnedXp,
				hpLost: fighter.hpLost,
				levelUp: d.experience + xp >= max,
				dead: fighter.hpLost >= d.life
			});
		}

		const defendersTeamLevel = defenders.reduce((acc, dinoz) => acc + dinoz.level, 0);
		const defenderResults = [];
		for (const d of defenders) {
			const fighter = fight.defenders.find(a => a.dinozId === d.id);
			if (!fighter) {
				throw new ExpectedError(`Defender ${d.id} doesn't exist.`);
			}
			const opponents = team.map(attacker => ({
				...attacker,
				escaped: fight.attackers.find(att => att.dinozId === attacker.id)?.escaped ?? false
			}));
			// Cannot apply defender xp bonuses without pulling in each Dinoz player data.
			const xp = computePvpXp(d, opponents, defendersTeamLevel) * (victory ? DEFEATED_DEFENDER_XP_FACTOR : 1);
			const earnedXp = fighter.escaped || d.experience >= getMaxXp(d, gameConfig()) ? 0 : Math.round(xp);
			const dead = fighter.hpLost >= d.life;
			await tx.dinoz.update({
				where: { id: d.id },
				data: {
					life: { decrement: fighter.hpLost - (heals.get(d.id) ?? 0) },
					experience: { increment: earnedXp },
					// A dead defender leaves the castle
					...(dead && { castle: { disconnect: true }, unavailableReason: null })
				},
				select: { id: true }
			});
			defenderResults.push({ id: d.id, playerId: d.playerId, earnedXp, hpLost: fighter.hpLost, dead });
		}

		const deadDefenders = defenderResults.filter(d => d.dead).map(d => d.id);
		const spellsUsed: string[] = [...fight.castleSpellsUsed, ...healsUsed];
		if (celestialUsed) spellsUsed.push(ClanShopItem.CELESTIAL);
		if (deadDefenders.length > 0 || alerts.length > 0 || spellsUsed.length > 0) {
			await tx.clanCastle.update({
				where: { id: castle.id },
				data: {
					defenseOrder: { set: castle.defenseOrder.filter(id => !deadDefenders.includes(id)) },
					alertsSent: { set: [...castle.alertsSent, ...alerts] },
					spells: { set: spells.filter(spell => !spellsUsed.includes(spell)) }
				},
				select: { id: true }
			});
		}

		if (repelledPoints > 0) {
			await addRepelledPoints(tx, war.defender.id, war.eventId, repelledPoints);
		}
		const resolution = castleLife <= 0 ? await resolveDestroyedCastle(tx, war.id, war.defender.id) : null;

		return {
			war,
			castle,
			fight,
			victory,
			damage,
			castleLife,
			archiveId: archive.id,
			// The end of the war is announced instead when the castle falls at once
			isFirst: previousAssaults.length === 0 && castleLife > 0,
			alertPercent: alerts.length > 0 && castleLife > 0 ? Math.min(...alerts) : null,
			attackerResults,
			defenderResults,
			resolution
		};
	}, WAR_TRANSACTION);

	const { war, castle, fight, victory, damage, castleLife, archiveId, attackerResults, defenderResults } = assault;

	const restingUntil = Date.now() + RESTING_ATTACK_TIMER;
	for (const d of attackerResults) {
		scheduleJob(`${UnavailableReason.restingAttack}_${d.id}`, new Date(restingUntil), () =>
			unrestingAttackingDinoz(d.id)
		);
	}

	await consumeFightItems(fight, authed.id);

	await createLog(LogType.ClanWarCastleAttacked, authed.id, dinozId, war.id, war.defender.id, damage, castleLife);
	await addClanHistory(war.attacker.id, authed.id, ClanHistoryType.WAR_PLAYER_ATTACKED, {
		damage,
		archiveId,
		clan: war.defender.name
	});
	await addClanHistory(war.defender.id, authed.id, ClanHistoryType.WAR_PLAYER_ATTACK, { damage, archiveId });

	for (const d of attackerResults) {
		await createLog(LogType.XPEarned, authed.id, d.id, d.earnedXp);
		await createLog(LogType.HPLost, authed.id, d.id, d.hpLost);
		if (d.dead) await createLog(LogType.Death, authed.id, d.id);
	}
	await setSpecificStat(StatTracking.GDC_ATK, authed.id, team.length);
	for (const d of defenderResults) {
		if (!d.playerId) continue;
		await setSpecificStat(StatTracking.GDC_DEF, d.playerId, 1);
		await createLog(LogType.XPEarned, d.playerId, d.id, d.earnedXp);
		await createLog(LogType.HPLost, d.playerId, d.id, d.hpLost);
		if (d.dead) await createLog(LogType.Death, d.playerId, d.id);
	}

	if (assault.resolution) await announceResolution(assault.resolution);
	await alertDefenders(assault);

	for (const { playerId } of war.defender.members) {
		sendSseMessageToUserInChannel(playerId, SseChannel.NOTIFICATION, {
			type: SseDataEnum.CLAN_WAR,
			war: { attacker: authed.name, hpLost: damage }
		});
	}

	return {
		fighters: fight.fighters,
		goldEarned: victory ? 1 : 0,
		xpEarned: victory ? attackerResults.reduce((sum, d) => sum + d.xp, 0) : 0,
		levelUp: attackerResults.some(d => d.levelUp),
		totalHpLost: fight.attackers.reduce((partialSum, a) => partialSum + a.hpLost, 0),
		result: victory,
		history: fight.steps,
		hpLost: fight.attackers.map(a => ({
			id: a.dinozId,
			hpLost: a.hpLost
		})),
		itemsUsed: fight.attackers.map(a => ({
			id: a.dinozId,
			itemsUsed: a.itemsUsed
		})),
		place: castle.placeId,
		archiveId
	};
}

/** Tells the defending clan about the first assault of a war and a castle getting weak. Never fails an assault. */
async function alertDefenders(assault: {
	war: NonNullable<Awaited<ReturnType<typeof findAttackingWar>>>;
	castleLife: number;
	isFirst: boolean;
	alertPercent: number | null;
}) {
	const { war, castleLife, isFirst, alertPercent } = assault;
	const targetClan = war.attacker.name;
	try {
		if (isFirst) {
			await notifyMembers(war.defender, { clanEvent: ClanWarAlert.FIRST_ASSAULT, targetClan }, war.id);
		}
		if (alertPercent !== null) {
			await notifyMembers(
				war.defender,
				{ clanEvent: ClanWarAlert.CASTLE_LIFE, targetClan, percent: alertPercent, life: castleLife },
				war.id
			);
		}
	} catch (err) {
		LOGGER.error(`Cannot alert the defenders of war ${war.id}: ${err}`);
	}
}

/** Removes the items used by both teams during the fight. */
async function consumeFightItems(fight: ReturnType<typeof calculateFightBetweenPlayers>, attackerId: string) {
	let merguezUsed = 0;
	for (const fighter of fight.attackers) {
		for (const itemUsed of fighter.itemsUsed) {
			await removeItemFromDinoz(fighter.dinozId, itemUsed);
			if (itemUsed === Item.GOBLIN_MERGUEZ) {
				merguezUsed++;
			}
		}
	}
	await setSpecificStat(StatTracking.MERGUEZ, attackerId, merguezUsed);

	for (const fighter of fight.defenders) {
		for (const itemUsed of fighter.itemsUsed) {
			await removeItemFromDinoz(fighter.dinozId, itemUsed);
			if (itemUsed === Item.GOBLIN_MERGUEZ && fighter.playerId) {
				await setSpecificStat(StatTracking.MERGUEZ, fighter.playerId, 1);
			}
		}
	}
}

/** Time left before the Magic Fog of a castle lets another assault through. */
async function getFogSeconds(client: LocalTransactionClient, defenderClanId: number): Promise<number> {
	const last = await client.clanWarAssault.findFirst({
		where: { war: { defenderClanId } },
		orderBy: { createdAt: 'desc' },
		select: { createdAt: true }
	});
	if (!last) return 0;
	return Math.ceil((last.createdAt.getTime() + FOG_SECONDS * 1000 - Date.now()) / 1000);
}

/** Life given back to the surviving defenders by the healing spells, also shown at the end of the fight. */
function healDefenders(
	spells: CastleSpell[],
	defenders: { id: number; life: number; maxLife: number }[],
	fight: ReturnType<typeof calculateFightBetweenPlayers>
): { heals: Map<number, number>; spellsUsed: CastleSpell[] } {
	const healing = spells.filter(spell => SPELL_HEALS[spell]);
	const hp = healing.reduce((sum, spell) => sum + (SPELL_HEALS[spell] ?? 0), 0);
	const heals = new Map<number, number>();
	for (const { id, life, maxLife } of defenders) {
		const fighter = fight.defenders.find(d => d.dinozId === id);
		const left = life - (fighter?.hpLost ?? life);
		const healed = left > 0 ? Math.min(hp, maxLife - left) : 0;
		if (healed <= 0) continue;
		// The spells are announced by the first dinoz healed on the scene
		const recap = fight.fighters.find(f => f.id === id);
		if (recap && !fighter?.escaped) {
			if (!fight.steps.some(step => step.action === 'announce' && healing.some(spell => spell === step.txt))) {
				for (const spell of healing) fight.steps.push({ action: 'announce', fid: id, txt: spell });
			}
			const { name, type } = recap;
			fight.steps.push({
				action: 'heal',
				fighter: { id, name, type, attacker: false },
				hp: healed,
				fx: LifeEffect.Heal
			});
		}
		heals.set(id, healed);
	}
	// Kept for the next assault when nobody could be healed
	return { heals, spellsUsed: heals.size > 0 ? healing : [] };
}

/** The defenders that face an assault, and whether the Celestial Troops added any. */
export async function computeDefenderTeam(
	attackerPower: number,
	castleId: number,
	client: LocalTransactionClient = prisma,
	spells: readonly CastleSpell[] = []
) {
	const defenderList = await client.clanCastle.findUniqueOrThrow({
		where: {
			id: castleId
		},
		select: {
			defender: {
				select: {
					id: true,
					display: true,
					playerId: true,
					name: true,
					level: true,
					life: true,
					maxLife: true,
					experience: true,
					nbrUpFire: true,
					nbrUpWood: true,
					unavailableReason: true,
					nbrUpWater: true,
					nbrUpLightning: true,
					nbrUpAir: true,
					placeId: true,
					leaderId: true,
					fight: true,
					items: { select: { itemId: true } },
					skills: {
						select: { skillId: true },
						where: { state: { equals: true } }
					},
					status: { select: { statusId: true } },
					catches: { select: { id: true, hp: true, monsterId: true } }
				}
			},
			defenseOrder: true
		}
	});

	const { defender, defenseOrder } = defenderList;

	const sortedDefenders = await getSortedDefenders(defender, defenseOrder);
	const levels = sortedDefenders.map(d => d.level);
	const reinforced = spells.includes(ClanShopItem.REINFORCED) ? REINFORCED_DEFENDERS : 0;
	const usual = countFightingDefenders(levels, attackerPower, reinforced);
	const count = spells.includes(ClanShopItem.CELESTIAL)
		? countFightingDefenders(levels, attackerPower, reinforced + CELESTIAL_DEFENDERS)
		: usual;

	return { defenders: sortedDefenders.slice(0, count), celestialUsed: count > usual };
}

async function unrestingAttackingDinoz(dinozId: number) {
	// Only the cooldown: the dinoz may have been locked by something else since
	await prisma.dinoz.updateMany({
		where: { id: dinozId, unavailableReason: UnavailableReason.restingAttack },
		data: { unavailableReason: null }
	});
}
