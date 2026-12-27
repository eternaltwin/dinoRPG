import { describe, expect, it } from 'vitest';
import { buildTimelines, type Instruction, type MovieData } from '../../src/utils/npc/movie';
import { Stage } from '../../src/utils/npc/stage';

/** `if (_root.frame != null) _root.pnj.gotoAndStop(_root.frame);`, as in the real files. */
const GO_TO_LOOK: Instruction[] = [
	['push', '_root'],
	['getv'],
	['push', 'frame'],
	['getm'],
	['push', null],
	['eq'],
	['if', 19],
	['push', '_root'],
	['getv'],
	['push', 'frame'],
	['getm'],
	['push', 1],
	['push', '_root'],
	['getv'],
	['push', 'pnj'],
	['getm'],
	['push', 'gotoAndStop'],
	['callm'],
	['pop']
];

/** `pnj` has 4 frames: `talk` on the 1st, `sad` on the 3rd. `eye` (3 frames) stays there all along. */
function sprites(scripts: Record<number, Instruction[]> = {}): MovieData['sprites'] {
	const frame = (n: number, ops: MovieData['sprites'][string][number]['ops'] = [], label?: string) => ({
		ops,
		label,
		as: scripts[n] && [scripts[n]]
	});
	return {
		root: [{ ops: [{ d: 1, id: 10, n: 'pnj' }], as: [GO_TO_LOOK] }],
		10: [
			frame(1, [{ d: 1, id: 20, n: 'eye' }], 'talk'),
			frame(2, [{ d: 1, mv: 1, m: [1, 0, 0, 1, 5, 0] }]),
			frame(3, [{ d: 2, id: 30 }], 'sad'),
			frame(4, [{ d: 2, id: 30, rm: 1 }])
		],
		20: [{ ops: [{ d: 1, id: 30 }] }, { ops: [] }, { ops: [] }]
	};
}
const play = (scripts?: Record<number, Instruction[]>, look = {}, random?: () => number) => {
	const stage = new Stage(buildTimelines(sprites(scripts)), look, random);
	const pnj = stage.root.child('pnj');
	if (!pnj) throw new Error('no pnj');
	return { stage, pnj };
};

describe('buildTimelines', () => {
	it('carries the objects from one frame to the next, with their changes', () => {
		const [first, second, third, fourth] = buildTimelines(sprites())[10];
		expect(first.objects).toEqual([{ d: 1, id: 20, n: 'eye', born: 0 }]);
		expect(second.objects).toEqual([{ d: 1, id: 20, n: 'eye', born: 0, m: [1, 0, 0, 1, 5, 0] }]);
		expect(third.objects.map(({ id }) => id)).toEqual([20, 30]);
		expect(fourth.objects.map(({ id }) => id)).toEqual([20]);
	});
});

describe('Stage', () => {
	it('loops, and children keep their own pace', () => {
		const { stage, pnj } = play();
		const eye = pnj.child('eye');
		const frames = Array.from({ length: 5 }, () => {
			stage.tick();
			return [pnj.frame, eye?.frame];
		});
		expect(frames).toEqual([
			[2, 2],
			[3, 3],
			[4, 1],
			[1, 2],
			[2, 3]
		]);
		expect(pnj.child('eye')).toBe(eye);
	});

	it('stops on the frame of the look, whatever its case', () => {
		const { stage, pnj } = play({}, { frame: 'SAD' });
		stage.tick();
		expect(pnj.frame).toBe(3);
	});

	it('goes on after the look when the first frame of the portrait plays', () => {
		// The script of the page, which stops, runs before that of the portrait
		const { stage, pnj } = play({ 1: [['play']] }, { frame: 'sad' });
		expect(pnj.frame).toBe(3);
		stage.tick();
		expect(pnj.frame).toBe(4);
	});

	it('plays without a look', () => {
		const { stage, pnj } = play();
		stage.tick();
		expect(pnj.frame).toBe(2);
	});

	it('stays on the current frame when the look does not exist', () => {
		const { stage, pnj } = play({}, { frame: 'missing' });
		stage.tick();
		expect(pnj.frame).toBe(1);
	});

	it('runs the script of the frame it reaches', () => {
		const { stage, pnj } = play({ 2: [['goto', 'sad'], ['play']], 4: [['stop']] });
		stage.tick();
		expect(pnj.frame).toBe(3);
		stage.tick();
		stage.tick();
		expect(pnj.frame).toBe(4);
	});

	it.each([
		[0.5, 4],
		[0.1, 2]
	])('jumps at random (%d leads to %d)', (random, expected) => {
		// if (random(2) == 1) gotoAndPlay(_currentframe + 2)
		const script: Instruction[] = [
			['push', 2],
			['rand'],
			['push', 1],
			['eq'],
			['not'],
			['if', 11],
			['push', '_currentframe'],
			['getv'],
			['push', 2],
			['add'],
			['goto2', 1, 0]
		];
		const { stage, pnj } = play({ 2: script }, {}, () => random);
		stage.tick();
		expect(pnj.frame).toBe(expected);
	});

	it('does not hang on scripts that send each other back', () => {
		const { stage } = play({ 2: [['goto', 'sad']], 3: [['goto', 2]] });
		expect(() => stage.tick()).not.toThrow();
	});
});
