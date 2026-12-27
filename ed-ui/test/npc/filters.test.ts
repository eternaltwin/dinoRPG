import { describe, expect, it } from 'vitest';
import { applyColorTransform, applyFilter } from '../../src/utils/npc/filters';

/** 5 × 1 pixels, transparent but for the middle one. */
const line = (...middle: number[]) => {
	const data = new Uint8ClampedArray(20);
	data.set(middle, 8);
	return { data, width: 5, height: 1, colorSpace: 'srgb' } as ImageData;
};
const alphas = ({ data }: ImageData) => [3, 7, 11, 15, 19].map(i => data[i]);

describe('filters', () => {
	it('blurs with a box, without darkening the color', () => {
		const pixels = line(200, 100, 0, 255);
		applyFilter(pixels, { t: 'blur', bx: 3, by: 0, q: 1 }, 1);
		expect(alphas(pixels)).toEqual([0, 85, 85, 85, 0]);
		expect([...pixels.data.slice(4, 7)]).toEqual([200, 100, 0]);
	});

	it('follows the scale, with a box that counts its ends in part', () => {
		const pixels = line(0, 0, 0, 255);
		applyFilter(pixels, { t: 'blur', bx: 1, by: 0, q: 1 }, 2);
		expect(alphas(pixels)).toEqual([0, 64, 128, 64, 0]);
	});

	it('glows around the object', () => {
		const pixels = line(10, 20, 30, 255);
		const glow = { t: 'glow', c: [255, 0, 0, 1], bx: 3, by: 0, s: 3, q: 1, inner: 0, ko: 0, dx: 0, dy: 0 } as const;
		applyFilter(pixels, glow, 1);
		expect(alphas(pixels)).toEqual([0, 255, 255, 255, 0]);
		expect([...pixels.data.slice(4, 7)]).toEqual([255, 0, 0]);
		expect([...pixels.data.slice(8, 11)]).toEqual([10, 20, 30]);
	});

	it('changes colors, not transparent pixels', () => {
		const pixels = line(100, 100, 100, 255);
		applyFilter(pixels, { t: 'cm', m: [2, 0, 0, 0, 10, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0] }, 1);
		expect([...pixels.data.slice(8, 12)]).toEqual([210, 100, 0, 255]);
		applyColorTransform(pixels, [1, 1, 1, 0.5, 0, -50, 0, 0]);
		expect([...pixels.data.slice(8, 12)]).toEqual([210, 50, 0, 128]);
		expect([...pixels.data.slice(0, 4)]).toEqual([0, 0, 0, 0]);
	});
});
