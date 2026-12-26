import type { WarEventState } from '../../returnTypes/ClanWar.mjs';
import { DinozFiche } from '../dinoz/DinozFiche.mjs';
import { PlayerOptions } from './PlayerOptions.mjs';
import { Notification } from '../notifications/notification.mjs';
import { Skill } from '../dinoz/SkillList.mjs';
import { AdminRole } from '@drpg/prisma';

export interface PlayerCommonData {
	money: number;
	dinoz: DinozFiche[];
	id: string;
	name: string;
	clanId: number | undefined;
	clanEvent?: WarEventState;
	playerOptions: PlayerOptions;
	role: AdminRole;
	priest: boolean;
	shopkeeper: boolean;
	notifications: Notification[];
	discoveredSkills: Skill[];
	tosAccepted: boolean;
}

export interface PlayerLoginData {
	id: string;
}
