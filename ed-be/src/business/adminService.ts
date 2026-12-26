import { Request } from 'express';
import { assertNoClanEventOverlap, lockClanEventCreation } from './clanEventService.js';
import { scheduleClosureOfWarEvent } from './clanWarClosureService.js';
import { isClanInActiveChampionship } from './clanChampionshipService.js';
import { getDinozForDojoFight, getDinozForSkillEffect, getDinozInfoForAdmin, updateDinoz } from '../dao/dinozDao.js';
import { addMultipleSkillToDinoz, removeSkillFromDinoz } from '../dao/dinozSkillDao.js';
import { addMultipleStatusToDinoz, removeStatusFromDinoz } from '../dao/dinozStatusDao.js';
import {
	addMoney,
	Auth,
	auth,
	getPlayerInfoForAdmin,
	getEternalTwinId,
	removeMoney,
	setPlayer
} from '../dao/playerDao.js';
import { addRewardToPlayer, removeRewardFromPlayer } from '../dao/playerRewardsDao.js';
import { createNotification } from '../dao/notificationDao.js';
import { addNewSecret, getAllSecretsRequest } from '../dao/secretDao.js';
import { decreaseItemQuantity, setMultipleItem } from '../dao/playerItemDao.js';
import { decreaseIngredientQuantity, increaseIngredientQuantity } from '../dao/playerIngredientDao.js';
import { decreaseQuestProgression, increaseQuestProgression } from '../dao/questsDao.js';
import { createLog } from '../dao/logDao.js';
import { ClanEventType, LogType, NotificationSeverity } from '@drpg/prisma';
import { ExpectedError } from '@drpg/core/utils/ExpectedError';
import { GLOBAL, LOGGER } from '../context.js';
import { prisma } from '../prisma.js';
import { getServerEventsSnapshot } from './serverEventService.js';
import { WsChannel } from '@drpg/core/models/serverEvents/WsChannel';
import {
	ServerEventsMonitoring,
	WsConnectionMonitoring,
	WsReadyStateName
} from '@drpg/core/models/admin/ServerEventsMonitoring';
import translate from '../utils/server/translate.js';
import { Reward, rewardList } from '@drpg/core/models/reward/RewardList';
import { calculateFightBetweenPlayers } from './fightService.js';
import { PlaceEnum } from '@drpg/core/models/enums/PlaceEnum';
import { Skill } from '@drpg/core/models/dinoz/SkillList';
import { DinozToGetFighter, STANDARD_PVP_RULES } from '@drpg/core/models/fight/FightConfiguration';
import { Item } from '@drpg/core/models/item/ItemList';
import { addMultipleUnlockableSkills, removeUnlockableSkillsFromDinoz } from '../dao/dinozSkillUnlockableDao.js';
import { skillList } from '@drpg/core/models/dinoz/SkillList';
import { applySkillToDinoz, deApplySkillFromDinoz } from '../utils/skillParser.js';
import { scheduledJobs } from 'node-schedule';
import {
	updateClanMemberRequest,
	searchClansByName,
	deleteClanRequest,
	updateClanName,
	updateClanLeader,
	deleteClanMember,
	updateClanLanguagesRequest
} from '../dao/clansDao.js';
import dayjs from 'dayjs';
import { ClanWarEventConfig, EventForm } from '@drpg/core/models/clan/clanEventConfig';
import {
	CLAN_WAR_SETTINGS_BOUNDS,
	ClanWarSettings,
	getClanWarSettings,
	lastDeclarationDate,
	sanitizeClanWarSettings
} from '@drpg/core/models/clan/clanWarSettings';
import { RewardType } from '@drpg/core/models/reward/EpicReward';
import { placeList } from '@drpg/core/models/place/PlaceList';
import TournamentManager from '../utils/tournamentManager.js';
import { OriginalGenerator } from './dungeon/original/index.js';
import { DungeonCodec } from './dungeon/DungeonCodec.js';
import { DungeonType } from '@drpg/prisma/enums';
import {
	createDungeon,
	deleteDungeon,
	getDungeonById,
	getDungeonByName,
	listDungeonsCatalog,
	updateDungeonCatalog
} from '../dao/dungeonRunDao.js';
import { seal, unseal } from '../utils/dungeonCrypto.js';
import { rollMonsters } from './dungeon/monsters.js';
import { checkScenarios, scenariosFromStruct, structFromGrid } from './dungeon/gridImport.js';
import { Monster, monsterList } from '@drpg/core/models/fight/MonsterList';
import { FightBackground, isFightBackground } from '@drpg/core/models/fight/FightBackgroundList';
import { rewarder } from '../utils/rewarder.js';
import { RewardEnum } from '@drpg/core/models/enums/Parser';
import { Rewarder } from '@drpg/core/models/reward/Rewarder';

/**
 * @summary Check if user can access the admin dashboard
 * @param req
 * @return boolean
 */
export async function getAdminDashBoard(req: Request): Promise<boolean> {
	await auth(req);
	return true;
}

// Player methods

/**
 * @summary List all information from a player
 * @param req
 * @param req.params.id {number} PlayerId
 */
export async function getPlayerData(req: Request) {
	const player = await getPlayerInfoForAdmin(req.params.id);
	if (!player) {
		throw new ExpectedError(`Player ${req.params.id} doesn't exist.`);
	}

	return player;
}

/**
 * @summary Edit a selected player
 * @param req
 * @param req.params.id {number} PlayerId
 * @param req.body.customText {string}
 * @param req.body.quetzuBought {number}
 * @param req.body.leader {boolean}
 * @param req.body.engineer {boolean}
 * @param req.body.cooker {boolean}
 * @param req.body.shopKeeper {boolean}
 * @param req.body.merchant {boolean}
 * @param req.body.priest {boolean}
 * @param req.body.teacher {boolean}
 * @param req.body.messie {boolean}
 * @param req.body.matelasseur {boolean}
 * @param req.body.role {"admin" | "beta" | "player"}
 */
export async function editPlayer(req: Request) {
	const authed = await auth(req);

	let role = req.body.role;

	const player = {
		customText: req.body.customText,
		quetzuBought: req.body.quetzuBought,
		dailyGridRewards: req.body.dailyGridRewards,
		leader: req.body.leader,
		engineer: req.body.engineer,
		cooker: req.body.cooker,
		shopKeeper: req.body.shopKeeper,
		merchant: req.body.merchant,
		priest: req.body.priest,
		teacher: req.body.teacher,
		messie: req.body.messie,
		matelasseur: req.body.matelasseur,
		role: role
	};

	await setPlayer(req.params.id, player);

	if (typeof player.customText !== 'undefined') {
		await createLog(LogType.AdminUpdatePlayer, authed.id, undefined, req.params.id, 'customText', player.customText);
	}
	if (typeof player.quetzuBought !== 'undefined') {
		await createLog(
			LogType.AdminUpdatePlayer,
			authed.id,
			undefined,
			req.params.id,
			'quetzuBought',
			player.quetzuBought
		);
	}
	if (typeof player.dailyGridRewards !== 'undefined') {
		await createLog(
			LogType.AdminUpdatePlayer,
			authed.id,
			undefined,
			req.params.id,
			'dailyGridRewards',
			player.dailyGridRewards
		);
	}
	if (typeof player.leader !== 'undefined') {
		await createLog(LogType.AdminUpdatePlayer, authed.id, undefined, req.params.id, 'leader', player.leader);
	}
	if (typeof player.engineer !== 'undefined') {
		await createLog(LogType.AdminUpdatePlayer, authed.id, undefined, req.params.id, 'engineer', player.engineer);
	}
	if (typeof player.cooker !== 'undefined') {
		await createLog(LogType.AdminUpdatePlayer, authed.id, undefined, req.params.id, 'cooker', player.cooker);
	}
	if (typeof player.shopKeeper !== 'undefined') {
		await createLog(LogType.AdminUpdatePlayer, authed.id, undefined, req.params.id, 'shopKeeper', player.shopKeeper);
	}
	if (typeof player.merchant !== 'undefined') {
		await createLog(LogType.AdminUpdatePlayer, authed.id, undefined, req.params.id, 'merchant', player.merchant);
	}
	if (typeof player.priest !== 'undefined') {
		await createLog(LogType.AdminUpdatePlayer, authed.id, undefined, req.params.id, 'priest', player.priest);
	}
	if (typeof player.teacher !== 'undefined') {
		await createLog(LogType.AdminUpdatePlayer, authed.id, undefined, req.params.id, 'teacher', player.teacher);
	}
	if (typeof player.messie !== 'undefined') {
		await createLog(LogType.AdminUpdatePlayer, authed.id, undefined, req.params.id, 'messie', player.messie);
	}
	if (typeof player.matelasseur !== 'undefined') {
		await createLog(LogType.AdminUpdatePlayer, authed.id, undefined, req.params.id, 'matelasseur', player.matelasseur);
	}
}

/**
 * @summary Add or remove gold to a player
 * @param req
 * @param req.params.id {number} PlayerId
 * @param req.body.operation {string} Operation to be realised (add or remove)
 * @param req.body.epic {number} Quantity of gold
 * @return string
 */
export async function setPlayerMoney(req: Request) {
	const authed = await auth(req);

	const player = await getEternalTwinId(req.params.id);
	if (!player) {
		throw new ExpectedError(`Player ${req.params.id} doesn't exist.`);
	}
	let newMoney = 0;
	switch (req.body.operation) {
		case 'add':
			await createLog(LogType.AdminAddMoney, authed.id, undefined, req.params.id, req.body.gold);
			newMoney = (await addMoney(req.params.id, +req.body.gold)).money;
			await createNotification(
				req.params.id,
				JSON.stringify([{ rewardType: RewardEnum.GOLD, value: +req.body.gold }] satisfies Rewarder[]),
				NotificationSeverity.reward
			);
			break;
		case 'remove':
			await createLog(LogType.AdminRemoveMoney, authed.id, undefined, req.params.id, req.body.gold);
			newMoney = (await removeMoney(req.params.id, +req.body.gold)).money;
			break;
		default:
			throw new ExpectedError(`You need to select an operation.`);
	}

	return newMoney.toString();
}

/**
 * @summary Add or remove epic reward to a player
 * @param req
 * @param req.params.id {number} PlayerId
 * @param req.body.operation {string} Operation to be realised (add or remove)
 * @param req.body.epic {number} Id of the Epic reward
 * @return void
 */
export async function givePlayerEpicReward(req: Request): Promise<void> {
	const authed = await auth(req);

	const rewardList: number[] = req.body.epicRewardId;
	switch (req.body.operation) {
		case 'add':
			await rewarder(
				rewardList.map(reward => ({
					rewardType: RewardEnum.EPIC,
					value: +reward
				})),
				[],
				req.params.id
			);

			for (const reward of rewardList) {
				await createLog(LogType.AdminAddReward, authed.id, undefined, req.params.id, reward);
			}
			break;
		case 'remove':
			const promises = rewardList.map(reward => removeRewardFromPlayer(req.params.id, +reward));
			await Promise.all(promises);

			for (const reward of rewardList) {
				await createLog(LogType.AdminRemoveReward, authed.id, undefined, req.params.id, reward);
			}
			break;
		default:
			throw new ExpectedError(`You need to select an operation.`);
	}
}

/**
 * @summary Add, remove, or modify item quantities for a player
 * @param req
 * @param req.params.id {number} PlayerId
 * @param req.body.operation {string} Operation to be realized (increase, decrease)
 * @param req.body.items {Array<{id: number, quantity: number}>} List of items and their quantities
 * @return void
 */
export async function modifyPlayerItems(req: Request): Promise<void> {
	const authed = await auth(req);

	const items: { id: number; quantity: number }[] = req.body.items;
	switch (req.body.operation) {
		case 'increase':
			const rewards: Rewarder[] = [];
			for (const item of items) {
				rewards.push({
					rewardType: RewardEnum.ITEM,
					value: item.id,
					quantity: item.quantity
				});
				await createLog(LogType.AdminAddItem, authed.id, undefined, req.params.id, item.id, item.quantity);
			}
			await rewarder(rewards, [], req.params.id);
			break;
		case 'decrease':
			for (const item of items) {
				await decreaseItemQuantity(req.params.id, item.id, item.quantity);
				await createLog(LogType.AdminRemoveItem, authed.id, undefined, req.params.id, item.id, item.quantity);
			}
			break;
		default:
			throw new ExpectedError(`You need to select a valid operation.`);
	}
}

/**
 * @summary Add, remove, or modify ingredients quantities for a player
 * @param req
 * @param req.params.id {number} PlayerId
 * @param req.body.operation {string} Operation to be realized (increase, decrease)
 * @param req.body.ingredients {Array<{id: number, quantity: number}>} List of ingredients and their quantities
 * @return void
 */
export async function modifyPlayerIngredients(req: Request): Promise<void> {
	const authed = await auth(req);

	const ingredients: { id: number; quantity: number }[] = req.body.ingredients;
	switch (req.body.operation) {
		case 'increase':
			for (const ing of ingredients) {
				await increaseIngredientQuantity(req.params.id, ing.id, ing.quantity);
				await createLog(LogType.AdminAddIngredient, authed.id, undefined, req.params.id, ing.id, ing.quantity);
			}
			break;
		case 'decrease':
			for (const ing of ingredients) {
				await decreaseIngredientQuantity(req.params.id, ing.id, ing.quantity);
				await createLog(LogType.AdminRemoveIngredient, authed.id, undefined, req.params.id, ing.id, ing.quantity);
			}
			break;
		default:
			throw new ExpectedError(`You need to select a valid operation.`);
	}
}

/**
 * @summary Update quest progression for a player
 * @param req
 * @param req.params.id {number} PlayerId
 * @param req.body.questId {number} Quest ID to be updated
 * @param req.body.progression {number} New progression value for the quest
 * @return void
 */
export async function updatePlayerQuestProgression(req: Request): Promise<void> {
	const authed = await auth(req);

	const quests: { questId: number; progression: number }[] = req.body.quests;
	// Validate questId and progression
	if (quests === undefined) {
		throw new ExpectedError(`Quest ID and progression are required.`);
	}
	switch (req.body.operation) {
		case 'increase':
			for (const q of quests) {
				await increaseQuestProgression(req.params.id, q.questId, q.progression);
				await createLog(LogType.AdminUpdateQuest, authed.id, undefined, req.params.id, q.questId, q.progression);
			}
			break;
		case 'decrease':
			for (const q of quests) {
				await decreaseQuestProgression(req.params.id, q.questId, q.progression);
				await createLog(LogType.AdminUpdateQuest, authed.id, undefined, req.params.id, q.questId, q.progression);
			}
			break;
		default:
			throw new ExpectedError(`You need to select a valid operation.`);
	}
}

// Dinoz methods

/**
 * @summary Get data of one dinoz from any player
 * @param req
 * @param req.params.id {string} PlayerId
 */
export async function getDinozDataFromPlayer(req: Request) {
	const dinoz = await getDinozInfoForAdmin(+req.params.id);
	if (!dinoz) {
		throw new ExpectedError('Dinoz not found');
	}
	return {
		...dinoz,
		items: dinoz.items.map(i => i.itemId),
		skills: dinoz.skills.map(s => s.skillId),
		status: dinoz.status.map(s => s.statusId),
		unlockableSkills: dinoz.unlockableSkills.map(s => s.skillId)
	};
}

/**
 * @summary Edit most of the element from a dinoz
 * @param req
 * @param req.params.id {string} DinozId
 * @param req.body.name {string} New Dinoz name
 * @param req.body.unavailableReason {string} Dinoz is unavailable or not
 * @param req.body.unavailableReasonOperation {string} Operation done to unavailableReason (add or remove)
 * @param req.body.level {number} New Dinoz level
 * @param req.body.placeId {number} New Dinoz placeId
 * @param req.body.canChangeName {boolean} Can change its name or not
 * @param req.body.life {number} New Dinoz life
 * @param req.body.maxLife {number} New Dinoz maximum life
 * @param req.body.experience {number} New Dinoz experience
 * @param req.body.nbrUpFire {number} New fire up for dinoz
 * @param req.body.nbrUpWood {number} New wood up for dinoz
 * @param req.body.nbrUpWater {number} New new water up for dinoz
 * @param req.body.nbrUpLightning {number} New lightning up for dinoz
 * @param req.body.nbrUpAir {number} New air up for dinoz
 * @param req.body.addStatus {number} Status to add to the dinoz
 * @param req.body.removeStatus {number} Status to remove to the dinoz
 * @param req.body.addSkill {number} Skill to add to the dinoz
 * @param req.body.removeSkill {number} Skill to remove to the dinoz
 * @param req.body.addUnlockableSkill {number} Unlockable skill to add to the dinoz
 * @param req.body.removeUnlockableSkill {number} Unlockable skill to remove to the dinoz
 */
export async function editDinoz(req: Request) {
	const authed = await auth(req);

	let unavailableReason;

	switch (req.body.unavailableReasonOperation) {
		case 'add':
			unavailableReason = req.body.unavailableReason;
			break;
		case 'remove':
			unavailableReason = null;
			break;
		case '':
		// Do nothing
	}

	const dinoz = {
		name: req.body.name,
		canChangeName: req.body.canChangeName,
		unavailableReason: unavailableReason,
		level: req.body.level,
		placeId: req.body.placeId,
		life: req.body.life,
		maxLife: req.body.maxLife,
		experience: req.body.experience,
		nbrUpFire: req.body.nbrUpFire,
		nbrUpWood: req.body.nbrUpWood,
		nbrUpWater: req.body.nbrUpWater,
		nbrUpLightning: req.body.nbrUpLightning,
		nbrUpAir: req.body.nbrUpAir
	};

	await updateDinoz(+req.params.id, dinoz);

	if (typeof dinoz.name !== 'undefined') {
		await createLog(LogType.AdminUpdateDinoz, authed.id, +req.params.id, 'name', dinoz.name);
	}
	if (typeof dinoz.canChangeName !== 'undefined') {
		await createLog(LogType.AdminUpdateDinoz, authed.id, +req.params.id, 'canChangeName', dinoz.canChangeName);
	}
	if (typeof dinoz.unavailableReason !== 'undefined' && dinoz.unavailableReason !== null) {
		await createLog(LogType.AdminUpdateDinoz, authed.id, +req.params.id, 'unavailableReason', dinoz.unavailableReason);
	}
	if (typeof dinoz.level !== 'undefined') {
		await createLog(LogType.AdminUpdateDinoz, authed.id, +req.params.id, 'level', dinoz.level);
	}
	if (typeof dinoz.placeId !== 'undefined') {
		await createLog(LogType.AdminUpdateDinoz, authed.id, +req.params.id, 'placeId', dinoz.placeId);
	}
	if (typeof dinoz.life !== 'undefined') {
		await createLog(LogType.AdminUpdateDinoz, authed.id, +req.params.id, 'life', dinoz.life);
	}
	if (typeof dinoz.maxLife !== 'undefined') {
		await createLog(LogType.AdminUpdateDinoz, authed.id, +req.params.id, 'maxLife', dinoz.maxLife);
	}
	if (typeof dinoz.experience !== 'undefined') {
		await createLog(LogType.AdminUpdateDinoz, authed.id, +req.params.id, 'experience', dinoz.experience);
	}
	if (typeof dinoz.nbrUpFire !== 'undefined') {
		await createLog(LogType.AdminUpdateDinoz, authed.id, +req.params.id, 'nbrUpFire', dinoz.nbrUpFire);
	}
	if (typeof dinoz.nbrUpWood !== 'undefined') {
		await createLog(LogType.AdminUpdateDinoz, authed.id, +req.params.id, 'nbrUpWood', dinoz.nbrUpWood);
	}
	if (typeof dinoz.nbrUpWater !== 'undefined') {
		await createLog(LogType.AdminUpdateDinoz, authed.id, +req.params.id, 'nbrUpWater', dinoz.nbrUpWater);
	}
	if (typeof dinoz.nbrUpLightning !== 'undefined') {
		await createLog(LogType.AdminUpdateDinoz, authed.id, +req.params.id, 'nbrUpLightning', dinoz.nbrUpLightning);
	}
	if (typeof dinoz.nbrUpAir !== 'undefined') {
		await createLog(LogType.AdminUpdateDinoz, authed.id, +req.params.id, 'nbrUpAir', dinoz.nbrUpAir);
	}

	const statusListAsString: string[] = req.body.status;
	const statusList = statusListAsString.map(status => +status);
	if (statusList.length > 0 && req.body.statusOperation) {
		switch (req.body.statusOperation) {
			case 'add':
				await addMultipleStatusToDinoz(+req.params.id, statusList);

				for (const status of statusList) {
					await createLog(LogType.AdminAddStatus, authed.id, +req.params.id, status);
				}
				break;
			case 'remove':
				for (const status of statusList) {
					await removeStatusFromDinoz(parseInt(req.params.id), status);

					await createLog(LogType.AdminRemoveStatus, authed.id, +req.params.id, status);
				}
				break;
			default:
				throw new ExpectedError(`You need to select an operation.`);
		}
	}

	const skillsToHandle: number[] = req.body.skills;
	if (skillsToHandle.length > 0 && req.body.skillOperation) {
		const dinozId = +req.params.id;
		const dinoz = await getDinozForSkillEffect(dinozId);

		if (!dinoz) {
			throw new ExpectedError(`Dinoz ${dinozId} does not exist`);
		}

		switch (req.body.skillOperation) {
			case 'add':
				await addMultipleSkillToDinoz(dinozId, skillsToHandle);

				for (const skill of skillsToHandle) {
					const skillDetail = Object.values(skillList).find(s => s.id === skill);
					if (!skillDetail) {
						throw new ExpectedError(`Skill ${skill} doesn't exist.`);
					}
					if (skillDetail.effects) {
						const updates = applySkillToDinoz(skillDetail.effects, dinoz);
						await updateDinoz(dinozId, updates);
					}
					await createLog(LogType.AdminAddSkill, authed.id, dinozId, skill);
				}
				break;
			case 'remove':
				const promises = skillsToHandle.map(skill => removeSkillFromDinoz(dinozId, skill));
				await Promise.all(promises);

				for (const skill of skillsToHandle) {
					const skillDetail = Object.values(skillList).find(s => s.id === skill);
					if (!skillDetail) {
						throw new ExpectedError(`Skill ${skill} doesn't exist.`);
					}
					if (skillDetail.effects) {
						const updates = deApplySkillFromDinoz(skillDetail.effects, dinoz);
						await updateDinoz(dinozId, updates);
					}
					await createLog(LogType.AdminRemoveSkill, authed.id, dinozId, skill);
				}
				break;
			default:
				throw new ExpectedError(`You need to select an operation.`);
		}
	}

	const unlockableSkillList: number[] = req.body.unlockableSkills;
	if (unlockableSkillList.length > 0 && req.body.unlockableSkillOperation) {
		switch (req.body.unlockableSkillOperation) {
			case 'add':
				const unlockableSkillListData = unlockableSkillList.map(s => ({
					skillId: s,
					dinozId: +req.params.id
				}));
				await addMultipleUnlockableSkills(unlockableSkillListData);

				for (const skill of unlockableSkillList) {
					await createLog(LogType.AdminAddUnlockableSkill, authed.id, +req.params.id, skill);
				}
				break;
			case 'remove':
				await removeUnlockableSkillsFromDinoz(+req.params.id, unlockableSkillList);

				for (const skill of unlockableSkillList) {
					await createLog(LogType.AdminRemoveUnlockableSkill, authed.id, +req.params.id, skill);
				}
				break;
			default:
				throw new ExpectedError(`You need to select an operation.`);
		}
	}
}

// Other methods

/**
 * @summary Get all secrets stored
 */
export async function getAllSecrets() {
	const secrets = await getAllSecretsRequest();
	const response = secrets.map(secret => {
		return {
			key: secret.key,
			value: secret.value
		};
	});
	return response;
}

/**
 * @summary Add a secret to the store
 */
export async function addSecret(req: Request) {
	const authed = await auth(req);

	await addNewSecret({
		key: req.body.key,
		value: req.body.value
	});
	const secrets = await getAllSecretsRequest();

	await createLog(LogType.AdminUpdateSecret, authed.id, undefined, req.body.key, req.body.value);

	return secrets;
}

/**
 * Wipes the game (not the players) and gives every player a fresh start. Refused in production: one call of
 * an admin session would erase everything. The wipe runs in one transaction, so a failure leaves the game as
 * it was and stops before the players are reset.
 */
export async function truncateAll(req: Request) {
	const authed = await auth(req);
	if (GLOBAL.config.isProduction) {
		LOGGER.error(`${authed.id} attempted to truncate the game in production!`);
		throw new ExpectedError(`Forbidden in production`);
	}
	const superAdmin = authed.id === GLOBAL.config.administrator;
	if (!superAdmin) {
		LOGGER.error(`${authed.id} attempted to truncate the game !`);
		throw new ExpectedError(`Forbiden for you`);
	}

	// Raw BEGIN/COMMIT statements could each run on another connection of the pool: an interactive transaction
	// keeps every statement on its own connection, and rolls everything back if one fails
	await prisma.$transaction(
		async tx => {
			await tx.$executeRaw`SET CONSTRAINTS ALL DEFERRED;`;

			await tx.$executeRaw`TRUNCATE TABLE "Clan" CASCADE;`;
			await tx.$executeRaw`TRUNCATE TABLE "Conversation" CASCADE;`;
			await tx.$executeRaw`DELETE FROM dinoz;`;
			await tx.$executeRaw`TRUNCATE TABLE dojo CASCADE;`;
			await tx.$executeRaw`TRUNCATE TABLE "FBTournament" CASCADE;`;
			await tx.$executeRaw`TRUNCATE TABLE "FightArchive" CASCADE;`;
			await tx.$executeRaw`TRUNCATE TABLE gamedinoz CASCADE;`;
			await tx.$executeRaw`TRUNCATE TABLE "Log" CASCADE;`;
			await tx.$executeRaw`DELETE FROM "Moderation";`;
			await tx.$executeRaw`TRUNCATE TABLE news;`;
			await tx.$executeRaw`TRUNCATE TABLE "Notification" CASCADE;`;
			await tx.$executeRaw`TRUNCATE TABLE "Offer" CASCADE;`;
			await tx.$executeRaw`TRUNCATE TABLE "Pantheon" CASCADE;`;
			await tx.$executeRaw`TRUNCATE TABLE player_dinoz_shop CASCADE;`;
			await tx.$executeRaw`TRUNCATE TABLE player_gather CASCADE;`;
			await tx.$executeRaw`TRUNCATE TABLE player_ingredient CASCADE;`;
			await tx.$executeRaw`TRUNCATE TABLE player_item CASCADE;`;
			await tx.$executeRaw`TRUNCATE TABLE player_quest CASCADE;`;
			await tx.$executeRaw`TRUNCATE TABLE player_reward CASCADE;`;
			await tx.$executeRaw`TRUNCATE TABLE "playerTracking" CASCADE;`;
			await tx.$executeRaw`TRUNCATE TABLE "Tournament" CASCADE;`;
			await tx.$executeRaw`TRUNCATE TABLE "UsernameHistory";`;

			await tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE;`;
		},
		{ timeout: 120000 }
	);

	LOGGER.log('Remise à zéro du jeu effectuée');

	const players = await prisma.player.updateManyAndReturn({
		data: {
			money: 50000,
			quetzuBought: 0,
			leader: false,
			engineer: false,
			cooker: false,
			shopKeeper: false,
			merchant: false,
			priest: false,
			teacher: false,
			matelasseur: false,
			messie: false,
			labruteDone: false,
			dailyGridRewards: 0,
			createdDate: new Date()
		}
	});
	await prisma.ranking.updateMany({
		data: {
			dinozCount: 0,
			points: 0,
			average: 0,
			completion: 0,
			dojo: 0
		}
	});
	for (const player of players) {
		await addRewardToPlayer({
			rewardId: Reward.BETA,
			player: { connect: { id: player.id } }
		});
		await setMultipleItem([
			{
				itemId: Item.POTION_IRMA,
				quantity: 30,
				playerId: player.id
			},
			{
				itemId: Item.CLOUD_BURGER,
				quantity: 5,
				playerId: player.id
			},
			{
				itemId: Item.MEAT_PIE,
				quantity: 2,
				playerId: player.id
			},
			{
				itemId: Item.FIGHT_RATION,
				quantity: 2,
				playerId: player.id
			},
			{
				itemId: Item.HOT_BREAD,
				quantity: 1,
				playerId: player.id
			},
			{
				itemId: Item.POTION_ANGEL,
				quantity: 5,
				playerId: player.id
			}
		]);
	}
}

export async function debugFight(req: Request) {
	const seed = req.params.seed;
	let dinoz1: DinozToGetFighter[];
	let dinoz2: DinozToGetFighter[];
	let timeout = 1000;
	if (req.params.type === 'gameDinoz') {
		const d1 = await getDinozToFight(+req.params.dinoz1);
		const d2 = await getDinozToFight(+req.params.dinoz2);
		// Remove items from dinoz for the fight and set life to maxLife
		d1.skills = d1.skills.filter(
			s => s.skillId !== Skill.TROU_NOIR && s.skillId !== Skill.HYPNOSE && s.skillId !== Skill.SYLPHIDES
		);
		d1.life = d1.maxLife;
		d2.skills = d2.skills.filter(
			s => s.skillId !== Skill.TROU_NOIR && s.skillId !== Skill.HYPNOSE && s.skillId !== Skill.SYLPHIDES
		);
		d2.life = d2.maxLife;
		dinoz1 = [d1];
		dinoz2 = [d2];
	} else if (req.params.type === 'classic') {
		dinoz1 = await getDinozForDojoFight([+req.params.dinoz1]);
		dinoz2 = await getDinozForDojoFight([+req.params.dinoz2]);
	} else {
		// if (req.params.type === 'dojo')
		dinoz1 = await getDinozForDojoFight([+req.params.dinoz1]);
		dinoz2 = await getDinozForDojoFight([+req.params.dinoz2]);
		dinoz1.map(d => {
			d.items = [];
			d.life = d.maxLife;
		});
		dinoz2.map(d => {
			d.items = [];
			d.life = d.maxLife;
		});
	}

	if (req.params.type === 'dojo') {
		timeout = 100;
	}

	/*	console.log('start')
	for (let i = 0; i < 10000; i++) {
		calculateFightBetweenPlayers([dinoz1], false, [dinoz2], false, PlaceEnum.DOJO);
	}
	console.log('stop')*/

	const fight = calculateFightBetweenPlayers(
		STANDARD_PVP_RULES,
		dinoz1,
		false,
		dinoz2,
		false,
		PlaceEnum.DOJO,
		timeout,
		seed
	);
	return fight;
}

async function getDinozToFight(dinozId: number) {
	const dinoz = await prisma.gameDinoz.findUnique({
		where: { id: dinozId },
		select: {
			id: true,
			playerId: true,
			display: true,
			name: true,
			level: true,
			life: true,
			maxLife: true,
			nbrUpFire: true,
			nbrUpWood: true,
			nbrUpWater: true,
			nbrUpLightning: true,
			nbrUpAir: true,
			skills: {
				select: { skillId: true }
			}
		}
	});
	if (!dinoz) {
		throw new Error("Dinoz doesn't exist");
	}
	return { ...dinoz, status: [], items: [], catches: [] };
}

export async function getJobs() {
	const rawJobs = Object.values(scheduledJobs).map(job => {
		return {
			name: job.name,
			nextRun: job.nextInvocation()
		};
	});

	return rawJobs;
}

export async function runJob(req: Request) {
	const authed = await auth(req);
	const rawJobs = Object.values(scheduledJobs).map(job => {
		return {
			name: job.name,
			nextRun: job.nextInvocation()
		};
	});

	const targetJob = rawJobs.find(job => job.name === req.params.jobId);
	if (!targetJob) {
		throw new ExpectedError(`Job  ${req.params.jobId} not found`);
	}

	const job = scheduledJobs[targetJob.name];
	job.runOnDate(new Date());
	LOGGER.info(`Job ${job.name} has been runOnDate by ${authed.name}.`);

	return;
}

export async function getMultiIps(page: number) {
	const suspiciousIps = await prisma.playerIp.groupBy({
		by: ['ip'],
		_count: {
			playerId: true
		},
		having: {
			playerId: {
				_count: {
					gt: 5 // IPs avec plus de 5 joueurs
				}
			}
		},
		where: {
			player: {
				banCase: null
			}
		},
		orderBy: {
			_count: {
				playerId: 'desc'
			}
		},
		take: 50,
		skip: 50 * (page - 1)
	});

	const formated = suspiciousIps.map(ip => ({
		ip: ip.ip,
		count: ip._count.playerId
	}));

	return formated;
}

export async function listPlayerBehindIp(req: Request) {
	const ip = atob(req.params.ip);

	const playerList = await prisma.playerIp.findMany({
		where: {
			ip,
			player: {
				banCaseId: null
			}
		},
		select: {
			player: {
				select: {
					name: true,
					id: true,
					lastLogin: true
				}
			}
		},
		orderBy: {
			player: {
				lastLogin: 'desc'
			}
		}
	});

	return playerList.map(p => ({ name: p.player.name, id: p.player.id, lastLogin: p.player.lastLogin }));
}

/**
 * @summary Get clan details for admin panel (including members, description, and metadata)
 * @param clanId {number} The ID of the clan
 * @return {Promise<Clan | null>} The clan object
 */
export const getClanDetailsAdmin = async (clanId: number) => {
	return await prisma.clan.findUnique({
		where: { id: clanId },
		include: {
			members: {
				include: {
					player: {
						select: {
							name: true,
							id: true
						}
					}
				}
			},
			pages: true,
			ingredients: {
				select: { ingredientId: true, quantity: true }
			}
		}
	});
};

/**
 * @summary Get clan details for admin panel
 */
export async function searchClansAdmin(name: string) {
	return await searchClansByName(name);
}

/**
 * @summary Update a clan's name from admin panel
 * @param clanId {number} The ID of the clan
 * @param name {string} The new name for the clan
 * @param adminId {string} ID of the admin performing the action (for logs)
 * @return {Promise<Clan>} The updated clan object
 */
export async function updateClanNameAdmin(clanId: number, name: string, adminId: string) {
	const result = await updateClanName(clanId, name);
	await createLog(LogType.AdminUpdateClan, adminId, undefined, `Changed clan "${clanId}" name to "${name}"`);
	return result;
}

export const removeClanBannerAdmin = async (clanId: number, adminId: string) => {
	const clan = await prisma.clan.update({
		where: { id: clanId },
		data: { banner: null }
	});

	await createLog(LogType.AdminUpdateClan, adminId, undefined, clan.name, 'Banner removed');
	return clan;
};

/**
 * @summary Change the leader of a clan and update associated rights
 * @param clanId {number} The ID of the clan
 * @param newLeaderId {string} The Player ID (UUID) of the new leader
 * @param adminId {string} ID of the admin performing the action
 */
export async function setClanLeaderAdmin(clanId: number, newLeaderId: string, adminId: string) {
	await updateClanLeader(clanId, newLeaderId);
	const clanData = await getClanDetailsAdmin(clanId);

	if (clanData) {
		// Remove rights from existing leaders
		const oldLeaders = clanData.members.filter(m => m.rights.includes('LEADER') && m.playerId !== newLeaderId);
		for (const ol of oldLeaders) {
			const remainingRights = ol.rights.filter(r => r !== 'LEADER');
			await updateClanMemberRequest(ol.id, clanId, remainingRights, ol.nickname);
		}

		const member = clanData.members.find(m => m.playerId === newLeaderId);
		if (member) {
			const newRights = Array.from(new Set([...member.rights, 'LEADER', 'CAN_EDIT_BANNER', 'CAN_KICK_MEMBERS']));
			await updateClanMemberRequest(member.id, clanId, newRights, member.nickname);
		}
	}

	await createLog(
		LogType.AdminUpdateClan,
		adminId,
		undefined,
		`Set player "${newLeaderId}" as the new leader of clan "${clanId}"`
	);
}

export async function updateClanLanguagesAdmin(clanId: number, langs: any[], adminId: string) {
	const result = await updateClanLanguagesRequest(clanId, langs);
	await createLog(LogType.AdminUpdateClan, adminId, undefined, `Updated clan ${clanId} languages`);
	return result;
}

/**
 * @summary Forcefully remove a member from a clan (Admin action)
 * @param playerId {string} The Player ID to kick
 * @param adminId {string} ID of the admin performing the action (for logs)
 * @return {Promise<ClanMember>} The deleted member record
 */
export async function kickClanMemberAdmin(playerId: string, adminId: string) {
	const result = await deleteClanMember(playerId);
	await createLog(LogType.AdminUpdateClan, adminId, undefined, `Kicked player ${playerId} from their clan`);
	return result;
}

/**
 * @summary Delete a clan and all its associated data (members, messages, ingredients...)
 * @param clanId {number} The ID of the clan to destroy
 * @param adminId {string} ID of the admin performing the action (for logs)
 * @return {Promise<{id: number}>} The ID of the deleted clan
 */
export async function deleteClanAdmin(clanId: number, adminId: string) {
	if (await isClanInActiveChampionship(clanId)) {
		throw new ExpectedError(translate('clanChampionship.registeredNoDelete'));
	}
	await deleteClanRequest(clanId);
	await createLog(LogType.AdminUpdateClan, adminId, undefined, `Deleted clan ${clanId}`);
	return clanId;
}

/**
 * @summary Add or remove gold from a clan's treasure
 */
export async function updateClanTreasureGold(
	clanId: number,
	amount: number,
	operation: 'add' | 'remove',
	adminId: string
) {
	const clan = await prisma.clan.findUnique({ where: { id: clanId }, select: { treasureValue: true } });
	if (!clan) throw new Error('Clan not found');

	let newValue: number;
	if (operation === 'add') {
		newValue = clan.treasureValue + amount;
	} else {
		newValue = Math.max(0, clan.treasureValue - amount);
	}

	const updated = await prisma.clan.update({
		where: { id: clanId },
		data: { treasureValue: newValue },
		select: { treasureValue: true }
	});

	await createLog(
		LogType.AdminUpdateClan,
		adminId,
		undefined,
		`${operation === 'add' ? 'Added' : 'Removed'} ${amount} gold ${operation === 'add' ? 'to' : 'from'} clan ${clanId} treasure`
	);
	return updated;
}

/**
 * @summary Add or remove ingredients from a clan's treasure
 */
export async function updateClanTreasureIngredients(
	clanId: number,
	ingredientId: number,
	quantity: number,
	operation: 'add' | 'remove',
	adminId: string
) {
	const existing = await prisma.clanIngredient.findUnique({
		where: { ingredientId_clanId: { ingredientId, clanId } }
	});

	if (operation === 'add') {
		if (existing) {
			await prisma.clanIngredient.update({
				where: { ingredientId_clanId: { ingredientId, clanId } },
				data: { quantity: existing.quantity + quantity }
			});
		} else {
			await prisma.clanIngredient.create({
				data: { clanId, ingredientId, quantity }
			});
		}
	} else {
		if (!existing) throw new Error('Ingredient not found in clan treasure');
		const newQuantity = existing.quantity - quantity;
		if (newQuantity <= 0) {
			await prisma.clanIngredient.delete({
				where: { ingredientId_clanId: { ingredientId, clanId } }
			});
		} else {
			await prisma.clanIngredient.update({
				where: { ingredientId_clanId: { ingredientId, clanId } },
				data: { quantity: newQuantity }
			});
		}
	}

	await createLog(
		LogType.AdminUpdateClan,
		adminId,
		undefined,
		`${operation === 'add' ? 'Added' : 'Removed'} ${quantity}x ingredient ${ingredientId} ${operation === 'add' ? 'to' : 'from'} clan ${clanId} treasure`
	);

	return await prisma.clanIngredient.findMany({
		where: { clanId },
		select: { ingredientId: true, quantity: true }
	});
}

/** Reward of a tier of a war event: a clan war reward, or null for nothing. */
function checkWarReward(value: unknown, authed: Auth): Reward | null {
	if (value === undefined || value === null) return null;
	if (typeof value !== 'number' || rewardList[value as Reward]?.type !== RewardType.WAR) {
		throw new ExpectedError(translate('clanWarEvent.invalidReward', authed));
	}
	return value as Reward;
}

/** Settings tuned by the admin, each checked on its own so that the error names the wrong one. */
function checkWarSettings(input: unknown, authed: Auth): Partial<ClanWarSettings> {
	if (typeof input !== 'object' || input === null) return {};
	const settings: Partial<ClanWarSettings> = {};
	for (const key of Object.keys(CLAN_WAR_SETTINGS_BOUNDS) as (keyof ClanWarSettings)[]) {
		try {
			Object.assign(settings, sanitizeClanWarSettings({ [key]: (input as Record<string, unknown>)[key] }));
		} catch (error) {
			if (!(error instanceof RangeError)) throw error;
			throw new ExpectedError(
				translate('clanWarEvent.invalidSetting', authed, { setting: key, ...CLAN_WAR_SETTINGS_BOUNDS[key] })
			);
		}
	}
	return settings;
}

/**
 * @summary Create a clan war event
 * @param req
 * @param req.body {EventForm} the settings left out keep their default, a null reward gives nothing
 */
export async function startClanWarEvent(req: Request) {
	const authed = await auth(req);
	const { start, duration, places, winner, podium, participant, settings: settingsInput } = req.body as EventForm;

	const startTime = dayjs(start).startOf('day').toDate();
	const endTime = dayjs(startTime).add(duration, 'weeks').endOf('day').toDate();
	// Negated: an invalid date compares false
	if (!Number.isInteger(duration) || duration < 1 || !(endTime > new Date())) {
		throw new ExpectedError(translate('clanWarEvent.invalidDates', authed));
	}

	// One place is enough to play, but the castles only move with two or more
	const warPlaces = Object.values(placeList)
		.filter(place => place.warPlace && Array.isArray(places) && places.includes(place.placeId))
		.map(place => place.placeId);
	if (warPlaces.length === 0) {
		throw new ExpectedError(translate('clanWarEvent.noPlaces', authed));
	}

	const settings = checkWarSettings(settingsInput, authed);
	const rules = getClanWarSettings({ settings });
	if (rules.castleRebuildLife > rules.castleLife) {
		throw new ExpectedError(translate('clanWarEvent.rebuildLifeTooHigh', authed, { max: rules.castleLife }));
	}
	if (lastDeclarationDate(endTime, rules) <= startTime) {
		throw new ExpectedError(
			translate('clanWarEvent.tooShort', authed, { hours: rules.preparationHours + rules.warHours })
		);
	}

	const config: ClanWarEventConfig = {
		eventType: ClanEventType.war,
		rewards: {
			winner: checkWarReward(winner, authed),
			podium: checkWarReward(podium, authed),
			participant: checkWarReward(participant, authed)
		},
		fight: { defenderActiveMax: 50 },
		warPlaces,
		settings
	};

	const event = await prisma.$transaction(async tx => {
		await lockClanEventCreation(tx);
		await assertNoClanEventOverlap(startTime, tx);
		return tx.clanEvent.create({
			data: {
				eventType: ClanEventType.war,
				startDate: startTime,
				endDate: endTime,
				config: JSON.stringify(config)
			},
			select: { id: true, endDate: true }
		});
	});

	scheduleClosureOfWarEvent(event);
	await TournamentManager.postponeNextTournamentCreation(prisma, endTime);
}

export async function getOngoingEvent(req: Request) {
	const events = await prisma.clanEvent.findMany({
		where: {
			endDate: {
				gt: new Date()
			}
		}
	});
	return events.map(event => ({ ...event, config: JSON.parse(event.config) }));
}

/** Keeps only the keys the animation engine can actually render, dropping duplicates. */
function checkFightBackgrounds(value: unknown): FightBackground[] {
	if (!Array.isArray(value)) return [];
	return [...new Set(value.filter((b): b is FightBackground => typeof b === 'string' && isFightBackground(b)))];
}

export async function createSeededDungeon(req: Request) {
	const type = req.body.type ?? DungeonType.cavern;
	const name = req.body.name;
	// Approximate total level of each monster team.
	const monsterLevel = req.body.monsterLevel ?? 1;
	// body.pool (admin-picked monsters) overrides the existing dungeon's monsterPool by name,
	// so arbitrary-named / generated dungeons can still have a chosen monster set.
	const bodyPool = (Array.isArray(req.body.pool) ? req.body.pool : []).filter(
		(m: string): m is Monster => m in monsterList
	);
	const existingForPool = bodyPool.length ? null : await getDungeonByName(name);
	const pool = bodyPool.length
		? bodyPool
		: existingForPool
			? (JSON.parse(existingForPool.monsterPool) as string[])
			: [];

	const placeStart = req.body.placeStart != null && req.body.placeStart !== '' ? Number(req.body.placeStart) : null;
	const placeEnd = req.body.placeEnd != null && req.body.placeEnd !== '' ? Number(req.body.placeEnd) : null;
	let condition = '{}';
	if (req.body.condition != null && req.body.condition !== '') {
		try {
			condition = JSON.stringify(JSON.parse(req.body.condition));
		} catch {
			throw new ExpectedError('Invalid condition JSON');
		}
	}
	const isActive = req.body.isActive ?? true;
	const fightBackgrounds = JSON.stringify(checkFightBackgrounds(req.body.fightBackgrounds));

	const grid = req.body.grid;
	if (grid) {
		const d = structFromGrid(grid);
		const encoded = new DungeonCodec().encode(d);
		// BitCodec.write does not mask overflowing values — round-trip before sealing.
		if (!new DungeonCodec().decode(encoded)) throw new ExpectedError('Grid produced an invalid layout');
		// Every chest/scroll (IScenario item) needs an entry; the grid's own get keys too.
		const scenarios = scenariosFromStruct(d, checkScenarios(req.body.scenarios));
		const monsters = JSON.stringify(rollMonsters(d, pool, monsterLevel));
		const created = await createDungeon(
			seal(encoded),
			type,
			name,
			monsterLevel,
			monsters,
			JSON.stringify(scenarios),
			placeStart,
			placeEnd,
			condition,
			JSON.stringify(pool),
			isActive,
			fightBackgrounds
		);
		return { id: created.id, type: created.type };
	}

	// Custom layout: an already-encoded dungeon string (e.g. original MT format), no generation.
	const layout = req.body.layout;
	if (layout) {
		const codec = new DungeonCodec();
		if (!codec.decode(layout)) throw new ExpectedError('Invalid dungeon layout string');
		const monsters = JSON.stringify(rollMonsters(codec.d, pool, monsterLevel));
		// The layout's IScenario items index this list. The string carries their count but no text,
		// so anything the admin did not write gets the scenario_<i> key to translate — without an
		// entry the chest/scroll is silent, grants nothing and never counts as read.
		const scenarios = scenariosFromStruct(codec.d, checkScenarios(req.body.scenarios));
		const created = await createDungeon(
			seal(codec.encode()),
			type,
			name,
			monsterLevel,
			monsters,
			JSON.stringify(scenarios),
			placeStart,
			placeEnd,
			condition,
			JSON.stringify(pool),
			isActive,
			fightBackgrounds
		);
		return { id: created.id, type: created.type };
	}

	const seed = req.body.seed;
	const width = req.body.width;
	const height = req.body.height;
	const levels = req.body.level;
	const noise = req.body.noise;
	const filters = req.body.filters;
	const surface = req.body.surface;

	const d = OriginalGenerator.generate({
		width: width,
		height: height,
		levels: levels,
		noise: noise,
		filters: filters,
		surface: surface,
		seed: seed
	});
	const encoded = new DungeonCodec().encode(d);
	const monsters = JSON.stringify(rollMonsters(d, pool, monsterLevel));
	// OriginalGenerator scatters IScenario items numbered 0..n-1, which index this list.
	const scenarios = scenariosFromStruct(d, checkScenarios(req.body.scenarios));
	const created = await createDungeon(
		seal(encoded),
		type,
		name,
		monsterLevel,
		monsters,
		JSON.stringify(scenarios),
		placeStart,
		placeEnd,
		condition,
		JSON.stringify(pool),
		isActive,
		fightBackgrounds
	);
	return { id: created.id, type: created.type };
}

/** Admin view of a dungeon's catalog fields — the sealed layout (cipher/iv/tag) must never reach the client. */
export async function getDungeonAdmin(req: Request) {
	const id = req.params.id;
	const dungeon = await getDungeonById(id);
	if (!dungeon) throw new ExpectedError(`Dungeon ${id} not found`);
	const { cipher, iv, tag, ...rest } = dungeon;
	return rest;
}

export async function updateDungeonAdmin(req: Request) {
	const id = req.params.id;
	const existing = await getDungeonById(id);
	if (!existing) throw new ExpectedError(`Dungeon ${id} not found`);

	const pool = (Array.isArray(req.body.pool) ? req.body.pool : []).filter(
		(m: string): m is Monster => m in monsterList
	);
	const placeStart = req.body.placeStart != null && req.body.placeStart !== '' ? Number(req.body.placeStart) : null;
	const placeEnd = req.body.placeEnd != null && req.body.placeEnd !== '' ? Number(req.body.placeEnd) : null;
	let condition = existing.condition;
	if (req.body.condition != null) {
		try {
			condition = JSON.stringify(JSON.parse(req.body.condition));
		} catch {
			throw new ExpectedError('Invalid condition JSON');
		}
	}
	let scenarios = existing.scenarios;
	if (req.body.scenarios != null) {
		// The sealed layout is the only record of how many entries the dungeon needs, so a short
		// list is topped up with keys rather than leaving those chests/scrolls orphaned. Re-saving
		// a dungeon imported before this backfills its list.
		const codec = new DungeonCodec();
		const layout = unseal({
			cipher: Buffer.from(existing.cipher),
			iv: Buffer.from(existing.iv),
			tag: Buffer.from(existing.tag)
		});
		const rows = checkScenarios(req.body.scenarios);
		scenarios = JSON.stringify(codec.decode(layout) ? scenariosFromStruct(codec.d, rows) : rows);
	}

	return updateDungeonCatalog(id, {
		name: req.body.name ?? existing.name,
		type: req.body.type ?? existing.type,
		level: req.body.level != null ? Number(req.body.level) : existing.level,
		placeStart,
		placeEnd,
		condition,
		monsterPool: JSON.stringify(pool),
		scenarios,
		isActive: req.body.isActive ?? existing.isActive,
		fightBackgrounds:
			req.body.fightBackgrounds != null
				? JSON.stringify(checkFightBackgrounds(req.body.fightBackgrounds))
				: existing.fightBackgrounds
	});
}

export async function deleteDungeonAdmin(req: Request) {
	const id = req.params.id;
	await deleteDungeon(id);
}

export async function listDungeons() {
	return listDungeonsCatalog();
}

const toIso = (timestamp: number | null | undefined): string | null =>
	timestamp === null || timestamp === undefined ? null : new Date(timestamp).toISOString();

/** `WsClanForum.<clanId>` → `<clanId>`; null for any other channel. */
function clanIdFromChannel(channel: string | null | undefined): number | null {
	if (!channel?.startsWith(`${WsChannel.CLAN_FORUM}.`)) return null;
	const clanId = Number(channel.slice(WsChannel.CLAN_FORUM.length + 1));
	return Number.isInteger(clanId) ? clanId : null;
}

/** The live WebSocket and SSE connections, with the names of their players and clans. */
export async function getServerEventsMonitoring(): Promise<ServerEventsMonitoring> {
	const snapshot = getServerEventsSnapshot();

	const playerIds = new Set<string>();
	const clanIds = new Set<number>();
	for (const connection of snapshot.wsConnections) {
		if (connection.stats) playerIds.add(connection.stats.playerId);
	}
	for (const channel of snapshot.wsChannels) {
		channel.members.forEach(member => playerIds.add(member.playerId));
		const clanId = clanIdFromChannel(channel.channel);
		if (clanId !== null) clanIds.add(clanId);
	}
	snapshot.sseConnections.forEach(connection => playerIds.add(connection.playerId));

	const [players, clans] = await Promise.all([
		prisma.player.findMany({ where: { id: { in: [...playerIds] } }, select: { id: true, name: true } }),
		prisma.clan.findMany({ where: { id: { in: [...clanIds] } }, select: { id: true, name: true } })
	]);
	const playerNames = new Map(players.map(player => [player.id, player.name]));
	const clanNames = new Map(clans.map(clan => [clan.id, clan.name]));

	const connections: WsConnectionMonitoring[] = snapshot.wsConnections.map(connection => {
		const stats = connection.stats;
		const clanId = clanIdFromChannel(stats?.channel);
		return {
			connectionId: connection.connectionId,
			readyState: connection.readyState,
			isAlive: connection.isAlive,
			bufferedAmount: connection.bufferedAmount,
			channel: stats?.channel ?? null,
			clanId,
			clanName: clanId === null ? null : (clanNames.get(clanId) ?? null),
			playerId: stats?.playerId ?? null,
			playerName: stats ? (playerNames.get(stats.playerId) ?? null) : null,
			ip: stats?.ip ?? null,
			userAgent: stats?.userAgent ?? null,
			connectedAt: toIso(stats?.connectedAt),
			lastPingAt: toIso(stats?.lastPingAt),
			lastPongAt: toIso(stats?.lastPongAt),
			messagesIn: stats?.messagesIn ?? 0,
			messagesOut: stats?.messagesOut ?? 0,
			lastMessageInAt: toIso(stats?.lastMessageInAt),
			lastMessageOutAt: toIso(stats?.lastMessageOutAt),
			orphan: connection.orphan
		};
	});

	const byState: Record<WsReadyStateName, number> = { CONNECTING: 0, OPEN: 0, CLOSING: 0, CLOSED: 0 };
	connections.forEach(connection => byState[connection.readyState]++);

	return {
		generatedAt: new Date().toISOString(),
		wsServerRunning: snapshot.wsServerRunning,
		pendingTickets: snapshot.pendingTickets,
		ws: {
			total: connections.length,
			byState,
			uniquePlayers: new Set(connections.map(connection => connection.playerId).filter(Boolean)).size,
			channels: snapshot.wsChannels
				.map(channel => {
					const clanId = clanIdFromChannel(channel.channel);
					return {
						channel: channel.channel,
						clanId,
						clanName: clanId === null ? null : (clanNames.get(clanId) ?? null),
						members: channel.members.length,
						players: new Set(channel.members.map(member => member.playerId)).size,
						ghostMembers: channel.ghostMembers
					};
				})
				.sort((a, b) => b.members - a.members),
			connections
		},
		sse: {
			total: snapshot.sseConnections.length,
			uniquePlayers: new Set(snapshot.sseConnections.map(connection => connection.playerId)).size,
			connections: snapshot.sseConnections.map(connection => ({
				channel: connection.channel,
				playerId: connection.playerId,
				playerName: playerNames.get(connection.playerId) ?? null,
				ip: connection.ip,
				userAgent: connection.userAgent,
				connectedAt: toIso(connection.connectedAt),
				open: connection.open,
				messagesOut: connection.messagesOut,
				lastMessageOutAt: toIso(connection.lastMessageOutAt)
			}))
		}
	};
}
