/**
 * Converts the sources (FLA) of the NPCs whose SWF is lost into the same JSON files as `convert.mjs`.
 * Flash works out a part of the animation when it compiles: tweens, graphic symbols, depths. This does the same.
 *
 * Usage: node scripts/npc/convert-fla.mjs <output directory> <name=file.fla>...
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { buildShape, dataUrl, lerp, lerpA, png, r5 } from './shapes.mjs';

/** The index of these zip files is malformed: the header in front of each file is read instead. */
function unzip(b) {
	const files = new Map();
	const signature = Buffer.from('504b0304', 'hex');
	for (let p = b.indexOf(signature); p >= 0; p = b.indexOf(signature, p + 4)) {
		const method = b.readUInt16LE(p + 8),
			size = b.readUInt32LE(p + 18),
			nameEnd = p + 30 + b.readUInt16LE(p + 26),
			start = nameEnd + b.readUInt16LE(p + 28);
		const name = b.toString('utf8', p + 30, nameEnd).replaceAll('\\', '/');
		if (method === 8) files.set(name, zlib.inflateRawSync(b.subarray(start)));
		else if (method === 0) files.set(name, b.subarray(start, start + size));
	}
	return files;
}

const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const unescape = s =>
	s.replace(/&(#x?)?(\w+);/g, (_, n, v) => (n ? String.fromCodePoint(parseInt(v, n === '#x' ? 16 : 10)) : ENTITIES[v]));

/** Reads the XML into `{ tag, at: attributes, kids, text }`. */
function parseXml(source) {
	const root = { tag: '', at: {}, kids: [], text: '' },
		stack = [root];
	const token =
		/<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([\w:]+)((?:\s+[\w:]+="[^"]*")*)\s*(\/?)>|([^<]+)/g;
	for (const [, cdata, close, tag, attributes, empty, text] of source.matchAll(token)) {
		if (cdata !== undefined || text !== undefined) stack.at(-1).text += cdata ?? unescape(text);
		else if (close) stack.pop();
		else if (tag) {
			const node = { tag, at: {}, kids: [], text: '' };
			for (const [, k, v] of attributes.matchAll(/([\w:]+)="([^"]*)"/g)) node.at[k] = unescape(v);
			stack.at(-1).kids.push(node);
			if (!empty) stack.push(node);
		}
	}
	return root.kids[0];
}
const kid = (node, tag) => node?.kids.find(k => k.tag === tag);
const kids = (node, tag) => kid(node, tag)?.kids ?? [];
const num = (node, name, missing = 0) => (node?.at[name] === undefined ? missing : Number(node.at[name]));

const IDENTITY = [1, 0, 0, 1, 0, 0];
const multiply = (a, b) => [
	a[0] * b[0] + a[2] * b[1],
	a[1] * b[0] + a[3] * b[1],
	a[0] * b[2] + a[2] * b[3],
	a[1] * b[2] + a[3] * b[3],
	a[0] * b[4] + a[2] * b[5] + a[4],
	a[1] * b[4] + a[3] * b[5] + a[5]
];
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
function matrixOf(node) {
	const m = kid(kid(node, 'matrix'), 'Matrix');
	return m ? [num(m, 'a', 1), num(m, 'b'), num(m, 'c'), num(m, 'd', 1), num(m, 'tx'), num(m, 'ty')] : IDENTITY;
}
const colorOf = (node, missing = '#000000') => {
	const v = parseInt((node.at.color ?? missing).slice(1), 16);
	return [v >> 16, (v >> 8) & 255, v & 255, r5(num(node, 'alpha', 1))];
};

// Shapes

/** `12.5`, or `#FF.80`: hexadecimal, signed on 24 bits, with a fraction. */
function coordinate(s) {
	if (s[0] !== '#') return Number(s);
	const [whole, fraction = ''] = s.slice(1).split('.');
	const v = parseInt(whole, 16);
	return (v >= 0x800000 ? v - 0x1000000 : v) + (fraction ? parseInt(fraction, 16) / 16 ** fraction.length : 0);
}
/** Segments of an outline, in twips: `!` moves, `|` and `/` draw a line, `[` a curve; `S` is the selection. */
function segments(edges) {
	const out = [];
	let x = 0,
		y = 0;
	for (const [, op, rest] of edges.replace(/S\d+/g, '').matchAll(/([!|/[])([^!|/[]*)/g)) {
		const v = rest.trim().split(/\s+/).map(coordinate);
		if (v.some(Number.isNaN) || v.length !== (op === '[' ? 4 : 2)) throw new Error(`edge ${op}${rest}`);
		if (op !== '!') out.push([x, y, ...v]);
		[x, y] = v.slice(-2);
	}
	return out;
}
/** The outlines of the shape tweens are in 256ths of the unit of the other shapes. */
const MORPH_UNIT = 256;
const SPREADS = { reflect: 1, repeat: 2 };
const CAPS = { none: 1, square: 2 };
const JOINS = { bevel: 1, miter: 2 };

const moveSegment = (m, s) => {
	const out = [];
	for (let i = 0; i < s.length; i += 2) out.push(...apply([...m.slice(0, 4), m[4] * 20, m[5] * 20], s[i], s[i + 1]));
	return out;
};

// Color of an instance: [mr, mg, mb, ma, ar, ag, ab, aa]
const NO_COLOR = [1, 1, 1, 1, 0, 0, 0, 0];
function colorTransform(node) {
	const c = kid(kid(node, 'color'), 'Color');
	if (!c) return NO_COLOR;
	const alpha = [num(c, 'alphaMultiplier', 1), num(c, 'alphaOffset')];
	if (c.at.brightness !== undefined) {
		const v = num(c, 'brightness'),
			k = 1 - Math.abs(v),
			o = v > 0 ? 255 * v : 0;
		return [k, k, k, alpha[0], o, o, o, alpha[1]];
	}
	if (c.at.tintMultiplier !== undefined) {
		const v = num(c, 'tintMultiplier'),
			tint = parseInt((c.at.tintColor ?? '#000000').slice(1), 16);
		const o = [tint >> 16, (tint >> 8) & 255, tint & 255].map(k => k * v);
		return [1 - v, 1 - v, 1 - v, alpha[0], ...o, alpha[1]];
	}
	const names = ['red', 'green', 'blue'];
	const multipliers = names.map(n => num(c, n + 'Multiplier', 1));
	return [...multipliers, alpha[0], ...names.map(n => num(c, n + 'Offset')), alpha[1]];
}
function combineColors(a, b) {
	const multipliers = [0, 1, 2, 3].map(i => a[i] * b[i]);
	return [...multipliers, ...[0, 1, 2, 3].map(i => a[i] * b[i + 4] + a[i + 4])];
}
const sameList = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-9);

// Filters

/** Slope of the contrast, for 0 to 100. */
const CONTRAST = [
	0, 0.01, 0.02, 0.04, 0.05, 0.06, 0.07, 0.08, 0.1, 0.11, 0.12, 0.14, 0.15, 0.16, 0.17, 0.18, 0.2, 0.21, 0.22, 0.24,
	0.25, 0.27, 0.28, 0.3, 0.32, 0.34, 0.36, 0.38, 0.4, 0.42, 0.44, 0.46, 0.48, 0.5, 0.53, 0.56, 0.59, 0.62, 0.65, 0.68,
	0.71, 0.74, 0.77, 0.8, 0.83, 0.86, 0.89, 0.92, 0.95, 0.98, 1, 1.06, 1.12, 1.18, 1.24, 1.3, 1.36, 1.42, 1.48, 1.54,
	1.6, 1.66, 1.72, 1.78, 1.84, 1.9, 1.96, 2, 2.12, 2.25, 2.37, 2.5, 2.62, 2.75, 2.87, 3, 3.2, 3.4, 3.6, 3.8, 4, 4.3,
	4.7, 4.9, 5, 5.5, 6, 6.5, 6.8, 7, 7.3, 7.5, 7.8, 8, 8.4, 8.7, 9, 9.4, 9.6, 9.8, 10
];
/** Matrix of 4 rows of 5 of the "Adjust color" filter. */
function adjustColor({ brightness: b, contrast: c, saturation: s, hue: h }) {
	const scale = 1 + (c < 0 ? c / 100 : lerp(CONTRAST[Math.floor(c)], CONTRAST[Math.ceil(c)], c % 1));
	const offset = 63.5 * (1 - scale);
	const k = 1 + (s > 0 ? (3 * s) / 100 : s / 100);
	const luma = [0.3086, 0.6094, 0.082];
	const saturation = [0, 1, 2].map(i => [0, 1, 2].map(j => luma[j] * (1 - k) + (i === j ? k : 0)));
	const cos = Math.cos((h * Math.PI) / 180),
		sin = Math.sin((h * Math.PI) / 180);
	const [R, G, B] = [0.213, 0.715, 0.072];
	const hue = [
		[R + cos * (1 - R) - sin * R, G - cos * G - sin * G, B - cos * B + sin * (1 - B)],
		[R - cos * R + sin * 0.143, G + cos * (1 - G) + sin * 0.14, B - cos * B - sin * 0.283],
		[R - cos * R - sin * (1 - R), G - cos * G + sin * G, B + cos * (1 - B) + sin * B]
	];
	const out = [];
	for (let i = 0; i < 3; i++) {
		const row = [0, 1, 2].map(j => [0, 1, 2].reduce((sum, n) => sum + hue[i][n] * saturation[n][j], 0));
		const added = (row[0] + row[1] + row[2]) * (b * scale + offset);
		out.push(...row.map(v => r5(v * scale)), 0, r5(added));
	}
	return [...out, 0, 0, 0, 1, 0];
}
/** Settings of the filters, as numbers that a tween can mix. */
function filtersOf(node) {
	return kids(node, 'filters')
		.filter(f => f.at.isEnabled !== 'false')
		.map(f => {
			const n = (name, missing) => num(f, name, missing);
			const color = colorOf(f, f.tag === 'GlowFilter' ? '#FF0000' : '#000000');
			const blur = { bx: n('blurX', 5), by: n('blurY', 5) };
			const flags = { q: n('quality', 1), inner: +(f.at.inner === 'true'), ko: +(f.at.knockout === 'true') };
			switch (f.tag) {
				case 'AdjustColorFilter':
					return {
						t: 'cm',
						mix: { brightness: n('brightness'), contrast: n('contrast'), saturation: n('saturation'), hue: n('hue') }
					};
				case 'BlurFilter':
					return { t: 'blur', mix: blur, q: flags.q };
				case 'GlowFilter':
					return { t: 'glow', mix: { ...blur, s: n('strength', 1), c: color, dx: 0, dy: 0 }, ...flags };
				case 'DropShadowFilter': {
					const angle = (n('angle', 45) * Math.PI) / 180,
						distance = n('distance', 5);
					const offset = { dx: Math.cos(angle) * distance, dy: Math.sin(angle) * distance };
					const hide = f.at.hideObject === 'true';
					return { t: 'glow', mix: { ...blur, s: n('strength', 1), c: color, ...offset }, ...flags, hide };
				}
			}
			throw new Error(`filter ${f.tag}`);
		});
}
const mixValues = (a, b, t) =>
	Object.fromEntries(Object.entries(a).map(([k, v]) => [k, Array.isArray(v) ? lerpA(v, b[k], t) : lerp(v, b[k], t)]));
/** A filter without effect, towards which a filter fades when it is not on both sides of a tween. */
const faded = f => ({
	...f,
	mix: Object.fromEntries(Object.entries(f.mix).map(([k, v]) => [k, k === 'c' ? v : 0]))
});
function mixFilters(from, to, t) {
	return Array.from({ length: Math.max(from.length, to.length) }, (_, i) => {
		const a = from[i] ?? faded(to[i]),
			b = to[i] ?? faded(from[i]);
		return a.t === b.t ? { ...a, mix: mixValues(a.mix, b.mix, t) } : a;
	});
}
const outFilter = ({ mix, ...rest }) => {
	if (rest.t === 'cm') return { t: 'cm', m: adjustColor(mix) };
	return {
		...rest,
		...Object.fromEntries(Object.entries(mix).map(([k, v]) => [k, Array.isArray(v) ? v.map(r5) : r5(v)]))
	};
};

const BLENDS = {
	normal: 0,
	layer: 0,
	multiply: 3,
	screen: 4,
	lighten: 5,
	darken: 6,
	difference: 7,
	add: 8,
	subtract: 9,
	invert: 10,
	overlay: 13,
	hardlight: 14
};

// Tweens

/** Progress of a tween, from the easing of its first frame. */
function easing(frame) {
	const custom = kid(kid(frame, 'tweens'), 'CustomEase');
	if (frame.at.hasCustomEase === 'true' && custom) {
		const points = custom.kids.map(p => [num(p, 'x'), num(p, 'y')]);
		return x => {
			let i = 0;
			while (i + 3 < points.length - 1 && points[i + 3][0] < x) i += 3;
			const at = (axis, t) => {
				const [a, b, c, d] = points.slice(i, i + 4).map(p => p[axis]);
				return (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t * t * c + t ** 3 * d;
			};
			let low = 0,
				high = 1;
			for (let n = 0; n < 30; n++) {
				const middle = (low + high) / 2;
				if (at(0, middle) < x) low = middle;
				else high = middle;
			}
			return at(1, low);
		};
	}
	// Negative values start fast and slow down
	const ease = -num(frame, 'acceleration') / 100;
	return t => t + ease * t * (1 - t);
}
/** Scale and angle of each axis. */
const axes = m => [Math.hypot(m[0], m[1]), Math.atan2(m[1], m[0]), Math.hypot(m[2], m[3]), Math.atan2(-m[2], m[3])];
const nearest = (from, to) => to - Math.round((to - from) / (2 * Math.PI)) * 2 * Math.PI;
function mixMatrix(a, b, pivotA, pivotB, turns, t) {
	const [sxA, rxA, syA, ryA] = axes(a);
	const [sxB, rxB, syB, ryB] = axes(b);
	const endX = turns.fixed ? turns.to(rxA, rxB) : nearest(rxA, rxB);
	const endY = turns.fixed ? turns.to(ryA, ryB) : nearest(ryA, ryB);
	const sx = lerp(sxA, sxB, t),
		sy = lerp(syA, syB, t),
		rx = lerp(rxA, endX, t),
		ry = lerp(ryA, endY, t);
	const m = [sx * Math.cos(rx), sx * Math.sin(rx), -sy * Math.sin(ry), sy * Math.cos(ry), 0, 0];
	const from = apply(a, ...pivotA),
		to = apply(b, ...pivotB);
	// Flash keeps the first pivot all along, even when the last keyframe has another one
	const [x, y] = apply(m, ...pivotA);
	return [...m.slice(0, 4), lerp(from[0], to[0], t) - x, lerp(from[1], to[1], t) - y];
}
/** Turns asked for by a tween, on top of the shortest way. */
function rotation(frame) {
	const way = { clockwise: 1, 'counter-clockwise': -1 }[frame.at.motionTweenRotate];
	if (!way) return { fixed: false };
	const extra = num(frame, 'motionTweenRotateTimes') * 2 * Math.PI;
	const to = (from, end) => {
		let v = nearest(from, end);
		if (way * (v - from) < -1e-6) v += way * 2 * Math.PI;
		return v + way * extra;
	};
	return { fixed: true, to };
}
const pivotOf = node => {
	const p = kid(kid(node, 'transformationPoint'), 'Point');
	return [num(p, 'x'), num(p, 'y')];
};

/** Compiles the few scripts of the NPCs, into the instructions that `convert.mjs` reads from a SWF. */
function compile(source, root) {
	const code = [];
	const variable = name => code.push(['push', name], ['getv']);
	const member = name => code.push(['push', name], ['getm']);
	const call = method => code.push(['push', method], ['callm'], ['pop']);
	for (const line of source
		.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '')
		.split(/[;\n]/)
		.map(l => l.trim())
		.filter(Boolean)) {
		const m = line.match(/^((?:\w+\.)*)(stop|play|gotoAndPlay|gotoAndStop)\((?:"(\w+)"|(\d+))?\)$/);
		if (line === '#include "pnj.as"' && root) {
			// Shows what the page asks for
			for (const [option, target] of [
				['frame', 'pnj'],
				['background', 'bg']
			]) {
				variable('_root');
				member(option);
				code.push(['push', null], ['eq']);
				const jump = ['if', 0];
				code.push(jump);
				variable('_root');
				member(option);
				code.push(['push', 1]);
				variable('_root');
				member(target);
				call('gotoAndStop');
				jump[1] = code.length;
			}
			variable('_root');
			member('bg');
			code.push(['push', 'filters'], ['push', 0], ['arr'], ['setm']);
		} else if (m) {
			const target = m[1].split('.').filter(Boolean);
			const value = m[3] ?? (m[4] === undefined ? undefined : Number(m[4]));
			if (value !== undefined) code.push(['push', value]);
			code.push(['push', value === undefined ? 0 : 1]);
			variable(target[0] ?? 'this');
			target.slice(1).forEach(member);
			call(m[2]);
		} else throw new Error(`script: ${line}`);
	}
	return code;
}

/** Image of the library: a JPEG, or pixels compressed in chunks. */
function readImage(b) {
	if (b[0] === 0xff && b[1] === 0xd8) return { ...jpegSize(b), url: dataUrl(b) };
	if (b.readUInt16LE(0) !== 0x0503) throw new Error('image');
	const stride = b.readUInt16LE(2),
		w = b.readUInt16LE(4),
		h = b.readUInt16LE(6),
		hasAlpha = b[24];
	let data;
	if (b[25]) {
		const chunks = [];
		for (let p = 26; ; ) {
			const size = b.readUInt16LE(p);
			if (!size) break;
			chunks.push(b.subarray(p + 2, p + 2 + size));
			p += 2 + size;
		}
		data = zlib.inflateSync(Buffer.concat(chunks), { finishFlush: zlib.constants.Z_SYNC_FLUSH });
	} else data = b.subarray(26);
	const out = Buffer.alloc(w * h * 4);
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const from = y * stride + x * 4,
				to = (y * w + x) * 4,
				a = hasAlpha ? data[from] : 255;
			for (let i = 0; i < 3; i++) out[to + i] = a ? Math.min(255, (data[from + 1 + i] * 255) / a) : 0;
			out[to + 3] = a;
		}
	}
	return { w, h, url: dataUrl(png(w, h, out)) };
}
function jpegSize(b) {
	for (let p = 2; p < b.length; p += 2 + b.readUInt16BE(p + 2)) {
		if (b[p + 1] >= 0xc0 && b[p + 1] <= 0xc3) return { h: b.readUInt16BE(p + 5), w: b.readUInt16BE(p + 7) };
	}
	throw new Error('JPEG');
}

function convert(file) {
	const files = unzip(fs.readFileSync(file));
	const xml = name =>
		parseXml(
			files
				.get(name)
				.toString('utf8')
				.replace(/^\uFEFF/, '')
		);
	const doc = xml('DOMDocument.xml');
	const symbols = new Map();
	for (const { at } of kids(doc, 'symbols')) {
		const symbol = xml(`LIBRARY/${at.href}`);
		symbols.set(symbol.at.name, symbol);
	}
	const media = new Map(kids(doc, 'media').map(m => [m.at.name, m]));
	const out = {
		w: num(doc, 'width', 550),
		h: num(doc, 'height', 400),
		fps: num(doc, 'frameRate', 24),
		bg: colorOf({ at: { color: doc.at.backgroundColor ?? '#FFFFFF' } }),
		shapes: {},
		images: {},
		alphas: {},
		sprites: {}
	};

	const images = new Map();
	function image(name) {
		if (!images.has(name)) {
			const id = images.size + 1;
			const { url, ...size } = readImage(files.get(`bin/${media.get(name).at.bitmapDataHRef}`));
			out.images[id] = url;
			images.set(name, { id, ...size });
		}
		return images.get(name);
	}
	/** Shapes are the same whenever their content is. */
	const shapeIds = new Map();
	function addShape(groups) {
		const layers = buildShape(groups);
		const key = JSON.stringify(layers);
		if (!shapeIds.has(key)) {
			shapeIds.set(key, `s${shapeIds.size + 1}`);
			out.shapes[shapeIds.get(key)] = layers;
		}
		return shapeIds.get(key);
	}

	function fillOf(style, m) {
		const paint = style.kids[0];
		if (paint.tag === 'SolidColor') return { t: 'c', c: colorOf(paint) };
		const matrix = multiply(m, matrixOf(paint));
		if (paint.tag === 'BitmapFill') {
			return { t: 'b', id: image(paint.at.bitmapPath).id, m: matrix, repeat: paint.at.bitmapIsClipped !== 'true' };
		}
		if (!/^(Linear|Radial)Gradient$/.test(paint.tag)) throw new Error(`fill ${paint.tag}`);
		return {
			t: paint.tag === 'LinearGradient' ? 'l' : 'r',
			m: matrix.map(r5),
			spread: SPREADS[paint.at.spreadMethod] ?? 0,
			focal: num(paint, 'focalPointRatio'),
			stops: paint.kids.filter(k => k.tag === 'GradientEntry').map(k => [num(k, 'ratio'), colorOf(k)])
		};
	}
	function strokeOf(style, m) {
		const stroke = style.kids[0];
		if (stroke.tag !== 'SolidStroke') throw new Error(`stroke ${stroke.tag}`);
		const fill = fillOf(kid(stroke, 'fill'), m);
		const hairline = stroke.at.solidStyle === 'hairline';
		return {
			w: hairline ? 0.05 : num(stroke, 'weight', 1) * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])),
			cap: CAPS[stroke.at.caps] ?? 0,
			join: JOINS[stroke.at.joints] ?? 0,
			miter: num(stroke, 'miterLimit', 3),
			...(fill.t === 'c' ? { c: fill.c } : { fill })
		};
	}
	const byIndex = (nodes, read) => {
		const list = [];
		for (const node of nodes) list[num(node, 'index') - 1] = read(node);
		return Array.from(list, v => v ?? { t: 'c', c: [0, 0, 0, 0], w: 0 });
	};
	function readShape(node) {
		const m = matrixOf(node);
		const edges = [];
		for (const { at } of kids(node, 'edges')) {
			if (!at.edges) continue;
			const [f0, f1, l] = ['fillStyle0', 'fillStyle1', 'strokeStyle'].map(k => Number(at[k] ?? 0));
			// Coordinates are rounded to 1/20 of a pixel, as in a SWF, so that the edges of an area still meet
			for (const s of segments(at.edges)) edges.push({ f0, f1, l, seg: moveSegment(m, s).map(Math.round) });
		}
		return {
			fills: byIndex(kids(node, 'fills'), s => fillOf(s, m)),
			lines: byIndex(kids(node, 'strokes'), s => strokeOf(s, m)),
			edges
		};
	}
	function bitmapShape(node) {
		const m = matrixOf(node);
		const { id, w, h } = image(node.at.libraryItemName);
		const corners = [
			[0, 0],
			[w, 0],
			[w, h],
			[0, h]
		].map(([x, y]) => apply(m, x, y).map(v => v * 20));
		return {
			fills: [{ t: 'b', id, m: m.map((v, i) => (i < 4 ? v * 20 : v)), repeat: false }],
			lines: [],
			edges: corners.map((c, i) => ({ f0: 0, f1: 1, l: 0, seg: [...c, ...corners[(i + 1) % 4]] }))
		};
	}

	/** Shape between two keyframes. Those of the NPCs all have a single outline and a single fill. */
	function morphShape(frame, next, t) {
		const [a, b] = [frame, next].map(f => kids(f, 'elements').map(readShape));
		const outlines = kids(kid(frame, 'MorphShape'), 'morphSegments');
		const simple = [a, b].every(([s, ...others]) => s?.fills.length === 1 && !s.lines.length && !others.length);
		if (!simple || outlines.length !== 1) throw new Error('shape tween');
		const [from, to] = [a[0].fills[0], b[0].fills[0]];
		if (from.t !== to.t || from.t === 'b' || from.stops?.length !== to.stops?.length)
			throw new Error('fill of a shape tween');
		const fill =
			from.t === 'c'
				? { t: 'c', c: lerpA(from.c, to.c, t) }
				: {
						...from,
						m: lerpA(from.m, to.m, t),
						stops: from.stops.map(([at, c], i) => [lerp(at, to.stops[i][0], t), lerpA(c, to.stops[i][1], t)])
					};
		const point = (node, name) => {
			const read = side => (node.at[name + side] ?? '0, 0').split(',').map(v => coordinate(v.trim()) * MORPH_UNIT);
			return lerpA(read('A'), read('B'), t);
		};
		let start = point(outlines[0], 'startPoint');
		const edges = outlines[0].kids.map(curve => {
			const end = point(curve, 'anchorPoint');
			const control = curve.at.isLine === 'true' ? [] : point(curve, 'controlPoint');
			const seg = [...start, ...control, ...end].map(Math.round);
			start = end;
			return { f0: 0, f1: 1, l: 0, seg };
		});
		return { fills: [fill], lines: [], edges };
	}

	/** Every frame of a layer: its keyframe, and the position in it. */
	function keyframes(layer) {
		const list = kids(layer, 'frames');
		return at => {
			const i = list.findIndex(f => num(f, 'index') <= at && at < num(f, 'index') + num(f, 'duration', 1));
			return i < 0 ? undefined : { frame: list[i], next: list[i + 1], position: at - num(list[i], 'index') };
		};
	}
	const lengthOf = timeline =>
		Math.max(
			1,
			...kids(timeline, 'layers').flatMap(l => kids(l, 'frames').map(f => num(f, 'index') + num(f, 'duration', 1)))
		);
	const timelineOf = symbol => kid(kid(symbol, 'timeline'), 'DOMTimeline');

	/** Everything a timeline shows on a frame, from back to front. A slot is a place in the stacking order. */
	function display(timeline, at, slot, matrix, color) {
		const layers = kids(timeline, 'layers');
		const result = [];
		for (let i = layers.length - 1; i >= 0; i--) {
			const layer = layers[i];
			const type = layer.at.layerType;
			if (type === 'guide' || type === 'folder') continue;
			const found = keyframes(layer)(at);
			if (!found) continue;
			const objects = showLayer(found, [...slot, layers.length - i], matrix, color);
			if (type === 'mask') objects.forEach(o => (o.masks = [...slot, `mask${i}`].join('/')));
			else {
				let parent = layer.at.parentLayerIndex;
				while (parent !== undefined && layers[parent].at.layerType === 'folder')
					parent = layers[parent].at.parentLayerIndex;
				if (parent !== undefined && layers[parent].at.layerType === 'mask') {
					const mask = [...slot, `mask${parent}`].join('/');
					objects.forEach(o => (o.maskedBy = [mask, ...(o.maskedBy ?? [])]));
				}
			}
			result.push(...objects);
		}
		// A mask goes under what it hides, although its layer is above
		for (const mask of result.filter(o => o.masks)) {
			const first = result.findIndex(o => o.maskedBy?.includes(mask.masks));
			const masked = result.find(o => o.maskedBy?.includes(mask.masks));
			result.splice(result.indexOf(mask), 1);
			if (!masked) continue;
			mask.slot = [...masked.slot.slice(0, slot.length + 1), -1, ...mask.slot.slice(slot.length)];
			result.splice(first, 0, mask);
		}
		return result;
	}
	function showLayer({ frame, next, position }, slot, matrix, color) {
		const elements = kids(frame, 'elements');
		const duration = num(frame, 'duration', 1);
		const key = num(frame, 'index');
		const t = position > 0 ? easing(frame)(position / duration) : 0;
		const placed = (order, id, m, cx, rest = {}) => ({ slot: [...slot, order], id, m, cx, ...rest });
		if (frame.at.tweenType === 'shape' && position > 0 && kid(frame, 'MorphShape') && next) {
			return [placed(0, addShape([morphShape(frame, next, t)]), matrix, color)];
		}
		const result = [];
		let groups = [];
		const flush = order => {
			if (groups.some(g => g.edges.length)) result.push(placed(order, addShape(groups), matrix, color));
			groups = [];
		};
		const visit = (node, order) => {
			if (node.tag === 'DOMGroup') {
				// The members already have their own position
				kids(node, 'members').forEach(member => visit(member, order));
			} else if (node.tag === 'DOMShape') groups.push(readShape(node));
			else if (node.tag === 'DOMBitmapInstance') groups.push(bitmapShape(node));
			else if (node.tag === 'DOMSymbolInstance') {
				flush(result.length);
				const target = kids(next, 'elements').find(e => e.tag === 'DOMSymbolInstance');
				const tweened = frame.at.tweenType === 'motion' && position > 0 && target && elements.length === 1;
				let m = matrixOf(node),
					cx = colorTransform(node),
					fl = filtersOf(node);
				if (tweened) {
					m = mixMatrix(m, matrixOf(target), pivotOf(node), pivotOf(target), rotation(frame), t);
					cx = lerpA(cx, colorTransform(target), t);
					fl = mixFilters(fl, filtersOf(target), t);
				}
				m = multiply(matrix, m);
				cx = combineColors(color, cx);
				const symbol = symbols.get(node.at.libraryItemName);
				if (!symbol) throw new Error(`symbol ${node.at.libraryItemName}`);
				if (node.at.symbolType === 'graphic') {
					const timeline = timelineOf(symbol),
						length = lengthOf(timeline),
						first = num(node, 'firstFrame');
					let inner = first;
					if (node.at.loop === 'play once') inner = Math.min(length - 1, first + position);
					else if (node.at.loop !== 'single frame') inner = (first + position) % length;
					result.push(...display(timeline, inner, [...slot, result.length], m, cx));
				} else {
					const bl = BLENDS[node.at.blendMode ?? 'normal'];
					if (bl === undefined) throw new Error(`blend ${node.at.blendMode}`);
					result.push(
						placed(result.length, addSprite(symbol), m, cx, {
							...(fl.length ? { fl: fl.map(outFilter) } : {}),
							...(bl ? { bl } : {}),
							...(node.at.name ? { n: node.at.name } : {}),
							key
						})
					);
				}
			} else throw new Error(`element ${node.tag}`);
		};
		elements.forEach(e => visit(e, 0));
		flush(result.length);
		return result;
	}

	const spriteIds = new Map();
	function addSprite(symbol) {
		if (!spriteIds.has(symbol)) {
			const id = String(spriteIds.size + 1);
			spriteIds.set(symbol, id);
			out.sprites[id] = timeline(timelineOf(symbol), false);
		}
		return spriteIds.get(symbol);
	}

	function timeline(node, root) {
		const frames = Array.from({ length: lengthOf(node) }, (_, at) => display(node, at, [], IDENTITY, NO_COLOR));
		// Every slot gets the same depth all along
		const order = (a, b) => {
			for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return (a[i] ?? -2) - (b[i] ?? -2);
			return 0;
		};
		const slots = new Map(frames.flat().map(o => [o.slot.join(), o.slot]));
		const depths = new Map([...slots].sort((a, b) => order(a[1], b[1])).map(([k], i) => [k, i + 1]));
		const result = [];
		let before = new Map();
		frames.forEach((objects, at) => {
			const now = new Map();
			for (const o of objects) {
				const d = depths.get(o.slot.join());
				const props = { id: o.id };
				const m = o.m.map((v, i) => (i < 4 ? r5(v) : Math.round(v * 20) / 20));
				if (!sameList(m, IDENTITY)) props.m = m;
				if (!sameList(o.cx, NO_COLOR)) props.cx = o.cx.map(r5);
				for (const k of ['fl', 'bl', 'n']) if (o[k] !== undefined) props[k] = o[k];
				if (o.masks)
					props.clip = Math.max(
						...objects.filter(x => x.maskedBy?.includes(o.masks)).map(x => depths.get(x.slot.join()))
					);
				now.set(d, props);
			}
			const ops = [];
			for (const d of before.keys()) if (!now.has(d)) ops.push({ d, rm: 1 });
			const DEFAULTS = { m: IDENTITY, cx: NO_COLOR, fl: [], bl: 0 };
			for (const [d, props] of [...now].sort((a, b) => a[0] - b[0])) {
				const old = before.get(d);
				if (!old || old.id !== props.id || old.n !== props.n || old.clip !== props.clip) {
					ops.push({ d, ...props });
					continue;
				}
				const changes = {};
				for (const [k, missing] of Object.entries(DEFAULTS)) {
					if (JSON.stringify(old[k]) !== JSON.stringify(props[k])) changes[k] = props[k] ?? missing;
				}
				if (Object.keys(changes).length) ops.push({ d, mv: 1, ...changes });
			}
			before = now;
			const frame = { ops };
			for (const layer of kids(node, 'layers')) {
				const f = kids(layer, 'frames').find(k => num(k, 'index') === at);
				if (!f || layer.at.layerType === 'guide') continue;
				if (f.at.name && (f.at.labelType ?? 'name') === 'name') frame.label = f.at.name;
				const script = kid(kid(f, 'Actionscript'), 'script');
				if (script?.text.trim()) (frame.as ??= []).push(compile(script.text, root));
			}
			result.push(frame);
		});
		return result;
	}
	out.sprites.root = timeline(kids(doc, 'timelines')[0], true);
	return out;
}
const [dest, ...files] = process.argv.slice(2);
fs.mkdirSync(dest, { recursive: true });
for (const argument of files) {
	const [name, file] = argument.split('=');
	try {
		fs.writeFileSync(path.join(dest, `${name}.json`), JSON.stringify(convert(file)) + '\n');
	} catch (error) {
		throw new Error(`${file}: not supported`, { cause: error });
	}
}
