/** Geometry of the world map, ported from the Flash one (`DinoRPG/gfx/map/src/Map.hx`). */

export type Point = { x: number; y: number };
export type Size = { width: number; height: number };
export type Range = { min: number; max: number };

/** Space kept around the places within reach. */
const BORDER = 50;
/** The map always moves a little, even when all the places fit in the view. */
const MIN_SCROLL = 10;
const DOT_SPACING = 10;

/** Share of the remaining distance left after each frame of the Flash map, which ran at 30 fps. */
const SCROLL_INERTIA = 0.7;
const FLASH_FPS = 30;

export const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(value, max));

function axisRange(coords: number[], view: number, size: number): Range {
	const limit = Math.max(0, size - view);
	let min = Math.max(0, Math.min(...coords) - BORDER);
	let max = Math.min(limit, Math.max(...coords) + BORDER - view);
	if (max - min < MIN_SCROLL * 2) {
		const middle = clamp((min + max) / 2, MIN_SCROLL, Math.max(MIN_SCROLL, limit - MIN_SCROLL));
		min = middle - MIN_SCROLL;
		max = middle + MIN_SCROLL;
	}
	return { min: clamp(min, 0, limit), max: clamp(max, 0, limit) };
}

/** Positions the view can take when the mouse goes from one side to the other: they show the given places only. */
export function scrollRange(places: Point[], view: Size, map: Size): { x: Range; y: Range } {
	return {
		x: axisRange(
			places.map(p => p.x),
			view.width,
			map.width
		),
		y: axisRange(
			places.map(p => p.y),
			view.height,
			map.height
		)
	};
}

/** Next position of the view on its way to `target`, `elapsed` milliseconds later. */
export function easeScroll(from: number, target: number, elapsed: number): number {
	const next = target + (from - target) * SCROLL_INERTIA ** ((elapsed * FLASH_FPS) / 1000);
	return Math.abs(target - next) < 0.5 ? target : next;
}

/** The dotted path drawn between two places. */
export function dottedPath(from: Point, to: Point): Point[] {
	const distance = Math.hypot(to.x - from.x, to.y - from.y);
	const count = Math.max(1, Math.ceil(distance / DOT_SPACING));
	return Array.from({ length: count }, (_, i) => ({
		x: from.x + ((to.x - from.x) * i * DOT_SPACING) / (distance || 1),
		y: from.y + ((to.y - from.y) * i * DOT_SPACING) / (distance || 1)
	}));
}
