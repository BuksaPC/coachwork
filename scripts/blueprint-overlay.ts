// @ts-nocheck -- dev tool; runs under Node (no @types/node in this project)
/**
 * Blueprint overlay check: draws the BUILT car (silhouette, glass, panel cuts, arch lips, wheels) as thin pale lines over the
 * design's reference images (dimmed) and the drawn blueprint curves in their role colours and line styles (the editor's
 * legend, src/body/blueprint-roles.ts), one PNG per view, and prints the
 * per-curve fidelity (mm).
 *
 *   node --experimental-transform-types --import ./scripts/body-node.mjs scripts/blueprint-overlay.ts design.coachwork.json [outDir]
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import { normalizeDesign } from '../src/core/pipeline';
import { overlaySegments } from '../src/body/blueprint-overlay';
import { blueprintFidelity } from '../src/body/blueprint-fidelity';
import { sampleAny } from '../src/body/blueprint-features';
import { curveDef } from '../src/body/blueprint';
import { denseLine } from '../src/body/panel-lines';
import { BUILT_STYLE, DASH_PX, roleColor, roleStyle } from '../src/body/blueprint-roles';

const HALO_RGB = [11, 14, 18];

function decodePng(buf: Buffer) {
  let p = 8, w = 0, h = 0, ct = 0, depth = 8, pal: Buffer | null = null;
  const idat: Buffer[] = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString('ascii', p + 4, p + 8), data = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); depth = data[8]; ct = data[9]; }
    else if (type === 'PLTE') pal = Buffer.from(data);
    else if (type === 'IDAT') idat.push(Buffer.from(data));
    p += 12 + len;
  }
  if (depth !== 8) throw new Error('only 8-bit PNG');
  const ch = ct === 0 ? 1 : ct === 2 ? 3 : ct === 3 ? 1 : ct === 4 ? 2 : 4;
  const raw = inflateSync(Buffer.concat(idat)), stride = w * ch, out = new Uint8Array(w * h * 3);
  const cur = new Uint8Array(stride), prev = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const ft = raw[y * (stride + 1)], row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? cur[i - ch] : 0, b = prev[i], c = i >= ch ? prev[i - ch] : 0;
      let v = row[i];
      if (ft === 1) v += a; else if (ft === 2) v += b; else if (ft === 3) v += (a + b) >> 1;
      else if (ft === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      cur[i] = v & 255;
    }
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 3;
      if (ct === 0 || ct === 4) out[o] = out[o + 1] = out[o + 2] = cur[x * ch];
      else if (ct === 3) { const k = cur[x] * 3; out[o] = pal[k]; out[o + 1] = pal[k + 1]; out[o + 2] = pal[k + 2]; }
      else { out[o] = cur[x * ch]; out[o + 1] = cur[x * ch + 1]; out[o + 2] = cur[x * ch + 2]; }
    }
    prev.set(cur);
  }
  return { w, h, rgb: out };
}

function encodePng(w: number, h: number, rgb: Uint8Array): Buffer {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; Buffer.from(rgb.buffer, rgb.byteOffset + y * w * 3, w * 3).copy(raw, y * (w * 3 + 1) + 1); }
  const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc = (b: Buffer) => { let c = -1; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (type: string, data: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, 'ascii'), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const file = process.argv[2], outDir = process.argv[3] ?? 'artifacts';
mkdirSync(outDir, { recursive: true });
const design = normalizeDesign(JSON.parse(readFileSync(file, 'utf8')));
const base = file.split('/').pop().replace(/\.coachwork\.json$|\.json$/, '');
for (const ref of design.references ?? []) {
  const img = decodePng(Buffer.from(ref.dataUrl.split(',')[1], 'base64'));
  // PAD=<px> adds a white margin so a body reaching past the drawing's edge stays visible
  const pad = Number(process.env.PAD ?? 0) | 0, w = img.w + 2 * pad, h = img.h + 2 * pad, rgb = new Uint8Array(w * h * 3).fill(255);
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w * 3; x++) rgb[((y + pad) * w + pad) * 3 + x] = 255 - Math.round((255 - img.rgb[y * img.w * 3 + x]) * 0.55); // dim the drawing
  const fx = ref.flipX ? -1 : 1, fy = ref.flipY ? -1 : 1;
  const px = (hh: number, vv: number) => [w / 2 + (hh - ref.offset[0]) / (ref.scale * fx), h / 2 + (ref.offset[1] - vv) / (ref.scale * fy)];
  const dot = (x: number, y: number, c: number[], r: number) => {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const X = Math.round(x + dx), Y = Math.round(y + dy);
      if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
      const o = (Y * w + X) * 3; rgb[o] = c[0]; rgb[o + 1] = c[1]; rgb[o + 2] = c[2];
    }
  };
  const line = (a: number[], b: number[], c: number[], r = 0) => {
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 2));
    for (let k = 0; k <= n; k++) dot(a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n, c, r);
  };
  // Every line is drawn twice: a dark casing first (so pale colours read over the white drawing), then its role colour,
  // dashed or dotted by the role's line style (src/body/blueprint-roles.ts).
  const strokes = [];
  const hexRgb = (hex: string) => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const addStroke = (pts: number[][], color: string, style: string, r: number) => strokes.push({ pts, col: hexRgb(color), dash: DASH_PX[style], r });
  for (const c of design.body.blueprint?.curves ?? []) {
    if (c.view !== ref.view || c.visible === false) continue;
    const pl = sampleAny(c).map(([hh, vv]) => (ref.view === 'rear' ? [-hh, vv] : [hh, vv]));
    const mirror = ref.view !== 'side' && curveDef(c.id)?.kind !== 'loop';
    for (const s of mirror ? [1, -1] : [1]) addStroke(pl.map(([hh, vv]) => px(hh * s, vv)), roleColor(c.id), roleStyle(c.id), 1);
  }
  for (const c of design.body.blueprint?.panelLines ?? []) {
    if (c.view !== ref.view || c.visible === false) continue;
    const pl = denseLine(c).map(([hh, vv]) => (ref.view === 'rear' ? [-hh, vv] : [hh, vv]));
    for (const s of ref.view === 'side' ? [1] : [1, -1]) addStroke(pl.map(([hh, vv]) => px(hh * s, vv)), roleColor(c.id), roleStyle(c.id), 1);
  }
  // built car, thin and pale, in the legend's "Built ..." colours (arch lips in their role colour)
  const built = new Map();
  for (const s of overlaySegments(design, ref.view)) {
    const k = (s.role ?? s.kind) + '|' + s.kind;
    if (!built.has(k)) built.set(k, { color: s.role ? roleColor(s.role) : BUILT_STYLE[s.kind].color, thick: s.kind === 'wheel' ? 0 : 1, segs: [] });
    built.get(k).segs.push(s);
  }
  const builtStrokes = [];
  for (const g of built.values()) for (const s of g.segs) builtStrokes.push({ pts: [px(...s.a), px(...s.b)], col: hexRgb(g.color), dash: null, r: g.thick, halo: g.thick + 1 });
  for (const pass of [0, 1]) for (const st of [...strokes, ...builtStrokes]) {
    let dist = 0;
    for (let i = 0; i + 1 < st.pts.length; i++) {
      const a = st.pts[i], b = st.pts[i + 1], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 2)), seg = Math.hypot(b[0] - a[0], b[1] - a[1]) / n;
      for (let k = 0; k <= n; k++) {
        const on = !st.dash || (dist + k * seg) % (st.dash[0] + st.dash[1]) < st.dash[0];
        if (pass === 0 || on) dot(a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n, pass === 0 ? HALO_RGB : st.col, pass === 0 ? (st.halo ?? st.r + 1) : st.r);
      }
      dist += seg * n;
    }
  }
  const out = join(outDir, `${base}-overlay-${ref.view}.png`);
  writeFileSync(out, encodePng(w, h, rgb));
  console.log('wrote', out);
}
for (const f of blueprintFidelity(design)) console.log(`${f.id.padEnd(8)} rms ${f.rms.toFixed(1).padStart(6)} mm  max ${f.max.toFixed(1).padStart(6)} mm  ${f.grade}`);
