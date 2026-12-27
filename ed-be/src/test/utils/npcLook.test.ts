import { npcList } from '@drpg/core/models/npc/NpcList';
import { NpcName } from '@drpg/core/models/npc/npc';
import { getNpcLook } from '@drpg/core/utils/npcLook';
import { describe, expect, it } from 'vitest';

describe('getNpcLook', () => {
	const npc = {
		look: { frame: 'stop', background: 2 },
		data: { a: { stepName: 'talk', nextStep: [], look: { frame: 'blabla' } }, b: { stepName: 'bye', nextStep: [] } }
	};

	it('completes the look of the step with that of the NPC', () => {
		expect(getNpcLook(npc, 'talk')).toEqual({ frame: 'blabla', background: 2 });
	});

	it('falls back to the look of the NPC', () => {
		expect(getNpcLook(npc, 'bye')).toEqual(npc.look);
		expect(getNpcLook(npc, 'a mission dialog')).toEqual(npc.look);
		expect(getNpcLook({ data: {} })).toEqual({});
	});

	it('dresses Sofia for the beach from her first words', () => {
		expect(getNpcLook(npcList[NpcName.sofia], 'begin')).toEqual({ frame: 'plage', background: 2 });
	});
});
