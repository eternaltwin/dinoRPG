import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { npcList } from '@drpg/core/models/npc/NpcList';
import { getNpcLook } from '@drpg/core/utils/npcLook';
import { describe, expect, it } from 'vitest';
import { buildTimelines, type MovieData } from '../../src/utils/npc/movie';
import { Stage } from '../../src/utils/npc/stage';

const ASSETS = fileURLToPath(new URL('../../src/assets/npc/', import.meta.url));
const read = (name: string): MovieData => JSON.parse(readFileSync(`${ASSETS}${name}.json`, 'utf8'));
const names = readdirSync(ASSETS)
	.filter(file => file.endsWith('.json'))
	.map(file => file.slice(0, -5));

describe('every animation', () => {
	it.each(names)('%s plays each of its looks', name => {
		const movie = read(name);
		const timelines = buildTimelines(movie.sprites);
		const portrait = new Stage(timelines).root.child('pnj');
		const labels = portrait ? timelines[portrait.id].map(frame => frame.label).filter(label => label) : [];

		for (const frame of [undefined, 'unknown', ...labels]) {
			const stage = new Stage(timelines, { frame, background: 1 });
			// An unknown instruction throws
			for (let i = 0; i < 300; i++) stage.tick();
			for (const clip of stage.root.withDescendants()) {
				for (const { id } of clip.objects) expect(timelines[id] ?? movie.shapes[id]).toBeDefined();
			}
		}
	});
});

describe('every NPC', () => {
	it('has a file of its own', () => {
		// Two identical files are a failed conversion, or a duplicate to replace with `display`
		const contents = readdirSync(ASSETS).map(file => readFileSync(`${ASSETS}${file}`, 'base64'));
		expect(new Set(contents).size).toBe(contents.length);
	});

	it.each(Object.values(npcList))('$name has a portrait, with the looks it asks for', npc => {
		const file = npc.display ?? npc.name;
		if (existsSync(`${ASSETS}${file}.webp`)) {
			expect(npc.look).toBeUndefined();
			return;
		}
		const timelines = buildTimelines(read(file).sprites);
		for (const { stepName } of Object.values(npc.data)) {
			const { frame, background } = getNpcLook(npc, stepName);
			const root = new Stage(timelines).root;
			if (frame) {
				const portrait = root.child('pnj');
				expect(timelines[portrait?.id ?? ''].map(({ label }) => label)).toContain(frame);
			}
			if (background) expect(root.child('bg')?.length).toBeGreaterThanOrEqual(background);
		}
	});
});
