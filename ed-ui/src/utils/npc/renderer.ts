import { applyColorTransform, applyFilter } from './filters';
import type { Color, ColorTransform, Filter, Layer, Matrix, MovieData, PlacedObject } from './movie';
import type { Clip } from './stage';

type Box = [number, number, number, number];
type PreparedLayer = Layer & { path: Path2D; /** Path in the space of its gradient or image. */ local?: Path2D };

const NO_TRANSFORM: ColorTransform = [1, 1, 1, 1, 0, 0, 0, 0];
const BLEND_MODES: Record<number, GlobalCompositeOperation> = {
	3: 'multiply',
	4: 'screen',
	5: 'lighten',
	6: 'darken',
	7: 'difference',
	8: 'lighter',
	13: 'overlay',
	14: 'hard-light'
};
const CAPS: CanvasLineCap[] = ['round', 'butt', 'square'];
const JOINS: CanvasLineJoin[] = ['round', 'bevel', 'miter'];
/** Gradients go from -819.2 to 819.2 in their own space. */
const GRADIENT_RADIUS = 819.2;
/** Pixels kept for the filtered objects, 4 bytes each. */
const MAX_CACHED_PIXELS = 4_000_000;
/** Filtered children go past the box of their parent by a few pixels. */
const CHILD_MARGIN = 8;

const clamp = (value: number) => Math.max(0, Math.min(255, value));

const multiply = (a: Matrix, b: Matrix): Matrix => [
	a[0] * b[0] + a[2] * b[1],
	a[1] * b[0] + a[3] * b[1],
	a[0] * b[2] + a[2] * b[3],
	a[1] * b[2] + a[3] * b[3],
	a[0] * b[4] + a[2] * b[5] + a[4],
	a[1] * b[4] + a[3] * b[5] + a[5]
];

function combine(parent: ColorTransform, child?: ColorTransform): ColorTransform {
	if (!child) return parent;
	const [r, g, b, a] = [0, 1, 2, 3].map(k => [parent[k] * child[k], parent[k] * child[k + 4] + parent[k + 4]]);
	return [r[0], g[0], b[0], a[0], r[1], g[1], b[1], a[1]];
}

function toCss(color: Color, t: ColorTransform): string {
	const [r, g, b] = [0, 1, 2].map(k => Math.floor(clamp(color[k] * t[k] + t[k + 4])));
	return `rgba(${r},${g},${b},${clamp(color[3] * 255 * t[3] + t[7]) / 255})`;
}

function context2d(canvas: HTMLCanvasElement, options?: CanvasRenderingContext2DSettings): CanvasRenderingContext2D {
	const context = canvas.getContext('2d', options);
	if (!context) throw new Error('No 2D canvas');
	return context;
}

function decodeImage(url: string): Promise<HTMLImageElement> {
	const image = new Image();
	image.src = url;
	return image.decode().then(() => image);
}

/** Images of the movie, with their alpha channel. */
export async function loadBitmaps({ images, alphas }: MovieData): Promise<Record<string, HTMLCanvasElement>> {
	const bitmaps = await Promise.all(
		Object.entries(images).map(async ([id, url]): Promise<[string, HTMLCanvasElement]> => {
			const image = await decodeImage(url);
			const canvas = document.createElement('canvas');
			canvas.width = image.width;
			canvas.height = image.height;
			const context = context2d(canvas);
			context.drawImage(image, 0, 0);
			if (alphas[id]) {
				const alpha = atob(alphas[id]);
				const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
				for (let i = 0; i < alpha.length; i++) pixels.data[i * 4 + 3] = alpha.charCodeAt(i);
				context.putImageData(pixels, 0, 0);
			}
			return [id, canvas];
		})
	);
	return Object.fromEntries(bitmaps);
}

function prepareLayer(layer: Layer): PreparedLayer {
	const path = new Path2D(layer.d);
	if (!layer.m || layer.w) return { ...layer, path };
	const inverse = new DOMMatrix([...layer.m]).inverse();
	if (Number.isNaN(inverse.a)) return { ...layer, path };
	const local = new Path2D();
	local.addPath(path, inverse);
	return { ...layer, path, local };
}

function boxOf(layers: Layer[]): Box {
	const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
	for (const { d, w = 0 } of layers) {
		const points = (d.match(/-?[\d.]+/g) ?? []).map(Number);
		for (let i = 0; i < points.length; i += 2) extend(box, points[i], points[i + 1], w / 2);
	}
	return box;
}

function extend(box: Box, x: number, y: number, margin = 0): void {
	box[0] = Math.min(box[0], x - margin);
	box[1] = Math.min(box[1], y - margin);
	box[2] = Math.max(box[2], x + margin);
	box[3] = Math.max(box[3], y + margin);
}

/** How far the filters spread around an object. */
function reach(filters: Filter[], scale: number): [number, number] {
	let x = 2;
	let y = 2;
	for (const filter of filters) {
		if (filter.t === 'cm') continue;
		x += (filter.bx * filter.q * scale) / 2;
		y += (filter.by * filter.q * scale) / 2;
		if (filter.t === 'glow') {
			x += Math.abs(filter.dx) * scale;
			y += Math.abs(filter.dy) * scale;
		}
	}
	return [x, y];
}

/** Draws the clips of a stage on a canvas. */
export class Renderer {
	private readonly context: CanvasRenderingContext2D;
	private readonly shapes: Record<string, PreparedLayer[]> = {};
	private readonly boxes: Record<string, Box> = {};
	/** Filtered objects, the last used at the end. */
	private readonly cache = new Map<string, HTMLCanvasElement>();
	private cachedPixels = 0;
	private lastSignature?: string;

	constructor(
		private readonly canvas: HTMLCanvasElement,
		private readonly movie: MovieData,
		private readonly bitmaps: Record<string, HTMLCanvasElement>
	) {
		this.context = context2d(canvas);
		for (const [id, layers] of Object.entries(movie.shapes)) {
			this.shapes[id] = layers.map(prepareLayer);
			this.boxes[id] = boxOf(layers);
		}
	}

	private get scale(): number {
		return this.canvas.width / this.movie.w;
	}

	draw(root: Clip): void {
		const signature = root.signature();
		if (signature === this.lastSignature) return;
		this.lastSignature = signature;
		const { context, canvas, scale } = this;
		context.resetTransform();
		context.fillStyle = toCss(this.movie.bg, NO_TRANSFORM);
		context.fillRect(0, 0, canvas.width, canvas.height);
		this.drawClip(context, root, [scale, 0, 0, scale, 0, 0], NO_TRANSFORM);
	}

	private drawClip(context: CanvasRenderingContext2D, clip: Clip, matrix: Matrix, color: ColorTransform): void {
		if (!clip.visible) return;
		const masks: number[] = [];
		for (const object of clip.objects) {
			while (masks.length > 0 && object.d > masks[masks.length - 1]) {
				context.restore();
				masks.pop();
			}
			const child = clip.children.get(object.d);
			const placed = object.m ? multiply(matrix, object.m) : matrix;
			if (object.clip) {
				const path = new Path2D();
				this.addOutline(path, object, child, placed);
				context.save();
				context.resetTransform();
				context.clip(path);
				masks.push(object.clip);
			} else if (!object.hide) {
				this.drawObject(context, object, child, placed, combine(color, object.cx));
			}
		}
		masks.forEach(() => context.restore());
	}

	private addOutline(path: Path2D, object: PlacedObject, clip: Clip | undefined, matrix: Matrix): void {
		if (clip) {
			for (const child of clip.objects) {
				this.addOutline(path, child, clip.children.get(child.d), child.m ? multiply(matrix, child.m) : matrix);
			}
			return;
		}
		for (const layer of this.shapes[object.id] ?? []) {
			if (!layer.w) path.addPath(layer.path, new DOMMatrix([...matrix]));
		}
	}

	private drawObject(
		context: CanvasRenderingContext2D,
		object: PlacedObject,
		clip: Clip | undefined,
		matrix: Matrix,
		color: ColorTransform
	): void {
		const filters = clip?.noFilters ? [] : (object.fl ?? []);
		if (filters.length === 0 && !BLEND_MODES[object.bl ?? 0]) {
			this.drawContent(context, object, clip, matrix, color);
			return;
		}
		// Only the visible area around the object is drawn apart, then filtered
		const [reachX, reachY] = reach(filters, this.scale);
		const margin = clip ? CHILD_MARGIN * this.scale : 0;
		const box = this.measure(object, clip, matrix);
		const x = Math.floor(Math.max(box[0] - reachX - margin, -reachX));
		const y = Math.floor(Math.max(box[1] - reachY - margin, -reachY));
		const width = Math.ceil(Math.min(box[2] + reachX + margin, context.canvas.width + reachX)) - x;
		const height = Math.ceil(Math.min(box[3] + reachY + margin, context.canvas.height + reachY)) - y;
		if (!(width > 0 && height > 0)) return;

		const position = matrix.map(value => value.toFixed(3)).join();
		const key = [object.id, position, width, height, color, JSON.stringify(filters), clip?.signature()].join('|');
		const image = this.fromCache(key, () => {
			const buffer = document.createElement('canvas');
			buffer.width = width;
			buffer.height = height;
			const target = context2d(buffer, { willReadFrequently: true });
			const [a, b, c, d, e, f] = matrix;
			const local: Matrix = [a, b, c, d, e - x, f - y];
			if (filters.length === 0) {
				this.drawContent(target, object, clip, local, color);
				return buffer;
			}
			// Flash filters the object first, and only then changes its colors
			this.drawContent(target, object, clip, local, NO_TRANSFORM);
			const pixels = target.getImageData(0, 0, width, height);
			for (const filter of filters) applyFilter(pixels, filter, this.scale);
			applyColorTransform(pixels, color);
			target.putImageData(pixels, 0, 0);
			return buffer;
		});
		context.save();
		context.resetTransform();
		context.globalCompositeOperation = BLEND_MODES[object.bl ?? 0] ?? 'source-over';
		context.drawImage(image, x, y);
		context.restore();
	}

	/** An object that has not changed is not filtered again. */
	private fromCache(key: string, create: () => HTMLCanvasElement): HTMLCanvasElement {
		const cached = this.cache.get(key);
		if (cached) {
			this.cache.delete(key);
			this.cache.set(key, cached);
			return cached;
		}
		const image = create();
		this.cache.set(key, image);
		this.cachedPixels += image.width * image.height;
		for (const [oldKey, old] of this.cache) {
			if (this.cachedPixels <= MAX_CACHED_PIXELS) break;
			this.cache.delete(oldKey);
			this.cachedPixels -= old.width * old.height;
		}
		return image;
	}

	private measure(object: PlacedObject, clip: Clip | undefined, matrix: Matrix, box?: Box): Box {
		const result: Box = box ?? [Infinity, Infinity, -Infinity, -Infinity];
		if (clip) {
			for (const child of clip.objects) {
				const placed = child.m ? multiply(matrix, child.m) : matrix;
				if (!child.clip) this.measure(child, clip.children.get(child.d), placed, result);
			}
			return result;
		}
		const shape = this.boxes[object.id];
		if (!shape || shape[0] > shape[2]) return result;
		const [a, b, c, d, e, f] = matrix;
		for (const x of [shape[0], shape[2]]) {
			for (const y of [shape[1], shape[3]]) extend(result, a * x + c * y + e, b * x + d * y + f);
		}
		return result;
	}

	private drawContent(
		context: CanvasRenderingContext2D,
		object: PlacedObject,
		clip: Clip | undefined,
		matrix: Matrix,
		color: ColorTransform
	): void {
		if (clip) this.drawClip(context, clip, matrix, color);
		else for (const layer of this.shapes[object.id] ?? []) this.drawLayer(context, layer, matrix, color);
	}

	private drawLayer(
		context: CanvasRenderingContext2D,
		layer: PreparedLayer,
		matrix: Matrix,
		color: ColorTransform
	): void {
		context.setTransform(...matrix);
		/** Size of a pixel of the canvas, in the space of the shape. */
		const pixel = 1 / (Math.sqrt(Math.abs(matrix[0] * matrix[3] - matrix[1] * matrix[2])) || 1);
		if (layer.w) {
			context.lineWidth = Math.max(layer.w, pixel);
			context.lineCap = CAPS[layer.cap ?? 0];
			context.lineJoin = JOINS[layer.join ?? 0];
			context.strokeStyle = toCss(layer.c ?? layer.stops?.[0][1] ?? [0, 0, 0, 1], color);
			context.stroke(layer.path);
		} else if (layer.c) {
			context.fillStyle = toCss(layer.c, color);
			context.fill(layer.path, 'evenodd');
			if (layer.c[3] === 1 && color[3] === 1) {
				// Covers the seam that antialiasing leaves between two areas
				context.lineWidth = pixel / 2;
				context.lineJoin = 'round';
				context.strokeStyle = context.fillStyle;
				context.stroke(layer.path);
			}
		} else if (layer.local && layer.m) {
			context.transform(...layer.m);
			if (layer.stops) context.fillStyle = this.createGradient(context, layer, layer.stops, color);
			else {
				const pattern = this.bitmaps[layer.b ?? ''] && context.createPattern(this.bitmaps[layer.b ?? ''], 'repeat');
				if (!pattern) return;
				context.globalAlpha = clamp(255 * color[3] + color[7]) / 255;
				context.fillStyle = pattern;
			}
			context.fill(layer.local, 'evenodd');
			context.globalAlpha = 1;
		}
	}

	private createGradient(
		context: CanvasRenderingContext2D,
		{ g, focal = 0 }: Layer,
		stops: [number, Color][],
		color: ColorTransform
	): CanvasGradient {
		const gradient =
			g === 'l'
				? context.createLinearGradient(-GRADIENT_RADIUS, 0, GRADIENT_RADIUS, 0)
				: context.createRadialGradient(focal * GRADIENT_RADIUS, 0, 0, 0, 0, GRADIENT_RADIUS);
		for (const [offset, stop] of stops) gradient.addColorStop(Math.min(1, offset), toCss(stop, color));
		return gradient;
	}
}
