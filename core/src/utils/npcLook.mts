import { Npc } from '../models/npc/npc.mjs';
import { NpcLook } from '../models/npc/NpcLook.mjs';

/** Look of an NPC during a step: that of the step, completed with that of the NPC. */
export function getNpcLook(npc: Pick<Npc, 'look' | 'data'>, stepName?: string): NpcLook {
	const step = Object.values(npc.data).find(data => data.stepName === stepName);
	return { ...npc.look, ...step?.look };
}
