/** Image evidence, independent of blueprint traces. Pure RGB + orthographic built geometry.
 * Distances are exact separable Euclidean distance transforms in metres (anisotropic pixels).
 * Dark pixels are NOT labelled features: reverse attribution is nearest-built-feature, disclosed in the UI.
 */
import type { CarDesign, ReferenceImage, ReferenceView } from '../core/design';
import { planeToPixel, referenceScales, type PixelRect } from '../core/reference-calibration';
import { overlaySegments, type OverlaySeg } from './blueprint-overlay';
import { fidelityGrade, type CurveFidelity } from './blueprint-fidelity';

export interface ReferenceRaster { width: number; height: number; rgb: Uint8Array | Uint8ClampedArray }
export type ImageFeature = OverlaySeg['kind'];
export interface DirectedDistance { mean: number; rms: number; max: number; samples: number }
export interface ImageFidelityRow {
  feature: ImageFeature | 'all';
  builtToImage: DirectedDistance;
  imageToBuilt: DirectedDistance;
  /** Equal weighting of the two directions; millimetres. */
  chamfer: number;
  rms: number;
  max: number;
  grade: CurveFidelity['grade'];
  status: 'measured' | 'no-image-edges' | 'missing-feature' | 'unattributed' | 'clipped';
}
export interface ImageFidelityReport {
  referenceId: string;
  view: ReferenceView;
  rows: ImageFidelityRow[];
  darkPixels: number;
  removedPixels: number;
  /** 0 excluded; 1 included background; 2 retained reference edge. For CLI visual QA. */
  mask: Uint8Array;
  warnings: string[];
}

/** O(W*H), exact squared Euclidean distance in physical units. No edges => Infinity everywhere. */
export function squaredDistanceTransform(edges: Uint8Array, width: number, height: number, sx: number, sy: number): Float64Array {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || edges.length !== width * height || !(sx > 0 && sy > 0) || !Number.isFinite(sx * sx + sy * sy)) throw new Error('Invalid distance transform input');
  const tmp = new Float64Array(edges.length), out = new Float64Array(edges.length);
  const n = Math.max(width, height), f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  const pass = (length: number, spacing: number) => {
    const a = spacing * spacing;
    let k = -1;
    for (let q = 0; q < length; q++) {
      if (!Number.isFinite(f[q])) continue;
      let s = -Infinity;
      while (k >= 0) {
        const p = v[k];
        s = ((f[q] - f[p]) / a + q * q - p * p) / (2 * (q - p));
        if (s > z[k]) break;
        k--;
      }
      k++; v[k] = q; z[k] = k === 0 ? -Infinity : s; z[k + 1] = Infinity;
    }
    if (k < 0) { d.fill(Infinity, 0, length); return; }
    let j = 0;
    for (let q = 0; q < length; q++) { while (z[j + 1] < q) j++; d[q] = a * (q - v[j]) ** 2 + f[v[j]]; }
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) f[x] = edges[y * width + x] ? 0 : Infinity;
    pass(width, sx);
    for (let x = 0; x < width; x++) tmp[y * width + x] = d[x];
  }
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) f[y] = tmp[y * width + x];
    pass(height, sy);
    for (let y = 0; y < height; y++) out[y * width + x] = d[y];
  }
  return out;
}

const inRect = (x: number, y: number, r: PixelRect) => x >= r[0] && y >= r[1] && x < r[0] + r[2] && y < r[1] + r[3];
const KINDS: ImageFeature[] = ['silhouette', 'glass', 'cut', 'arch', 'wheel'];
const emptyDistance = (): DirectedDistance => ({ mean: Infinity, rms: Infinity, max: Infinity, samples: 0 });

/** Compare a reference to segments of the BUILT body, not to drawn blueprint curves.
 * Auto-mask is deliberately broad; it never searches a narrow band around the traces.
 * A manual crop/exclusions are essential when annotations touch the car. The mask is returned for inspection.
 */
export function measureReferenceImage(ref: ReferenceImage, raster: ReferenceRaster, segments: OverlaySeg[]): ImageFidelityReport {
  const { width: W, height: H, rgb } = raster;
  if (W !== ref.width || H !== ref.height || rgb.length !== W * H * 3 || W * H > 4_000_000) throw new Error('Reference raster dimensions invalid or exceed 4 megapixels');
  const s = referenceScales(ref), pixels = segments.map((e) => ({ ...e, a: planeToPixel(ref, ...e.a), b: planeToPixel(ref, ...e.b) }));
  const xs = pixels.flatMap((e) => [e.a.x, e.b.x]), ys = pixels.flatMap((e) => [e.a.y, e.b.y]);
  const auto: PixelRect = xs.length ? [xs.reduce((a, b) => Math.min(a, b), Infinity) - 0.25 / s.x, ys.reduce((a, b) => Math.min(a, b), Infinity) - 0.25 / s.y,
    xs.reduce((a, b) => Math.max(a, b), -Infinity) - xs.reduce((a, b) => Math.min(a, b), Infinity) + 0.5 / s.x, ys.reduce((a, b) => Math.max(a, b), -Infinity) - ys.reduce((a, b) => Math.min(a, b), Infinity) + 0.5 / s.y] : [0, 0, W, H];
  const crop = ref.measurementMask?.crop ?? auto, exclude = ref.measurementMask?.exclude ?? [];
  const mask = new Uint8Array(W * H), dark = new Uint8Array(W * H);
  let rawDark = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = y * W + x, o = p * 3;
    // Luminance threshold supports scanned/antialiased line art, not photographic edges.
    const ink = (rgb[o] * 0.2126 + rgb[o + 1] * 0.7152 + rgb[o + 2] * 0.0722) < 145;
    if (ink) rawDark++;
    if (!inRect(x, y, crop) || exclude.some((r) => inRect(x, y, r))) continue;
    mask[p] = 1; if (ink) dark[p] = 1;
  }
  // Reference line art often contains solid black tyres/trim. Measure their BOUNDARIES,
  // not every filled interior pixel (which would inflate reverse distance for a correct outline).
  const boundary = new Uint8Array(dark.length);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = y * W + x;
    if (dark[p] && (x === 0 || y === 0 || x === W - 1 || y === H - 1 ||
      !dark[p - 1] || !dark[p + 1] || !dark[p - W] || !dark[p + W])) boundary[p] = 1;
  }
  dark.set(boundary);
  // Suppress tiny disconnected lettering/speckles, not entire long body contours.
  const seen = new Uint8Array(W * H), queue = new Int32Array(W * H);
  for (let p = 0; p < dark.length; p++) {
    if (!dark[p] || seen[p]) continue;
    let head = 0, tail = 1; queue[0] = p; seen[p] = 1;
    while (head < tail) {
      const q = queue[head++], x = q % W, y = Math.floor(q / W);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if ((!dx && !dy) || x + dx < 0 || x + dx >= W || y + dy < 0 || y + dy >= H) continue;
        const n = q + dy * W + dx;
        if (dark[n] && !seen[n]) { seen[n] = 1; queue[tail++] = n; }
      }
    }
    if (tail < 12) for (let i = 0; i < tail; i++) dark[queue[i]] = 0;
  }
  const referenceIds: number[] = [];
  for (let p = 0; p < dark.length; p++) if (dark[p]) { mask[p] = 2; referenceIds.push(p); }
  const idsOf = (mask: Uint8Array): number[] => { const ids: number[] = []; for (let p = 0; p < mask.length; p++) if (mask[p]) ids.push(p); return ids; };
  const imageDT = squaredDistanceTransform(dark, W, H, s.x, s.y);
  const owner = new Int8Array(W * H).fill(-1), best = new Float64Array(W * H).fill(Infinity);
  const forward: DirectedDistance[] = [], clipped: number[] = [], present: boolean[] = [];
  const allBuilt = new Uint8Array(W * H);
  const stats = (ids: number[], dt: Float64Array): DirectedDistance => {
    if (!ids.length) return emptyDistance();
    let sum = 0, sum2 = 0, max = 0;
    for (const p of ids) { const d2 = dt[p], d = Math.sqrt(d2); sum += d; sum2 += d2; max = Math.max(max, d); }
    return { mean: sum / ids.length * 1000, rms: Math.sqrt(sum2 / ids.length) * 1000, max: max * 1000, samples: ids.length };
  };
  for (const [ki, kind] of KINDS.entries()) {
    const built = new Uint8Array(W * H); let outside = 0;
    present[ki] = pixels.some((e) => e.kind === kind);
    for (const e of pixels) if (e.kind === kind) {
      const steps = Math.max(1, Math.ceil(Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y) * 2));
      for (let k = 0; k <= steps; k++) {
        const x = Math.round(e.a.x + (e.b.x - e.a.x) * k / steps), y = Math.round(e.a.y + (e.b.y - e.a.y) * k / steps);
        if (x < 0 || y < 0 || x >= W || y >= H) { outside++; continue; }
        const p = y * W + x;
        if (mask[p]) { built[p] = 1; allBuilt[p] = 1; }
      }
    }
    clipped[ki] = outside;
    forward[ki] = stats(idsOf(built), imageDT);
    const dt = squaredDistanceTransform(built, W, H, s.x, s.y);
    for (const p of referenceIds) if (dt[p] < best[p]) { best[p] = dt[p]; owner[p] = ki; }
  }
  const row = (feature: ImageFidelityRow['feature'], a: DirectedDistance, b: DirectedDistance, clip: boolean, exists: boolean): ImageFidelityRow => {
    const status = !referenceIds.length ? 'no-image-edges' : clip ? 'clipped' : !exists || !a.samples ? 'missing-feature' : !b.samples ? 'unattributed' : 'measured';
    const rms = status === 'measured' ? Math.sqrt((a.rms ** 2 + b.rms ** 2) / 2) : Infinity;
    return { feature, builtToImage: a, imageToBuilt: b, rms, chamfer: status === 'measured' ? (a.mean + b.mean) / 2 : Infinity,
      max: status === 'measured' ? Math.max(a.max, b.max) : Infinity, status, grade: fidelityGrade(rms) };
  };
  const rows = KINDS.map((kind, ki) => row(kind, forward[ki], stats(referenceIds.filter((p) => owner[p] === ki), best), clipped[ki] > 0, present[ki]));
  rows.unshift(row('all', stats(idsOf(allBuilt), imageDT), stats(referenceIds, best), clipped.some((n) => n > 0), pixels.length > 0));
  return { referenceId: ref.id, view: ref.view, rows, mask, darkPixels: referenceIds.length, removedPixels: rawDark - referenceIds.length,
    warnings: [!ref.measurementMask?.crop ? 'Automatic envelope mask: inspect retained pixels; annotations touching the car need explicit exclusions.' : 'Explicit image crop in use.',
      'Reverse dark pixels are assigned to the nearest built feature, not recognised semantically.',
      ...(clipped.some((n) => n) ? ['Built geometry extends outside the reference image; affected scores are unavailable (clipped).'] : [])] };
}

export function imageFidelity(design: CarDesign, ref: ReferenceImage, raster: ReferenceRaster): ImageFidelityReport {
  return measureReferenceImage(ref, raster, overlaySegments(design, ref.view));
}
