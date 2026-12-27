import type { ColorTransform, Filter } from './movie';

/**
 * Filters of Flash, computed on the pixels: `ctx.filter` is missing from some browsers, has no color matrix, and its
 * blur is not the box blur of Flash. The portraits are small enough for that.
 */

type Pixels = Pick<ImageData, 'data' | 'width' | 'height'>;

/** Box blur of a plane along one axis. The box has a fractional size: its two ends only count in part. */
function blurLines(
	source: Float32Array,
	target: Float32Array,
	length: number,
	step: number,
	lines: number,
	lineStep: number,
	size: number
): void {
	const radius = (size - 1) / 2;
	const full = Math.floor(radius);
	const part = radius - full;
	for (let line = 0; line < lines; line++) {
		const start = line * lineStep;
		let sum = 0;
		for (let i = 0; i <= full && i < length; i++) sum += source[start + i * step];
		for (let i = 0; i < length; i++) {
			const before = i - full - 1;
			const after = i + full + 1;
			const entering = after < length ? source[start + after * step] : 0;
			const outside = before >= 0 ? source[start + before * step] : 0;
			target[start + i * step] = (sum + part * (outside + entering)) / size;
			sum += entering;
			if (i - full >= 0) sum -= source[start + (i - full) * step];
		}
	}
}

function blurPlane(plane: Float32Array, width: number, height: number, x: number, y: number, quality: number) {
	let current = plane;
	let spare: Float32Array = new Float32Array(plane.length);
	for (let i = 0; i < quality; i++) {
		if (x > 1) {
			blurLines(current, spare, width, 1, height, width, x);
			[current, spare] = [spare, current];
		}
		if (y > 1) {
			blurLines(current, spare, height, width, width, 1, y);
			[current, spare] = [spare, current];
		}
	}
	return current;
}

function applyColorMatrix({ data }: Pixels, m: number[]): void {
	for (let i = 0; i < data.length; i += 4) {
		const a = data[i + 3];
		if (!a) continue;
		const r = data[i];
		const g = data[i + 1];
		const b = data[i + 2];
		for (let k = 0; k < 4; k++) {
			data[i + k] = m[k * 5] * r + m[k * 5 + 1] * g + m[k * 5 + 2] * b + m[k * 5 + 3] * a + m[k * 5 + 4];
		}
	}
}

function applyBlur({ data, width, height }: Pixels, x: number, y: number, quality: number): void {
	// Colors are weighted by their alpha, else transparent pixels would darken the edges
	const planes = [0, 1, 2, 3].map(k => {
		const plane = new Float32Array(width * height);
		for (let i = 0; i < plane.length; i++) {
			plane[i] = k === 3 ? data[i * 4 + 3] : (data[i * 4 + k] * data[i * 4 + 3]) / 255;
		}
		return blurPlane(plane, width, height, x, y, quality);
	});
	for (let i = 0; i < width * height; i++) {
		const alpha = planes[3][i];
		for (let k = 0; k < 3; k++) data[i * 4 + k] = alpha > 0 ? (planes[k][i] * 255) / alpha : 0;
		data[i * 4 + 3] = alpha;
	}
}

function applyGlow({ data, width, height }: Pixels, filter: Extract<Filter, { t: 'glow' }>, scale: number): void {
	const inner = !!filter.inner;
	const hidden = !!filter.ko || !!filter.hide;
	const [r, g, b, opacity] = filter.c;
	const dx = Math.round(filter.dx * scale);
	const dy = Math.round(filter.dy * scale);
	let halo: Float32Array = new Float32Array(width * height);
	for (let i = 0; i < halo.length; i++) halo[i] = inner ? 255 - data[i * 4 + 3] : data[i * 4 + 3];
	halo = blurPlane(halo, width, height, filter.bx * scale, filter.by * scale, filter.q);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const sx = x - dx;
			const sy = y - dy;
			const inside = sx >= 0 && sy >= 0 && sx < width && sy < height;
			const strength = inside ? halo[sy * width + sx] : inner ? 255 : 0;
			const glow = Math.min(1, (strength / 255) * filter.s) * opacity;
			const i = (y * width + x) * 4;
			const alpha = data[i + 3] / 255;
			const sourceWeight = hidden ? 0 : alpha * (inner ? 1 - glow : 1);
			let glowWeight = glow * (1 - alpha);
			if (inner) glowWeight = glow * alpha;
			else if (filter.hide && !filter.ko) glowWeight = glow;
			const total = sourceWeight + glowWeight;
			if (total > 0) {
				data[i] = (data[i] * sourceWeight + r * glowWeight) / total;
				data[i + 1] = (data[i + 1] * sourceWeight + g * glowWeight) / total;
				data[i + 2] = (data[i + 2] * sourceWeight + b * glowWeight) / total;
			}
			data[i + 3] = total * 255;
		}
	}
}

/** Applies a filter in place. `scale` is the number of pixels for a pixel of the SWF. */
export function applyFilter(pixels: Pixels, filter: Filter, scale: number): void {
	if (filter.t === 'cm') applyColorMatrix(pixels, filter.m);
	else if (filter.t === 'blur') applyBlur(pixels, filter.bx * scale, filter.by * scale, filter.q);
	else applyGlow(pixels, filter, scale);
}

export function applyColorTransform({ data }: Pixels, transform: ColorTransform): void {
	for (let i = 0; i < data.length; i += 4) {
		if (!data[i + 3]) continue;
		for (let k = 0; k < 4; k++) data[i + k] = data[i + k] * transform[k] + transform[k + 4];
	}
}
