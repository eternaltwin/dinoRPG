/**
 * Converts the SWF files of the NPCs into the JSON files of `ed-ui/src/assets/npc`, played by `ed-ui/src/utils/npc`.
 * Every known SWF is already converted: this is kept to explain the format, or to fix a conversion.
 *
 * Usage: node scripts/npc/convert.mjs <output directory> <file.swf>...
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

class Reader {
	constructor(buf) {
		this.b = buf;
		this.p = 0;
		this.bit = 0;
	}
	align() {
		if (this.bit) {
			this.bit = 0;
			this.p++;
		}
	}
	u8() {
		this.align();
		return this.b[this.p++];
	}
	u16() {
		this.align();
		const v = this.b.readUInt16LE(this.p);
		this.p += 2;
		return v;
	}
	s16() {
		this.align();
		const v = this.b.readInt16LE(this.p);
		this.p += 2;
		return v;
	}
	u32() {
		this.align();
		const v = this.b.readUInt32LE(this.p);
		this.p += 4;
		return v;
	}
	fixed() {
		this.align();
		const v = this.b.readInt32LE(this.p) / 65536;
		this.p += 4;
		return v;
	}
	fixed8() {
		return this.s16() / 256;
	}
	f32() {
		this.align();
		const v = this.b.readFloatLE(this.p);
		this.p += 4;
		return v;
	}
	str() {
		this.align();
		const e = this.b.indexOf(0, this.p);
		const s = this.b.toString('utf8', this.p, e);
		this.p = e + 1;
		return s;
	}
	ub(n) {
		let v = 0;
		while (n-- > 0) {
			v = v * 2 + ((this.b[this.p] >> (7 - this.bit)) & 1);
			if (++this.bit === 8) {
				this.bit = 0;
				this.p++;
			}
		}
		return v;
	}
	sb(n) {
		if (!n) return 0;
		const v = this.ub(n);
		return v >= 2 ** (n - 1) ? v - 2 ** n : v;
	}
	fb(n) {
		return this.sb(n) / 65536;
	}
	rect() {
		this.align();
		const n = this.ub(5);
		const r = [this.sb(n), this.sb(n), this.sb(n), this.sb(n)];
		this.align();
		return r.map(v => v / 20);
	}
	matrix() {
		this.align();
		let a = 1,
			d = 1,
			b = 0,
			c = 0;
		if (this.ub(1)) {
			const n = this.ub(5);
			a = this.fb(n);
			d = this.fb(n);
		}
		if (this.ub(1)) {
			const n = this.ub(5);
			b = this.fb(n);
			c = this.fb(n);
		}
		const n = this.ub(5);
		const m = [a, b, c, d, this.sb(n) / 20, this.sb(n) / 20];
		this.align();
		return m.map(r5);
	}
	// [mr, mg, mb, ma, ar, ag, ab, aa]
	cxform(alpha) {
		this.align();
		const add = this.ub(1),
			mul = this.ub(1),
			n = this.ub(4),
			k = alpha ? 4 : 3;
		const m = [1, 1, 1, 1],
			o = [0, 0, 0, 0];
		if (mul) for (let i = 0; i < k; i++) m[i] = this.sb(n) / 256;
		if (add) for (let i = 0; i < k; i++) o[i] = this.sb(n);
		this.align();
		return [...m, ...o];
	}
	rgb() {
		return [this.u8(), this.u8(), this.u8(), 1];
	}
	rgba() {
		return [this.u8(), this.u8(), this.u8(), r5(this.u8() / 255)];
	}
}
const r5 = v => Math.round(v * 1e5) / 1e5;
const r2 = v => Math.round(v * 100) / 100;
const lerp = (a, b, t) => a + (b - a) * t;
const lerpA = (a, b, t) => a.map((v, i) => lerp(v, b[i], t));

function gradient(r, v, morph, focal) {
	const h = r.u8(),
		n = h & 15,
		stops = [],
		stops2 = [];
	for (let i = 0; i < n; i++) {
		stops.push([r.u8() / 255, v >= 3 ? r.rgba() : r.rgb()]);
		if (morph) stops2.push([r.u8() / 255, r.rgba()]);
	}
	return { spread: h >> 6, stops, stops2, focal: focal ? r.fixed8() : 0 };
}
function fillStyle(r, v, morph) {
	const t = r.u8();
	if (t === 0) {
		const c = v >= 3 ? r.rgba() : r.rgb();
		return { t: 'c', c, c2: morph ? r.rgba() : c };
	}
	const m = r.matrix(),
		m2 = morph ? r.matrix() : m;
	if (t === 0x10 || t === 0x12 || t === 0x13)
		return { t: t === 0x10 ? 'l' : 'r', m, m2, ...gradient(r, v, morph, t === 0x13) };
	throw new Error('fill ' + t);
}
function readFill(r, v, morph) {
	const t = r.b[r.p + (r.bit ? 1 : 0)];
	if (t < 0x40) return fillStyle(r, v, morph);
	r.u8();
	const id = r.u16(),
		m = r.matrix(),
		m2 = morph ? r.matrix() : m;
	return { t: 'b', id, m, m2, repeat: !(t & 1), smooth: t < 0x42 };
}
const count = (r, v) => {
	const n = r.u8();
	return n === 255 && v >= 2 ? r.u16() : n;
};
function styles(r, v) {
	const fills = [],
		lines = [];
	for (let n = count(r, v); n > 0; n--) fills.push(readFill(r, v));
	for (let n = count(r, v); n > 0; n--) {
		if (v < 4) lines.push({ w: r.u16() / 20, c: v >= 3 ? r.rgba() : r.rgb(), cap: 0, join: 0 });
		else lines.push(line2(r));
	}
	return { fills, lines };
}
function line2(r, morph) {
	const w = r.u16() / 20,
		w2 = morph ? r.u16() / 20 : w;
	r.align();
	const cap = r.ub(2),
		join = r.ub(2),
		hasFill = r.ub(1);
	r.ub(11);
	const miter = join === 2 ? r.fixed8() : 3;
	const l = { w, w2, cap, join, miter };
	if (hasFill) l.fill = readFill(r, 3, morph);
	else {
		l.c = r.rgba();
		l.c2 = morph ? r.rgba() : l.c;
	}
	return l;
}
/** Reads the records of a shape: edges {f0,f1,l,seg:[x0,y0,(cx,cy),x1,y1]} for each group of styles. */
function records(r, v, st) {
	r.align();
	let nf = r.ub(4),
		nl = r.ub(4),
		x = 0,
		y = 0,
		f0 = 0,
		f1 = 0,
		l = 0;
	const groups = [{ ...st, edges: [] }],
		moves = [];
	for (;;) {
		if (r.ub(1)) {
			const straight = r.ub(1),
				n = r.ub(4) + 2,
				x0 = x,
				y0 = y;
			let seg;
			if (straight) {
				if (r.ub(1)) {
					x += r.sb(n);
					y += r.sb(n);
				} else if (r.ub(1)) y += r.sb(n);
				else x += r.sb(n);
				seg = [x0, y0, x, y];
			} else {
				const cx = x + r.sb(n),
					cy = y + r.sb(n);
				x = cx + r.sb(n);
				y = cy + r.sb(n);
				seg = [x0, y0, cx, cy, x, y];
			}
			groups.at(-1).edges.push({ f0, f1, l, seg });
			continue;
		}
		const fl = r.ub(5);
		if (!fl) break;
		if (fl & 1) {
			const n = r.ub(5);
			x = r.sb(n);
			y = r.sb(n);
		}
		if (fl & 2) f0 = r.ub(nf);
		if (fl & 4) f1 = r.ub(nf);
		if (fl & 8) l = r.ub(nl);
		if (fl & 16) {
			groups.push({ ...styles(r, v), edges: [] });
			r.align();
			nf = r.ub(4);
			nl = r.ub(4);
			// The indexes read in this same record are those of the new styles
			if (!(fl & 2)) f0 = 0;
			if (!(fl & 4)) f1 = 0;
			if (!(fl & 8)) l = 0;
		}
	}
	r.align();
	return groups;
}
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
function buildShape(groups) {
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
function readMorph(r, v2) {
	r.rect();
	r.rect();
	if (v2) {
		r.rect();
		r.rect();
		r.u8();
	}
	r.u32();
	const fills = [],
		lines = [];
	for (let n = count(r, 3); n > 0; n--) fills.push(readFill(r, 3, true));
	for (let n = count(r, 3); n > 0; n--) {
		if (v2) lines.push(line2(r, true));
		else {
			const w = r.u16() / 20,
				w2 = r.u16() / 20;
			lines.push({ w, w2, c: r.rgba(), c2: r.rgba(), cap: 0, join: 0 });
		}
	}
	const a = records(r, 3, { fills, lines })[0];
	const b = records(r, 3, { fills: [], lines: [] })[0];
	return { ...a, end: b.edges };
}
const curve = s => (s.length === 6 ? s : [s[0], s[1], (s[0] + s[2]) / 2, (s[1] + s[3]) / 2, s[2], s[3]]);
function morphAt(m, ratio) {
	const t = ratio / 65535;
	const edges = m.edges.map((e, i) => {
		const o = m.end[i]?.seg ?? e.seg;
		const seg = e.seg.length === o.length ? lerpA(e.seg, o, t) : lerpA(curve(e.seg), curve(o), t);
		return { ...e, seg: seg.map(v => Math.round(v * 8) / 8) };
	});
	const mixF = f => ({
		...f,
		...(f.c ? { c: lerpA(f.c, f.c2, t) } : { m: lerpA(f.m, f.m2, t) }),
		...(f.stops2?.length
			? { stops: f.stops.map((s, i) => [lerp(s[0], f.stops2[i][0], t), lerpA(s[1], f.stops2[i][1], t)]) }
			: {})
	});
	return buildShape([
		{
			fills: m.fills.map(mixF),
			lines: m.lines.map(l => ({
				...l,
				w: lerp(l.w, l.w2, t),
				...(l.c ? { c: lerpA(l.c, l.c2, t) } : { fill: mixF(l.fill) })
			})),
			edges
		}
	]);
}

function filters(r) {
	const out = [];
	for (let n = r.u8(); n > 0; n--) {
		const t = r.u8();
		if (t === 0) {
			// drop shadow
			const c = r.rgba(),
				bx = r.fixed(),
				by = r.fixed(),
				a = r.fixed(),
				dist = r.fixed(),
				s = r.fixed8(),
				f = r.u8();
			out.push({
				t: 'glow',
				c,
				bx,
				by,
				s,
				q: f & 31,
				inner: f >> 7,
				ko: (f >> 6) & 1,
				hide: !((f >> 5) & 1),
				dx: r5(Math.cos(a) * dist),
				dy: r5(Math.sin(a) * dist)
			});
		} else if (t === 1) {
			const bx = r.fixed(),
				by = r.fixed();
			out.push({ t: 'blur', bx, by, q: r.u8() >> 3 });
		} else if (t === 2) {
			const c = r.rgba(),
				bx = r.fixed(),
				by = r.fixed(),
				s = r.fixed8(),
				f = r.u8();
			out.push({ t: 'glow', c, bx, by, s, q: f & 31, inner: f >> 7, ko: (f >> 6) & 1, dx: 0, dy: 0 });
		} else if (t === 6) out.push({ t: 'cm', m: Array.from({ length: 20 }, () => r5(r.f32())) });
		else throw new Error('filter ' + t);
	}
	return out;
}

/** Decodes AVM1 into a list of [op, ...args]; jumps target the index of an instruction. */
function actions(b, warn) {
	const r = new Reader(b),
		code = [],
		at = new Map();
	let pool = [];
	while (r.p < b.length) {
		at.set(r.p, code.length);
		const op = r.u8();
		if (!op) break;
		const len = op >= 0x80 ? r.u16() : 0,
			end = r.p + len;
		const names = {
			4: 'next',
			5: 'prev',
			6: 'play',
			7: 'stop',
			0x0a: 'add',
			0x0b: 'sub',
			0x0c: 'mul',
			0x0d: 'div',
			0x0e: 'eq',
			0x0f: 'lt',
			0x10: 'and',
			0x11: 'or',
			0x12: 'not',
			0x17: 'pop',
			0x1c: 'getv',
			0x1d: 'setv',
			0x30: 'rand',
			0x3c: 'setv',
			0x3d: 'callf',
			0x47: 'add',
			0x48: 'lt',
			0x49: 'eq',
			0x4c: 'dup',
			0x4e: 'getm',
			0x4f: 'setm',
			0x50: 'inc',
			0x51: 'dec',
			0x52: 'callm',
			0x42: 'arr',
			0x66: 'eqs',
			0x67: 'gt',
			0x41: 'var',
			0x22: 'getp'
		};
		if (op === 0x88) pool = Array.from({ length: r.u16() }, () => r.str());
		else if (op === 0x96) {
			while (r.p < end) {
				const t = r.u8();
				if (t === 0) code.push(['push', r.str()]);
				else if (t === 1) code.push(['push', r.f32()]);
				else if (t === 2) code.push(['push', null]);
				else if (t === 3) code.push(['undef']);
				else if (t === 4) code.push(['reg', r.u8()]);
				else if (t === 5) code.push(['push', !!r.u8()]);
				else if (t === 6) {
					const h = b.readUInt32LE(r.p),
						l = b.readUInt32LE(r.p + 4);
					r.p += 8;
					const d = Buffer.alloc(8);
					d.writeUInt32LE(l, 0);
					d.writeUInt32LE(h, 4);
					code.push(['push', d.readDoubleLE(0)]);
				} else if (t === 7) {
					code.push(['push', b.readInt32LE(r.p)]);
					r.p += 4;
				} else if (t === 8) code.push(['push', pool[r.u8()]]);
				else if (t === 9) code.push(['push', pool[r.u16()]]);
			}
		} else if (op === 0x99 || op === 0x9d) code.push([op === 0x99 ? 'jmp' : 'if', { to: end + r.s16() }]);
		else if (op === 0x81) code.push(['goto', r.u16() + 1]);
		else if (op === 0x8c) code.push(['goto', r.str()]);
		else if (op === 0x9f) {
			const f = r.u8();
			code.push(['goto2', f & 1, f & 2 ? r.u16() : 0]);
		} else if (op === 0x8b) code.push(['settarget', r.str()]);
		else if (op === 0x87) code.push(['setreg', r.u8()]);
		else if (names[op]) code.push([names[op]]);
		else {
			warn('AVM1 action 0x' + op.toString(16));
			code.push(['bad', op]);
		}
		r.p = end;
	}
	at.set(r.p, code.length);
	for (const c of code) if (c[1]?.to !== undefined) c[1] = at.get(c[1].to) ?? code.length;
	return code;
}

function jpeg(b, tables) {
	// Put the shared tables back, and drop the stray EOI/SOI markers
	let out = tables?.length ? Buffer.concat([tables, b]) : b;
	const parts = [];
	let i = 0;
	const junk = Buffer.from([0xff, 0xd9, 0xff, 0xd8]);
	for (let j; (j = out.indexOf(junk, i)) >= 0; i = j + 4) parts.push(out.subarray(i, j));
	out = Buffer.concat([...parts, out.subarray(i)]);
	return out;
}
const dataUrl = b =>
	`data:image/${b[0] === 0x89 ? 'png' : b[0] === 0x47 ? 'gif' : 'jpeg'};base64,${b.toString('base64')}`;
function crc(b) {
	return zlib.crc32(b);
}
function png(w, h, rgba) {
	const raw = Buffer.alloc(h * (w * 4 + 1));
	for (let y = 0; y < h; y++) rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
	const chunk = (t, d) => {
		const c = Buffer.concat([Buffer.from(t), d]),
			l = Buffer.alloc(4),
			k = Buffer.alloc(4);
		l.writeUInt32BE(d.length);
		k.writeUInt32BE(crc(c));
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
function lossless(r, v, len) {
	const start = r.p;
	const id = r.u16(),
		f = r.u8(),
		w = r.u16(),
		h = r.u16(),
		n = f === 3 ? r.u8() + 1 : 0;
	const d = zlib.inflateSync(r.b.subarray(r.p, start + len)),
		out = Buffer.alloc(w * h * 4);
	const a = v === 2,
		ps = a ? 4 : 3;
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++) {
			let R,
				G,
				B,
				A = 255;
			const o = (y * w + x) * 4;
			if (f === 3) {
				const k = d[n * ps + y * ((w + 3) & ~3) + x] * ps;
				[R, G, B] = d.subarray(k, k + 3);
				if (a) A = k < n * ps ? d[k + 3] : 0;
			} else if (f === 5) {
				const k = o;
				[A, R, G, B] = d.subarray(k, k + 4);
				if (!a) A = 255;
			} else throw new Error('15-bit bitmap');
			if (a && A) {
				R = Math.min(255, (R * 255) / A);
				G = Math.min(255, (G * 255) / A);
				B = Math.min(255, (B * 255) / A);
			}
			out[o] = R;
			out[o + 1] = G;
			out[o + 2] = B;
			out[o + 3] = A;
		}
	return [id, png(w, h, out)];
}

function convert(file) {
	const raw = fs.readFileSync(file),
		sig = raw.toString('latin1', 0, 3);
	const body = sig === 'CWS' ? zlib.inflateSync(raw.subarray(8)) : raw.subarray(8);
	const r = new Reader(body),
		rc = r.rect(),
		warnings = new Set(),
		warn = w => warnings.add(w);
	const out = {
		w: rc[1] - rc[0],
		h: rc[3] - rc[2],
		fps: r.u16() / 256,
		bg: [255, 255, 255, 1],
		shapes: {},
		images: {},
		alphas: {},
		sprites: {}
	};
	r.u16();
	const morphs = {};
	let tables = null;

	function place(r, v, end) {
		const f = r.u8(),
			f3 = v === 3 ? r.u8() : 0,
			o = { d: r.u16() };
		if (f3 & 8) r.str();
		if (f & 1) o.mv = 1;
		if (f & 2) o.id = r.u16();
		if (f & 4) o.m = r.matrix();
		if (f & 8) o.cx = r.cxform(true);
		if (f & 16) o.ratio = r.u16();
		if (f & 32) o.n = r.str();
		if (f & 64) o.clip = r.u16();
		if (f3 & 1) o.fl = filters(r);
		if (f3 & 2) {
			const b = r.u8();
			o.bl = b > 1 ? b : 0;
		}
		if (f3 & 4) r.u8();
		if (f3 & 32) {
			if (!r.u8()) o.hide = 1;
			else o.hide = 0;
		}
		if (f & 128) warn('clipActions');
		return o;
	}
	function timeline(r, end) {
		const frames = [],
			ids = {};
		let cur = { ops: [] };
		while (r.p < end) {
			const h = r.u16(),
				t = h >> 6;
			let len = h & 63;
			if (len === 63) len = r.u32();
			const p = r.p,
				e = p + len;
			if (t === 0) break;
			try {
				tag(t, len, e);
			} catch (x) {
				warn(`tag ${t}: ${x.message}`);
			}
			r.p = e;
			r.bit = 0;
		}
		return frames;
		function tag(t, len, e) {
			const sv = { 2: 1, 22: 2, 32: 3, 83: 4 }[t];
			if (t === 1) {
				frames.push(cur);
				cur = { ops: [] };
			} else if (sv) {
				const id = r.u16();
				r.rect();
				if (sv === 4) {
					r.rect();
					r.u8();
				}
				out.shapes[id] = buildShape(records(r, sv, styles(r, sv)));
			} else if (t === 46 || t === 84) morphs[r.u16()] = readMorph(r, t === 84);
			else if (t === 39) {
				const id = r.u16();
				r.u16();
				out.sprites[id] = timeline(r, e);
			} else if (t === 26 || t === 70) {
				const o = place(r, t === 26 ? 2 : 3, e);
				if (o.id !== undefined) ids[o.d] = o.id;
				const mo = morphs[ids[o.d]];
				if (mo && (o.id !== undefined || o.ratio !== undefined)) {
					const k = `${ids[o.d]}@${o.ratio ?? 0}`;
					out.shapes[k] ??= morphAt(mo, o.ratio ?? 0);
					o.id = k;
					o.morph = 1;
				}
				delete o.ratio;
				cur.ops.push(o);
			} else if (t === 4) {
				const id = r.u16(),
					d = r.u16();
				ids[d] = id;
				cur.ops.push({ d, id, m: r.matrix(), ...(r.p < e ? { cx: r.cxform(false) } : {}) });
			} else if (t === 5) {
				r.u16();
				cur.ops.push({ d: r.u16(), rm: 1 });
			} else if (t === 28) cur.ops.push({ d: r.u16(), rm: 1 });
			else if (t === 43) cur.label = r.str();
			else if (t === 12) (cur.as ??= []).push(actions(body.subarray(r.p, e), warn));
			else if (t === 9) out.bg = r.rgb();
			else if (t === 8) tables = body.subarray(r.p, e);
			else if (t === 6) {
				const id = r.u16();
				out.images[id] = dataUrl(jpeg(body.subarray(r.p, e), tables));
			} else if (t === 21) {
				const id = r.u16();
				out.images[id] = dataUrl(jpeg(body.subarray(r.p, e)));
			} else if (t === 35 || t === 90) {
				const id = r.u16(),
					n = r.u32();
				if (t === 90) r.u16();
				out.images[id] = dataUrl(jpeg(body.subarray(r.p, r.p + n)));
				if (r.p + n < e) out.alphas[id] = zlib.inflateSync(body.subarray(r.p + n, e)).toString('base64');
			} else if (t === 20 || t === 36) {
				const [id, b] = lossless(r, t === 20 ? 1 : 2, len);
				out.images[id] = dataUrl(b);
			} else if (t === 60 || t === 61) warn('video');
			else if (![82, 69, 24, 64, 65, 76, 77, 86, 56, 41, 88, 73, 78, 74].includes(t)) warn('tag ' + t);
		}
	}
	out.sprites.root = timeline(r, body.length);
	if (warnings.size) out.warnings = [...warnings];
	return out;
}

const [dest, ...files] = process.argv.slice(2);
fs.mkdirSync(dest, { recursive: true });
for (const file of files) {
	const { warnings, ...movie } = convert(file);
	if (warnings) throw new Error(`${file}: not supported: ${warnings.join(', ')}`);
	fs.writeFileSync(path.join(dest, `${path.basename(file, '.swf')}.json`), JSON.stringify(movie) + '\n');
}
