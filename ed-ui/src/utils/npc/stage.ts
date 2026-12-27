import type { NpcLook } from '@drpg/core/models/npc/NpcLook';
import type { Instruction, PlacedObject, Timelines } from './movie';
import { runScript } from './script';

/** Playing instance of a sprite. */
export class Clip {
	frame = 0;
	playing = true;
	visible = true;
	/** Set by the scripts that empty `filters`. */
	noFilters = false;
	readonly variables = new Map<string, unknown>();
	children = new Map<number, Clip>();

	constructor(
		readonly stage: Stage,
		readonly id: number | string,
		readonly parent?: Clip,
		readonly placed?: PlacedObject
	) {
		this.show(1);
	}

	private get frames() {
		return this.stage.timelines[this.id];
	}

	get length(): number {
		return this.frames.length;
	}

	get objects(): PlacedObject[] {
		return this.frames[this.frame - 1]?.objects ?? [];
	}

	/** Shows a frame. The objects that were already there go on with their own animation. */
	show(frame: number): void {
		const target = Math.max(1, Math.min(this.length, frame));
		if (target === this.frame || this.length === 0) return;
		this.frame = target;
		// In Flash, the script of a clip runs before those of the children that appear with it
		this.stage.schedule(this, this.frames[target - 1].scripts);
		const previous = this.children;
		this.children = new Map();
		for (const object of this.objects) {
			if (!this.stage.timelines[object.id]) continue;
			const old = previous.get(object.d);
			const kept = old?.id === object.id && old.placed?.born === object.born;
			this.children.set(object.d, kept ? old : new Clip(this.stage, object.id, this, object));
		}
	}

	/** Jumps to a frame number or to a label. As in Flash, an unknown label leaves the current frame. */
	goTo(target: unknown, play: boolean): void {
		const number = Number(target);
		const label = String(target).toLowerCase();
		const frame = number >= 1 ? number : this.frames.findIndex(f => f.label?.toLowerCase() === label) + 1;
		if (frame >= 1) this.show(frame);
		this.playing = play;
	}

	advance(): void {
		if (this.playing && this.length > 1) this.show(this.frame === this.length ? 1 : this.frame + 1);
	}

	child(name: string): Clip | undefined {
		return [...this.children.values()].find(clip => clip.placed?.n === name);
	}

	withDescendants(): Clip[] {
		return [this, ...[...this.children.values()].flatMap(clip => clip.withDescendants())];
	}

	/** Changes whenever the clip has to be drawn again. */
	signature(): string {
		const children = [...this.children.values()].map(clip => clip.signature()).join();
		return `${this.id}:${this.frame}${this.visible ? '' : 'h'}${this.noFilters ? 'n' : ''}(${children})`;
	}
}

/** Plays a movie, without drawing it. */
export class Stage {
	private readonly pending: [Clip, Instruction[][]][] = [];
	/** Variables of the page, which the scripts read on `_root`. */
	readonly variables: Map<string, unknown>;
	readonly root: Clip;

	constructor(
		readonly timelines: Timelines,
		look: NpcLook = {},
		readonly random: () => number = Math.random
	) {
		this.variables = new Map(Object.entries(look).filter(([, value]) => value !== undefined));
		this.root = new Clip(this, 'root');
		this.runPending();
	}

	schedule(clip: Clip, scripts: Instruction[][]): void {
		if (scripts.length > 0) this.pending.push([clip, scripts]);
	}

	/** Goes to the next frame. */
	tick(): void {
		for (const clip of this.root.withDescendants()) clip.advance();
		this.runPending();
	}

	private runPending(): void {
		// The limit stops scripts that would send each other back forever
		for (let i = 0; i < 1000; i++) {
			const next = this.pending.shift();
			if (!next) return;
			for (const script of next[1]) runScript(next[0], script);
		}
		this.pending.length = 0;
	}
}
