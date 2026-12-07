import { ExpectedError } from '@drpg/core/utils/ExpectedError';
import { Dinoz, LogType, Prisma, UnavailableReason } from '@drpg/prisma';
import { prisma } from '../prisma.js';
import type { LocalTransactionClient } from './clansDao.js';
import { createLog, createLogForMultipleDinoz } from './logDao.js';
import TournamentManager from '../utils/tournamentManager.js';
import { GLOBAL } from '../context.js';
import { withSpan } from '../utils/server/tracing.js';
import { getActiveTeamsCached } from '../utils/tournament.cache.js';
import { getRandomInteger, shuffle } from '../utils/tools.js';

// Getters

const MAX_LEVEL_DIFFERENCE = 5;
const RANDOM_OPPONENT_SELECT = { id: true, display: true, name: true, level: true } as const;

/**
 * Levels searched at each widening of the level window: `level ± 1` first, then the two levels the
 * window gains at each step, up to `level ± MAX_LEVEL_DIFFERENCE`. Each level appears once.
 */
export function levelsByWidening(level: number): number[][] {
	const steps = [[level - 1, level, level + 1]];
	for (let d = 2; d <= MAX_LEVEL_DIFFERENCE; d++) {
		steps.push([level - d, level + d]);
	}
	return steps;
}

/**
 * A random dinoz of another player, of a level close to `level`, that is not in `team`.
 *
 * Neither counts nor skips rows: for each level, a random id is drawn between the lowest and highest
 * ids of that level, and the first fitting dinoz from there is taken (wrapping around to the lowest
 * ids). Each step reads a few rows of the `(level, id)` index. The closest levels are tried first,
 * in a random order. Gaps between ids make the draw slightly uneven, which is fine for an opponent.
 */
export async function getRandomDinozFromLevel(level: number, team: number[], playerId: string) {
	return withSpan('DinozDao.getRandomDinozFromLevel', async () => {
		for (const levels of levelsByWidening(level)) {
			for (const lvl of shuffle(levels)) {
				const bounds = await prisma.dinoz.aggregate({ where: { level: lvl }, _min: { id: true }, _max: { id: true } });
				const minId = bounds._min.id;
				const maxId = bounds._max.id;
				if (minId === null || maxId === null) continue;

				const pivot = getRandomInteger(minId, maxId);
				const where = { level: lvl, playerId: { not: playerId } };
				const pick =
					(await prisma.dinoz.findFirst({
						where: { ...where, id: { gte: pivot, notIn: team } },
						orderBy: { id: 'asc' },
						select: RANDOM_OPPONENT_SELECT
					})) ??
					(await prisma.dinoz.findFirst({
						where: { ...where, id: { lt: pivot, notIn: team } },
						orderBy: { id: 'asc' },
						select: RANDOM_OPPONENT_SELECT
					}));
				if (pick) return pick;
			}
		}

		return null;
	});
}

// Dinoz that cannot be drawn as qualification opponents
const QUALIF_UNAVAILABLE_REASONS: UnavailableReason[] = [
	UnavailableReason.frozen,
	UnavailableReason.sacrificed,
	UnavailableReason.unsacrificing,
	UnavailableReason.selling,
	UnavailableReason.unfreezing
];

function qualifAvailableDinoz(level: number, levelDifference: number, exclude: number[], playerId: string) {
	return {
		level: { gte: level - levelDifference, lte: level + levelDifference },
		id: { notIn: exclude },
		playerId: { not: playerId },
		OR: [{ unavailableReason: null }, { unavailableReason: { notIn: QUALIF_UNAVAILABLE_REASONS } }]
	} satisfies Prisma.DinozWhereInput;
}

// Level window around the dinoz of the team where its qualification opponent is drawn
const QUALIF_POOL_LEVEL_DIFFERENCE = 2;

/**
 * @summary Random dinoz of any race from the qualification pool of the given tournaments, within ±2 levels.
 * The window uses the current level of the dinoz. A dinoz registered in several tournaments is drawn once.
 */
export async function getRandomPoolDinoz(level: number, exclude: number[], playerId: string, tournamentIds: string[]) {
	return withSpan(getRandomPoolDinoz.name, async () => {
		if (tournamentIds.length === 0) return null;
		const candidates = await prisma.dojoQualifPool.findMany({
			where: {
				tournamentId: { in: tournamentIds },
				dinoz: qualifAvailableDinoz(level, QUALIF_POOL_LEVEL_DIFFERENCE, exclude, playerId)
			},
			distinct: ['dinozId'],
			select: { dinozId: true }
		});
		if (candidates.length === 0) return null;
		return { id: candidates[Math.floor(Math.random() * candidates.length)].dinozId };
	});
}

export async function getActiveDinoz(playerId: string) {
	return withSpan(getActiveDinoz.name, async () => {
		const dinozList = await prisma.dinoz.findMany({
			where: {
				playerId,
				OR: [
					{ unavailableReason: null },
					{ unavailableReason: { not: { in: [UnavailableReason.frozen, UnavailableReason.sacrificed] } } }
				]
			},
			select: {
				unavailableReason: true,
				player: {
					select: {
						id: true,
						leader: true,
						messie: true
					}
				}
			}
		});

		return dinozList;
	});
}

export async function getDinozForAnnounce(dinozId: number) {
	return withSpan(getDinozForAnnounce.name, async () => {
		return await prisma.dinoz.findUniqueOrThrow({
			where: {
				id: dinozId
			},
			select: {
				player: {
					select: {
						id: true,
						name: true
					}
				},
				playerId: true,
				id: true,
				level: true,
				raceId: true,
				name: true,
				display: true
			}
		});
	});
}

export async function getDinozItinerantShop(dinozId: number, playerId: string) {
	return withSpan(getDinozItinerantShop.name, async () => {
		const player = await prisma.player.findUnique({
			where: { id: playerId },
			select: {
				id: true,
				money: true,
				shopKeeper: true,
				ingredients: {
					select: {
						ingredientId: true,
						quantity: true
					}
				},
				items: { select: { itemId: true, quantity: true } },
				rewards: { select: { rewardId: true } },
				quests: { select: { questId: true, progression: true } },
				ranking: { select: { dinozCount: true, points: true } },
				dinoz: {
					select: {
						id: true,
						placeId: true,
						level: true,
						life: true,
						items: { select: { itemId: true } },
						status: { select: { statusId: true } },
						missions: { select: { missionId: true, isFinished: true } },
						skills: { select: { skillId: true } }
					},
					where: {
						id: dinozId
					}
				}
			}
		});
		return player;
	});
}

export async function getAllDinozWithSkills(playerId: string) {
	return withSpan(getAllDinozWithSkills.name, async () => {
		const dinozList = await prisma.dinoz.findMany({
			where: {
				playerId
			},
			select: {
				id: true,
				skills: { select: { skillId: true } }
			}
		});

		return dinozList;
	});
}

export async function getAllDinozFicheLite(playerId: string) {
	return withSpan(getAllDinozFicheLite.name, async () => {
		const dinozList = await prisma.dinoz.findMany({
			where: {
				playerId,
				OR: [{ unavailableReason: null }, { unavailableReason: { not: UnavailableReason.frozen } }]
			},
			select: {
				id: true,
				name: true,
				display: true,
				leaderId: true,
				life: true,
				maxLife: true,
				experience: true,
				placeId: true,
				order: true,
				unavailableReason: true,
				level: true,
				status: true
			}
		});

		return dinozList;
	});
}

export async function getCanDinozChangeName(dinozId: number) {
	return withSpan(getCanDinozChangeName.name, async () => {
		const dinoz = await prisma.dinoz.findUnique({
			where: { id: dinozId },
			select: {
				id: true,
				canChangeName: true,
				player: { select: { id: true } }
			}
		});

		return dinoz;
	});
}

export async function getDinozPlace(dinozId: number) {
	return withSpan(getDinozPlace.name, async () => {
		const dinoz = await prisma.dinoz.findUnique({
			where: { id: dinozId },
			select: {
				id: true,
				placeId: true,
				unavailableReason: true
			}
		});
		return dinoz;
	});
}

export async function isDinozInTournament(dinozId: number) {
	return withSpan(isDinozInTournament.name, async () => {
		let tournament = await getActiveTeamsCached(prisma);
		if (!tournament) return false;

		const dinoz = await prisma.dinoz.findUnique({
			where: { id: dinozId },
			select: {
				TournamentTeam: {
					where: { tournamentId: tournament.id },
					select: { id: true }
				}
			}
		});

		if (!dinoz?.TournamentTeam.length) return false;

		const dinozTeamId = dinoz.TournamentTeam[0].id;
		return tournament.winners.some(t => t.tournamentTeamId === dinozTeamId);
	});
}

export async function tournamentDinoz(dinozId: number) {
	return withSpan(tournamentDinoz.name, async () => {
		const dinoz = await prisma.gameDinoz.findFirstOrThrow({
			where: {
				id: dinozId
			},
			select: {
				level: true,
				FBTournament: {
					select: {
						levelLimit: true
					}
				}
			}
		});
		return dinoz;
	});
}

export async function isDinozSelling(dinozId: number, playerId: string) {
	return withSpan(isDinozSelling.name, async () => {
		const dinoz = await prisma.offer.findMany({
			where: { sellerId: playerId },
			select: {
				status: true,
				dinozId: true
			}
		});
		return dinoz?.some(t => t.dinozId === dinozId && t.status !== 'CLAIMED');
	});
}

export async function getDinozFicheRequest(dinozId: number, playerId: string) {
	return withSpan('dinozDao.getDinozFicheRequest', async () => {
		const player = await prisma.player.findUnique({
			where: { id: playerId },
			select: {
				id: true,
				money: true,
				engineer: true,
				items: {
					select: { itemId: true, quantity: true }
				},
				quests: { select: { questId: true, progression: true } },
				rewards: { select: { rewardId: true } },
				ranking: { select: { dinozCount: true, points: true } },
				ingredients: { select: { ingredientId: true, quantity: true } },
				dinoz: {
					select: {
						id: true,
						display: true,
						life: true,
						maxLife: true,
						experience: true,
						nbrUpAir: true,
						nbrUpFire: true,
						nbrUpLightning: true,
						nbrUpWater: true,
						nbrUpWood: true,
						name: true,
						level: true,
						placeId: true,
						raceId: true,
						leaderId: true,
						unavailableReason: true,
						unavailableUntil: true,
						fight: true,
						gather: true,
						remaining: true,
						order: true,
						canChangeName: true,
						items: { select: { itemId: true } },
						status: { select: { statusId: true } },
						missions: true,
						skills: { select: { skillId: true, state: true } },
						followers: { select: { id: true, fight: true, remaining: true, gather: true, name: true } },
						concentration: true,
						TournamentTeam: { select: { tournamentId: true } },
						build: true
					},
					where: {
						OR: [{ id: dinozId }, { leaderId: dinozId }]
					}
				},
				clan: {
					select: {
						id: true,
						castle: {
							select: {
								placeId: true,
								defender: {
									select: {
										id: true
									}
								}
							}
						},
						attackingWars: {
							where: {
								winnerClanId: null // uniquement la guerre active
							},
							take: 1,
							select: {
								id: true,
								defender: {
									select: {
										id: true,
										castle: {
											select: {
												placeId: true
											}
										}
									}
								}
							}
						}
					}
				}
			}
		});

		return player;
	});
}

export type PlayerWithMissionData = NonNullable<Awaited<ReturnType<typeof getDinozMissionsInfo>>>;
export async function getDinozMissionsInfo(dinozId: number, playerId: string) {
	return withSpan(getDinozMissionsInfo.name, async () => {
		const player = await prisma.player.findUnique({
			where: { id: playerId },
			select: {
				id: true,
				money: true,
				items: { select: { itemId: true, quantity: true } },
				rewards: { select: { rewardId: true } },
				quests: { select: { questId: true, progression: true } },
				ranking: { select: { dinozCount: true, points: true } },
				dinoz: {
					select: {
						id: true,
						level: true,
						placeId: true,
						experience: true,
						life: true,
						canChangeName: true,
						unavailableReason: true,
						items: { select: { itemId: true } },
						status: { select: { statusId: true } },
						skills: { select: { skillId: true } },
						missions: {
							select: {
								missionId: true,
								step: true,
								isFinished: true,
								progress: true
							}
						}
					},
					where: { id: dinozId }
				}
			}
		});

		return player;
	});
}

/**
 * Returns the list of Dinoz and their places for a given player
 * @param playerId Id of the player
 * @returns List of Dinoz with their places
 */
export async function getDinozPlaces(playerId: string) {
	return withSpan(getDinozPlaces.name, async () => {
		const player = await prisma.player.findUnique({
			where: { id: playerId },
			select: {
				id: true,
				dinoz: {
					select: {
						id: true,
						placeId: true,
						unavailableReason: true
					}
				}
			}
		});

		return player;
	});
}

export async function getDinozConcentrationRequest(dinozId: number) {
	return withSpan(getDinozConcentrationRequest.name, async () => {
		const dinoz = await prisma.dinoz.findUnique({
			where: { id: dinozId },
			select: {
				id: true,
				player: { select: { id: true } },
				concentration: {
					select: {
						id: true,
						dinoz: {
							select: { id: true }
						}
					}
				}
			}
		});

		return dinoz;
	});
}

export async function getDinozFicheLiteRequest(dinozId: number) {
	return withSpan(getDinozFicheLiteRequest.name, async () => {
		const dinoz = await prisma.dinoz.findUnique({
			where: { id: dinozId },
			select: {
				id: true,
				life: true,
				experience: true,
				name: true,
				followers: true,
				placeId: true,
				leaderId: true,
				unavailableReason: true,
				player: {
					select: {
						id: true,
						quests: { select: { questId: true, progression: true } }
					}
				}
			}
		});

		return dinoz;
	});
}

export async function getDinozFicheItemRequest(dinozId: number) {
	return withSpan(getDinozFicheItemRequest.name, async () => {
		const dinoz = await prisma.dinoz.findUnique({
			where: { id: dinozId },
			select: {
				id: true,
				life: true,
				maxLife: true,
				experience: true,
				name: true,
				level: true,
				placeId: true,
				nbrUpWater: true,
				nbrUpWood: true,
				nbrUpAir: true,
				nbrUpLightning: true,
				nbrUpFire: true,
				raceId: true,
				leaderId: true,
				player: {
					select: {
						id: true,
						money: true,
						cooker: true,
						lang: true,
						shopKeeper: true,
						items: {
							select: { id: true, itemId: true, quantity: true }
						},
						quests: { select: { questId: true, progression: true } }
					}
				},
				status: { select: { statusId: true } },
				skills: { select: { skillId: true } },
				unlockableSkills: { select: { skillId: true } },
				unavailableReason: true
			}
		});

		return dinoz;
	});
}

export async function getDinozEquipItemRequest(dinozId: number) {
	return withSpan(getDinozEquipItemRequest.name, async () => {
		const dinoz = await prisma.dinoz.findUnique({
			where: { id: dinozId },
			select: {
				id: true,
				player: {
					select: {
						id: true,
						engineer: true,
						shopKeeper: true,
						items: {
							select: { id: true, itemId: true, quantity: true }
						},
						rewards: true
					}
				},
				items: { select: { id: true, itemId: true } },
				status: { select: { statusId: true } },
				skills: { select: { skillId: true } },
				unavailableReason: true
			}
		});

		return dinoz;
	});
}

export async function getDinozFightDataRequest(dinozId: number, playerId: string) {
	return withSpan(getDinozFightDataRequest.name, async () => {
		const player = await prisma.player.findUnique({
			where: { id: playerId },
			select: {
				id: true,
				money: true,
				items: { select: { itemId: true, quantity: true } },
				rewards: { select: { rewardId: true } },
				quests: { select: { questId: true, progression: true } },
				ranking: { select: { dinozCount: true, points: true } },
				ingredients: { select: { ingredientId: true, quantity: true } },
				teacher: true,
				cooker: true,
				autoReequipItems: true,
				dinoz: {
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
						canChangeName: true,
						fight: true,
						items: { select: { itemId: true } },
						skills: {
							select: { skillId: true },
							where: { state: { equals: true } }
						},
						status: { select: { statusId: true } },
						catches: { select: { id: true, hp: true, monsterId: true } },
						missions: true,
						concentration: true
					},
					where: {
						OR: [{ id: dinozId }, { leaderId: dinozId }]
					}
				}
			}
		});

		return player;
	});
}

export type selectDinozForDojoFight = Awaited<ReturnType<typeof getDinozForDojoFight>>;
export async function getDinozForDojoFight(dinozIds: number[]) {
	return withSpan(getDinozForDojoFight.name, async () => {
		const dinoz = await prisma.dinoz.findMany({
			where: { id: { in: dinozIds } },
			select: {
				id: true,
				playerId: true,
				display: true,
				name: true,
				level: true,
				raceId: true,
				life: true,
				maxLife: true,
				nbrUpFire: true,
				nbrUpWood: true,
				nbrUpWater: true,
				nbrUpLightning: true,
				nbrUpAir: true,
				skills: {
					select: { skillId: true },
					where: { state: { equals: true } }
				},
				items: {
					select: {
						itemId: true
					}
				},
				status: {
					select: {
						statusId: true
					}
				},
				catches: { select: { id: true, hp: true, monsterId: true } }
			}
		});
		return dinoz;
	});
}

export async function getDinozNPCRequest(dinozId: number, playerId: string) {
	return withSpan(getDinozNPCRequest.name, async () => {
		const player = prisma.player.findUnique({
			where: { id: playerId },
			select: {
				dinoz: {
					where: { id: dinozId },
					select: {
						id: true,
						life: true,
						experience: true,
						name: true,
						level: true,
						placeId: true,
						canChangeName: true,
						skills: { select: { skillId: true } },
						items: { select: { itemId: true } },
						status: { select: { statusId: true } },
						npcs: { select: { npcId: true, step: true } },
						missions: true,
						unavailableReason: true
					}
				},
				id: true,
				items: true,
				ingredients: true,
				rewards: true,
				quests: true,
				ranking: true
			}
		});

		return player;
	});
}

export async function getDinozFightClanDataRequest(dinozId: number, playerId: string) {
	return withSpan(getDinozFightClanDataRequest.name, async () => {
		const player = await prisma.player.findUnique({
			where: { id: playerId },
			select: {
				id: true,
				money: true,
				items: { select: { itemId: true, quantity: true } },
				teacher: true,
				cooker: true,
				dinoz: {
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
					},
					where: {
						OR: [{ id: dinozId }, { leaderId: dinozId }]
					}
				}
			}
		});

		return player;
	});
}

/** Fighter data of the dinoz of a clan championship board fight (any owner), with their player's cooker/teacher. */
export async function getDinozForChampionshipFight(ids: number[], tx: LocalTransactionClient = prisma) {
	return withSpan(getDinozForChampionshipFight.name, async () => {
		return tx.dinoz.findMany({
			where: { id: { in: ids } },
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
				nbrUpWater: true,
				nbrUpLightning: true,
				nbrUpAir: true,
				items: { select: { itemId: true } },
				skills: {
					select: { skillId: true },
					where: { state: { equals: true } }
				},
				status: { select: { statusId: true } },
				catches: { select: { id: true, hp: true, monsterId: true } },
				player: { select: { cooker: true, teacher: true } }
			}
		});
	});
}

export async function getDinozSkillRequest(dinozId: number) {
	return withSpan(getDinozSkillRequest.name, async () => {
		const dinoz = await prisma.dinoz.findUnique({
			where: { id: dinozId },
			select: {
				id: true,
				player: { select: { id: true } },
				skills: { select: { skillId: true, state: true } }
			}
		});

		return dinoz;
	});
}

export async function getDinozSkillAndStatusRequest(dinozId: number) {
	return withSpan(getDinozSkillAndStatusRequest.name, async () => {
		const dinoz = await prisma.dinoz.findUnique({
			where: { id: dinozId },
			select: {
				id: true,
				player: { select: { id: true } },
				skills: { select: { skillId: true } },
				status: { select: { statusId: true } }
			}
		});

		return dinoz;
	});
}

export async function getDinozForLevelUp(dinozId: number) {
	return withSpan(getDinozForLevelUp.name, async () => {
		const dinoz = await prisma.dinoz.findUnique({
			where: { id: dinozId },
			select: {
				id: true,
				maxLife: true,
				raceId: true,
				name: true,
				display: true,
				experience: true,
				level: true,
				nextUpElementId: true,
				nextUpAltElementId: true,
				nbrUpFire: true,
				nbrUpWood: true,
				nbrUpWater: true,
				nbrUpLightning: true,
				nbrUpAir: true,
				canChangeName: true,
				unavailableReason: true,
				seed: true,
				player: {
					select: {
						id: true,
						discoveredSkills: true,
						ranking: { select: { points: true, average: true, dinozCount: true } }
					}
				},
				items: { select: { itemId: true } },
				skills: { select: { skillId: true } },
				unlockableSkills: { select: { skillId: true } },
				status: { select: { statusId: true } }
			}
		});

		return dinoz;
	});
}

export async function getDinozInfoForAdmin(dinozId: number) {
	return withSpan(getDinozInfoForAdmin.name, async () => {
		const dinoz = await prisma.dinoz.findUnique({
			where: { id: dinozId },
			select: {
				id: true,
				placeId: true,
				maxLife: true,
				raceId: true,
				name: true,
				display: true,
				experience: true,
				level: true,
				nbrUpFire: true,
				nbrUpWood: true,
				nbrUpWater: true,
				nbrUpLightning: true,
				nbrUpAir: true,
				canChangeName: true,
				unavailableReason: true,
				items: { select: { itemId: true } },
				skills: { select: { skillId: true } },
				unlockableSkills: { select: { skillId: true } },
				status: { select: { statusId: true } }
			}
		});

		return dinoz;
	});
}

export async function getEventDinozForLevelUp(dinozId: number) {
	return withSpan(getEventDinozForLevelUp.name, async () => {
		const dinoz = await prisma.gameDinoz.findUnique({
			where: { id: dinozId },
			select: {
				id: true,
				name: true,
				maxLife: true,
				raceId: true,
				display: true,
				experience: true,
				level: true,
				nextUpElementId: true,
				nextUpAltElementId: true,
				nbrUpFire: true,
				nbrUpWood: true,
				nbrUpWater: true,
				nbrUpLightning: true,
				nbrUpAir: true,
				canChangeName: true,
				seed: true,
				player: {
					select: {
						id: true,
						discoveredSkills: true,
						ranking: { select: { points: true, average: true, dinozCount: true } }
					}
				},
				items: { select: { itemId: true } },
				skills: { select: { skillId: true } },
				unlockableSkills: { select: { skillId: true } },
				status: { select: { statusId: true } }
			}
		});

		return dinoz;
	});
}

export async function getDinozForSkillEffect(dinozId: number) {
	return withSpan(getDinozForSkillEffect.name, async () => {
		const dinoz = await prisma.dinoz.findUnique({
			where: { id: dinozId },
			select: {
				id: true,
				maxLife: true,
				nbrUpFire: true,
				nbrUpWood: true,
				nbrUpWater: true,
				nbrUpLightning: true,
				nbrUpAir: true
			}
		});

		return dinoz;
	});
}

export async function getDinozSkillsLearnableAndUnlockable(dinozId: number) {
	return withSpan(getDinozSkillsLearnableAndUnlockable.name, async () => {
		const dinoz = await prisma.dinoz.findUnique({
			where: { id: dinozId },
			select: {
				raceId: true,
				skills: { select: { skillId: true } },
				unlockableSkills: { select: { skillId: true } },
				status: { select: { statusId: true } }
			}
		});

		return dinoz;
	});
}

export async function getDinozTotalCount() {
	return withSpan(getDinozTotalCount.name, async () => {
		return prisma.dinoz.count();
	});
}

export async function getDinozGatherData(dinozId: number, playerId: string) {
	return withSpan(getDinozGatherData.name, async () => {
		const player = await prisma.player.findUnique({
			where: { id: playerId },
			select: {
				id: true,
				money: true,
				dailyGridRewards: true,
				shopKeeper: true,
				items: { select: { id: true, itemId: true, quantity: true } },
				rewards: { select: { rewardId: true } },
				ingredients: true,
				quests: { select: { questId: true, progression: true } },
				ranking: { select: { dinozCount: true, points: true } },
				dinoz: {
					select: {
						id: true,
						placeId: true,
						level: true,
						life: true,
						items: { select: { itemId: true } },
						gather: true,
						unavailableReason: true,
						player: {},
						skills: { select: { skillId: true } },
						status: { select: { statusId: true } },
						missions: { select: { missionId: true, isFinished: true } }
					},
					where: { id: dinozId }
				}
			}
		});

		return player;
	});
}

// Setters
export async function createDinoz(dinoz: Prisma.DinozCreateInput) {
	return withSpan(createDinoz.name, async () => {
		if (!dinoz.player?.connect?.id) {
			throw new ExpectedError('Missing player id');
		}

		const newDinoz = await prisma.dinoz.create({
			data: dinoz as Prisma.DinozCreateInput
		});

		await createLog(LogType.CreateDinoz, dinoz.player.connect.id, newDinoz.id);

		GLOBAL.liveStats.incrementDinoz();

		return newDinoz;
	});
}

export async function updateDinoz(dinozId: number, dinoz: Prisma.DinozUpdateInput) {
	return withSpan(updateDinoz.name, async () => {
		await prisma.dinoz.update({
			where: { id: dinozId },
			data: dinoz
		});
	});
}

export async function updateEventDinoz(dinozId: number, dinoz: Prisma.GameDinozUpdateInput) {
	return withSpan(updateEventDinoz.name, async () => {
		await prisma.gameDinoz.update({
			where: { id: dinozId },
			data: dinoz
		});
	});
}

export async function updateMultipleDinoz(dinozIds: number[], dinoz: Prisma.DinozUpdateInput) {
	return withSpan(updateMultipleDinoz.name, async () => {
		await prisma.dinoz.updateMany({
			where: { id: { in: dinozIds } },
			data: dinoz
		});
	});
}

export async function updateMultipleDinozPlaceId(playerId: string, dinoz: Pick<Dinoz, 'id'>[], placeId: number) {
	return withSpan(updateMultipleDinozPlaceId.name, async () => {
		await prisma.dinoz.updateMany({
			where: {
				id: {
					in: dinoz.map(d => d.id)
				}
			},
			data: {
				placeId
			}
		});

		await createLogForMultipleDinoz(
			LogType.Move,
			playerId,
			dinoz.map(d => d.id),
			placeId.toString()
		);
	});
}

export async function getGlobalMissionsData(playerId: string) {
	return withSpan(getGlobalMissionsData.name, async () => {
		const dinozList = await prisma.dinoz.findMany({
			where: {
				playerId,
				OR: [{ unavailableReason: null }, { unavailableReason: { not: UnavailableReason.sacrificed } }]
			},
			select: {
				id: true,
				name: true,
				display: true,
				missions: {
					select: {
						missionId: true,
						isFinished: true
					}
				}
			}
		});

		return dinozList;
	});
}

export async function getManageData(userID: string) {
	return withSpan(getManageData.name, async () => {
		const dinozList = await prisma.dinoz.findMany({
			where: {
				playerId: userID,
				OR: [
					{ unavailableReason: null },
					{ unavailableReason: { not: { in: [UnavailableReason.frozen, UnavailableReason.sacrificed] } } }
				]
			},
			select: {
				id: true,
				name: true,
				level: true,
				life: true,
				maxLife: true,
				experience: true,
				nbrUpFire: true,
				nbrUpWood: true,
				nbrUpWater: true,
				nbrUpLightning: true,
				nbrUpAir: true,
				order: true,
				display: true,
				status: { select: { statusId: true } }
			},
			orderBy: [{ order: 'asc' }, { id: 'asc' }]
		});

		return dinozList;
	});
}

export async function updateOrderData(playerId: string, dinozList: { id: number; order: number }[]) {
	return withSpan(updateOrderData.name, async () => {
		const updates = [];

		for (const dinoz of dinozList) {
			updates.push(
				prisma.dinoz.update({
					where: { id: dinoz.id },
					data: { order: dinoz.order },
					select: { id: true }
				})
			);
		}

		await Promise.all(updates);

		await createLogForMultipleDinoz(
			LogType.ChangeDinozOrder,
			playerId,
			dinozList.map(d => d.id)
		);
		return prisma.dinoz.findMany({
			where: {
				playerId,
				OR: [
					{ unavailableReason: null },
					{ unavailableReason: { not: { in: [UnavailableReason.frozen, UnavailableReason.sacrificed] } } }
				]
			},
			select: {
				id: true,
				order: true
			},
			orderBy: {
				order: 'asc'
			}
		});
	});
}

export async function getAvailableDinozToFollow(playerId: string, dinozId: number) {
	return withSpan(getAvailableDinozToFollow.name, async () => {
		const dinozList = await prisma.dinoz.findMany({
			where: {
				id: { not: dinozId },
				playerId: playerId,
				unavailableReason: null
			},
			select: {
				id: true,
				placeId: true,
				leaderId: true,
				unavailableReason: true,
				life: true,
				followers: { select: { id: true, fight: true, remaining: true, gather: true, name: true } },
				skills: { select: { skillId: true, state: true } }
			}
		});

		return dinozList;
	});
}

export async function getFollowingDinoz(dinozId: number) {
	return withSpan(getFollowingDinoz.name, async () => {
		return await prisma.dinoz.findUnique({
			where: {
				id: dinozId
			},
			select: {
				id: true,
				playerId: true,
				placeId: true,
				fight: true,
				life: true,
				unavailableReason: true,
				dungeonRun: true,
				followers: { select: { id: true, life: true, unavailableReason: true, dungeonRun: true, fight: true } },
				leaderId: true
			}
		});
	});
}

/** A leader and its followers, with just what settling a dungeon party needs. */
export async function getDungeonParty(leaderId: number) {
	return withSpan(getDungeonParty.name, async () => {
		return await prisma.dinoz.findMany({
			where: { OR: [{ id: leaderId }, { leaderId }] },
			select: {
				id: true,
				life: true,
				unavailableReason: true,
				skills: { select: { skillId: true }, where: { state: { equals: true } } }
			}
		});
	});
}

export async function getLeaderWithFollowers(dinozId: number) {
	return withSpan(getLeaderWithFollowers.name, async () => {
		return await prisma.dinoz.findFirst({
			where: { followers: { some: { id: dinozId } } },
			select: {
				id: true,
				unavailableReason: true,
				followers: { select: { id: true, skills: true } },
				skills: true
			}
		});
	});
}

/**
 * Spend one of the dinoz's free daily actions to refresh it. The check and the write are a single
 * statement, so concurrent requests can't take the counter below zero.
 * @returns `true` if a free action was spent, `false` if none is left
 */
export async function consumeRemainingAction(dinozId: number): Promise<boolean> {
	return withSpan(consumeRemainingAction.name, async () => {
		const updated = await prisma.dinoz.updateMany({
			where: { id: dinozId, remaining: { gt: 0 } },
			data: { fight: true, gather: true, remaining: { decrement: 1 } }
		});

		return updated.count > 0;
	});
}

/**
 * Spends the fight or gather action of a whole team before its reward is computed. The write only matches
 * dinoz of the player that still have the action and are available and alive, and the transaction is rolled
 * back unless every dinoz matched: of two concurrent requests, only the first one gets through.
 * @returns `true` if the action of every dinoz was spent
 */
export async function claimDinozActions(
	dinozIds: number[],
	playerId: string,
	action: 'fight' | 'gather'
): Promise<boolean> {
	return withSpan(claimDinozActions.name, async () => {
		const ids = [...new Set(dinozIds)];
		if (ids.length === 0) return false;
		try {
			return await prisma.$transaction(async tx => {
				const { count } = await tx.dinoz.updateMany({
					where: { id: { in: ids }, playerId, [action]: true, unavailableReason: null, life: { gt: 0 } },
					data: { [action]: false }
				});
				if (count !== ids.length) throw new ActionAlreadySpent();
				return true;
			});
		} catch (err) {
			if (err instanceof ActionAlreadySpent) return false;
			throw err;
		}
	});
}

class ActionAlreadySpent extends Error {}

/**
 * Moves a dinoz to its next level before the skill is granted: only the request that still sees the level and
 * the experience it read gets through, so one level gives one skill.
 * @returns `true` if this call took the level
 */
export async function claimLevelUp(dinozId: number, level: number, maxXp: number, event = false): Promise<boolean> {
	return withSpan(claimLevelUp.name, async () => {
		// Event dinoz level up without the experience requirement
		const where = event ? { id: dinozId, level } : { id: dinozId, level, experience: { gte: maxXp } };
		const data = { level: { increment: 1 }, experience: { decrement: maxXp } };
		const { count } = event
			? await prisma.gameDinoz.updateMany({ where, data })
			: await prisma.dinoz.updateMany({ where, data });
		return count === 1;
	});
}

export async function getIrmaUsageInfo(dinozId: number) {
	return withSpan(getIrmaUsageInfo.name, async () => {
		return await prisma.dinoz.findUnique({
			where: {
				id: dinozId
			},
			select: {
				id: true,
				remaining: true,
				fight: true,
				gather: true,
				unavailableReason: true,
				followers: { select: { id: true, remaining: true, fight: true, unavailableReason: true, gather: true } },
				player: {
					select: {
						id: true,
						items: true
					}
				}
			}
		});
	});
}

/**
 * Start the unfreezing of a dinoz if it is still frozen. The check and the write are a single statement, so concurrent
 * requests can't unfreeze the same dinoz twice.
 * @returns `true` if the dinoz was claimed, `false` if it is no longer frozen
 */
export async function claimDinozForUnfreeze(dinozId: number, playerId: string, until: Date): Promise<boolean> {
	return withSpan(claimDinozForUnfreeze.name, async () => {
		const updated = await prisma.dinoz.updateMany({
			where: { id: dinozId, playerId, unavailableReason: UnavailableReason.frozen },
			data: { unavailableReason: UnavailableReason.unfreezing, unavailableUntil: until }
		});
		return updated.count > 0;
	});
}

/** Make an unfreezing dinoz available again, nothing happens if it is no longer unfreezing. */
export async function finishDinozUnfreeze(dinozId: number) {
	return withSpan(finishDinozUnfreeze.name, async () => {
		await prisma.dinoz.updateMany({
			where: { id: dinozId, unavailableReason: UnavailableReason.unfreezing },
			data: { unavailableReason: null, unavailableUntil: null }
		});
	});
}

export async function checkFrozenDinoz(dinozId: number) {
	return withSpan(checkFrozenDinoz.name, async () => {
		return await prisma.dinoz.findUnique({
			where: {
				id: dinozId
			},
			select: {
				id: true,
				unavailableReason: true,
				followers: true,
				leaderId: true,
				player: true,
				placeId: true
			}
		});
	});
}

export async function checkRestDinoz(dinozId: number) {
	return withSpan(checkRestDinoz.name, async () => {
		return await prisma.dinoz.findUnique({
			where: {
				id: dinozId
			},
			select: {
				id: true,
				life: true,
				unavailableReason: true
			}
		});
	});
}

/**
 * Starts or stops the rest of a dinoz by a conditional write: only an available living dinoz starts resting,
 * only a resting one stops. A change of state in between (death, dungeon, sale…) makes it match nothing.
 * @returns `true` if the state changed
 */
export async function setRestingState(dinozId: number, playerId: string, start: boolean): Promise<boolean> {
	return withSpan(setRestingState.name, async () => {
		const { count } = start
			? await prisma.dinoz.updateMany({
					where: { id: dinozId, playerId, unavailableReason: null, life: { gt: 0 } },
					data: { unavailableReason: UnavailableReason.resting }
				})
			: await prisma.dinoz.updateMany({
					where: { id: dinozId, playerId, unavailableReason: UnavailableReason.resting },
					data: { unavailableReason: null }
				});
		return count === 1;
	});
}

export async function getAllResting() {
	return withSpan(getAllResting.name, async () => {
		const list = await prisma.dinoz.findMany({
			where: {
				unavailableReason: UnavailableReason.resting
			},
			select: {
				id: true,
				life: true,
				maxLife: true,
				skills: true
			}
		});
		// TODO that does *NOT* take into account skills that increase maximum rest
		return list.filter(d => d.life < Math.round(d.maxLife / 2));
	});
}

export async function getAllUnavailableUntil() {
	return withSpan(getAllUnavailableUntil.name, async () => {
		const list = await prisma.dinoz.findMany({
			where: {
				NOT: {
					unavailableUntil: null
				}
			},
			select: {
				id: true,
				unavailableUntil: true,
				unavailableReason: true
			}
		});
		return list;
	});
}

/** The dinoz of `playerId` only: another player's dinoz is not found. */
export async function getDinozToReincarnate(dinozId: number, playerId: string) {
	return withSpan(getDinozToReincarnate.name, async () => {
		return await prisma.dinoz.findFirst({
			where: {
				id: dinozId,
				playerId
			},
			select: {
				skills: {
					select: { skillId: true }
				},
				status: {
					select: { statusId: true }
				},
				items: {
					select: { itemId: true }
				},
				display: true,
				id: true,
				seed: true,
				unavailableReason: true,
				raceId: true,
				life: true,
				level: true,
				experience: true,
				nbrUpAir: true,
				nbrUpFire: true,
				nbrUpLightning: true,
				nbrUpWater: true,
				nbrUpWood: true
			}
		});
	});
}

export async function getDinozUnavailableReason(dinozId: number) {
	return withSpan(getDinozUnavailableReason.name, async () => {
		return await prisma.dinoz.findUnique({
			where: {
				id: dinozId
			},
			select: {
				unavailableReason: true
			}
		});
	});
}
