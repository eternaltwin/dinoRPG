import { Rewarder } from '../reward/Rewarder.mjs';
import { Condition } from './NpcConditions.mjs';
import { NpcLook } from './NpcLook.mjs';
import { MonsterFiche } from '../fight/MonsterFiche.mjs';

export interface NpcData {
	stepName: string; // Correspond au <phase id="speech"> du code MT
	// Alternative to stepName that can be used in `nextStep`
	alias?: string;
	nextStep: string[]; // Correspond au <a id="speech"> du code MT
	initialStep?: boolean;
	condition?: Condition;
	fight?: MonsterFiche[];
	reward?: Rewarder[];
	// To redirect to another existing step of the NPC. Equivalent to "target" in MT source xml.
	redirect?: string;
	/** Overrides the look of the NPC during this step. */
	look?: NpcLook;
}
