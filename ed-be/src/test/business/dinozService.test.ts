import { describe, it, expect, vi, beforeEach } from 'vitest';
import { makeRequest } from '../helpers/req.js';
import { LogType, UnavailableReason } from '@drpg/prisma';
import { PlaceEnum } from '@drpg/core/models/enums/PlaceEnum';
import { DinozStatusId } from '@drpg/core/models/dinoz/StatusList';
import { Skill } from '@drpg/core/models/dinoz/SkillList';

vi.mock('../../dao/dinozDao.js', () =>
	Object.fromEntries(
		[
			'checkFrozenDinoz',
			'claimDinozForUnfreeze',
			'finishDinozUnfreeze',
			'getAllUnavailableUntil',
			'checkRestDinoz',
			'setRestingState',
			'claimDinozActions',
			'consumeRemainingAction',
			'createDinoz',
			'getActiveDinoz',
			'getAvailableDinozToFollow',
			'getCanDinozChangeName',
			'getDinozFicheLiteRequest',
			'getDinozFicheRequest',
			'getDinozFightDataRequest',
			'getDinozGatherData',
			'getDinozSkillAndStatusRequest',
			'getDinozSkillRequest',
			'getFollowingDinoz',
			'getIrmaUsageInfo',
			'getLeaderWithFollowers',
			'getManageData',
			'isDinozInTournament',
			'updateDinoz',
			'updateMultipleDinoz',
			'updateOrderData'
		].map(m => [m, vi.fn()])
	)
);
vi.mock('../../dao/dinozSkillDao.js', () => ({ addMultipleSkillToDinoz: vi.fn(), setSkillStateRequest: vi.fn() }));
vi.mock('../../dao/dinozStatusDao.js', () => ({ addStatusToDinoz: vi.fn(), removeStatusFromDinoz: vi.fn() }));
vi.mock('../../dao/logDao.js', () => ({ createLog: vi.fn(), createLogForMultipleDinoz: vi.fn() }));
vi.mock('../../dao/playerDao.js', () => ({
	addMoney: vi.fn(),
	auth: vi.fn(),
	getPlayerCompletion: vi.fn(),
	ownsDinoz: vi.fn(),
	removeDailyGridRewards: vi.fn(),
	removeMoney: vi.fn(),
	spendMoney: vi.fn()
}));
vi.mock('../../dao/playerDinozShopDao.js', () => ({
	claimDinozShop: vi.fn(),
	deleteDinozInShopRequest: vi.fn(),
	getDinozShopDetailsRequest: vi.fn()
}));
vi.mock('../../dao/playerGatherDao.js', () => ({
	createGrid: vi.fn(),
	getCommonGatherInfo: vi.fn(),
	updateGrid: vi.fn()
}));
vi.mock('../../dao/playerIngredientDao.js', () => ({ increaseIngredientQuantity: vi.fn(), setIngredient: vi.fn() }));
vi.mock('../../dao/playerItemDao.js', () => ({
	consumeItem: vi.fn(),
	decreaseItemQuantity: vi.fn(),
	increaseItemQuantity: vi.fn(),
	insertItem: vi.fn()
}));
vi.mock('../../dao/playerRewardsDao.js', () => ({ getPlayerRewards: vi.fn() }));
vi.mock('../../dao/questsDao.js', () => ({ upsertQuest: vi.fn() }));
vi.mock('../../dao/rankingDao.js', () => ({ updateDinozCount: vi.fn(), updatePoints: vi.fn() }));
vi.mock('../../dao/secretDao.js', () => ({ getSpecificSecret: vi.fn() }));
vi.mock('../../dao/trackingDao.js', () => ({ setSpecificStat: vi.fn() }));
vi.mock('../../prisma.js', () => ({
	prisma: {
		clanEvent: { findFirst: vi.fn() },
		clanWar: { count: vi.fn() },
		dinoz: { updateMany: vi.fn() }
	}
}));
vi.mock('../../utils/rewarder.js', () => ({ rewarder: vi.fn() }));
vi.mock('../../utils/server/safeSchedule.js', () => ({ scheduleJob: vi.fn() }));
vi.mock('../../utils/tournamentManager.js', () => ({ default: { getCurrentTournamentState: vi.fn() } }));
vi.mock('../../utils/server/translate.js', () => ({ default: (k: string) => k }));
vi.mock('../../business/fightService.js', () => ({
	calculateFightVsMonsters: vi.fn(),
	fightMonstersAtPlace: vi.fn(),
	rewardFightVsMonsters: vi.fn()
}));
vi.mock('../../business/missionsService.js', () => ({ getMissionAction: vi.fn() }));
vi.mock('../../business/specialService.js', () => ({ movementListener: vi.fn() }));
vi.mock('../../business/clanChampionshipMatchService.js', () => ({ getBoardActionOfDinoz: vi.fn() }));
vi.mock('../../business/clanWar.js', () => ({ currentWar: vi.fn() }));
vi.mock('@drpg/core/utils/checkCondition', () => ({ checkCondition: vi.fn().mockReturnValue(false) }));
vi.mock('@drpg/core/utils/GatherUtils', () => ({
	discoverBox: vi.fn().mockReturnValue({ rewards: { item: [], ingredients: [] }, ingredientsAtMaxQuantity: [] }),
	getGridSize: vi.fn().mockReturnValue(5),
	hideGridIngredients: vi.fn().mockReturnValue([1, 2, 3, 4, 5]),
	initializeGatherGrid: vi.fn().mockReturnValue({ grid: [1, 2, 3, 4, 5], place: 1, type: 0 }),
	saveGrid: vi.fn().mockReturnValue({ grid: [1, 2, 3, 4, 5], place: 1, type: 0 })
}));
vi.mock('../../utils/dinoz.js', async importOriginal => {
	const actual = await importOriginal();
	return {
		...actual,
		getNumberOfGatheringTries: vi.fn().mockReturnValue(3),
		initializeDinoz: vi.fn().mockReturnValue({ name: 'new' }),
		sanitizeGatherBoxes: vi.fn().mockReturnValue([0])
	};
});
vi.mock('@drpg/core/utils/DinozUtils', async orig => {
	const actual = (await orig()) as Record<string, unknown>;
	return {
		...actual,
		actualPlace: vi
			.fn()
			.mockReturnValue({ placeId: 1, gather: undefined, specialGather: undefined, borderPlace: [2], name: 'P' }),
		isAlive: vi.fn().mockReturnValue(true),
		canLevelUp: vi.fn().mockReturnValue(false),
		getFollowableDinoz: vi.fn().mockReturnValue([]),
		getMaxFollowers: vi.fn().mockReturnValue(4),
		toDinozFiche: vi.fn().mockReturnValue({ id: 1, actions: [] }),
		toSkillDetails: vi.fn().mockReturnValue([{ id: 1 }]),
		getRace: vi.fn().mockReturnValue({ raceId: 1, price: 100 }),
		knowSkillId: vi.fn().mockReturnValue(true),
		canChangeSkillState: vi.fn().mockReturnValue(true),
		canGoToThisPlace: vi.fn().mockReturnValue(true)
	};
});

import * as dinozDao from '../../dao/dinozDao.js';
import * as playerItemDao from '../../dao/playerItemDao.js';
import { setSkillStateRequest } from '../../dao/dinozSkillDao.js';
import * as playerDao from '../../dao/playerDao.js';
import { claimDinozShop, getDinozShopDetailsRequest } from '../../dao/playerDinozShopDao.js';
import { getPlayerRewards } from '../../dao/playerRewardsDao.js';
import { getSpecificSecret } from '../../dao/secretDao.js';
import { prisma } from '../../prisma.js';
import TournamentManager from '../../utils/tournamentManager.js';
import { getBoardActionOfDinoz } from '../../business/clanChampionshipMatchService.js';
import { getMissionAction } from '../../business/missionsService.js';
import { movementListener } from '../../business/specialService.js';
import * as fightService from '../../business/fightService.js';
import { rewarder } from '../../utils/rewarder.js';
import { scheduleJob } from '../../utils/server/safeSchedule.js';
import { UNFREEZE_DURATION } from '@drpg/core/constants';
import { getCommonGatherInfo, createGrid, updateGrid } from '../../dao/playerGatherDao.js';
import { createLog } from '../../dao/logDao.js';
import { increaseIngredientQuantity } from '../../dao/playerIngredientDao.js';
import { discoverBox } from '@drpg/core/utils/GatherUtils';
import { checkCondition } from '@drpg/core/utils/checkCondition';
import * as DinozUtils from '@drpg/core/utils/DinozUtils';
import { Reward } from '@drpg/core/models/reward/RewardList';
import {
	getAvailableActions,
	getDinozFiche,
	getDinozSkill,
	buyDinoz,
	betaMove,
	digWithDinoz,
	getGatherGrid,
	gatherWithDinoz,
	setDinozName,
	setSkillState,
	resurrectDinoz,
	getDinozToManage,
	updateOrders,
	followDinoz,
	unfollowDinoz,
	changeLeaderDinoz,
	disband,
	useIrma,
	frozeDinoz,
	scheduleDinozEndOfUnavailability,
	unfrozeDinoz,
	restDinoz
} from '../../business/dinozService.js';
import { Action } from '@drpg/core/models/dinoz/ActionList';
import { GatherType } from '@drpg/core/models/enums/GatherType';
import { Item, itemList } from '@drpg/core/models/item/ItemList';
import { TournamentPhase } from '@drpg/core/models/dojo/tournament';

const req = (params = {}, body = {}) => makeRequest({ params, body });

const baseDinoz = (overrides = {}) => ({
	id: 1,
	level: 10,
	experience: 0,
	leaderId: null,
	fight: true,
	gather: true,
	remaining: 3,
	maxLife: 100,
	unavailableReason: null,
	placeId: 1,
	life: 100,
	missions: [],
	concentration: null,
	followers: [],
	status: [],
	skills: [],
	...overrides
});
const baseTournament = (overrides = {}) => ({
	id: '123',
	phase: TournamentPhase.QUALIFICATION,
	round: 0,
	nextScheduledMatch: new Date(),
	schedule: {
		qualificationStart: new Date(),
		qualificationEnd: new Date(),
		poolsStart: new Date(),
		finalsStart: new Date()
	},
	cashPrice: 0,
	levelLimit: 10,
	...overrides
});
const player = (overrides = {}) => ({ id: 'p1', clan: null, ...overrides }) as never;

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(dinozDao.claimDinozActions).mockResolvedValue(true);
	vi.mocked(playerDao.auth).mockResolvedValue({ id: 'p1' } as never);
	vi.mocked(prisma.clanEvent.findFirst).mockResolvedValue(null as never);
	vi.mocked(getSpecificSecret).mockResolvedValue({ value: '999' } as never);
	vi.mocked(dinozDao.getAvailableDinozToFollow).mockResolvedValue([] as never);
	vi.mocked(dinozDao.isDinozInTournament).mockResolvedValue(false as never);
	vi.mocked(getMissionAction).mockReturnValue(undefined as never);
	vi.mocked(TournamentManager.getCurrentTournamentState).mockResolvedValue(null as never);
	vi.mocked(DinozUtils.isAlive).mockReturnValue(true as never);
	vi.mocked(DinozUtils.canLevelUp).mockReturnValue(false as never);
	vi.mocked(DinozUtils.actualPlace).mockReturnValue({
		placeId: 1,
		gather: undefined,
		specialGather: undefined,
		borderPlace: [2],
		name: 'P'
	} as never);
	vi.mocked(checkCondition).mockReturnValue(false as never);
});

describe('getAvailableActions', () => {
	it('returns [] when unfreezing', async () => {
		expect(
			await getAvailableActions(baseDinoz({ unavailableReason: UnavailableReason.unfreezing }) as never, player())
		).toEqual([]);
	});
	it('returns [] when resting attack', async () => {
		expect(
			await getAvailableActions(baseDinoz({ unavailableReason: UnavailableReason.restingAttack }) as never, player())
		).toEqual([]);
	});
	it('returns [] when on the clan championship board', async () => {
		expect(
			await getAvailableActions(baseDinoz({ unavailableReason: UnavailableReason.clanChampionship }) as never, player())
		).toEqual([]);
	});
	it('offers leaving the board to a piece that can leave it', async () => {
		vi.mocked(getBoardActionOfDinoz).mockResolvedValue('leave');
		const result = await getAvailableActions(
			baseDinoz({ unavailableReason: UnavailableReason.clanChampionship }) as never,
			player({ clan: { id: 1, castle: null, attackingWars: [] } })
		);
		expect(result.map(a => a.name)).toEqual([Action.CDC_LEAVE]);
	});
	it('offers entering the board to a dinoz that can enter it', async () => {
		vi.mocked(getBoardActionOfDinoz).mockResolvedValue('enter');
		const result = await getAvailableActions(
			baseDinoz() as never,
			player({ clan: { id: 1, castle: null, attackingWars: [] } })
		);
		expect(result.some(a => a.name === Action.CDC_ENTER)).toBe(true);
		expect(getBoardActionOfDinoz).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), 1);
	});
	it('does not look for a board without clan', async () => {
		await getAvailableActions(baseDinoz() as never, player());
		expect(getBoardActionOfDinoz).not.toHaveBeenCalled();
	});
	it('offers only the level up when the locked dinoz can level up', async () => {
		vi.mocked(DinozUtils.canLevelUp).mockReturnValue(true as never);
		const result = await getAvailableActions(
			baseDinoz({ unavailableReason: UnavailableReason.clanChampionship }) as never,
			player()
		);
		expect(result.map(a => a.name)).toEqual([Action.LEVEL_UP]);
	});
	it('returns [] when unsacrificing', async () => {
		expect(
			await getAvailableActions(baseDinoz({ unavailableReason: UnavailableReason.unsacrificing }) as never, player())
		).toEqual([]);
	});
	it('returns [] when sacrificed', async () => {
		expect(
			await getAvailableActions(baseDinoz({ unavailableReason: UnavailableReason.sacrificed }) as never, player())
		).toEqual([]);
	});

	it('returns market when selling', async () => {
		const result = await getAvailableActions(
			baseDinoz({ unavailableReason: UnavailableReason.selling }) as never,
			player()
		);
		expect(result.length).toBe(1);
		expect(result[0].name).toBe(Action.MARKET);
	});
	it('returns stop-congel when frozen', async () => {
		const result = await getAvailableActions(
			baseDinoz({ unavailableReason: UnavailableReason.frozen }) as never,
			player()
		);
		expect(result.length).toBe(1);
		expect(result[0].name).toBe(Action.STOP_CONGEL);
	});
	it('returns stop-rest when resting', async () => {
		const result = await getAvailableActions(
			baseDinoz({ unavailableReason: UnavailableReason.resting }) as never,
			player()
		);
		expect(result.length).toBe(1);
		expect(result[0].name).toBe(Action.STOP_REST);
	});
	it('returns resurrect when dead', async () => {
		vi.mocked(DinozUtils.isAlive).mockReturnValue(false as never);
		const result = await getAvailableActions(baseDinoz({ life: 0 }) as never, player());
		expect(result.length).toBe(1);
		expect(result[0].name).toBe(Action.RESURRECT);
	});
	it('adds reincarnation for a high-level dead reincarnating dinoz', async () => {
		vi.mocked(DinozUtils.isAlive).mockReturnValue(false as never);
		const result = await getAvailableActions(
			baseDinoz({ life: 0, level: 45, skills: [{ skillId: Skill.REINCARNATION }] }) as never,
			player()
		);
		expect(result.length).toBe(2);
		expect(result.some(a => a.name === Action.REINCARNATION)).toBe(true);
	});
	it('free action refresh for Dinoz that used its gather', async () => {
		const result = await getAvailableActions(
			baseDinoz({ fight: true, gather: false, remaining: 3 }) as never,
			player()
		);
		expect(result.some(a => a.name === Action.ACTION)).toBe(true);
	});
	it('adds unfollow & change-leader for a follower', async () => {
		const result = await getAvailableActions(baseDinoz({ leaderId: 5 }) as never, player());
		expect(result.length).toBeGreaterThanOrEqual(2);
		expect(result.some(a => a.name === Action.UNFOLLOW)).toBe(true);
		expect(result.some(a => a.name === Action.CHANGE_LEADER)).toBe(true);
	});
	it('adds disband for a leader', async () => {
		const result = await getAvailableActions(
			baseDinoz({ followers: [{ id: 2, fight: true, remaining: 1, gather: true }] }) as never,
			player()
		);
		expect(result.length).toBeGreaterThan(0);
		expect(result.some(a => a.name === Action.DISBAND)).toBe(true);
	});
	it('returns concentrate when concentrating', async () => {
		const result = await getAvailableActions(baseDinoz({ concentration: { id: 1 } }) as never, player());
		expect(result.some(a => a.name === Action.CONCENTRATE)).toBe(true);
	});
	it('adds irma when no remaining actions', async () => {
		const result = await getAvailableActions(baseDinoz({ fight: false, remaining: 0 }) as never, player());
		expect(result.length).toBe(1);
		expect(result[0].name).toBe(Action.IRMA);
	});
	it('adds level-up when allowed', async () => {
		vi.mocked(DinozUtils.canLevelUp).mockReturnValue(true as never);
		const result = await getAvailableActions(baseDinoz() as never, player());
		expect(result.some(a => a.name === Action.LEVEL_UP)).toBe(true);
	});
	it('adds level-up when Dinoz is not in tournament team despite reaching the level limit', async () => {
		vi.mocked(DinozUtils.canLevelUp).mockReturnValue(true as never);
		vi.mocked(TournamentManager.getCurrentTournamentState).mockResolvedValue(baseTournament());
		vi.mocked(dinozDao.isDinozInTournament).mockResolvedValue(false);
		const result = await getAvailableActions(baseDinoz() as never, player());
		expect(result.some(a => a.name === Action.LEVEL_UP)).toBe(true);
	});
	it('no level-up if Dinoz has reached tournament max limit', async () => {
		vi.mocked(DinozUtils.canLevelUp).mockReturnValue(true as never);
		vi.mocked(TournamentManager.getCurrentTournamentState).mockResolvedValue(baseTournament());
		vi.mocked(dinozDao.isDinozInTournament).mockResolvedValue(true);
		const result = await getAvailableActions(baseDinoz() as never, player());
		expect(result.some(a => a.name === Action.LEVEL_UP)).toBe(false);
	});
	it('adds level-up if Dinoz has not reached tournament max limit', async () => {
		vi.mocked(DinozUtils.canLevelUp).mockReturnValue(true as never);
		vi.mocked(TournamentManager.getCurrentTournamentState).mockResolvedValue(baseTournament());
		vi.mocked(dinozDao.isDinozInTournament).mockResolvedValue(true);
		const result = await getAvailableActions(baseDinoz({ level: 9 }) as never, player());
		expect(result.some(a => a.name === Action.LEVEL_UP)).toBe(true);
	});
	it('adds market when at the market place', async () => {
		const result = await getAvailableActions(baseDinoz({ placeId: PlaceEnum.PLACE_DU_MARCHE }) as never, player());
		expect(result.some(a => a.name === Action.MARKET)).toBe(true);
	});
	it('adds dig when holding a shovel', async () => {
		const result = await getAvailableActions(
			baseDinoz({ status: [{ statusId: DinozStatusId.SHOVEL }] }) as never,
			player()
		);
		expect(result.some(a => a.name === Action.DIG)).toBe(true);
	});

	it('offers war defend at the clan castle place during a war', async () => {
		vi.mocked(prisma.clanEvent.findFirst).mockResolvedValue({ id: 'w1' } as never);
		const warPlayer = {
			id: 'p1',
			clan: {
				castle: { placeId: 1, defender: [] },
				attackingWars: []
			}
		} as never;
		const result = await getAvailableActions(
			baseDinoz({ placeId: 1, fight: true, followers: [], leaderId: null }) as never,
			warPlayer
		);
		expect(result.some(a => a.name === Action.WAR_DEFEND)).toBe(true);
	});

	it('offers war attack at the enemy castle, once the assaults have started', async () => {
		vi.mocked(prisma.clanEvent.findFirst).mockResolvedValue({ id: 'w1' } as never);
		const warPlayer = {
			id: 'p1',
			clan: {
				castle: { placeId: 9, defender: [] },
				attackingWars: [{ id: 'war1', defender: { castle: { placeId: 1 } } }]
			}
		} as never;
		const attacker = () => baseDinoz({ placeId: 1, fight: true, followers: [], leaderId: null }) as never;
		vi.mocked(prisma.clanWar.count).mockResolvedValue(1 as never);
		expect((await getAvailableActions(attacker(), warPlayer)).some(a => a.name === Action.WAR_ATTACK)).toBe(true);
		const where = vi.mocked(prisma.clanWar.count).mock.calls[0][0]!.where;
		expect(where).toMatchObject({ id: 'war1', winnerClanId: null, assaultsStartAt: { lte: expect.any(Date) } });
		vi.mocked(prisma.clanWar.count).mockResolvedValue(0 as never);
		expect((await getAvailableActions(attacker(), warPlayer)).some(a => a.name === Action.WAR_ATTACK)).toBe(false);
	});

	it('offers only to leave the castle to a defender, without event nor fight', async () => {
		vi.mocked(prisma.clanEvent.findFirst).mockResolvedValue(null as never);
		const defending = baseDinoz({
			unavailableReason: UnavailableReason.defending,
			fight: false,
			followers: [{ id: 2, fight: false, remaining: 0, gather: false }]
		});
		const result = await getAvailableActions(defending as never, player());
		expect(result.map(a => a.name)).toEqual([Action.WAR_REMOVE]);
	});

	it('offers a mission action when one is available', async () => {
		vi.mocked(getMissionAction).mockReturnValue(5 as never);
		const result = await getAvailableActions(baseDinoz() as never, player());
		expect(result.some(a => a.name === Action.MISSION)).toBe(true);
	});

	it('offers a gather action when the place has a gather and condition passes', async () => {
		vi.mocked(DinozUtils.actualPlace).mockReturnValue({
			placeId: 1,
			gather: GatherType.SEEK,
			specialGather: undefined
		} as never);
		vi.mocked(checkCondition).mockReturnValue(true as never);
		const result = await getAvailableActions(baseDinoz({ gather: true }) as never, player());
		expect(result.some(a => a.name === Action.SEEK)).toBe(true);
		vi.mocked(checkCondition).mockReturnValue(false as never);
	});

	it('offers the FB tournament action at the forcebrute place', async () => {
		const result = await getAvailableActions(
			baseDinoz({ placeId: PlaceEnum.FORCEBRUT, status: [{ statusId: DinozStatusId.TOURNA }] }) as never,
			player()
		);
		expect(result.some(a => a.name === Action.FB_TOURNAMENT)).toBe(true);
	});

	it('offers the congel action at the gorges with the spelunking status', async () => {
		const result = await getAvailableActions(
			baseDinoz({ placeId: PlaceEnum.GORGES_PROFONDES, status: [{ statusId: DinozStatusId.FSPELE }] }) as never,
			player()
		);
		expect(result.some(a => a.name === Action.CONGEL)).toBe(true);
	});

	it('offers follower gather actions when a follower can gather', async () => {
		vi.mocked(DinozUtils.actualPlace).mockReturnValue({
			placeId: 1,
			gather: GatherType.SEEK,
			specialGather: undefined
		} as never);
		vi.mocked(checkCondition).mockReturnValue(true as never);
		const leader = baseDinoz({
			followers: [{ id: 2, fight: true, remaining: 1, gather: true }]
		});
		const result = await getAvailableActions(leader as never, player());
		const gather_result = result.find(a => a.name === Action.SEEK);
		expect(gather_result).toBeDefined();
		expect(gather_result?.forDinoz).toBe(2);
		vi.mocked(checkCondition).mockReturnValue(false as never);
	});
});

describe('getDinozFiche', () => {
	it('returns the fiche with actions', async () => {
		vi.mocked(dinozDao.getDinozFicheRequest).mockResolvedValue({ dinoz: [baseDinoz()] } as never);
		const result = await getDinozFiche(req({ id: '1' }));
		expect(result).toBeDefined();
	});
	it('throws when player not found', async () => {
		vi.mocked(dinozDao.getDinozFicheRequest).mockResolvedValue(null as never);
		await expect(getDinozFiche(req({ id: '1' }))).rejects.toThrow('playerNotFound');
	});
	it('throws when no dinoz', async () => {
		vi.mocked(dinozDao.getDinozFicheRequest).mockResolvedValue({ dinoz: [] } as never);
		await expect(getDinozFiche(req({ id: '1' }))).rejects.toThrow('dinozNotFound');
	});
	it('throws when dinoz not owned', async () => {
		vi.mocked(dinozDao.getDinozFicheRequest).mockResolvedValue({ dinoz: [baseDinoz({ id: 2 })] } as never);
		await expect(getDinozFiche(req({ id: '1' }))).rejects.toThrow("doesn't belong");
	});
});

describe('getDinozSkill', () => {
	it('returns skill details', async () => {
		vi.mocked(dinozDao.getDinozSkillRequest).mockResolvedValue({ id: 1, player: { id: 'p1' }, skills: [] } as never);
		expect(await getDinozSkill(req({ id: '1' }))).toEqual([{ id: 1 }]);
	});
	it('throws when not found', async () => {
		vi.mocked(dinozDao.getDinozSkillRequest).mockResolvedValue(null as never);
		await expect(getDinozSkill(req({ id: '1' }))).rejects.toThrow('dinozNotFound');
	});
	it('throws when not owned', async () => {
		vi.mocked(dinozDao.getDinozSkillRequest).mockResolvedValue({ id: 1, player: { id: 'x' }, skills: [] } as never);
		await expect(getDinozSkill(req({ id: '1' }))).rejects.toThrow("doesn't belong");
	});
});

describe('buyDinoz', () => {
	beforeEach(() => {
		vi.mocked(dinozDao.getActiveDinoz).mockResolvedValue([] as never);
		vi.mocked(getDinozShopDetailsRequest).mockResolvedValue({
			player: { id: 'p1', money: 1000 },
			display: 'd'
		} as never);
		vi.mocked(dinozDao.createDinoz).mockResolvedValue({ id: 9 } as never);
		vi.mocked(claimDinozShop).mockResolvedValue(true as never);
		vi.mocked(playerDao.spendMoney).mockResolvedValue(true as never);
	});
	it('buys a dinoz', async () => {
		const result = await buyDinoz(req({ id: '5' }));
		expect(claimDinozShop).toHaveBeenCalledWith('p1', 5);
		expect(playerDao.spendMoney).toHaveBeenCalled();
		expect(result).toBeDefined();
	});
	it('creates no dinoz and spends no gold when a concurrent request already claimed the shop', async () => {
		vi.mocked(claimDinozShop).mockResolvedValue(false as never);
		await expect(buyDinoz(req({ id: '5' }))).rejects.toThrow('dinozNotFound');
		expect(playerDao.spendMoney).not.toHaveBeenCalled();
		expect(dinozDao.createDinoz).not.toHaveBeenCalled();
	});
	it('creates no dinoz when a concurrent request spent the gold first', async () => {
		vi.mocked(playerDao.spendMoney).mockResolvedValue(false as never);
		await expect(buyDinoz(req({ id: '5' }))).rejects.toThrow('notEnoughMoney');
		expect(dinozDao.createDinoz).not.toHaveBeenCalled();
	});
	it('keeps the shop when the player simply cannot afford the dinoz', async () => {
		vi.mocked(getDinozShopDetailsRequest).mockResolvedValue({ player: { id: 'p1', money: 0 }, display: 'd' } as never);
		await expect(buyDinoz(req({ id: '5' }))).rejects.toThrow('notEnoughMoney');
		expect(claimDinozShop).not.toHaveBeenCalled();
	});
	it('throws when dinoz shop missing', async () => {
		vi.mocked(getDinozShopDetailsRequest).mockResolvedValue(null as never);
		await expect(buyDinoz(req({ id: '5' }))).rejects.toThrow('dinozNotFound');
	});
	it('throws when not enough money', async () => {
		vi.mocked(getDinozShopDetailsRequest).mockResolvedValue({ player: { id: 'p1', money: 0 }, display: 'd' } as never);
		await expect(buyDinoz(req({ id: '5' }))).rejects.toThrow('notEnoughMoney');
	});
	it('throws when the player already has too many active dinoz', async () => {
		vi.mocked(dinozDao.getActiveDinoz).mockResolvedValue(
			Array.from({ length: 20 }, () => ({ player: { leader: false, messie: false } })) as never
		);
		await expect(buyDinoz(req({ id: '5' }))).rejects.toThrow('tooManyActiveDinoz');
	});
});

describe('setDinozName', () => {
	it('renames a dinoz with a valid name', async () => {
		vi.mocked(dinozDao.getCanDinozChangeName).mockResolvedValue({
			id: 1,
			player: { id: 'p1' },
			canChangeName: true
		} as never);
		await setDinozName(req({ id: '1' }, { newName: 'Rex' }));
		expect(dinozDao.updateDinoz).toHaveBeenCalled();
	});
	it('throws on invalid name', async () => {
		vi.mocked(dinozDao.getCanDinozChangeName).mockResolvedValue({
			id: 1,
			player: { id: 'p1' },
			canChangeName: true
		} as never);
		await expect(setDinozName(req({ id: '1' }, { newName: '@@' }))).rejects.toThrow('OnlyLettersAndNumbers');
	});
	it('throws when cannot change name', async () => {
		vi.mocked(dinozDao.getCanDinozChangeName).mockResolvedValue({
			id: 1,
			player: { id: 'p1' },
			canChangeName: false
		} as never);
		await expect(setDinozName(req({ id: '1' }, { newName: 'Rex' }))).rejects.toThrow("Can't update");
	});
});

describe('setSkillState', () => {
	it('toggles a skill state', async () => {
		vi.mocked(dinozDao.getDinozSkillAndStatusRequest).mockResolvedValue({ id: 1, player: { id: 'p1' } } as never);
		const result = await setSkillState(req({ id: '1' }, { skillId: '11102', skillState: true }));
		expect(setSkillStateRequest).toHaveBeenCalled();
		expect(result).toBe(false);
	});
	it('throws when dinoz missing', async () => {
		vi.mocked(dinozDao.getDinozSkillAndStatusRequest).mockResolvedValue(null as never);
		await expect(setSkillState(req({ id: '1' }, { skillId: '11102' }))).rejects.toThrow('dinozNotFound');
	});
	it('throws when skill does not exist', async () => {
		vi.mocked(dinozDao.getDinozSkillAndStatusRequest).mockResolvedValue({ id: 1, player: { id: 'p1' } } as never);
		await expect(setSkillState(req({ id: '1' }, { skillId: '999999999' }))).rejects.toThrow("doesn't know exist");
	});
});

describe('resurrectDinoz', () => {
	it('revives a dead dinoz', async () => {
		vi.mocked(dinozDao.getDinozFicheLiteRequest).mockResolvedValue({
			life: 0,
			experience: 10,
			placeId: PlaceEnum.DINOVILLE,
			name: 'd',
			followers: [],
			player: { id: 'p1', quests: [] }
		} as never);
		await resurrectDinoz(req({ id: '1' }));
		expect(dinozDao.updateDinoz).toHaveBeenCalled();
	});
	it('throws when alive', async () => {
		vi.mocked(dinozDao.getDinozFicheLiteRequest).mockResolvedValue({
			life: 10,
			name: 'd',
			followers: [],
			player: { id: 'p1', quests: [] }
		} as never);
		await expect(resurrectDinoz(req({ id: '1' }))).rejects.toThrow('not dead');
	});

	it('returns the star quest reward when resurrecting at the right place', async () => {
		vi.mocked(dinozDao.getDinozFicheLiteRequest).mockResolvedValue({
			life: 0,
			experience: 10,
			placeId: PlaceEnum.JUNGLE_SAUVAGE,
			name: 'd',
			followers: [{ id: 2 }],
			player: { id: 'p1', quests: [{ questId: 1, progression: 7 }] }
		} as never);
		const result = await resurrectDinoz(req({ id: '1' }));
		expect(result).toBeDefined();
	});
});

describe('management & group endpoints', () => {
	it('getDinozToManage returns list when player has PDA', async () => {
		vi.mocked(getPlayerRewards).mockResolvedValue([{ rewardId: Reward.PDA }] as never);
		vi.mocked(dinozDao.getManageData).mockResolvedValue(['d'] as never);
		expect(await getDinozToManage(req())).toEqual(['d']);
	});
	it('getDinozToManage throws without PDA', async () => {
		vi.mocked(getPlayerRewards).mockResolvedValue([] as never);
		await expect(getDinozToManage(req())).rejects.toThrow('no PDA');
	});
	it('updateOrders updates ordering', async () => {
		vi.mocked(getPlayerRewards).mockResolvedValue([{ rewardId: Reward.PDA }] as never);
		vi.mocked(dinozDao.updateOrderData).mockResolvedValue(['ordered'] as never);
		expect(await updateOrders(req({}, { order: [3, 1, 2] }))).toEqual(['ordered']);
	});
	it('updateOrders throws on non-array', async () => {
		await expect(updateOrders(req({}, { order: 'no' }))).rejects.toThrow('not an array');
	});

	it('followDinoz links a dinoz to a leader', async () => {
		vi.mocked(dinozDao.getDinozFicheRequest)
			.mockResolvedValueOnce({
				dinoz: [{ id: 1, canChangeName: false, leaderId: null, followers: [], skills: [], placeId: 1 }]
			} as never)
			.mockResolvedValueOnce({
				dinoz: [{ id: 2, canChangeName: false, followers: [], skills: [], placeId: 1 }]
			} as never);
		vi.mocked(playerDao.ownsDinoz).mockResolvedValue(true as never);
		await followDinoz(req({ id: '1', targetId: '2' }));
		expect(dinozDao.updateDinoz).toHaveBeenCalledWith(1, { leader: { connect: { id: 2 } } });
	});
	it('followDinoz throws when following itself', async () => {
		vi.mocked(dinozDao.getDinozFicheRequest).mockResolvedValue({
			dinoz: [{ id: 1, canChangeName: false, leaderId: null, followers: [], skills: [], placeId: 1 }]
		} as never);
		await expect(followDinoz(req({ id: '1', targetId: '1' }))).rejects.toThrow('Cannot follow itself');
	});
	it('followDinoz throws when the dinoz is busy elsewhere', async () => {
		vi.mocked(dinozDao.getDinozFicheRequest)
			.mockResolvedValueOnce({
				dinoz: [
					{
						id: 1,
						canChangeName: false,
						leaderId: null,
						unavailableReason: 'dungeon',
						followers: [],
						skills: [],
						placeId: 1
					}
				]
			} as never)
			.mockResolvedValueOnce({
				dinoz: [{ id: 2, canChangeName: false, followers: [], skills: [], placeId: 1 }]
			} as never);
		await expect(followDinoz(req({ id: '1', targetId: '2' }))).rejects.toThrow('UnavailableReason.dungeon');
	});
	it('followDinoz throws when the leader is busy elsewhere', async () => {
		vi.mocked(dinozDao.getDinozFicheRequest)
			.mockResolvedValueOnce({
				dinoz: [{ id: 1, canChangeName: false, leaderId: null, followers: [], skills: [], placeId: 1 }]
			} as never)
			.mockResolvedValueOnce({
				dinoz: [{ id: 2, canChangeName: false, unavailableReason: 'dungeon', followers: [], skills: [], placeId: 1 }]
			} as never);
		await expect(followDinoz(req({ id: '1', targetId: '2' }))).rejects.toThrow('UnavailableReason.dungeon');
	});

	it('unfollowDinoz disconnects the leader', async () => {
		vi.mocked(playerDao.ownsDinoz).mockResolvedValue(true as never);
		vi.mocked(dinozDao.getFollowingDinoz).mockResolvedValue({ unavailableReason: null } as never);
		await unfollowDinoz(req({ id: '1' }));
		expect(dinozDao.updateDinoz).toHaveBeenCalledWith(1, { leader: { disconnect: true } });
	});
	it('unfollowDinoz throws when not owned', async () => {
		vi.mocked(playerDao.ownsDinoz).mockResolvedValue(false as never);
		await expect(unfollowDinoz(req({ id: '1' }))).rejects.toThrow('does not own');
	});
	it('unfollowDinoz throws when the dinoz is busy elsewhere', async () => {
		vi.mocked(playerDao.ownsDinoz).mockResolvedValue(true as never);
		vi.mocked(dinozDao.getFollowingDinoz).mockResolvedValue({ unavailableReason: 'dungeon' } as never);
		await expect(unfollowDinoz(req({ id: '1' }))).rejects.toThrow('UnavailableReason.dungeon');
	});

	it('changeLeaderDinoz promotes a follower', async () => {
		vi.mocked(playerDao.ownsDinoz).mockResolvedValue(true as never);
		vi.mocked(dinozDao.getLeaderWithFollowers).mockResolvedValue({ id: 5, followers: [{ id: 1 }] } as never);
		await changeLeaderDinoz(req({ id: '1' }));
		expect(prisma.dinoz.updateMany).toHaveBeenCalled();
	});
	it('changeLeaderDinoz throws when the current leader is busy elsewhere', async () => {
		vi.mocked(playerDao.ownsDinoz).mockResolvedValue(true as never);
		vi.mocked(dinozDao.getLeaderWithFollowers).mockResolvedValue({
			id: 5,
			unavailableReason: 'dungeon',
			followers: [{ id: 1 }]
		} as never);
		await expect(changeLeaderDinoz(req({ id: '1' }))).rejects.toThrow('UnavailableReason.dungeon');
	});

	it('disband releases followers', async () => {
		vi.mocked(playerDao.ownsDinoz).mockResolvedValue(true as never);
		vi.mocked(dinozDao.getFollowingDinoz).mockResolvedValue({ followers: [{ id: 2 }, { id: 3 }] } as never);
		await disband(req({ id: '1' }));
		expect(dinozDao.updateDinoz).toHaveBeenCalledTimes(2);
	});
});

describe('useIrma', () => {
	it('refreshes actions and consumes potions', async () => {
		vi.mocked(playerDao.ownsDinoz).mockResolvedValue(true as never);
		vi.mocked(dinozDao.getIrmaUsageInfo).mockResolvedValue({
			id: 1,
			fight: false,
			gather: false,
			remaining: 0,
			followers: [],
			player: { id: 'p1', items: [{ itemId: 1, quantity: 5 }] }
		} as never);
		vi.mocked(playerItemDao.consumeItem).mockResolvedValue(true as never);
		vi.mocked(createLog).mockClear();
		const result = await useIrma(req({ id: '1' }));
		expect(result.category).toBeDefined();
		expect(result.value).toBe(1);
		expect(playerItemDao.consumeItem).toHaveBeenCalledWith('p1', 1, 1);
		expect(createLog).toHaveBeenCalledTimes(1);
		expect(createLog).toHaveBeenCalledWith(LogType.ItemUsed, 'p1', 1, 1, 1);
		expect(dinozDao.updateDinoz).toHaveBeenCalledWith(1, { fight: true, gather: true });
	});
	it('grants no action when the potion was consumed by a concurrent request', async () => {
		vi.mocked(playerDao.ownsDinoz).mockResolvedValue(true as never);
		vi.mocked(dinozDao.getIrmaUsageInfo).mockResolvedValue({
			id: 1,
			fight: false,
			gather: false,
			remaining: 0,
			followers: [],
			player: { id: 'p1', items: [{ itemId: 1, quantity: 1 }] }
		} as never);
		vi.mocked(playerItemDao.consumeItem).mockResolvedValue(false as never);
		vi.mocked(createLog).mockClear();
		await expect(useIrma(req({ id: '1' }))).rejects.toThrow('notEnoughIrma');
		expect(dinozDao.updateDinoz).not.toHaveBeenCalled();
		expect(createLog).not.toHaveBeenCalled();
	});
	it('uses a free action without consuming any potion', async () => {
		vi.mocked(playerDao.ownsDinoz).mockResolvedValue(true as never);
		vi.mocked(dinozDao.getIrmaUsageInfo).mockResolvedValue({
			id: 1,
			fight: false,
			gather: false,
			remaining: 1,
			followers: [],
			player: { id: 'p1', items: [] }
		} as never);
		vi.mocked(dinozDao.consumeRemainingAction).mockResolvedValue(true as never);
		vi.mocked(createLog).mockClear();
		const result = await useIrma(req({ id: '1' }));
		expect(result.value).toBe(0);
		expect(playerItemDao.consumeItem).not.toHaveBeenCalled();
		expect(createLog).not.toHaveBeenCalled();
	});
	it('falls back on a potion when a concurrent request took the free action', async () => {
		vi.mocked(playerDao.ownsDinoz).mockResolvedValue(true as never);
		vi.mocked(dinozDao.getIrmaUsageInfo).mockResolvedValue({
			id: 1,
			fight: false,
			gather: false,
			remaining: 1,
			followers: [],
			player: { id: 'p1', items: [{ itemId: 1, quantity: 1 }] }
		} as never);
		vi.mocked(dinozDao.consumeRemainingAction).mockResolvedValue(false as never);
		vi.mocked(playerItemDao.consumeItem).mockResolvedValue(true as never);
		const result = await useIrma(req({ id: '1' }));
		expect(result.value).toBe(1);
		expect(playerItemDao.consumeItem).toHaveBeenCalledWith('p1', 1, 1);
	});
	it('never treats a negative action counter as a free action', async () => {
		vi.mocked(playerDao.ownsDinoz).mockResolvedValue(true as never);
		vi.mocked(dinozDao.getIrmaUsageInfo).mockResolvedValue({
			id: 1,
			fight: false,
			gather: false,
			remaining: -1,
			followers: [],
			player: { id: 'p1', items: [] }
		} as never);
		await expect(useIrma(req({ id: '1' }))).rejects.toThrow('notEnoughIrma');
		expect(dinozDao.updateDinoz).not.toHaveBeenCalled();
	});
	it('throws when not enough irma', async () => {
		vi.mocked(playerDao.ownsDinoz).mockResolvedValue(true as never);
		vi.mocked(dinozDao.getIrmaUsageInfo).mockResolvedValue({
			id: 1,
			fight: false,
			gather: false,
			remaining: 0,
			followers: [],
			player: { id: 'p1', items: [] }
		} as never);
		await expect(useIrma(req({ id: '1' }))).rejects.toThrow('notEnoughIrma');
	});
});

describe('betaMove', () => {
	const makeDinoz = (dinozOverrides = {}) => ({
		id: 1,
		life: 100,
		fight: true,
		gather: true,
		leaderId: null,
		unavailableReason: null,
		canChangeName: false,
		concentration: null,
		status: [],
		...dinozOverrides
	});
	const fightablePlayer = (dinozOverrides = {}, extraDinoz = []) => ({
		id: 'p1',
		items: [],
		rewards: [],
		quests: [],
		ranking: null,
		dinoz: [makeDinoz(dinozOverrides), ...extraDinoz]
	});

	it('moves the dinoz and fights monsters at the destination', async () => {
		vi.mocked(dinozDao.getDinozFightDataRequest).mockResolvedValue(fightablePlayer() as never);
		vi.mocked(movementListener).mockResolvedValue(false as never);
		vi.mocked(fightService.fightMonstersAtPlace).mockResolvedValue({ result: true, fighters: [] } as never);
		const result = await betaMove(req({}, { dinozId: 1, placeId: 2 }));
		expect(result).toBeDefined();
		expect(dinozDao.updateMultipleDinoz).toHaveBeenCalled();
	});

	it('does not move nor fight when a concurrent request already spent the fight action', async () => {
		vi.mocked(dinozDao.getDinozFightDataRequest).mockResolvedValue(fightablePlayer() as never);
		vi.mocked(dinozDao.claimDinozActions).mockResolvedValue(false);
		await expect(betaMove(req({}, { dinozId: 1, placeId: 2 }))).rejects.toThrow('missingIrma');
		expect(fightService.fightMonstersAtPlace).not.toHaveBeenCalled();
		expect(dinozDao.updateMultipleDinoz).not.toHaveBeenCalled();
	});

	it('throws when the dinoz is unavailable', async () => {
		vi.mocked(dinozDao.getDinozFightDataRequest).mockResolvedValue(
			fightablePlayer({ unavailableReason: 'frozen' }) as never
		);
		await expect(betaMove(req({}, { dinozId: 1, placeId: 2 }))).rejects.toThrow('not able to move');
	});

	it('throws when the dinoz is locked on the clan championship board', async () => {
		vi.mocked(dinozDao.getDinozFightDataRequest).mockResolvedValue(
			fightablePlayer({ unavailableReason: UnavailableReason.clanChampionship }) as never
		);
		await expect(betaMove(req({}, { dinozId: 1, placeId: 2 }))).rejects.toThrow('not able to move');
	});

	it('throws when a dinoz is unavailable', async () => {
		const unavailableReasons = Object.values(UnavailableReason);
		for (const u of unavailableReasons) {
			vi.mocked(dinozDao.getDinozFightDataRequest).mockResolvedValue(
				fightablePlayer({}, [makeDinoz({ unavailableReason: u })]) as never
			);
			await expect(betaMove(req({}, { dinozId: 1, placeId: 2 }))).rejects.toThrow('error.teamNotAvailable');
		}
	});

	it('throws when a follower is dead', async () => {
		vi.mocked(dinozDao.getDinozFightDataRequest).mockResolvedValue(
			fightablePlayer({}, [makeDinoz({ life: 0 })]) as never
		);
		await expect(betaMove(req({}, { dinozId: 1, placeId: 2 }))).rejects.toThrow('error.teamNotAvailable');
	});

	it('throws when the destination does not exist', async () => {
		vi.mocked(dinozDao.getDinozFightDataRequest).mockResolvedValue(fightablePlayer() as never);
		await expect(betaMove(req({}, { dinozId: 1, placeId: 999999 }))).rejects.toThrow('the void');
	});
});

describe('digWithDinoz', () => {
	it('digs and rewards gold when no treasure matches', async () => {
		vi.mocked(dinozDao.getDinozFicheRequest).mockResolvedValue({
			dinoz: [{ id: 1, placeId: 1, status: [{ statusId: DinozStatusId.SHOVEL }] }]
		} as never);
		const result = await digWithDinoz(req({ id: '1' }));
		expect(rewarder).toHaveBeenCalled();
		expect(result.rewards.length).toBeGreaterThan(0);
	});

	it('throws when the dinoz cannot dig', async () => {
		vi.mocked(dinozDao.getDinozFicheRequest).mockResolvedValue({
			dinoz: [{ id: 1, placeId: 1, status: [] }]
		} as never);
		await expect(digWithDinoz(req({ id: '1' }))).rejects.toThrow('cannot dig');
	});

	it('throws when the player is not found', async () => {
		vi.mocked(dinozDao.getDinozFicheRequest).mockResolvedValue(null as never);
		await expect(digWithDinoz(req({ id: '1' }))).rejects.toThrow('playerNotFound');
	});

	it('refuses a dinoz locked on the clan championship board', async () => {
		vi.mocked(dinozDao.getDinozFicheRequest).mockResolvedValue({
			dinoz: [
				{
					id: 1,
					placeId: 1,
					status: [{ statusId: DinozStatusId.SHOVEL }],
					unavailableReason: UnavailableReason.clanChampionship
				}
			]
		} as never);
		await expect(digWithDinoz(req({ id: '1' }))).rejects.toThrow('UnavailableReason.clanChampionship');
		expect(rewarder).not.toHaveBeenCalled();
	});
});

describe('gather', () => {
	const gatherPlayer = (overrides = {}) => ({
		id: 'p1',
		shopKeeper: false,
		dailyGridRewards: 5,
		items: [],
		ingredients: [],
		dinoz: [{ id: 1, placeId: 1, gather: true }],
		...overrides
	});
	beforeEach(() => {
		// FISH gather (type 0) at the dinoz's place.
		vi.mocked(DinozUtils.actualPlace).mockReturnValue({ placeId: 1, gather: 0, specialGather: undefined } as never);
		vi.mocked(checkCondition).mockReturnValue(true as never);
		vi.mocked(dinozDao.getDinozGatherData).mockResolvedValue(gatherPlayer() as never);
		vi.mocked(getCommonGatherInfo).mockResolvedValue([] as never);
		vi.mocked(createGrid).mockResolvedValue({ id: 'g1', grid: [1, 2, 3, 4, 5], place: 1, type: 0 } as never);
		vi.mocked(updateGrid).mockResolvedValue({ id: 'g1', grid: [1, 2, 3, 4, 5], place: 1, type: 0 } as never);
	});

	it('getGatherGrid returns a hidden grid', async () => {
		const result = await getGatherGrid(req({ id: '1', type: 'fish' }));
		expect(result.gatherType).toBe('fish');
		expect(result.gatherTurn).toBe(3);
	});

	it('getGatherGrid regenerates a finished grid without logging a gather', async () => {
		vi.mocked(getCommonGatherInfo).mockResolvedValue([
			{ id: 'g1', grid: [-1, -1, -1, -1, -1], place: 1, type: 0 }
		] as never);
		vi.mocked(updateGrid).mockClear();
		vi.mocked(createLog).mockClear();
		await getGatherGrid(req({ id: '1', type: 'fish' }));
		expect(updateGrid).toHaveBeenCalledTimes(1);
		expect(createLog).not.toHaveBeenCalledWith(LogType.Gather, expect.anything(), expect.anything());
	});

	it('getGatherGrid refuses a dinoz locked on the clan championship board', async () => {
		vi.mocked(dinozDao.getDinozGatherData).mockResolvedValue(
			gatherPlayer({
				dinoz: [{ id: 1, placeId: 1, gather: true, unavailableReason: UnavailableReason.clanChampionship }]
			}) as never
		);
		await expect(getGatherGrid(req({ id: '1', type: 'fish' }))).rejects.toThrow('UnavailableReason.clanChampionship');
	});

	it('gatherWithDinoz refuses a dinoz locked on the clan championship board', async () => {
		vi.mocked(dinozDao.getDinozGatherData).mockResolvedValue(
			gatherPlayer({
				dinoz: [{ id: 1, placeId: 1, gather: true, unavailableReason: UnavailableReason.clanChampionship }]
			}) as never
		);
		const r = makeRequest({ params: { id: '1' }, body: { type: 'fish', box: [0] } });
		await expect(gatherWithDinoz(r)).rejects.toThrow('UnavailableReason.clanChampionship');
		expect(updateGrid).not.toHaveBeenCalled();
	});

	it('getGatherGrid throws for an unknown grid type', async () => {
		await expect(getGatherGrid(req({ id: '1', type: 'nonexistent' }))).rejects.toThrow("doesn't exist");
	});

	it('gatherWithDinoz opens boxes and consumes the action', async () => {
		vi.mocked(getCommonGatherInfo).mockResolvedValue([{ id: 'g1', grid: [1, 2, 3, 4, 5], place: 1, type: 0 }] as never);
		const r = makeRequest({ params: { id: '1' }, body: { type: 'fish', box: [0] } });
		vi.mocked(createLog).mockClear();
		const result = await gatherWithDinoz(r);
		expect(result).toBeDefined();
		expect(updateGrid).toHaveBeenCalled();
		expect(vi.mocked(createLog).mock.calls.filter(c => c[0] === LogType.Gather)).toEqual([[LogType.Gather, 'p1', 1]]);
	});

	it('gatherWithDinoz spends the gather action before any reward', async () => {
		vi.mocked(getCommonGatherInfo).mockResolvedValue([{ id: 'g1', grid: [1, 2, 3, 4, 5], place: 1, type: 0 }] as never);
		await gatherWithDinoz(makeRequest({ params: { id: '1' }, body: { type: 'fish', box: [0] } }));
		expect(dinozDao.claimDinozActions).toHaveBeenCalledWith([1], 'p1', 'gather');
	});

	it('gatherWithDinoz grants nothing when a concurrent request already spent the action', async () => {
		vi.mocked(getCommonGatherInfo).mockResolvedValue([{ id: 'g1', grid: [1, 2, 3, 4, 5], place: 1, type: 0 }] as never);
		vi.mocked(dinozDao.claimDinozActions).mockResolvedValue(false);
		vi.mocked(updateGrid).mockClear();
		await expect(
			gatherWithDinoz(makeRequest({ params: { id: '1' }, body: { type: 'fish', box: [0] } }))
		).rejects.toThrow("don't have action to gather");
		expect(updateGrid).not.toHaveBeenCalled();
		expect(increaseIngredientQuantity).not.toHaveBeenCalled();
	});

	it('gatherWithDinoz grants item and ingredient rewards', async () => {
		vi.mocked(getCommonGatherInfo).mockResolvedValue([
			{ id: 'g1', grid: [-1, -1, -1, -1, -1], place: 1, type: 0 }
		] as never);
		vi.mocked(discoverBox).mockReturnValue({
			rewards: { item: [{ id: 3, maxQuantity: 10, price: 5 }], ingredients: [{ ingredientId: 1, maxQuantity: 10 }] },
			ingredientsAtMaxQuantity: [],
			isGridComplete: false
		} as never);
		vi.mocked(increaseIngredientQuantity).mockResolvedValue({ ingredientId: 1, quantity: 1, playerId: 'p1' } as never);
		const r = makeRequest({ params: { id: '1' }, body: { type: 'fish', box: [0] } });
		const result = await gatherWithDinoz(r);
		expect(result).toBeDefined();
		expect(increaseIngredientQuantity).toHaveBeenCalled();
	});

	describe('special gather token', () => {
		beforeEach(() => {
			vi.mocked(DinozUtils.actualPlace).mockReturnValue({
				placeId: 1,
				gather: undefined,
				specialGather: GatherType.ANNIV
			} as never);
			vi.mocked(dinozDao.getDinozGatherData).mockResolvedValue(
				gatherPlayer({ items: [{ itemId: Item.CANDLE_CARD, quantity: 1 }] }) as never
			);
			vi.mocked(getCommonGatherInfo).mockResolvedValue([
				{ id: 'g1', grid: [1, 2, 3, 4, 5], place: 1, type: GatherType.ANNIV }
			] as never);
			vi.mocked(updateGrid).mockClear();
			vi.mocked(createLog).mockClear();
		});

		it('spends the token before gathering', async () => {
			vi.mocked(playerItemDao.consumeItem).mockResolvedValue(true as never);
			const r = makeRequest({ params: { id: '1' }, body: { type: 'anniv', box: [0] } });
			await gatherWithDinoz(r);
			expect(playerItemDao.consumeItem).toHaveBeenCalledWith('p1', itemList[Item.CANDLE_CARD].itemId, 1);
			expect(updateGrid).toHaveBeenCalled();
		});

		it('gives nothing when a concurrent request spent the token first', async () => {
			vi.mocked(playerItemDao.consumeItem).mockResolvedValue(false as never);
			const r = makeRequest({ params: { id: '1' }, body: { type: 'anniv', box: [0] } });
			await expect(gatherWithDinoz(r)).rejects.toThrow('needed token');
			expect(updateGrid).not.toHaveBeenCalled();
			expect(createLog).not.toHaveBeenCalled();
		});
	});

	it('gatherWithDinoz throws when no grid exists', async () => {
		vi.mocked(getCommonGatherInfo).mockResolvedValue([] as never);
		const r = makeRequest({ params: { id: '1' }, body: { type: 'fish', box: [0] } });
		await expect(gatherWithDinoz(r)).rejects.toThrow('generated any grid');
	});
});

describe('frozeDinoz', () => {
	describe('input validation', () => {
		it('frozeDinoz throws if Dinoz not found', async () => {
			vi.mocked(dinozDao.checkFrozenDinoz).mockResolvedValue(null);
			await expect(frozeDinoz(req({ id: '1' }))).rejects.toThrow('dinozNotFound');
		});

		it('frozeDinoz throws if Dinoz not owned', async () => {
			vi.mocked(dinozDao.checkFrozenDinoz).mockResolvedValue({
				placeId: 1,
				leaderId: null,
				followers: [],
				unavailableReason: null,
				player: { id: 'p2' }
			} as never);
			await expect(frozeDinoz(req({ id: '1' }))).rejects.toThrow('error.notYourDinoz');
		});

		it('frozeDinoz throws when not at the right place', async () => {
			vi.mocked(dinozDao.checkFrozenDinoz).mockResolvedValue({
				placeId: 1,
				leaderId: null,
				followers: [],
				unavailableReason: null,
				player: { id: 'p1' }
			} as never);
			await expect(frozeDinoz(req({ id: '1' }))).rejects.toThrow('dinozWrongLocation');
		});

		it('frozeDinoz throws if Dinoz unavailable', async () => {
			const unavailableReasons = Object.values(UnavailableReason);
			for (const u of unavailableReasons) {
				vi.mocked(dinozDao.checkFrozenDinoz).mockResolvedValue({
					placeId: PlaceEnum.GORGES_PROFONDES,
					leaderId: null,
					followers: [],
					unavailableReason: u,
					player: { id: 'p1' }
				} as never);
				await expect(frozeDinoz(req({ id: '1' }))).rejects.toThrow('error.dinozNotAvailable');
			}
		});
	});

	describe('processing validation', () => {
		it('frozeDinoz - normal flow', async () => {
			vi.mocked(playerDao.ownsDinoz).mockResolvedValue(true as never);
			vi.mocked(dinozDao.checkFrozenDinoz).mockResolvedValue({
				placeId: PlaceEnum.GORGES_PROFONDES,
				leaderId: null,
				followers: [],
				unavailableReason: null,
				player: { id: 'p1' }
			} as never);
			await frozeDinoz(req({ id: '1' }));
			expect(dinozDao.updateDinoz).toHaveBeenCalledWith(
				1,
				expect.objectContaining({ unavailableReason: UnavailableReason.frozen })
			);
		});

		it('frozeDinoz - disband group if leading', async () => {
			const FOLLOWERS = [{ id: 10 }, { id: 11 }, { id: 12 }];
			vi.mocked(playerDao.ownsDinoz).mockResolvedValue(true as never);
			vi.mocked(dinozDao.checkFrozenDinoz).mockResolvedValue({
				placeId: PlaceEnum.GORGES_PROFONDES,
				leaderId: null,
				followers: FOLLOWERS,
				unavailableReason: null,
				player: { id: 'p1' }
			} as never);
			await frozeDinoz(req({ id: '1' }));
			let nthCall = 1;
			FOLLOWERS.forEach(f => {
				expect(dinozDao.updateDinoz).toHaveBeenNthCalledWith(nthCall, f.id, {
					leader: { disconnect: true }
				});
				nthCall++;
			});
			expect(dinozDao.updateDinoz).toHaveBeenNthCalledWith(
				nthCall,
				1,
				expect.objectContaining({ unavailableReason: UnavailableReason.frozen })
			);
		});

		it('frozeDinoz - leave group if following', async () => {
			vi.mocked(playerDao.ownsDinoz).mockResolvedValue(true as never);
			vi.mocked(dinozDao.checkFrozenDinoz).mockResolvedValue({
				placeId: PlaceEnum.GORGES_PROFONDES,
				leaderId: 123,
				followers: [],
				unavailableReason: null,
				player: { id: 'p1' }
			} as never);
			await frozeDinoz(req({ id: '1' }));
			expect(dinozDao.updateDinoz).toHaveBeenNthCalledWith(1, 1, {
				leader: { disconnect: true }
			});
			expect(dinozDao.updateDinoz).toHaveBeenNthCalledWith(
				2,
				1,
				expect.objectContaining({ unavailableReason: UnavailableReason.frozen })
			);
		});
	});
});

describe('unfrozeDinoz', () => {
	describe('input validation', () => {
		it('frozeDinoz throws if Dinoz not found', async () => {
			vi.mocked(dinozDao.checkFrozenDinoz).mockResolvedValue(null);
			await expect(unfrozeDinoz(req({ id: '1' }))).rejects.toThrow('dinozNotFound');
		});

		it('frozeDinoz throws if Dinoz not owned', async () => {
			vi.mocked(dinozDao.checkFrozenDinoz).mockResolvedValue({
				placeId: 1,
				leaderId: null,
				followers: [],
				unavailableReason: null,
				player: { id: 'p2' }
			} as never);
			await expect(unfrozeDinoz(req({ id: '1' }))).rejects.toThrow('error.notYourDinoz');
		});

		it('unfrozeDinoz throws if Dinoz available', async () => {
			vi.mocked(dinozDao.checkFrozenDinoz).mockResolvedValue({
				unavailableReason: null,
				player: { id: 'p1' }
			} as never);
			await expect(unfrozeDinoz(req({ id: '1' }))).rejects.toThrow('error.dinozNotAvailable');
		});

		it('unfrozeDinoz throws if Dinoz not available and not frozen', async () => {
			vi.mocked(playerDao.ownsDinoz).mockResolvedValue(true as never);
			const unavailableReasons = Object.values(UnavailableReason).filter(u => u !== UnavailableReason.frozen);
			for (const u of unavailableReasons) {
				vi.mocked(dinozDao.checkFrozenDinoz).mockResolvedValue({
					unavailableReason: u,
					player: { id: 'p1' }
				} as never);
				await expect(unfrozeDinoz(req({ id: '1' }))).rejects.toThrow('error.dinozNotAvailable');
			}
		});
	});

	describe('processing validation', () => {
		it('unfrozeDinoz starts unfreezing', async () => {
			vi.mocked(playerDao.ownsDinoz).mockResolvedValue(true as never);
			vi.mocked(dinozDao.checkFrozenDinoz).mockResolvedValue({
				unavailableReason: UnavailableReason.frozen,
				player: { id: 'p1' }
			} as never);
			vi.mocked(dinozDao.getActiveDinoz).mockResolvedValue([] as never);
			vi.mocked(dinozDao.claimDinozForUnfreeze).mockResolvedValue(true);
			const before = Date.now();
			await unfrozeDinoz(req({ id: '1' }));
			const until = vi.mocked(dinozDao.claimDinozForUnfreeze).mock.calls[0][2];
			expect(dinozDao.claimDinozForUnfreeze).toHaveBeenCalledWith(1, 'p1', expect.any(Date));
			expect(until.getTime() - before).toBeGreaterThanOrEqual(UNFREEZE_DURATION);
			expect(until.getTime() - Date.now()).toBeLessThanOrEqual(UNFREEZE_DURATION);
			// The end of the timer is scheduled and makes the dinoz available again
			expect(scheduleJob).toHaveBeenCalledWith('unfreeze_1', until, expect.any(Function));
			await vi.mocked(scheduleJob).mock.calls[0][2]();
			expect(dinozDao.finishDinozUnfreeze).toHaveBeenCalledWith(1);
		});

		it('unfrozeDinoz refuses a dinoz unfrozen by a concurrent request', async () => {
			vi.mocked(dinozDao.checkFrozenDinoz).mockResolvedValue({
				unavailableReason: UnavailableReason.frozen,
				player: { id: 'p1' }
			} as never);
			vi.mocked(dinozDao.getActiveDinoz).mockResolvedValue([] as never);
			vi.mocked(dinozDao.claimDinozForUnfreeze).mockResolvedValue(false);
			await expect(unfrozeDinoz(req({ id: '1' }))).rejects.toThrow('error.dinozNotAvailable');
			expect(scheduleJob).not.toHaveBeenCalled();
		});
	});
});

describe('scheduleDinozEndOfUnavailability', () => {
	it('schedules the end of a pending unfreezing after a restart', async () => {
		const until = new Date(Date.now() + 10 * 60 * 1000);
		vi.mocked(dinozDao.getAllUnavailableUntil).mockResolvedValue([
			{ id: 3, unavailableReason: UnavailableReason.unfreezing, unavailableUntil: until }
		] as never);
		await scheduleDinozEndOfUnavailability();
		expect(scheduleJob).toHaveBeenCalledWith('unfreeze_3', until, expect.any(Function));
		await vi.mocked(scheduleJob).mock.calls[0][2]();
		expect(dinozDao.finishDinozUnfreeze).toHaveBeenCalledWith(3);
	});
});

describe('restDinoz', () => {
	describe('input validation', () => {
		it('restDinoz throws if Dinoz not owned', async () => {
			vi.mocked(playerDao.ownsDinoz).mockResolvedValue(false as never);
			await expect(restDinoz(req({ id: '1' }, { start: true }))).rejects.toThrow('error.notYourDinoz');
		});

		it('restDinoz throws if Dinoz not found', async () => {
			vi.mocked(playerDao.ownsDinoz).mockResolvedValue(true as never);
			vi.mocked(dinozDao.checkRestDinoz).mockResolvedValue(null);
			await expect(restDinoz(req({ id: '1' }, { start: true }))).rejects.toThrow('dinozNotFound');
		});

		it('restDinoz (start) throws if Dinoz is not available', async () => {
			vi.mocked(playerDao.ownsDinoz).mockResolvedValue(true as never);
			const unavailableReasons = Object.values(UnavailableReason);
			for (const u of unavailableReasons) {
				vi.mocked(dinozDao.checkRestDinoz).mockResolvedValue({ unavailableReason: u } as never);
				await expect(restDinoz(req({ id: '1' }, { start: true }))).rejects.toThrow('error.dinozNotAvailable');
			}
		});

		it('restDinoz (stop) throws if Dinoz is available or not resting', async () => {
			vi.mocked(playerDao.ownsDinoz).mockResolvedValue(true as never);
			vi.mocked(dinozDao.checkRestDinoz).mockResolvedValue({ unavailableReason: null } as never);
			await expect(restDinoz(req({ id: '1' }, { start: false }))).rejects.toThrow('error.dinozNotAvailable');
			const unavailableReasons = Object.values(UnavailableReason).filter(u => u !== UnavailableReason.resting);
			for (const u of unavailableReasons) {
				vi.mocked(dinozDao.checkRestDinoz).mockResolvedValue({ unavailableReason: u } as never);
				await expect(restDinoz(req({ id: '1' }, { start: true }))).rejects.toThrow('error.dinozNotAvailable');
			}
		});
	});

	describe('processing validation', () => {
		it('restDinoz starts and stops resting', async () => {
			vi.mocked(playerDao.ownsDinoz).mockResolvedValue(true as never);
			// Start rest works if available
			vi.mocked(dinozDao.setRestingState).mockResolvedValue(true);
			vi.mocked(dinozDao.checkRestDinoz).mockResolvedValue({ unavailableReason: null, life: 10 } as never);
			await restDinoz(req({ id: '1' }, { start: true }));
			expect(dinozDao.setRestingState).toHaveBeenCalledWith(1, 'p1', true);
			// Stop rest works if resting
			vi.mocked(dinozDao.checkRestDinoz).mockResolvedValue({ unavailableReason: UnavailableReason.resting } as never);
			await restDinoz(req({ id: '1' }, { start: false }));
			expect(dinozDao.setRestingState).toHaveBeenCalledWith(1, 'p1', false);
		});

		it('restDinoz refuses to start resting a dead dinoz', async () => {
			vi.mocked(playerDao.ownsDinoz).mockResolvedValue(true as never);
			vi.mocked(dinozDao.checkRestDinoz).mockResolvedValue({ unavailableReason: null, life: 0 } as never);
			vi.mocked(DinozUtils.isAlive).mockReturnValue(false as never);
			await expect(restDinoz(req({ id: '1' }, { start: true }))).rejects.toThrow('dead');
			expect(dinozDao.setRestingState).not.toHaveBeenCalled();
		});

		it('restDinoz fails when the state changed since it was read', async () => {
			vi.mocked(playerDao.ownsDinoz).mockResolvedValue(true as never);
			vi.mocked(dinozDao.checkRestDinoz).mockResolvedValue({ unavailableReason: null, life: 10 } as never);
			vi.mocked(dinozDao.setRestingState).mockResolvedValue(false);
			await expect(restDinoz(req({ id: '1' }, { start: true }))).rejects.toThrow('error.dinozNotAvailable');
		});
	});
});
