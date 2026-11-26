/**
 * Pixel work on reference images for assisted tracing (pure, no DOM): snapping to the nearest dark line, the outer
 * silhouette of a drawing (profile top / sill, plan, sections), and the closed outline of the region around a click.
 * Images are grey arrays (0 dark .. 255 light); lines are expected dark on a light background (a dark background is
 * detected and inverted). Results are in plane coordinates through the image's placement (see reference.ts).
 */
import type { ReferenceImage } from '../../core/design';
import { pixelToPlane } from './reference';

export interface Gray { w: number; h: number; d: Uint8Array }
export interface Pt { h: number; v: number; corner?: boolean }
export type Placement = Pick<ReferenceImage, 'width' | 'height' | 'scale' | 'offset' | 'flipX' | 'flipY'>;

/** RGBA pixels to grey, transparent pixels count as white paper. */
export function toGray(rgba: ArrayLike<number>, w: number, h: number): Gray {
  const d = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const a = (rgba[i * 4 + 3] ?? 255) / 255;
    const y = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
    d[i] = Math.round(y * a + 255 * (1 - a));
  }
  return { w, h, d };
}

/** Light-on-dark drawings are inverted so lines are always dark (decided by the border pixels). */
export function normalizePolarity(g: Gray): Gray {
  let sum = 0, n = 0;
  for (let x = 0; x < g.w; x++) { sum += g.d[x] + g.d[(g.h - 1) * g.w + x]; n += 2; }
  for (let y = 0; y < g.h; y++) { sum += g.d[y * g.w] + g.d[y * g.w + g.w - 1]; n += 2; }
  if (sum / n >= 110) return g;
  return { ...g, d: g.d.map((v) => 255 - v) };
}

/** Otsu threshold: pixels below it are ink. */
export function otsu(g: Gray): number {
  const hist = new Float64Array(256);
  for (let i = 0; i < g.d.length; i++) hist[g.d[i]]++;
  const total = g.d.length;
  let sumAll = 0;
  for (let i = 0; i < 256; i++) sumAll += i * hist[i];
  let wB = 0, sumB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sumAll - sumB) / wF, between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; thr = t + 1; }
  }
  return Math.min(200, Math.max(60, thr));
}

/* ------------------------------------------------------------------ morphology */

/** Square dilation (radius r) with prefix sums along each axis. */
export function dilate(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return m.slice();
  const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
  const ps = new Int32Array(Math.max(w, h) + 1);
  for (let y = 0; y < h; y++) {
    ps[0] = 0;
    for (let x = 0; x < w; x++) ps[x + 1] = ps[x] + m[y * w + x];
    for (let x = 0; x < w; x++) tmp[y * w + x] = ps[Math.min(w, x + r + 1)] - ps[Math.max(0, x - r)] > 0 ? 1 : 0;
  }
  for (let x = 0; x < w; x++) {
    ps[0] = 0;
    for (let y = 0; y < h; y++) ps[y + 1] = ps[y] + tmp[y * w + x];
    for (let y = 0; y < h; y++) out[y * w + x] = ps[Math.min(h, y + r + 1)] - ps[Math.max(0, y - r)] > 0 ? 1 : 0;
  }
  return out;
}
const invert = (m: Uint8Array) => m.map((v) => (v ? 0 : 1));
export const erode = (m: Uint8Array, w: number, h: number, r: number) => invert(dilate(invert(m), w, h, r));

/** 4-connected flood over `allowed` from the seeds. */
export function flood(allowed: Uint8Array, w: number, h: number, seeds: number[]): Uint8Array {
  const seen = new Uint8Array(w * h), stack: number[] = [];
  for (const s of seeds) if (allowed[s] && !seen[s]) { seen[s] = 1; stack.push(s); }
  while (stack.length) {
    const p = stack.pop()!, x = p % w, y = (p - x) / w;
    if (x > 0 && allowed[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack.push(p - 1); }
    if (x < w - 1 && allowed[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack.push(p + 1); }
    if (y > 0 && allowed[p - w] && !seen[p - w]) { seen[p - w] = 1; stack.push(p - w); }
    if (y < h - 1 && allowed[p + w] && !seen[p + w]) { seen[p + w] = 1; stack.push(p + w); }
  }
  return seen;
}
const borderSeeds = (w: number, h: number) => {
  const s: number[] = [];
  for (let x = 0; x < w; x++) { s.push(x, (h - 1) * w + x); }
  for (let y = 0; y < h; y++) { s.push(y * w, y * w + w - 1); }
  return s;
};

/** Keeps the largest 8-connected component of a mask. */
export function largestComponent(m: Uint8Array, w: number, h: number): Uint8Array {
  const label = new Int32Array(w * h);
  let best = 0, bestId = 0, id = 0;
  const stack: number[] = [];
  for (let s = 0; s < w * h; s++) {
    if (!m[s] || label[s]) continue;
    id++; label[s] = id; stack.push(s);
    let n = 0;
    while (stack.length) {
      const p = stack.pop()!; n++;
      const x = p % w, y = (p - x) / w;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const q = ny * w + nx;
        if (m[q] && !label[q]) { label[q] = id; stack.push(q); }
      }
    }
    if (n > best) { best = n; bestId = id; }
  }
  return m.map((_, i) => (label[i] === bestId ? 1 : 0)) as Uint8Array;
}

/** Block-minimum downscale (thin dark lines survive). */
export function reduce(g: Gray, maxDim: number): { g: Gray; f: number } {
  const f = Math.max(1, Math.ceil(Math.max(g.w, g.h) / maxDim));
  if (f === 1) return { g, f };
  const w = Math.floor(g.w / f), h = Math.floor(g.h / f), d = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let m = 255;
    for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) m = Math.min(m, g.d[(y * f + j) * g.w + x * f + i]);
    d[y * w + x] = m;
  }
  return { g: { w, h, d }, f };
}

/* ------------------------------------------------------------------ snapping */

const darkCache = new WeakMap<Gray, { thr: number; dark: Uint8Array }>();
export function darkOf(g: Gray) {
  let c = darkCache.get(g);
  if (!c) {
    const thr = otsu(g), dark = new Uint8Array(g.w * g.h);
    for (let i = 0; i < dark.length; i++) dark[i] = g.d[i] < thr ? 1 : 0;
    c = { thr, dark };
    darkCache.set(g, c);
  }
  return c;
}

/** Pixel position -> plane (continuous pixel coordinates, origin top-left). */
export const planeToPixel = (r: Placement, p: { h: number; v: number }) => {
  const fx = r.flipX ? -1 : 1, fy = r.flipY ? -1 : 1;
  return { x: r.width / 2 + (p.h - r.offset[0]) / (r.scale * fx), y: r.height / 2 + (r.offset[1] - p.v) / (r.scale * fy) };
};

/**
 * The centre of the nearest ink pixel within `radiusPx` of a pixel position, or null. The nearest pixel sits on the
 * edge of a thick line; the weighted centre of the ink around it puts the result on the line's middle.
 */
export function snapToInk(g: Gray, x: number, y: number, radiusPx: number): { x: number; y: number } | null {
  const { dark } = darkOf(g);
  const cx = Math.round(x - 0.5), cy = Math.round(y - 0.5), R = Math.ceil(radiusPx);
  let best = Infinity, bx = -1, by = -1;
  for (let j = Math.max(0, cy - R); j <= Math.min(g.h - 1, cy + R); j++) for (let i = Math.max(0, cx - R); i <= Math.min(g.w - 1, cx + R); i++) {
    if (!dark[j * g.w + i]) continue;
    const d = Math.hypot(i + 0.5 - x, j + 0.5 - y);
    if (d < best) { best = d; bx = i; by = j; }
  }
  if (best > radiusPx || bx < 0) return null;
  // line centre: average of the ink in a small window along the directions the ink runs through
  let sx = 0, sy = 0, n = 0;
  for (let j = Math.max(0, by - 2); j <= Math.min(g.h - 1, by + 2); j++) for (let i = Math.max(0, bx - 2); i <= Math.min(g.w - 1, bx + 2); i++) {
    if (!dark[j * g.w + i]) continue;
    const wgt = 255 - g.d[j * g.w + i]; sx += (i + 0.5) * wgt; sy += (j + 0.5) * wgt; n += wgt;
  }
  return n ? { x: sx / n, y: sy / n } : { x: bx + 0.5, y: by + 0.5 };
}

/** Snaps a plane point to the nearest ink within `radius` plane units (metres); null when no ink is close. */
export function snapPlane(g: Gray, r: Placement, p: { h: number; v: number }, radius: number): { h: number; v: number } | null {
  const px = planeToPixel(r, p);
  const q = snapToInk(g, px.x * g.w / r.width, px.y * g.h / r.height, radius / r.scale * g.w / r.width);
  if (!q) return null;
  return pixelToPlane(r, { x: q.x * r.width / g.w, y: q.y * r.height / g.h });
}

/* ------------------------------------------------------------------ silhouette */

export interface Silhouette {
  /** 1 inside the car. Pixel grid of the (possibly reduced) image. */
  mask: Uint8Array; w: number; h: number;
  /** Plane position of a pixel centre. */
  toPlane(x: number, y: number): { h: number; v: number };
  /** Plane size of one pixel (m). */
  pixel: number;
}

/**
 * The car's solid shape: ink is thickened to seal small gaps in the outline, the background is flooded in from the image
 * border, everything else is car. Thin features (aerials, wipers, label lines) are removed, only the biggest piece is
 * kept (watermarks, dimension text, neighbouring drawings), and a frame around the sheet is ignored.
 */
export function silhouette(gray: Gray, place: Placement, maxDim = 900): Silhouette | null {
  const g0 = normalizePolarity(gray);
  const { g, f } = reduce(g0, maxDim);
  const { w, h } = g;
  const thr = otsu(g);
  const ink = new Uint8Array(w * h);
  for (let i = 0; i < ink.length; i++) ink[i] = g.d[i] < thr ? 1 : 0;
  const big = Math.max(w, h);
  // sheet furniture: straight rules running right across the sheet (ground line, frame, guide lines) are not part of the car
  for (let y = 0; y < h; y++) {
    let x = 0;
    while (x < w) {
      if (!ink[y * w + x]) { x++; continue; }
      let e = x; while (e < w && ink[y * w + e]) e++;
      if (x <= 1 && e >= w - 1) ink.fill(0, y * w + x, y * w + e);
      x = e;
    }
  }
  for (let x = 0; x < w; x++) {
    let y = 0;
    while (y < h) {
      if (!ink[y * w + x]) { y++; continue; }
      let e = y; while (e < h && ink[e * w + x]) e++;
      if (y <= 1 && e >= h - 1) for (let k = y; k < e; k++) ink[k * w + x] = 0;
      y = e;
    }
  }
  // extent of all ink: the car should span most of it
  let ix0 = w, ix1 = 0, iy0 = h, iy1 = 0;
  for (let i = 0; i < ink.length; i++) if (ink[i]) { const x = i % w, y = (i - x) / w; ix0 = Math.min(ix0, x); ix1 = Math.max(ix1, x); iy0 = Math.min(iy0, y); iy1 = Math.max(iy1, y); }
  const thin = Math.max(1, Math.round(0.006 * big));
  // Hairline outlines have gaps that let the background leak into the car: thicken the ink until the solid shape spans the drawing.
  let car: Uint8Array = new Uint8Array(w * h), ok = false;
  for (const frac of [0.004, 0.008, 0.014, 0.022, 0.032]) {
    const gap = Math.max(1, Math.round(frac * big));
    const outside = flood(invert(dilate(ink, w, h, gap)), w, h, borderSeeds(w, h));
    car = erode(invert(outside), w, h, gap);
    car = dilate(erode(car, w, h, thin), w, h, thin);
    car = largestComponent(car, w, h);
    let x0 = w, x1 = 0, y0 = h, y1 = 0;
    for (let i = 0; i < car.length; i++) if (car[i]) { const x = i % w, y = (i - x) / w; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    if (x1 - x0 >= 0.8 * (ix1 - ix0) && y1 - y0 >= 0.45 * (iy1 - iy0)) { ok = true; break; }
  }
  if (!ok) return null;
  let area = 0;
  for (let i = 0; i < car.length; i++) area += car[i];
  if (area < 0.01 * w * h || area > 0.97 * w * h) return null;
  const toPlane = (x: number, y: number) => pixelToPlane(place, { x: (x + 0.5) * f * place.width / g0.w, y: (y + 0.5) * f * place.height / g0.h });
  return { mask: car, w, h, toPlane, pixel: place.scale * f * place.width / g0.w };
}

const median = (a: number[], k: number) => a.map((_, i) => { const s = a.slice(Math.max(0, i - k), i + k + 1).sort((x, y) => x - y); return s[s.length >> 1]; });
/** 1-D opening (erode then dilate over a window of 2k+1 samples): removes bumps narrower than the window. */
function open1d(a: number[], k: number): number[] {
  const n = a.length, e = a.map((_, i) => { let m = Infinity; for (let j = i - k; j <= i + k; j++) m = Math.min(m, a[Math.min(n - 1, Math.max(0, j))]); return m; });
  return e.map((_, i) => { let m = -Infinity; for (let j = i - k; j <= i + k; j++) m = Math.max(m, e[Math.min(n - 1, Math.max(0, j))]); return m; });
}

/** Side view: topmost and bottommost car pixel of each column. `wheelSpans` are plane h ranges where the bottom is the wheel, not the body. */
export function sideProfile(s: Silhouette, wheelSpans: [number, number][] = []): { top: Pt[]; bottom: Pt[] } {
  const top: number[] = [], bot: number[] = [], cols: number[] = [];
  for (let x = 0; x < s.w; x++) {
    let a = -1, b = -1;
    for (let y = 0; y < s.h; y++) if (s.mask[y * s.w + x]) { if (a < 0) a = y; b = y; }
    if (a >= 0) { cols.push(x); top.push(a); bot.push(b + 1); }
  }
  const hOf = (x: number) => s.toPlane(x, 0).h;
  // bottom: body underside, wheel spans replaced by a straight run between the body on either side
  const bv = bot.map((y, i) => s.toPlane(cols[i], y - 0.5).v);
  const hs = cols.map(hOf);
  const inSpan = (h: number) => wheelSpans.some(([a, b]) => h >= Math.min(a, b) && h <= Math.max(a, b));
  const bottom: Pt[] = [];
  const keep = hs.map((h, i) => !inSpan(h) && Number.isFinite(bv[i]));
  for (let i = 0; i < hs.length; i++) {
    if (keep[i]) { bottom.push({ h: hs[i], v: bv[i] }); continue; }
    let l = i - 1, r = i + 1;
    while (l >= 0 && !keep[l]) l--;
    while (r < hs.length && !keep[r]) r++;
    if (l >= 0 && r < hs.length) { const t = (hs[i] - hs[l]) / (hs[r] - hs[l] || 1); bottom.push({ h: hs[i], v: bv[l] + (bv[r] - bv[l]) * t }); }
  }
  const tv = median(top.map((y, i) => s.toPlane(cols[i], y - 0.5).v), 1);
  const bvs = median(bottom.map((p) => p.v), 1);
  return { top: tv.map((v, i) => ({ h: hs[i], v })), bottom: bottom.map((p, i) => ({ h: p.h, v: bvs[i] })) };
}

/**
 * Half outline of a view looking along an axis (plan, or a front / rear section): for each row the half width about
 * the centre line h = 0 (the image is placed so the car is centred), with bumps narrower than `bump` (mirrors, aerials)
 * removed. Rows are ordered by increasing plane v.
 */
export function halfWidthAboutCentre(s: Silhouette, bump = 0.2): { v: number; w: number }[] {
  const rows: { v: number; w: number }[] = [];
  for (let y = s.h - 1; y >= 0; y--) {
    let a = -1, b = -1;
    for (let x = 0; x < s.w; x++) if (s.mask[y * s.w + x]) { if (a < 0) a = x; b = x; }
    if (a < 0) continue;
    const pa = s.toPlane(a - 0.5, y).h, pb = s.toPlane(b + 0.5, y).h;
    rows.push({ v: s.toPlane(0, y).v, w: (Math.abs(pa) + Math.abs(pb)) / 2 });
  }
  rows.sort((p, q) => p.v - q.v);
  const k = Math.max(1, Math.round(bump / 2 / s.pixel));
  const sm = median(open1d(rows.map((p) => p.w), k), 1);
  return rows.map((p, i) => ({ v: p.v, w: sm[i] }));
}

/** Drops the near-vertical ends of a profile (the nose / tail faces) so the line starts at the bonnet edge and ends at the tail edge. */
export function trimSteepEnds(pts: Pt[], slope = 1.5, maxFrac = 0.12): Pt[] {
  const n = pts.length, win = Math.max(2, Math.round(n * 0.01)), lim = Math.floor(n * maxFrac);
  const steep = (i: number) => { const a = pts[Math.max(0, i - win)], b = pts[Math.min(n - 1, i + win)]; return Math.abs(b.v - a.v) > slope * Math.abs(b.h - a.h); };
  let i = 0, j = n - 1;
  for (let k = 0; k < lim; k++) if (steep(k)) i = k + 1;
  for (let k = n - 1; k > n - 1 - lim; k--) if (steep(k)) j = k - 1;
  return j - i > 4 ? pts.slice(i, j + 1) : pts;
}

/* ------------------------------------------------------------------ simplifying */

function segDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b.h - a.h, dy = b.v - a.v, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.min(1, Math.max(0, ((p.h - a.h) * dx + (p.v - a.v) * dy) / l2)) : 0;
  return Math.hypot(p.h - (a.h + dx * t), p.v - (a.v + dy * t));
}
/** Indices kept by Ramer-Douglas-Peucker between i0 and i1 (inclusive of both). */
function rdp(pts: Pt[], i0: number, i1: number, tol: number, keep: Set<number>) {
  let worst = -1, wd = tol;
  for (let i = i0 + 1; i < i1; i++) { const d = segDist(pts[i], pts[i0], pts[i1]); if (d > wd) { wd = d; worst = i; } }
  if (worst < 0) return;
  keep.add(worst);
  rdp(pts, i0, worst, tol, keep);
  rdp(pts, worst, i1, tol, keep);
}

/** Turn angle (degrees) of the dense polyline at index i over a window of `span` plane units on each side. */
function turnAt(pts: Pt[], i: number, span: number, closed: boolean): number {
  const n = pts.length, at = (j: number) => (closed ? pts[((j % n) + n) % n] : pts[Math.min(n - 1, Math.max(0, j))]);
  const back = (dir: number) => { let j = i, acc = 0; while (acc < span && Math.abs(j - i) < n) { const nj = j + dir; if (!closed && (nj < 0 || nj >= n)) break; acc += Math.hypot(at(nj).h - at(j).h, at(nj).v - at(j).v); j = nj; } return at(j); };
  const a = back(-1), b = back(1), p = at(i);
  const v1 = [p.h - a.h, p.v - a.v], v2 = [b.h - p.h, b.v - p.v];
  const l = Math.hypot(v1[0], v1[1]) * Math.hypot(v2[0], v2[1]);
  if (l < 1e-12) return 0;
  return Math.acos(Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1]) / l))) * 180 / Math.PI;
}

export interface FitOptions { maxPoints: number; minPoints?: number; closed?: boolean; /** Sharp-corner angle (degrees). */ cornerDeg?: number; /** Plane distance over which the turn is measured (m). */ cornerSpan?: number }

/**
 * Dense polyline -> handles: the fewest points that stay within a tolerance (found by bisection so the count fits
 * `maxPoints`), with handles at sharp turns marked as corners. The Hermite curve through the handles follows the line.
 */
export function fitHandles(dense: Pt[], o: FitOptions): Pt[] {
  const n = dense.length;
  if (n < 3) return dense;
  const closed = !!o.closed;
  const pick = (tol: number) => {
    const keep = new Set<number>([0, n - 1]);
    if (closed) {
      // split a closed ring at the point farthest from the start
      let far = 0, fd = -1;
      for (let i = 0; i < n; i++) { const d = Math.hypot(dense[i].h - dense[0].h, dense[i].v - dense[0].v); if (d > fd) { fd = d; far = i; } }
      keep.add(far);
      rdp(dense, 0, far, tol, keep);
      rdp(dense, far, n - 1, tol, keep);
    } else rdp(dense, 0, n - 1, tol, keep);
    return [...keep].sort((a, b) => a - b);
  };
  let lo = 0.0003, hi = 0.2, idx = pick(lo);
  if (idx.length > o.maxPoints) {
    for (let it = 0; it < 24; it++) { const mid = Math.sqrt(lo * hi); idx = pick(mid); if (idx.length > o.maxPoints) lo = mid; else hi = mid; }
    idx = pick(hi);
  }
  if (closed && idx.length > 1 && idx[idx.length - 1] === n - 1) idx.pop();
  const cd = o.cornerDeg ?? 35, span = o.cornerSpan ?? 0.04;
  return idx.map((i) => {
    const p = dense[i];
    const end = !closed && (i === 0 || i === n - 1);
    return { h: p.h, v: p.v, ...(!end && turnAt(dense, i, span, closed) > cd ? { corner: true } : {}) };
  });
}

/* ------------------------------------------------------------------ click inside */

/** 8-neighbour boundary trace (Moore) of the component containing the first set pixel of a mask. */
export function traceBoundary(m: Uint8Array, w: number, h: number): { x: number; y: number }[] {
  let start = -1;
  for (let i = 0; i < m.length; i++) if (m[i]) { start = i; break; }
  if (start < 0) return [];
  const dirs = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && m[y * w + x] === 1;
  const sx = start % w, sy = (start - sx) / w;
  const out = [{ x: sx, y: sy }];
  let cx = sx, cy = sy, d = 6; // came from the left (the scan found the first pixel from above/left)
  for (let guard = 0; guard < 4 * w * h; guard++) {
    let found = false;
    for (let k = 0; k < 8; k++) {
      const nd = (d + 6 + k) % 8, nx = cx + dirs[nd][0], ny = cy + dirs[nd][1];
      if (at(nx, ny)) { cx = nx; cy = ny; d = nd; found = true; break; }
    }
    if (!found) break;
    if (cx === sx && cy === sy) break;
    out.push({ x: cx, y: cy });
  }
  return out;
}

export interface RegionResult { points?: Pt[]; error?: string; area?: number }

/**
 * The closed outline of the area around a clicked pixel: light pixels connected to the click (ink thickened to seal
 * hairline gaps), refused when they leak to the sheet border or cover most of it; inner details (wipers, reflections)
 * are filled; the boundary is traced and simplified to a few handles.
 */
export function regionOutline(gray: Gray, place: Placement, click: { h: number; v: number }, maxPoints = 16): RegionResult {
  const g = normalizePolarity(gray), { w, h } = g;
  const thr = otsu(g), ink = new Uint8Array(w * h);
  for (let i = 0; i < ink.length; i++) ink[i] = g.d[i] < thr ? 1 : 0;
  const gap = Math.max(1, Math.round(0.002 * Math.max(w, h)));
  const sealed = dilate(ink, w, h, gap), free = invert(sealed);
  const c = planeToPixel(place, click), cx = Math.floor(c.x * w / place.width), cy = Math.floor(c.y * h / place.height);
  if (cx < 0 || cy < 0 || cx >= w || cy >= h) return { error: 'The click is outside the image.' };
  let seed = -1;
  for (let r = 0; r <= 4 && seed < 0; r++) for (let j = -r; j <= r && seed < 0; j++) for (let i = -r; i <= r; i++) {
    const x = cx + i, y = cy + j;
    if (x >= 0 && y >= 0 && x < w && y < h && free[y * w + x]) { seed = y * w + x; break; }
  }
  if (seed < 0) return { error: 'The click landed on a line; click inside the shape.' };
  let region = flood(free, w, h, [seed]);
  let area = 0, leaks = false;
  for (let i = 0; i < region.length; i++) if (region[i]) { area++; const x = i % w, y = (i - x) / w; if (x === 0 || y === 0 || x === w - 1 || y === h - 1) leaks = true; }
  if (leaks || area > 0.4 * w * h) return { error: 'That area is not closed (its outline has a gap or it is the page background). Click inside a closed shape.' };
  if (area < 12) return { error: 'That area is too small.' };
  // fill islands (wiper, reflection, handle) and grow back over the thickened line
  const outside = flood(invert(region), w, h, borderSeeds(w, h));
  region = dilate(invert(outside), w, h, gap + 1);
  const ring = traceBoundary(region, w, h);
  if (ring.length < 6) return { error: 'Could not outline that area.' };
  const dense = ring.map((p) => pixelToPlane(place, { x: (p.x + 0.5) * place.width / w, y: (p.y + 0.5) * place.height / h }));
  const pts = fitHandles(dense, { maxPoints, closed: true, cornerDeg: 45, cornerSpan: Math.max(0.02, 6 * place.scale * place.width / w) });
  if (pts.length < 3) return { error: 'Could not outline that area.' };
  return { points: pts, area };
}
