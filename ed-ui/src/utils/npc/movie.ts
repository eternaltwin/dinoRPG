/** Format of `assets/npc/*.json`, written by the converters of `scripts/npc`. Lengths are in pixels of the original. */

/** `[a, b, c, d, x, y]`, as for a canvas. */
export type Matrix = readonly [number, number, number, number, number, number];
/** Multipliers of red, green, blue and alpha, then what is added to them (0 to 255). */
export type ColorTransform = readonly [number, number, number, number, number, number, number, number];
/** Red, green, blue (0 to 255) and alpha (0 to 1). */
export type Color = readonly [number, number, number, number];

export type Filter =
	| { t: 'cm'; m: number[] }
	| { t: 'blur'; bx: number; by: number; q: number }
	| {
			/** Glow, or drop shadow with an offset. */
			t: 'glow';
			c: Color;
			bx: number;
			by: number;
			s: number;
			q: number;
			inner: number;
			ko: number;
			hide?: boolean;
			dx: number;
			dy: number;
	  };

/** Path filled with a color (`c`), a gradient (`g`) or an image (`b`), or drawn as a line if it has a width (`w`). */
export interface Layer {
	d: string;
	c?: Color;
	g?: 'l' | 'r';
	b?: number;
	m?: Matrix;
	stops?: [number, Color][];
	focal?: number;
	w?: number;
	cap?: number;
	join?: number;
}

/** Instruction of a script: its name, then its argument. */
export type Instruction = readonly [string, (string | number | boolean | null)?, number?];

export interface PlacedObject {
	/** Depth. */
	d: number;
	id: number | string;
	m?: Matrix;
	cx?: ColorTransform;
	fl?: Filter[];
	/** Blend mode. */
	bl?: number;
	/** Name, for the scripts. */
	n?: string;
	/** This object is a mask, up to this depth. */
	clip?: number;
	hide?: number;
	/** Frame on which the object appeared: the same object keeps playing from one frame to another. */
	born: number;
}

/** Change of the display list: `rm` removes an object, `mv` changes the one in place. */
type DisplayChange = Partial<Omit<PlacedObject, 'born' | 'd'>> & {
	d: number;
	rm?: number;
	mv?: number;
	morph?: number;
};

export interface MovieData {
	w: number;
	h: number;
	fps: number;
	bg: Color;
	shapes: Record<string, Layer[]>;
	/** Data URLs. */
	images: Record<string, string>;
	/** Alpha channels of the JPEG images, in base64. */
	alphas: Record<string, string>;
	sprites: Record<string, { ops: DisplayChange[]; label?: string; as?: Instruction[][] }[]>;
}

export interface Frame {
	label?: string;
	scripts: Instruction[][];
	/** Everything on display, from back to front. */
	objects: PlacedObject[];
}

export type Timelines = Record<string, Frame[]>;

/** Works out the whole display list of every frame, so that a clip can jump to any of them. */
export function buildTimelines(sprites: MovieData['sprites']): Timelines {
	const timelines: Timelines = {};
	for (const [id, frames] of Object.entries(sprites)) {
		let display = new Map<number, PlacedObject>();
		timelines[id] = frames.map((frame, index) => {
			display = new Map(display);
			for (const { rm, mv, morph, ...change } of frame.ops) {
				const current = display.get(change.d);
				if (rm) {
					display.delete(change.d);
				} else if (!mv) {
					display.set(change.d, { ...change, born: index } as PlacedObject);
				} else if (current) {
					const replaced = change.id !== undefined && !morph;
					display.set(change.d, { ...current, ...change, born: replaced ? index : current.born } as PlacedObject);
				}
			}
			return {
				label: frame.label,
				scripts: frame.as ?? [],
				objects: [...display.values()].sort((a, b) => a.d - b.d)
			};
		});
	}
	return timelines;
}
