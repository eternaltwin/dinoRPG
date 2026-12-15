import { getDinozForDojoFight, selectDinozForDojoFight } from '../dao/dinozDao.js';
import { Rewarder } from '@drpg/core/models/reward/Rewarder';
import { calculateFightBetweenPlayers } from '../business/fightService.js';
import { PlaceEnum } from '@drpg/core/models/enums/PlaceEnum';
import { getNewLevelLimits } from '../business/tournamentService.js';
import { PismaClientLocal } from '../prisma.js';
import { getRandomInteger, shuffle } from './tools.js';
import {
	MetaData,
	RawTournamentMatch,
	TournamentPhase,
	TournamentPool,
	TournamentPools,
	TournamentSchedule,
	TournamentState
} from '@drpg/core/models/dojo/tournament';
import { Reward } from '@drpg/core/models/reward/RewardList';
import { Item, itemList } from '@drpg/core/models/item/ItemList';
import { GLOBAL, LOGGER } from '../context.js';
import { queueActivityNews } from './server/activityQueue.js';
import { scheduledJobs } from 'node-schedule';
import { scheduleJob } from './server/safeSchedule.js';
import dayjs from 'dayjs';
import { translateTarget } from './server/translate.js';
import 'dayjs/locale/de.js';
import 'dayjs/locale/fr.js';
import 'dayjs/locale/es.js';
import 'dayjs/locale/en.js';
import { tournamentQualifRewards } from '@drpg/core/models/dojo/tournamentQualifRewards';
import { rewarder, RewarderPromise, describeRewards } from './rewarder.js';
import { ClanEventType, Prisma, Tournament } from '@drpg/prisma';
import { RewardEnum } from '@drpg/core/models/enums/Parser';
import {
	ArchetypeCandidate,
	ArchetypeContext,
	MetaArchetypeKey,
	nextMeta,
	resolveRaceMinimum,
	resolveTeamSize,
	rollCandidates
} from '@drpg/core/models/dojo/tournamentArchetypes';
import { DOJO_QUALIFICATION_DAYS } from '@drpg/core/utils/dojoConstants';
import { getFeaturedRaceOfDay } from '@drpg/core/utils/dojoQualif';
import { Skill } from '@drpg/core/models/dinoz/SkillList';
import { romanize } from 'romans';
import { Lang, NewsType } from '@drpg/prisma';
import { FightRules } from '@drpg/core/models/fight/FightConfiguration';
import { ItemType } from '@drpg/core/models/enums/ItemType';
import { invalidateTournamentCache } from './tournament.cache.js';
import { FightOutcome } from '@drpg/core/models/fight/FightResult';
import { UnavailableReason } from '@drpg/prisma';
import { nextMonday } from './date.js';
import { createNewsPoll, createTranslatedNews } from '../business/newsService.js';
import { getArchetypeContext, getAvailableRaces, getPreviousTournamentId } from '../dao/tournamentDao.js';
import weightedRandom from './fight/weightedRandom.js';
import {
	archetypeName,
	describeCandidate,
	describeRules,
	getAllRaces,
	subArchetypeDescription,
	subArchetypeName,
	subDescriptionTextParams
} from './tournamentArchetypeText.js';

/** Last resort when the catalogue gives no candidate: every race, no rule. */
const DEFAULT_ARCHETYPE: ArchetypeCandidate = { meta: 'ffa', key: 'ffa_open', teamRace: getAllRaces(), rules: {} };

const EMPTY_ARCHETYPE_CONTEXT: ArchetypeContext = {
	lastQualifiedRaces: {},
	recentRegisteredRaces: {},
	lastFeaturedRaces: [],
	lastChampionRaces: [],
	lastFinalistSkills: {},
	racePopulation: {}
};

function parseCandidates(value: Prisma.JsonValue | null | undefined): ArchetypeCandidate[] {
	return Array.isArray(value) ? (value as unknown as ArchetypeCandidate[]) : [];
}

/** Result of the draw of the archetype of a new tournament. */
type ArchetypeDraw = {
	chosen: ArchetypeCandidate;
	/** Candidates of the vote and their number of votes, null when there was no vote */
	vote: { candidate: ArchetypeCandidate; votes: number }[] | null;
};

class TournamentManager {
	private readonly QUALIFIED_TEAMS = 64;
	private readonly NUMBER_OF_POOLS = 4;
	private readonly TEAMS_PER_POOL = this.QUALIFIED_TEAMS / this.NUMBER_OF_POOLS;
	private readonly MATCHES_PER_POOL = this.TEAMS_PER_POOL / 2;
	private readonly NEXT_TOURNAMENT_DELAY_MS = 1000;
	private readonly NUM_ROUNDS = 8;

	constructor(
		private tournamentId: string,
		private startDate: Date // Date du lundi de qualification
	) {}

	private getSchedule(): TournamentSchedule {
		const qualificationStart = dayjs(this.startDate).locale('fr').toDate();
		// Qualif end the sunday night
		const qualificationEnd = dayjs(this.startDate).locale('fr').endOf('week').endOf('day').toDate();

		const poolsStart = dayjs(this.startDate).locale('fr').add(1, 'week').startOf('week').toDate();

		const finalsStart = dayjs(this.startDate).locale('fr').add(11, 'days').startOf('day').toDate();

		return {
			qualificationStart,
			qualificationEnd,
			poolsStart,
			finalsStart
		};
	}

	private getMatchTimes(): { time: Date; description: string; round: number }[] {
		const schedule = this.getSchedule();
		const times: { time: Date; description: string; round: number }[] = [];

		// Mardi (Poules Round 1 & 2)
		const tuesday = dayjs(schedule.poolsStart).add(1, 'days');
		times.push(
			{
				time: tuesday.set('hour', 12).set('minute', 0).set('second', 0).toDate(),
				description: 'Pools - Huitièmes de finales',
				round: 0
			},
			{
				time: tuesday.set('hour', 21).set('minute', 0).set('second', 0).toDate(),
				description: 'Pools - Quarts de finales',
				round: 1
			}
		);

		// Mercredi (Demis et Finales)
		const wednesday = dayjs(schedule.poolsStart).add(2, 'days');
		times.push(
			{
				time: wednesday.set('hour', 12).set('minute', 0).set('second', 0).toDate(),
				description: 'Pools - Demis-finales',
				round: 2
			},
			{
				time: wednesday.set('hour', 21).set('minute', 0).set('second', 0).toDate(),
				description: 'Pools - Finales',
				round: 3
			}
		);

		// Vendredi (Début des finales)
		const friday = dayjs(schedule.finalsStart);
		times.push(
			{
				time: friday.set('hour', 12).set('minute', 0).set('second', 0).toDate(),
				description: 'Finales - Premiers matchs',
				round: 4
			},
			{
				time: friday.set('hour', 21).set('minute', 0).set('second', 0).toDate(),
				description: 'Finales - Winners/Losers',
				round: 5
			}
		);

		// Samedi (Finales)
		const saturday = dayjs(schedule.finalsStart).add(1, 'days');
		times.push(
			{
				time: saturday.set('hour', 12).set('minute', 0).set('second', 0).toDate(),
				description: 'Finales - Repêchage',
				round: 6
			},
			{
				time: saturday.set('hour', 21).set('minute', 0).set('second', 0).toDate(),
				description: 'Grande Finale',
				round: 7
			}
		);

		const nextMonday = dayjs(schedule.qualificationStart).add(2, 'week');
		times.push({
			time: nextMonday.startOf('day').toDate(),
			description: 'New tournament',
			round: 8
		});

		return times;
	}

	private async getDinozIdsFromTeam(team: string, prisma: PismaClientLocal): Promise<number[]> {
		const tournamentTeam = await prisma.tournamentTeam.findUniqueOrThrow({
			where: { id: team },
			include: { dinoz: true }
		});

		return tournamentTeam.dinoz.map(d => d.id);
	}

	/**
	 * Returns the indices of the seeding algorithm where even indices are matched against odd indices.
	 *
	 * @param numberOfTeams - The number of teams of the tournament. It is assumed that it is a power of 2.
	 */
	private async seedTournament(numberOfTeams: number): Promise<number[]> {
		let seeds = [0, 1];
		while (seeds.length < numberOfTeams) {
			const newSeeds: number[] = [];
			seeds.forEach(s => {
				newSeeds.push(s, 2 * seeds.length - 1 - s);
			});
			seeds = newSeeds;
		}
		return seeds;
	}

	/**
	 * Creates the pools and the teams to be matched in each pool, using a seeding algorithm to arrange the matches,
	 * matching the first team with the last team, the second with the second to last, etc.
	 *
	 * If the number of teams is not equal to `QUALIFIED_TEAMS`, byes are given to the first teams. Byes will be
	 * distributed in a way that the "distance" between byes is maximized.
	 *
	 * @param teams - The qualified teams.
	 */
	private async createPools(teams: string[]): Promise<RawTournamentMatch[]> {
		if (teams.length < this.QUALIFIED_TEAMS) {
			teams.push(...Array(this.QUALIFIED_TEAMS - teams.length).fill(null));
		}
		const teamsToMatch = [];
		const indices = await this.seedTournament(this.QUALIFIED_TEAMS);
		for (let i = 0; 2 * i < teams.length; i++) {
			// Even indices are matched against odd indices
			const team1 = teams[indices[2 * i]];
			const team2 = teams[indices[2 * i + 1]];

			const poolNumber = Math.floor(i / this.MATCHES_PER_POOL);
			teamsToMatch.push({ team: team1, poolNumber: poolNumber, matchNumber: i % this.MATCHES_PER_POOL });
			teamsToMatch.push({ team: team2, poolNumber: poolNumber, matchNumber: i % this.MATCHES_PER_POOL });
		}
		return teamsToMatch;
	}

	private async generateAndSaveFight(
		tournamentRules: Pick<Tournament, 'poison'>,
		team1Id: string | null,
		team2Id: string | null,
		phase: TournamentPhase,
		round: number,
		scheduledFor: Date,
		prisma: PismaClientLocal,
		poolNumber: number,
		matchNumber: number
	): Promise<void> {
		let team1Dinoz: selectDinozForDojoFight;
		if (!team1Id) {
			team1Dinoz = [];
		} else {
			team1Dinoz = await getDinozForDojoFight(await this.getDinozIdsFromTeam(team1Id, prisma));
		}
		let team2Dinoz: selectDinozForDojoFight;
		if (!team2Id) {
			team2Dinoz = [];
		} else {
			team2Dinoz = await getDinozForDojoFight(await this.getDinozIdsFromTeam(team2Id, prisma));
		}

		team1Dinoz.map(d => {
			// Keep only magic items
			d.items = d.items.filter(i =>
				Object.values(itemList).find(item => item.itemId === i.itemId && item.itemType === ItemType.MAGICAL)
			);
			// Set life to max
			d.life = d.maxLife;
			// Remove Trou noir, Sylphides and Hypnose
			d.skills = d.skills.filter(
				s => s.skillId !== Skill.TROU_NOIR && s.skillId !== Skill.HYPNOSE && s.skillId !== Skill.SYLPHIDES
			);
		});
		team2Dinoz.map(d => {
			// Keep only magic items
			d.items = d.items.filter(i =>
				Object.values(itemList).find(item => item.itemId === i.itemId && item.itemType === ItemType.MAGICAL)
			);
			// Set life to max
			d.life = d.maxLife;
			// Remove Trou noir, Sylphides and Hypnose
			d.skills = d.skills.filter(
				s => s.skillId !== Skill.TROU_NOIR && s.skillId !== Skill.HYPNOSE && s.skillId !== Skill.SYLPHIDES
			);
		});

		const rules: FightRules = {
			canUseCapture: false,
			castleFight: false,
			enableStats: false,
			poisonEnabled: tournamentRules.poison,
			canUseEquipment: true,
			canUsePermanentEquipmentOnly: true
		};

		let fight = calculateFightBetweenPlayers(rules, team1Dinoz, false, team2Dinoz, false, PlaceEnum.DOJO);

		// Determine winning side (true for left, false for right)
		let winner = false;

		// The winner and loser will be calculated based on the remaining hp (%) in case of timeout.
		// See `fightChallenge` for explanation of the comparison.
		const left = fight.stats.attack.endingHp * fight.stats.defense.startingHp;
		const right = fight.stats.defense.endingHp * fight.stats.attack.startingHp;
		if (fight.outcome === FightOutcome.AttackerWin || (fight.outcome === FightOutcome.Timeout && left > right)) {
			winner = true;
		}

		// Replay the fight if a tie happened (up to 5 times)
		let retry_counter = 0;
		while (fight.outcome === FightOutcome.Tie && retry_counter < 5) {
			fight = calculateFightBetweenPlayers(rules, team1Dinoz, false, team2Dinoz, false, PlaceEnum.DOJO);

			const left = fight.stats.attack.endingHp * fight.stats.defense.startingHp;
			const right = fight.stats.defense.endingHp * fight.stats.attack.startingHp;
			if (fight.outcome === FightOutcome.AttackerWin || (fight.outcome === FightOutcome.Timeout && left > right)) {
				winner = true;
			}

			retry_counter++;
		}

		if (retry_counter >= 5) {
			LOGGER.error('Maximum number of retries after ties reached in Tournament Manager', {
				fightData: fight
			});
		}

		const metadata: MetaData = {
			phase: phase,
			round: round,
			poolNumber: poolNumber,
			matchNumber: matchNumber,
			scheduledFor: scheduledFor.toISOString(),
			team1Id: team1Id,
			team2Id: team2Id
		};

		await prisma.fightArchive.create({
			data: {
				fighters: JSON.stringify(
					fight.fighters.map(f => {
						return {
							id: f.id,
							type: f.type,
							name: f.name,
							display: f.display,
							attacker: f.attacker,
							maxHp: f.maxHp,
							startingHp: f.startingHp,
							energy: f.energy,
							maxEnergy: f.maxEnergy,
							energyRecovery: f.energyRecovery,
							dark: f.dark,
							size: f.size,
							entrance: f.entrance
						};
					})
				),
				steps: JSON.stringify(fight.steps),
				seed: fight.seed,
				result: fight.outcome === FightOutcome.AttackerWin,
				tournamentStep: round,
				tournamentId: this.tournamentId,
				metadata: JSON.stringify(metadata),
				tournamentTeamLeftId: team1Id,
				tournamentTeamRightId: team2Id,
				leftPlayerId: team1Dinoz.length > 0 ? team1Dinoz[0].playerId : null,
				rightPlayerId: team2Dinoz.length > 0 ? team2Dinoz[0].playerId : null
			}
		});
	}

	async getWinnersFromPreviousRound(round: number, prisma: PismaClientLocal): Promise<RawTournamentMatch[]> {
		const previousMatches = await prisma.fightArchive.findMany({
			where: {
				tournamentId: this.tournamentId,
				tournamentStep: round - 1
			},
			select: {
				tournamentTeamRightId: true,
				tournamentTeamLeftId: true,
				result: true,
				metadata: true
			}
		});

		const winners = [];

		for (const match of previousMatches) {
			if (match.metadata) {
				const meta = JSON.parse(match.metadata) as MetaData;
				winners.push({
					team: match.result ? match.tournamentTeamLeftId : match.tournamentTeamRightId,
					poolNumber: meta.poolNumber,
					matchNumber: meta.matchNumber
				});
			}
		}

		return winners;
	}

	private async getLosersFromPreviousRound(round: number, prisma: PismaClientLocal): Promise<RawTournamentMatch[]> {
		const previousMatches = await prisma.fightArchive.findMany({
			where: {
				tournamentId: this.tournamentId,
				tournamentStep: round - 1
			},
			select: {
				tournamentTeamRightId: true,
				tournamentTeamLeftId: true,
				result: true,
				metadata: true
			}
		});

		const losers = [];

		for (const match of previousMatches) {
			if (match.metadata) {
				const meta = JSON.parse(match.metadata) as MetaData;
				losers.push({
					team: match.result ? match.tournamentTeamRightId : match.tournamentTeamLeftId,
					poolNumber: meta.poolNumber,
					matchNumber: meta.matchNumber
				});
			}
		}

		return losers;
	}

	/** On Eternaltwin: their friends see it. */
	private announceWinner(playerId: string) {
		queueActivityNews({
			key: `tournament-${this.tournamentId}-winner`,
			user_id: playerId,
			text: {
				'de-DE': 'hat das Turnier des Dojos gewonnen',
				'en-US': 'won the Dojo tournament',
				'es-SP': 'ha ganado el torneo del Dojo',
				'fr-FR': 'a remporté le tournoi du Dojo'
			},
			// Group 5 is the page of the final
			url: new URL(`/dojo/tournament/${this.tournamentId}/5`, GLOBAL.config.selfUrl).toString()
		});
	}

	private async rewardTournament(prisma: PismaClientLocal) {
		invalidateTournamentCache();
		const tournament = await prisma.tournament.findUniqueOrThrow({
			where: {
				id: this.tournamentId
			},
			select: {
				fights: {
					select: {
						tournamentTeamLeft: {
							select: {
								dojoId: true
							}
						},
						tournamentTeamRight: {
							select: {
								dojoId: true
							}
						},
						metadata: true,
						id: true,
						result: true
					},
					orderBy: {
						tournamentStep: 'asc'
					}
				},
				cashPrice: true
			}
		});
		const allTournamentFights = tournament.fights;
		const lastRound = new Map<string, number>();
		allTournamentFights.forEach(match => {
			// Some players may lose more than once in the tournament. However, the following logic works
			// because the fights are ordered by tournamentStep (round).
			const metadata = JSON.parse(match.metadata as string) as MetaData;
			// Byes in the left or right of the fight would be treated as null
			const leftDojoId = match.tournamentTeamLeft?.dojoId ?? null;
			const rightDojoId = match.tournamentTeamRight?.dojoId ?? null;
			if (match.result) {
				if (rightDojoId) lastRound.set(rightDojoId, metadata.round);
			} else {
				if (leftDojoId) lastRound.set(leftDojoId, metadata.round);
			}

			// Special case: the winner of the tournament
			if (metadata.round === this.NUM_ROUNDS - 1) {
				if (match.result) {
					if (leftDojoId) lastRound.set(leftDojoId, metadata.round + 1);
				} else {
					if (rightDojoId) lastRound.set(rightDojoId, metadata.round + 1);
				}
			}
			if (metadata.round >= this.NUM_ROUNDS) {
				throw new Error(
					`Fight ${match.id} has round ${metadata.round} greater than or equal to the maximum number of rounds`
				);
			}
		});

		/**
		 * Cash price distribution:
		 * 1st: 12% (total 12%)
		 * 2nd: 10% (total 22%)
		 * 3rd: 8% (total 30%)
		 * 4th: 6% (total 36%)
		 * 5-8th: 4% (total 52%)
		 * 9-16th: 2% (total 68%)
		 * 17-32th: 1% (total 84%)
		 * 33-64th: 0.5% (total 100%)
		 * */

		let numRewardedPlayers = 0;
		const promises = [];
		for (const [dojoId, round] of lastRound) {
			const dojo = await prisma.dojo.findUnique({
				where: {
					id: dojoId
				},
				select: {
					player: {
						select: {
							id: true
						}
					}
				}
			});
			if (dojo) {
				let rewards = [] as Rewarder[];
				if (round === 8) {
					// Winner
					this.announceWinner(dojo.player.id);
					rewards = [
						{
							rewardType: RewardEnum.EPIC,
							value: Reward.TID1 // Zen medal
						},
						{
							rewardType: RewardEnum.GOLD,
							value: Math.floor(tournament.cashPrice * 0.12)
						},
						{
							rewardType: RewardEnum.ITEM,
							value: Item.TOUFUFU_BABY_RARE,
							quantity: 1
						},
						{
							rewardType: RewardEnum.ITEM,
							value: Item.BOX_LEGENDARY,
							quantity: 1
						}
					];
				} else if (round >= 4) {
					// Finalists
					let cashPriceReward;
					if (round === 7) {
						// Second place
						cashPriceReward = Math.floor(tournament.cashPrice * 0.1);
					} else if (round === 6) {
						// Third place
						cashPriceReward = Math.floor(tournament.cashPrice * 0.08);
					} else {
						// Fourth place
						cashPriceReward = Math.floor(tournament.cashPrice * 0.06);
					}
					rewards = [
						{
							rewardType: RewardEnum.GOLD,
							value: cashPriceReward
						},
						{
							rewardType: RewardEnum.ITEM,
							value: Item.TOUFUFU_BABY,
							quantity: 1
						},
						{
							rewardType: RewardEnum.ITEM,
							value: Item.BOX_EPIC,
							quantity: 1
						}
					];
				} else if (round === 3) {
					// Final of group
					rewards = [
						{
							rewardType: RewardEnum.GOLD,
							value: Math.floor(tournament.cashPrice * 0.04)
						},
						{
							rewardType: RewardEnum.ITEM,
							value: Item.BOX_RARE,
							quantity: 1
						}
					];
				} else if (round === 2) {
					// Semifinals of group
					rewards = [
						{
							rewardType: RewardEnum.GOLD,
							value: Math.floor(tournament.cashPrice * 0.02)
						},
						{
							rewardType: RewardEnum.ITEM,
							value: Item.BOX_RARE,
							quantity: 1
						}
					];
				} else if (round === 1) {
					// Quarterfinals of group
					rewards = [
						{
							rewardType: RewardEnum.GOLD,
							value: Math.floor(tournament.cashPrice * 0.01)
						}
					];
				} else if (round === 0) {
					rewards = [
						{
							rewardType: RewardEnum.GOLD,
							value: Math.floor(tournament.cashPrice * 0.005)
						}
					];
				} else {
					LOGGER.error(
						`Tournament ${this.tournamentId} (round ${round}): Player ${dojo.player.id} has not been rewarded`
					);
				}
				if (rewards.length > 0) {
					numRewardedPlayers += 1;
					promises.push(rewarder(rewards, [], dojo.player.id));
				}
			}
		}

		Promise.all(promises);

		const nextTournament = this.getMatchTimes().find(t => t.round === 8);
		if (!nextTournament) {
			LOGGER.error('Cannot find next time for a tournament');
			throw new Error('Cannot find next time for a tournament');
		}
		LOGGER.log(`Rewarded ${numRewardedPlayers} players. initializeTournament is planned for ${nextTournament.time}`);
		await prisma.tournament.update({
			where: {
				id: this.tournamentId
			},
			data: {
				nextRound: nextTournament.time
			}
		});
		scheduleJob('Next tournament', nextTournament.time, () => this.initializeTournamentIfNoActiveClanWar(prisma));
	}

	/**
	 * Opens the vote for the format of the next tournament, at the end of the qualification: rolls the candidates of the
	 * next meta archetype, stores them, publishes a news detailing them and attaches a poll to it, closing when the next
	 * tournament is planned.
	 *
	 * Idempotent (does nothing when the candidates are already stored) and never throws: a failure must not break the
	 * round, the next tournament then falls back to a random sub.
	 *
	 * @param prisma - The prisma client.
	 * @param qualifiedTeamIds - The teams qualified for the current tournament (used by the echo subs).
	 */
	async openNextFormatVote(prisma: PismaClientLocal, qualifiedTeamIds?: string[]): Promise<void> {
		try {
			const current = await prisma.tournament.findUniqueOrThrow({
				where: { id: this.tournamentId },
				select: { metaArchetype: true, nextCandidates: true, nextPollId: true }
			});
			if (current.nextCandidates) {
				LOGGER.log(`Vote for the tournament after ${this.tournamentId} is already open.`);
				return;
			}

			const context = await getArchetypeContext(prisma, {
				referenceTournamentId: this.tournamentId,
				finishedTournamentId: await getPreviousTournamentId(prisma, this.tournamentId),
				qualifiedTeamIds
			});
			const meta = nextMeta(current.metaArchetype);
			const candidates = rollCandidates(meta.key, context);
			if (candidates.length === 0) {
				LOGGER.error(`No candidate for the meta archetype ${meta.key}, no vote for the next tournament.`);
				return;
			}

			const nextTournament = this.getMatchTimes().find(t => t.round === this.NUM_ROUNDS);
			if (!nextTournament) {
				throw new Error('Cannot find next time for a tournament');
			}
			const endDate = nextTournament.time;
			const number = (await prisma.tournament.count()) + 1;

			const titleParams = {} as Record<Lang, Record<string, unknown>>;
			const bodyParams = {} as Record<Lang, Record<string, unknown>>;
			for (const lang of Object.values(Lang)) {
				titleParams[lang] = { number: romanize(number) };
				bodyParams[lang] = {
					number: romanize(number),
					candidates: candidates.map(c => describeCandidate(c, lang)).join('\n\n'),
					endDate: dayjs(endDate).locale(lang).format('ddd DD MMMM HH:mm'),
					interpolation: { escapeValue: false }
				};
			}
			// Saved first: if the news or the poll fails, the next tournament is still drawn among these candidates
			await prisma.tournament.update({
				where: { id: this.tournamentId },
				data: { nextCandidates: candidates as unknown as Prisma.InputJsonValue }
			});
			const news = await createTranslatedNews(
				`tid_vote_${this.tournamentId}`,
				NewsType.tid_vote,
				'tournament.vote.newsTitle',
				titleParams,
				'tournament.vote.newsCorpus',
				bodyParams,
				true
			);

			const poll = await createNewsPoll(
				news.id,
				candidates.map((candidate, index) => ({
					optionText: candidate.key,
					labels: Object.fromEntries(
						Object.values(Lang).map(lang => [lang, subArchetypeName(candidate.key, lang)])
					) as Record<Lang, string>,
					orderIndex: index
				})),
				endDate
			);

			await prisma.tournament.update({
				where: { id: this.tournamentId },
				data: { nextPollId: poll.id }
			});
			LOGGER.log(`Vote for the next tournament opened (poll ${poll.id}, ${candidates.length} candidates).`);
		} catch (error) {
			LOGGER.error('Error while opening the vote for the next tournament format', error);
		}
	}

	/** Number of votes for each candidate (indexed like the candidates, through the option orderIndex). */
	private static async countVotes(prisma: PismaClientLocal, pollId: number, candidates: number): Promise<number[]> {
		const [options, grouped] = await Promise.all([
			prisma.pollOption.findMany({ where: { pollId }, select: { id: true, orderIndex: true } }),
			prisma.pollVote.groupBy({ by: ['pollOptionId'], where: { pollId }, _count: { _all: true } })
		]);
		const votes = Array<number>(candidates).fill(0);
		for (const group of grouped) {
			const option = options.find(o => o.id === group.pollOptionId);
			if (option && option.orderIndex >= 0 && option.orderIndex < candidates) {
				votes[option.orderIndex] += group._count._all;
			}
		}
		return votes;
	}

	/**
	 * Draws the sub archetype of a new tournament: among the candidates voted during the previous tournament, weighted
	 * by votes + 1. Without vote (first tournament, failure), a sub of the next meta archetype is picked uniformly.
	 */
	private static async drawArchetype(
		prisma: PismaClientLocal,
		latest: {
			id: string;
			metaArchetype: MetaArchetypeKey;
			nextCandidates: Prisma.JsonValue | null;
			nextPollId: number | null;
		} | null
	): Promise<ArchetypeDraw> {
		const candidates = parseCandidates(latest?.nextCandidates);
		if (latest?.nextPollId && candidates.length > 0) {
			try {
				const votes = await TournamentManager.countVotes(prisma, latest.nextPollId, candidates.length);
				const vote = candidates.map((candidate, index) => ({ candidate, votes: votes[index] }));
				const picked = weightedRandom(vote.map(v => ({ ...v, odds: v.votes + 1 })));
				return { chosen: picked.candidate, vote };
			} catch (error) {
				LOGGER.error('Error while counting the votes for the tournament format, falling back to a random sub', error);
			}
		}
		// Candidates without a poll (the vote could not be opened): drawn uniformly among them
		if (candidates.length > 0) {
			return { chosen: candidates[getRandomInteger(0, candidates.length - 1)], vote: null };
		}

		try {
			const context = latest
				? await getArchetypeContext(prisma, { referenceTournamentId: latest.id, finishedTournamentId: latest.id })
				: EMPTY_ARCHETYPE_CONTEXT;
			const rolled = rollCandidates(nextMeta(latest?.metaArchetype ?? null).key, context);
			if (rolled.length > 0) {
				return { chosen: rolled[getRandomInteger(0, rolled.length - 1)], vote: null };
			}
			LOGGER.error('No candidate for the next tournament, falling back to the default archetype');
		} catch (error) {
			LOGGER.error('Error while rolling the tournament format, falling back to the default archetype', error);
		}
		return { chosen: DEFAULT_ARCHETYPE, vote: null };
	}

	/**
	 * @summary Races of the day of the qualification, without repetition, among the races owned by enough players.
	 * Every race when none is (new game) or when the query fails. Days left without a race have no race of the day.
	 */
	static async drawFeaturedRaces(prisma: PismaClientLocal): Promise<number[]> {
		let races: number[] = [];
		try {
			races = await getAvailableRaces(prisma);
		} catch (error) {
			LOGGER.error('Error while computing the available races, every race can be the race of the day', error);
		}
		return shuffle(races.length > 0 ? races : getAllRaces()).slice(0, DOJO_QUALIFICATION_DAYS);
	}

	static async createTournament(prisma: PismaClientLocal): Promise<TournamentManager> {
		const today = dayjs().locale('fr');
		const newTournamentStartDate = today.startOf('week').toDate();

		// The sub archetype is drawn now, at the effective creation (after a possible clan war postponement). The poll
		// itself closes at the planned creation time: votes are not accepted during a postponement.
		const latest = await prisma.tournament.findFirst({
			orderBy: { date: 'desc' },
			select: { id: true, metaArchetype: true, nextCandidates: true, nextPollId: true }
		});
		const { chosen, vote } = await TournamentManager.drawArchetype(prisma, latest);

		// Common parameters, drawn whatever the sub
		const teamRace = chosen.teamRace;
		const teamSize = resolveTeamSize(chosen);
		const raceMinimum = resolveRaceMinimum(chosen, teamSize);
		const levelLimit = await getNewLevelLimits(teamRace);
		const poison = getRandomInteger(0, 1) === 0;
		const featuredRaces = await TournamentManager.drawFeaturedRaces(prisma);

		const endQualif = today.endOf('week').endOf('day').toDate();
		const newTournament = await prisma.tournament.create({
			data: {
				date: newTournamentStartDate,
				metaArchetype: chosen.meta,
				formatName: chosen.key,
				rules: chosen.rules as Prisma.InputJsonValue,
				teamSize: teamSize,
				raceMinimum: raceMinimum,
				poison: poison,
				teamRace: teamRace.toString(),
				levelLimit: levelLimit,
				featuredRaces: featuredRaces,
				nextRound: endQualif
			},
			select: {
				id: true
			}
		});
		const total = await prisma.tournament.count();

		const newsParams = {} as Record<Lang, Record<string, unknown>>;
		const sortedQualifRewards = [...tournamentQualifRewards].sort((a, b) => a.floor - b.floor);
		for (const lang of Object.values(Lang)) {
			const qualificationRewards = sortedQualifRewards.reduce((acc, milestoneRewards) => {
				const translatedRewards = translateTarget(`dojo.qualificationMilestone`, lang, {
					points: milestoneRewards.floor,
					rewards: describeRewards(milestoneRewards.rewards, lang),
					interpolation: { escapeValue: false }
				});
				return `${acc}- ${translatedRewards}\n`;
			}, '');

			const subRules = describeRules(chosen.rules, lang)
				.map(rule => `\n- ${rule}`)
				.join('');
			const voteResult = vote
				? translateTarget('tournament.vote.result', lang, {
						results: vote
							.map(v =>
								translateTarget('tournament.vote.resultLine', lang, {
									name: subArchetypeName(v.candidate.key, lang),
									votes: v.votes,
									interpolation: { escapeValue: false }
								})
							)
							.map(line => `- ${line}`)
							.join('\n'),
						interpolation: { escapeValue: false }
					}) + '\n'
				: '';

			newsParams[lang] = {
				type: archetypeName(chosen.meta, chosen.key, lang),
				description: subArchetypeDescription(chosen.key, lang, subDescriptionTextParams(chosen, lang)),
				subRules: subRules,
				voteResult: voteResult,
				endQualif: dayjs(endQualif).locale(lang).format('ddd DD MMMM HH:mm'),
				rule1: translateTarget('dojo.teamSize', lang, {
					nb: teamSize,
					races: raceMinimum,
					context: raceMinimum === 1 ? 'singleRace' : undefined
				}),
				rule2: translateTarget('dojo.raceLimit', lang, {
					races: teamRace.map(r => ' ' + translateTarget(`race.${r}`, lang))
				}),
				rule3: translateTarget(poison ? 'dojo.poison' : 'dojo.nopoison', lang),
				rule4: translateTarget('dojo.levelLimit', lang, { level: levelLimit }),
				number: romanize(total),
				qualificationRewards: qualificationRewards,
				interpolation: { escapeValue: false }
			};
		}

		await createTranslatedNews(
			newTournament.id,
			NewsType.tid_start,
			'dojo.newsTitle',
			{} as Record<Lang, Record<string, unknown>>,
			'dojo.newsCorpus',
			newsParams,
			true
		);
		const tournamentManager = new TournamentManager(newTournament.id, newTournamentStartDate);
		scheduleJob(`tournament_${newTournament.id}`, endQualif, () => tournamentManager.generateNextRound(prisma));
		LOGGER.log(`initializeTournament is over. GenerateNextRound for 1st round is planned for ${endQualif}.`);

		return tournamentManager;
	}

	async initializeTournament(prisma: PismaClientLocal): Promise<TournamentManager> {
		LOGGER.log(`initializeTournament in progress, cleaning dojoOpponents, dojoTeam and dojoChallengeHistory.`);
		invalidateTournamentCache();
		// Reset all dojo
		await prisma.dojoOpponents.deleteMany();
		await prisma.dojoTeam.deleteMany();
		await prisma.dojoChallengeHistory.deleteMany();
		// The opponent pool keeps the teams of the ending tournament (the previous one for the new tournament)
		await prisma.dojoQualifPool.deleteMany({ where: { tournamentId: { not: this.tournamentId } } });
		await prisma.dojo.updateMany({
			data: {
				reputation: 0,
				tournamentTeamId: null,
				dailyReset: 0,
				// Teams were just deleted: everyone can select one for the new tournament
				teamUpdate: null
			}
		});
		await prisma.ranking.updateMany({
			data: {
				dojo: 0
			}
		});

		const tournament = await TournamentManager.createTournament(prisma);
		this.tournamentId = tournament.tournamentId;
		this.startDate = tournament.startDate;

		return tournament;
	}

	private async getActiveClanWarEndDate(prisma: PismaClientLocal): Promise<Date | null> {
		const activeWar = await prisma.clanEvent.findFirst({
			where: {
				eventType: ClanEventType.war,
				endDate: {
					gt: new Date()
				}
			},
			orderBy: {
				endDate: 'asc'
			},
			select: {
				endDate: true
			}
		});

		return activeWar?.endDate ?? null;
	}

	private async rescheduleNextTournamentCreation(prisma: PismaClientLocal, postponedUntil: Date): Promise<void> {
		await prisma.tournament.update({
			where: {
				id: this.tournamentId
			},
			data: {
				nextRound: postponedUntil
			}
		});

		scheduleJob(`tournament_${this.tournamentId}`, postponedUntil, () =>
			this.initializeTournamentIfNoActiveClanWar(prisma)
		);
	}

	private async initializeTournamentIfNoActiveClanWar(prisma: PismaClientLocal): Promise<TournamentManager | null> {
		const warEndDate = await this.getActiveClanWarEndDate(prisma);

		if (warEndDate) {
			const postponedUntil = new Date(warEndDate.getTime() + this.NEXT_TOURNAMENT_DELAY_MS);
			await this.rescheduleNextTournamentCreation(prisma, postponedUntil);
			LOGGER.log(
				`Tournament ${this.tournamentId} next creation delayed to ${postponedUntil} because clan war is active until ${warEndDate}.`
			);
			return null;
		}

		return this.initializeTournament(prisma);
	}

	static async createFirstTournament(prisma: PismaClientLocal) {
		// Check if there is at least:
		// - 5000 dinoz active
		//
		const dinozCount = await prisma.dinoz.count({
			where: {
				OR: [
					{ unavailableReason: null },
					{ unavailableReason: { not: { in: [UnavailableReason.frozen, UnavailableReason.sacrificed] } } }
				]
			}
		});

		if (dinozCount > 5000) {
			TournamentManager.createTournament(prisma);
		} else {
			const tournamentDate = nextMonday();
			LOGGER.error(`Not enough dinoz (currently ${dinozCount}), next check ${tournamentDate}.`);
			scheduleJob('createFirstTournament', tournamentDate, () => TournamentManager.createFirstTournament(prisma));
		}
	}

	static async getCurrentTournament(prisma: PismaClientLocal): Promise<TournamentState | null> {
		const currentDate = new Date();

		// Recherche le tournoi le plus récent qui n'est pas terminé
		const tournament = await prisma.tournament.findFirst({
			where: {
				// La date du tournoi ne doit pas être plus vieille que 13 jours
				// (12 jours de tournoi + 1 jour de marge)
				date: {
					lte: currentDate,
					gte: dayjs().subtract(14, 'day').toDate()
				}
			},
			orderBy: {
				date: 'desc'
			}
		});

		if (!tournament) {
			return null;
		}

		// Crée une instance de TournamentManager pour utiliser ses méthodes
		const manager = new TournamentManager(tournament.id, tournament.date);
		const schedule = manager.getSchedule();

		// Récupère l'état actuel
		const state = await manager.getCurrentState(prisma);

		return {
			id: tournament.id,
			...state,
			schedule,
			cashPrice: tournament.cashPrice,
			levelLimit: tournament.levelLimit,
			featuredRace:
				state.phase === TournamentPhase.QUALIFICATION
					? getFeaturedRaceOfDay(tournament.featuredRaces, schedule.qualificationStart)
					: null,
			nextScheduledMatch: tournament.nextRound
		};
	}

	static async getCurrentTournamentState(prisma: PismaClientLocal): Promise<TournamentState | null> {
		return TournamentManager.getCurrentTournament(prisma);
	}

	static async postponeNextTournamentIfPending(prisma: PismaClientLocal, postponedUntil: Date): Promise<boolean> {
		const latestTournament = await prisma.tournament.findFirst({
			orderBy: {
				date: 'desc'
			},
			select: {
				id: true,
				date: true,
				nextRound: true
			}
		});

		if (!latestTournament || !latestTournament.nextRound) {
			return false;
		}

		const manager = new TournamentManager(latestTournament.id, latestTournament.date);
		const currentState = await manager.getCurrentState(prisma);

		if (currentState.round !== 8) {
			LOGGER.log(
				`Tournament ${latestTournament.id} is ongoing (round ${currentState.round}), next tournament postponing skipped.`
			);
			return false;
		}

		if (postponedUntil <= latestTournament.nextRound) {
			LOGGER.log(
				`Tournament ${latestTournament.id} next creation already planned for ${latestTournament.nextRound}, postponing skipped.`
			);
			return false;
		}

		const delayMs = postponedUntil.getTime() - latestTournament.nextRound.getTime();
		const postponedDate = new Date(latestTournament.date.getTime() + delayMs);

		await prisma.tournament.update({
			where: {
				id: latestTournament.id
			},
			data: {
				date: postponedDate,
				nextRound: postponedUntil
			}
		});

		const jobName = `tournament_${latestTournament.id}`;
		scheduledJobs[jobName]?.cancel();
		scheduleJob(jobName, postponedUntil, () => manager.initializeTournamentIfNoActiveClanWar(prisma));

		LOGGER.log(
			`Tournament ${latestTournament.id} next creation postponed from ${latestTournament.nextRound} to ${postponedUntil}.`
		);

		return true;
	}

	static async postponeNextTournamentCreation(prisma: PismaClientLocal, postponedUntil: Date): Promise<boolean> {
		return TournamentManager.postponeNextTournamentIfPending(prisma, postponedUntil);
	}

	static async getActiveTeams(prisma: PismaClientLocal) {
		const currentTournament = await TournamentManager.getCurrentTournament(prisma);
		let winners: { tournamentTeamId: string }[] = [];
		if (!currentTournament) {
			return null;
		}
		if (currentTournament.round !== 0) {
			const previousMatches = await prisma.fightArchive.findMany({
				where: {
					tournamentId: currentTournament.id,
					tournamentStep: currentTournament.round - 1
				},
				select: {
					tournamentTeamRightId: true,
					tournamentTeamLeftId: true,
					result: true
				}
			});

			for (const match of previousMatches) {
				if (match.tournamentTeamLeftId) {
					if (!match.tournamentTeamRightId) {
						winners.push({
							tournamentTeamId: match.tournamentTeamLeftId
						});
					} else {
						winners.push({
							tournamentTeamId: match.result ? match.tournamentTeamLeftId : match.tournamentTeamRightId
						});
					}
				}
			}
			return { winners, id: currentTournament.id };
		} else {
			const teamSize = await prisma.tournament.findUniqueOrThrow({
				where: {
					id: currentTournament.id
				},
				select: {
					teamSize: true
				}
			});
			winners = await prisma.$queryRaw`
					SELECT d."tournamentTeamId"
FROM dojo d
         JOIN "TournamentTeam" tt ON d."tournamentTeamId" = tt.id
         JOIN player p ON d."playerId" = p.id
         JOIN ranking r ON p.id = r."playerId"
WHERE tt."teamCount" = ${teamSize.teamSize}
  AND d."tournamentTeamId" IS NOT NULL
ORDER BY r.dojo DESC
LIMIT ${64};`;

			return { winners, id: currentTournament.id };
		}
	}

	static async resume(prisma: PismaClientLocal): Promise<TournamentManager | null> {
		const activeTournament = await prisma.tournament.findFirst({
			orderBy: {
				date: 'desc'
			}
		});

		if (!activeTournament) {
			const tournamentDate = nextMonday();
			LOGGER.error(`No tournament found, schedule a creation for ${tournamentDate}.`);
			scheduleJob('createFirstTournament', tournamentDate, () => TournamentManager.createFirstTournament(prisma));
			return null;
		}

		const manager = new TournamentManager(activeTournament.id, activeTournament.date);

		// Vérifier si le tournoi est toujours en cours
		const currentState = await manager.getCurrentState(prisma);
		if (currentState.nextScheduledMatch && currentState.round <= 7) {
			if (currentState.nextScheduledMatch <= new Date()) {
				await manager.generateNextRound(prisma);
				return manager;
			}
			LOGGER.log(
				`Reprise du tournoi ${activeTournament.id} à la phase ${currentState.phase}, round ${currentState.round} prévu pour ${currentState.nextScheduledMatch}`
			);
			// manager.generateNextRound(prisma);
			scheduleJob(`tournament_${activeTournament.id}`, currentState.nextScheduledMatch, () =>
				manager.generateNextRound(prisma)
			);
			return manager;
		} else if (currentState.nextScheduledMatch && currentState.round === 8) {
			if (currentState.nextScheduledMatch <= new Date()) {
				await manager.initializeTournamentIfNoActiveClanWar(prisma);
				return manager;
			}
			LOGGER.log(`Création du prochain tournois prévu pour ${currentState.nextScheduledMatch}`);
			scheduleJob(`tournament_${activeTournament.id}`, currentState.nextScheduledMatch, () =>
				manager.initializeTournamentIfNoActiveClanWar(prisma)
			);
			return manager;
		} else {
			LOGGER.log(`Le tournoi ${activeTournament.id} est déjà terminé, création d'un nouveau.`);
			await manager.initializeTournamentIfNoActiveClanWar(prisma);
			return manager;
		}
	}

	async getCurrentState(
		prisma: PismaClientLocal
	): Promise<{ phase: TournamentPhase; round: number; nextScheduledMatch?: Date }> {
		const tournament = await prisma.tournament.findUnique({
			where: { id: this.tournamentId }
		});

		if (!tournament) {
			throw new Error('Tournoi non trouvé');
		}
		const lastFight = await prisma.fightArchive.findFirst({
			where: { tournamentId: this.tournamentId },
			orderBy: { tournamentStep: 'desc' }
		});

		const currentDate = new Date();
		const schedule = this.getSchedule();

		let phase: TournamentPhase;
		if (currentDate < schedule.qualificationEnd) {
			phase = TournamentPhase.QUALIFICATION;
		} else if (currentDate <= schedule.finalsStart) {
			phase = TournamentPhase.POOLS;
		} else {
			phase = TournamentPhase.FINALS;
		}

		const round = lastFight ? lastFight.tournamentStep + 1 : 0;

		return {
			phase: phase,
			round,
			nextScheduledMatch: tournament.nextRound
		};
	}

	private translatePools(originalData: RawTournamentMatch[]): TournamentPools[] {
		// Grouper les données par pool
		const poolsMap = new Map<number, RawTournamentMatch[]>();

		originalData.forEach(item => {
			if (!poolsMap.has(item.poolNumber)) {
				poolsMap.set(item.poolNumber, []);
			}
			poolsMap.get(item.poolNumber)?.push(item);
		});

		// Transformer les pools
		const transformedPools: TournamentPools[] = [];

		poolsMap.forEach((poolData, poolId) => {
			// Trier les données par numéro de match pour préserver l'ordre
			const sortedPoolData = [...poolData].sort((a, b) => a.matchNumber - b.matchNumber);

			// Créer les matches pour ce pool en regroupant les dinoz deux par deux
			const matches: TournamentPool[] = [];

			// Pour chaque paire de dinoz dans ce pool
			for (let i = 0; i < sortedPoolData.length; i += 2) {
				matches.push({
					// Utiliser le plus petit des deux numéros de match comme identifiant de match
					match: Math.min(sortedPoolData[i].matchNumber, sortedPoolData[i + 1].matchNumber),
					left: sortedPoolData[i].team,
					right: sortedPoolData[i + 1].team
				});
			}

			// Ajouter le pool transformé seulement s'il contient des matches
			if (matches.length > 0) {
				transformedPools.push({
					poolId: poolId,
					matches: matches
				});
			}
		});

		return transformedPools;
	}

	async generateNextRound(prisma: PismaClientLocal): Promise<void> {
		const currentState = await this.getCurrentState(prisma);
		LOGGER.log(`Generated next round for ${currentState.phase}`);

		const tournamentRules = await prisma.tournament.findUniqueOrThrow({
			where: {
				id: this.tournamentId
			},
			select: {
				poison: true,
				teamSize: true
			}
		});

		// Trouve le prochain créneau prévu
		const nextMatch = currentState.nextScheduledMatch;

		if (!nextMatch) {
			throw new Error('Pas de match prévu à cette heure');
		}
		let matches = 0;

		// Logique spécifique selon la phase
		switch (currentState.phase) {
			case TournamentPhase.QUALIFICATION:
				return; // Pas de matchs à générer pendant la qualification

			case TournamentPhase.POOLS: {
				LOGGER.log(`Round is ${currentState.round}`);
				let teamsToMatch: RawTournamentMatch[] = [];

				if (currentState.round === 0) {
					await this.rewardQualification(prisma);
					// Premier round : on prend les équipes qualifiées
					const qualifiedTeams: { tournamentTeamId: string }[] = await prisma.$queryRaw`
					SELECT d."tournamentTeamId"
FROM dojo d
         JOIN "TournamentTeam" tt ON d."tournamentTeamId" = tt.id
         JOIN player p ON d."playerId" = p.id
         JOIN ranking r ON p.id = r."playerId"
WHERE tt."teamCount" = ${tournamentRules.teamSize}
  AND d."tournamentTeamId" IS NOT NULL
ORDER BY r.dojo DESC
LIMIT ${this.QUALIFIED_TEAMS};`;
					// End of the qualification: open the vote for the format of the next tournament (never throws)
					await this.openNextFormatVote(
						prisma,
						qualifiedTeams.map(t => t.tournamentTeamId)
					);
					teamsToMatch = await this.createPools(shuffle(qualifiedTeams).map(t => t.tournamentTeamId));
				} else {
					teamsToMatch = await this.getWinnersFromPreviousRound(currentState.round, prisma);
				}
				const tournamentRound = this.translatePools(teamsToMatch);
				for (const pool of tournamentRound) {
					for (const match of pool.matches) {
						await this.generateAndSaveFight(
							tournamentRules,
							match.left,
							match.right,
							TournamentPhase.POOLS,
							currentState.round,
							nextMatch,
							prisma,
							pool.poolId,
							match.match
						);
						matches++;
					}
				}
				break;
			}

			case TournamentPhase.FINALS: {
				let teamsToMatch: RawTournamentMatch[] = [];
				if (currentState.round === 4) {
					const lastWinners: RawTournamentMatch[] = await this.getWinnersFromPreviousRound(currentState.round, prisma);
					// Random pick of two fighters out of 4
					teamsToMatch = shuffle(lastWinners);
					teamsToMatch = teamsToMatch.map((m, index) => {
						return { ...m, poolNumber: 5, matchNumber: Math.floor(index / 2) };
					});
				} else if (currentState.round === 5) {
					// Winners fight and losers fight
					const winnerBracket = await this.getWinnersFromPreviousRound(currentState.round, prisma);
					const loserBracket = await this.getLosersFromPreviousRound(currentState.round, prisma);
					teamsToMatch.push(
						...winnerBracket.map(m => {
							return { ...m, matchNumber: 0 };
						}),
						...loserBracket.map(m => {
							return { ...m, matchNumber: 1 };
						})
					);
				} else if (currentState.round === 6) {
					// Winner from loserBracket vs loser from winnerBracket
					const lastRound = await prisma.fightArchive.findMany({
						where: {
							tournamentId: this.tournamentId,
							tournamentStep: currentState.round - 1
						},
						select: {
							tournamentTeamRightId: true,
							tournamentTeamLeftId: true,
							result: true,
							metadata: true
						}
					});
					const winnerBracket = lastRound.find(f => {
						const metadata = JSON.parse(<string>f.metadata) as MetaData;
						return metadata.matchNumber === 0;
					});
					const loserBracket = lastRound.find(f => {
						const metadata = JSON.parse(<string>f.metadata) as MetaData;
						return metadata.matchNumber === 1;
					});
					if (winnerBracket && loserBracket) {
						teamsToMatch.push({
							team: winnerBracket.result ? winnerBracket.tournamentTeamRightId : winnerBracket.tournamentTeamLeftId,
							poolNumber: 5,
							matchNumber: 5
						});
						teamsToMatch.push({
							team: loserBracket.result ? loserBracket.tournamentTeamLeftId : loserBracket.tournamentTeamRightId,
							poolNumber: 5,
							matchNumber: 5
						});
					}
				} else if (currentState.round === 7) {
					// Grand final
					const loserBracketWinner = await this.getWinnersFromPreviousRound(currentState.round, prisma);
					teamsToMatch.push(...loserBracketWinner);
					const lastLastRound = await prisma.fightArchive.findMany({
						where: {
							tournamentId: this.tournamentId,
							tournamentStep: currentState.round - 2
						},
						select: {
							tournamentTeamRightId: true,
							tournamentTeamLeftId: true,
							result: true,
							metadata: true
						}
					});
					if (lastLastRound.length !== 2) {
						throw new Error("Round 5 doesn't have 2 matches");
					}
					const winnerBracket = lastLastRound[0];
					teamsToMatch.push({
						team: winnerBracket.result ? winnerBracket.tournamentTeamLeftId : winnerBracket.tournamentTeamRightId,
						poolNumber: 5,
						matchNumber: 6
					});
				}
				const tournamentRound = this.translatePools(teamsToMatch);
				for (const fbPool of tournamentRound) {
					for (const match of fbPool.matches) {
						await this.generateAndSaveFight(
							tournamentRules,
							match.left,
							match.right,
							TournamentPhase.FINALS,
							currentState.round,
							nextMatch,
							prisma,
							fbPool.poolId,
							match.match
						);
						matches++;
					}
				}
				break;
			}

			default:
				throw new Error('Phase de tournoi invalide');
		}

		const nextPlannedMatch = this.getMatchTimes().find(m => m.round === currentState.round + 1);
		if (!nextPlannedMatch) {
			LOGGER.error('nextPlannedMatch is not found');
			return;
		}
		if (currentState.round === 7) {
			// Tournament is over, reward
			try {
				await this.rewardTournament(prisma);
			} catch (error) {
				LOGGER.error('Error while rewarding tournament', error);
			}
			return;
		}

		// Record next round time
		await prisma.tournament.update({
			where: {
				id: this.tournamentId
			},
			data: {
				nextRound: nextPlannedMatch.time
			}
		});

		LOGGER.log(
			`Generated ${matches} fights for round ${currentState.round}. Next round is for ${nextPlannedMatch.time}`
		);

		if (nextPlannedMatch.time <= new Date() && matches > 0) {
			await this.generateNextRound(prisma);
		}
		invalidateTournamentCache();

		scheduleJob(`tournament_${this.tournamentId}`, nextPlannedMatch.time, () => this.generateNextRound(prisma));
	}

	async rewardQualification(prisma: PismaClientLocal): Promise<void> {
		LOGGER.log(`invalidateTournamentCache`);
		invalidateTournamentCache();
		const allRewarded = await prisma.ranking.findMany({
			where: {
				dojo: {
					gte: 500
				}
			},
			select: {
				playerId: true,
				dojo: true,
				player: {
					select: {
						id: true
					}
				}
			}
		});
		const promises: RewarderPromise[] = [];
		tournamentQualifRewards.forEach(floor => {
			allRewarded
				.filter(player => player.dojo >= floor.floor)
				.forEach(player => {
					if (!player.player || !player.playerId) return;
					promises.push(rewarder(floor.rewards, [], player.playerId));
				});
		});
		LOGGER.log(`Rewarding ${allRewarded.length} players.`);
		await Promise.all(promises);
		LOGGER.log(`Rewarded ${allRewarded.length} players.`);
		const nextPlannedMatch = this.getMatchTimes().find(m => m.round === 0);
		if (!nextPlannedMatch) {
			LOGGER.error('nextPlannedMatch is not found');
			return;
		}
		// Record next round time
		await prisma.tournament.update({
			where: {
				id: this.tournamentId
			},
			data: {
				nextRound: nextPlannedMatch.time
			}
		});
		// scheduleJob(this.tournamentId, nextPlannedMatch.time, () => this.generateNextRound(prisma));
		// LOGGER.log(`First round is for ${nextPlannedMatch.time}.`);
	}
}

export default TournamentManager;
