/** Shapes and images, in the format of `ed-ui/src/assets/npc`: common to the two converters. */
import zlib from 'node:zlib';

export const r5 = v => Math.round(v * 1e5) / 1e5;
const r2 = v => Math.round(v * 100) / 100;
export const lerp = (a, b, t) => a + (b - a) * t;
export const lerpA = (a, b, t) => a.map((v, i) => lerp(v, b[i], t));

const rev = s => (s.length === 4 ? [s[2], s[3], s[0], s[1]] : [s[4], s[5], s[2], s[3], s[0], s[1]]);
const n20 = v => r2(v / 20);
function pathOf(segs, chain) {
	let out = '';
	const add = (s, move) => {
		if (move) out += `M${n20(s[0])} ${n20(s[1])}`;
		out += s.length === 4 ? `L${n20(s[2])} ${n20(s[3])}` : `Q${n20(s[2])} ${n20(s[3])} ${n20(s[4])} ${n20(s[5])}`;
	};
	if (!chain) {
		let px, py;
		for (const s of segs) {
			add(s, s[0] !== px || s[1] !== py);
			[px, py] = s.slice(-2);
		}
		return out;
	}
	const from = new Map(),
		key = (x, y) => x + ',' + y;
	segs.forEach((s, i) => {
		const k = key(s[0], s[1]);
		(from.get(k) ?? from.set(k, []).get(k)).push(i);
	});
	const used = new Uint8Array(segs.length);
	for (let i = 0; i < segs.length; i++) {
		if (used[i]) continue;
		let j = i,
			first = true;
		const start = key(segs[i][0], segs[i][1]);
		while (j !== undefined) {
			used[j] = 1;
			add(segs[j], first);
			first = false;
			const k = key(...segs[j].slice(-2));
			if (k === start) break;
			j = from.get(k)?.find(q => !used[q]);
		}
		out += 'Z';
	}
	return out;
}
function outFill(f) {
	if (f.t === 'c') return { c: f.c };
	if (f.t === 'b') return { b: f.id, m: f.m.map((v, i) => (i < 4 ? v / 20 : v)), repeat: f.repeat };
	return {
		g: f.t,
		m: f.m,
		stops: f.stops.map(([o, c]) => [r5(o), c]),
		...(f.focal ? { focal: f.focal } : {}),
		...(f.spread ? { spread: f.spread } : {})
	};
}
export function buildShape(groups) {
	const layers = [];
	for (const g of groups) {
		g.fills.forEach((f, i) => {
			const segs = [];
			for (const e of g.edges) {
				if (e.f0 === e.f1) continue;
				if (e.f1 === i + 1) segs.push(e.seg);
				if (e.f0 === i + 1) segs.push(rev(e.seg));
			}
			if (segs.length) layers.push({ d: pathOf(segs, true), ...outFill(f) });
		});
		g.lines.forEach((l, i) => {
			const segs = g.edges.filter(e => e.l === i + 1).map(e => e.seg);
			if (segs.length)
				layers.push({
					d: pathOf(segs, false),
					w: Math.max(l.w, 0.05),
					cap: l.cap,
					join: l.join,
					miter: l.miter,
					...(l.fill ? outFill(l.fill) : { c: l.c })
				});
		});
	}
	return layers;
}
export const dataUrl = b =>
	`data:image/${b[0] === 0x89 ? 'png' : b[0] === 0x47 ? 'gif' : 'jpeg'};base64,${b.toString('base64')}`;
export function png(w, h, rgba) {
	const raw = Buffer.alloc(h * (w * 4 + 1));
	for (let y = 0; y < h; y++) rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
	const chunk = (t, d) => {
		const c = Buffer.concat([Buffer.from(t), d]),
			l = Buffer.alloc(4),
			k = Buffer.alloc(4);
		l.writeUInt32BE(d.length);
		k.writeUInt32BE(zlib.crc32(c));
		return Buffer.concat([l, c, k]);
	};
	const hd = Buffer.alloc(13);
	hd.writeUInt32BE(w, 0);
	hd.writeUInt32BE(h, 4);
	hd[8] = 8;
	hd[9] = 6;
	return Buffer.concat([
		Buffer.from('89504e470d0a1a0a', 'hex'),
		chunk('IHDR', hd),
		chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
		chunk('IEND', Buffer.alloc(0))
	]);
}
