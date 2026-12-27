import type { NpcLook } from '@drpg/core/models/npc/NpcLook';
import { buildTimelines, type MovieData, type Timelines } from './movie';
import { loadBitmaps, Renderer } from './renderer';
import { Stage } from './stage';

/** After a pause (hidden tab, slow device), the animation goes on instead of catching up. */
const MAX_DELAY = 200;

/** Plays the portrait of an NPC on a canvas. */
export class NpcPlayer {
	private readonly renderer: Renderer;
	private readonly timelines: Timelines;
	private stage: Stage;
	private request?: number;

	private constructor(
		canvas: HTMLCanvasElement,
		private readonly movie: MovieData,
		bitmaps: Record<string, HTMLCanvasElement>,
		look: NpcLook
	) {
		this.timelines = buildTimelines(movie.sprites);
		this.renderer = new Renderer(canvas, movie, bitmaps);
		this.stage = new Stage(this.timelines, look);
		this.renderer.draw(this.stage.root);
	}

	static async load(canvas: HTMLCanvasElement, url: string, look: NpcLook): Promise<NpcPlayer> {
		const response = await fetch(url);
		if (!response.ok) throw new Error(`NPC not loaded (${response.status}): ${url}`);
		const movie: MovieData = await response.json();
		return new NpcPlayer(canvas, movie, await loadBitmaps(movie), look);
	}

	/** Starts again with another look. */
	setLook(look: NpcLook): void {
		this.stage = new Stage(this.timelines, look);
		this.renderer.draw(this.stage.root);
	}

	play(): void {
		this.pause();
		const step = 1000 / this.movie.fps;
		let last = performance.now();
		let delay = 0;
		const loop = (now: number) => {
			this.request = requestAnimationFrame(loop);
			delay = Math.min(delay + now - last, MAX_DELAY);
			last = now;
			// A slow device draws fewer frames, at the same speed
			for (; delay >= step; delay -= step) this.stage.tick();
			this.renderer.draw(this.stage.root);
		};
		this.request = requestAnimationFrame(loop);
	}

	pause(): void {
		if (this.request !== undefined) cancelAnimationFrame(this.request);
		this.request = undefined;
	}
}
