/** Fine-grid selection and transforms. No renderer dependencies: also usable in workers and tests. */
import type { CarDesign, SculptLayer } from '../core/design';
import type { Vec3 } from '../core/mesh';
import type { SurfaceGrid } from './grid';
import { ROW, ST, RING } from './cage';
import { type ShapeBuild, SCULPT_LEVEL } from './build';
import { denseOffsets, toLayer, addWorld } from './sculpt';

export type FalloffCurve = 'smooth' | 'linear' | 'sharp' | 'constant';
export type MorphTransform = { kind: 'translate' | 'rotate' | 'scale' | 'normal'; delta: Vec3; axis?: 'x' | 'y' | 'z' | null; symmetric: boolean };
/** How a morph treats character lines / arch lips: stop the falloff at them, carry them rigidly, or ignore them. */
export type CreaseMode = 'stop' | 'carry' | 'ignore';
export const CREASE_MODES: readonly CreaseMode[] = ['stop', 'carry', 'ignore'];
export type MorphOptions = { creases?: CreaseMode; clamp?: boolean; creaseAngle?: number };
export type MorphResult = { layer: SculptLayer; factor: number; folds: number; clamped: boolean };
export type SelectionTool = 'paint' | 'box' | 'lasso';
export const FEATURES = ['front arch lip', 'rear arch lip', 'fender top', 'beltline', 'character line', 'shoulder', 'sill', 'hood edge', 'roof rail', 'A pillar', 'B pillar', 'C pillar', 'nose face', 'tail face', 'roof panel', 'hood panel', 'door area', 'bumper'] as const;
export type Feature = typeof FEATURES[number];
export const mirrorIndex = (i: number, V: number) => Math.floor(i / V) * V + (V - i % V) % V;

/** Coarse mode samples the fine surface at cage parameters; selections always use level-2 ids. */
export function selectionDomain(g: Pick<SurfaceGrid, 'U' | 'V'>, coarse = false): number[] {
  const out: number[] = [], step = coarse ? 4 : 1;
  for (let u = 0; u < g.U; u += step) for (let v = 0; v < g.V; v += step) out.push(u * g.V + v);
  return out;
}
export function neighbours(i: number, U: number, V: number, step = 1): number[] {
  const u = Math.floor(i / V), v = i % V;
  return [u >= step ? i - step * V : -1, u + step < U ? i + step * V : -1, u * V + (v + step) % V, u * V + (v - step + V) % V].filter((x) => x >= 0);
}
export function editSelection(ids: number[], hits: number[], op: 'replace' | 'add' | 'subtract'): number[] {
  const set = new Set(op === 'replace' ? [] : ids);
  for (const i of hits) op === 'subtract' ? set.delete(i) : set.add(i);
  return [...set];
}
export function selectionRing(g: SurfaceGrid, ids: number[], shrink = false, coarse = false): number[] {
  const set = new Set(ids), out = new Set(ids), step = coarse ? 4 : 1;
  for (const i of ids) {
    const ns = neighbours(i, g.U, g.V, step);
    if (shrink) { if (ns.some((j) => !set.has(j))) out.delete(i); }
    else ns.forEach((j) => out.add(j));
  }
  return [...out];
}

/** Occlusion is tested even when the editor is in X-ray. Tolerance is only 1 mm, not a selection radius. */
export function visibleVertex(point: Vec3, normal: Vec3, camera: Vec3, raycast: (o: Vec3, d: Vec3) => { position: Vec3 } | null): boolean {
  const d: Vec3 = [point[0] - camera[0], point[1] - camera[1], point[2] - camera[2]];
  const length = Math.hypot(...d);
  if (!length || normal[0] * d[0] + normal[1] * d[1] + normal[2] * d[2] >= -1e-8) return false;
  const hit = raycast(camera, [d[0] / length, d[1] / length, d[2] / length]);
  return !!hit && Math.hypot(hit.position[0] - camera[0], hit.position[1] - camera[1], hit.position[2] - camera[2]) >= length - 0.001;
}
export function insidePolygon(x: number, y: number, polygon: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** Features reference row/station roles, never a world-space bounding box. Side C means both sides. */
export function smartSelect(g: Pick<SurfaceGrid, 'U' | 'V'>, feature: Feature, side: 'L' | 'R' | 'C' = 'C', coarse = false, bPillar = 0.55): number[] {
  const f = (g.U - 1) / ST.tailCap;
  return selectionDomain(g, coarse).filter((id) => {
    const s = Math.floor(id / g.V) / f, m = (id % g.V) / (g.V / RING);
    const k = Math.min(m, RING - m);
    if (side === 'L' && m > RING / 2 || side === 'R' && m < RING / 2 && m !== 0) return false;
    const row = (r: number) => Math.abs(k - r) <= (coarse ? 0.1 : 0.5);
    const arch = (a: number, b: number) => s >= a && s <= b;
    const cabin = s >= ST.header && s <= ST.roofEnd;
    switch (feature) {
      case 'front arch lip': return arch(ST.fArch0, ST.fArch1) && row(ROW.lip);
      case 'rear arch lip': return arch(ST.rArch0, ST.rArch1) && row(ROW.lip);
      case 'fender top': return (arch(ST.fArch0, ST.fArch1) || arch(ST.rArch0, ST.rArch1)) && row(ROW.belt);
      case 'beltline': return s >= ST.hoodFront && s <= ST.tailTop && row(ROW.belt);
      case 'character line': return s >= ST.hoodFront && s <= ST.tailTop && row(ROW.char);
      case 'shoulder': return s >= ST.hoodFront && s <= ST.tailTop && row(ROW.shoulder);
      case 'sill': return s >= ST.fArch1 && s <= ST.rArch0 && row(ROW.lip);
      case 'hood edge': return arch(ST.hoodFront, ST.cowl) && row(ROW.glassBase);
      case 'roof rail': return cabin && row(ROW.rail);
      case 'A pillar': return arch(ST.cowl, ST.header) && row(ROW.rail);
      case 'B pillar': return Math.abs(s - Math.round(ST.header + (ST.roofEnd - ST.header) * bPillar)) <= 0.5 && k >= ROW.belt && k <= ROW.rail;
      case 'C pillar': return arch(ST.roofEnd, ST.deckStart) && row(ROW.rail);
      case 'nose face': return s <= ST.noseCorner;
      case 'tail face': return s >= ST.tailCorner;
      case 'roof panel': return cabin && k >= ROW.rail;
      case 'hood panel': return arch(ST.hoodFront, ST.cowl) && k >= ROW.glassBase;
      case 'door area': return s >= ST.header && s <= ST.roofEnd && k >= ROW.rocker && k <= ROW.belt;
      case 'bumper': return (s <= ST.hoodFront || s >= ST.tailTop) && k >= ROW.sillBottom && k <= ROW.char;
    }
  });
}

export function falloffWeight(distance: number, radius: number, curve: FalloffCurve): number {
  if (distance === 0) return 1;
  if (radius <= 0 || distance >= radius) return 0;
  const t = 1 - distance / radius;
  return curve === 'constant' ? 1 : curve === 'sharp' ? t * t * t : curve === 'smooth' ? t * t * (3 - 2 * t) : t;
}

const creaseCache = new WeakMap<object, Map<number, Uint8Array>>();
/** Vertices on a crease: either end of a grid edge whose normals differ by more than `angleDeg` (character lines, arch lips). */
export function creaseVertices(g: Pick<SurfaceGrid, 'U' | 'V' | 'nrm'>, angleDeg = 20): Uint8Array {
  let byAngle = creaseCache.get(g.nrm);
  if (!byAngle) creaseCache.set(g.nrm, byAngle = new Map());
  const hit = byAngle.get(angleDeg);
  if (hit) return hit;
  const out = new Uint8Array(g.U * g.V), cos = Math.cos(angleDeg * Math.PI / 180), n = g.nrm;
  for (let i = 0; i < out.length; i++) for (const j of neighbours(i, g.U, g.V)) {
    if (j < i) continue;
    if (n[i * 3] * n[j * 3] + n[i * 3 + 1] * n[j * 3 + 1] + n[i * 3 + 2] * n[j * 3 + 2] < cos) out[i] = out[j] = 1;
  }
  byAngle.set(angleDeg, out);
  return out;
}

/** Multi-source Dijkstra over physical edge lengths. The periodic v seam is connected, not the opposite skin.
 * creases 'stop': falloff never enters an unselected crease vertex, so lines are not smeared (and the weight there is 0).
 * creases 'carry': a crease vertex takes the strongest weight of itself and its crease neighbours, so the line moves as one. */
export function softWeights(g: SurfaceGrid, selected: number[], radius: number, curve: FalloffCurve, creases: CreaseMode = 'ignore', creaseAngle = 20): Float64Array {
  const crease = creases === 'ignore' ? null : creaseVertices(g, creaseAngle);
  const seeds = crease && creases === 'stop' ? new Set(selected) : null;
  const dist = new Float64Array(g.U * g.V).fill(Infinity);
  const heap: [number, number][] = [];
  const push = (item: [number, number]) => {
    heap.push(item); let i = heap.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= item[0]) break; heap[i] = heap[p]; i = p; }
    heap[i] = item;
  };
  const pop = () => {
    const out = heap[0], last = heap.pop()!;
    if (heap.length) { let i = 0; while (i * 2 + 1 < heap.length) { let c = i * 2 + 1; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[c][0] >= last[0]) break; heap[i] = heap[c]; i = c; } heap[i] = last; }
    return out;
  };
  for (const i of selected) if (Number.isInteger(i) && i >= 0 && i < dist.length && dist[i] !== 0) { dist[i] = 0; push([0, i]); }
  while (heap.length) {
    const [d, i] = pop();
    if (d !== dist[i] || d > radius) continue;
    for (const j of neighbours(i, g.U, g.V)) {
      if (seeds && crease![j] && !seeds.has(j)) continue;
      const p = g.pos, nd = d + Math.hypot(p[i * 3] - p[j * 3], p[i * 3 + 1] - p[j * 3 + 1], p[i * 3 + 2] - p[j * 3 + 2]);
      if (nd < dist[j] && nd <= radius) { dist[j] = nd; push([nd, j]); }
    }
  }
  const w = dist.map((d) => falloffWeight(d, radius, curve));
  if (crease && creases === 'carry') {
    const src = Float64Array.from(w);
    for (let i = 0; i < w.length; i++) if (crease[i]) for (const j of neighbours(i, g.U, g.V)) if (crease[j] && src[j] > w[i]) w[i] = src[j];
  }
  return w;
}

/** Count cells whose orientation flipped relative to `ref` (same criterion as the fold warning in build.ts). */
export function countFolds(ref: ArrayLike<number>, pos: ArrayLike<number>, U: number, V: number, only?: Set<number>): number {
  let folds = 0;
  const cross = (p: ArrayLike<number>, a: number, b: number, c: number) => {
    const x = p[b] - p[a], y = p[b + 1] - p[a + 1], z = p[b + 2] - p[a + 2], u = p[c] - p[a], v = p[c + 1] - p[a + 1], w = p[c + 2] - p[a + 2];
    return [y * w - z * v, z * u - x * w, x * v - y * u];
  };
  for (let i = 0; i < U - 1; i++) for (let j = 0; j < V; j++) {
    const j1 = (j + 1) % V;
    if (only && !only.has(i * V + j) && !only.has((i + 1) * V + j) && !only.has(i * V + j1) && !only.has((i + 1) * V + j1)) continue;
    const a = (i * V + j) * 3, b = ((i + 1) * V + j) * 3, c = (i * V + j1) * 3;
    const n = cross(ref, a, b, c), m = cross(pos, a, b, c);
    if (n[0] * m[0] + n[1] * m[1] + n[2] * m[2] < -1e-10) folds++;
  }
  return folds;
}

/** Click-near feature snapping: the feature whose vertex set is closest to the picked ids (most overlap, then nearest in space). */
export function nearestFeature(g: SurfaceGrid, ids: number[], side: 'L' | 'R' | 'C' = 'C', bPillar = 0.55): Feature | null {
  if (!ids.length) return null;
  const c = selectionCentroid(g, ids);
  let best: Feature | null = null, score = Infinity;
  for (const f of FEATURES) {
    if (f.endsWith('panel') || f.endsWith('area') || f.endsWith('face')) continue; // handles grab lines, not whole panels
    const set = smartSelect(g, f, side, false, bPillar);
    if (!set.length) continue;
    const inSet = new Set(set), overlap = ids.filter((i) => inSet.has(i)).length;
    let d = Infinity;
    for (const i of set) d = Math.min(d, Math.hypot(g.pos[i * 3] - c[0], g.pos[i * 3 + 1] - c[1], g.pos[i * 3 + 2] - c[2]));
    const sc = d - overlap * 1e3;
    if (sc < score) { score = sc; best = f; }
  }
  return best;
}
/** Replace a loose selection by the whole feature it is nearest to, so the feature moves as one clean curve. */
export function snapToFeature(g: SurfaceGrid, ids: number[], side: 'L' | 'R' | 'C' = 'C', bPillar = 0.55): number[] {
  const f = nearestFeature(g, ids, side, bPillar);
  return f ? smartSelect(g, f, side, false, bPillar) : ids;
}
export function selectionCentroid(g: SurfaceGrid, ids: number[]): Vec3 {
  const valid = ids.filter((i) => Number.isInteger(i) && i >= 0 && i < g.U * g.V);
  const out: Vec3 = [0, 0, 0];
  for (const i of valid) for (let c = 0; c < 3; c++) out[c] += g.pos[i * 3 + c] / valid.length;
  return out;
}

/** Scale a transform towards identity: t=0 does nothing, t=1 is the full transform. */
function scaleTransform(t: MorphTransform, f: number): MorphTransform {
  const delta = t.kind === 'scale' ? t.delta.map((x) => 1 + (x - 1) * f) : t.delta.map((x) => x * f);
  return { ...t, delta: delta as Vec3 };
}

function displacements(sb: ShapeBuild, selected: number[], weights: Float64Array, transform: MorphTransform): { idx: number[]; disp: number[] } {
  const g = sb.grid, { V } = g;
  const center = selectionCentroid(g, selected);
  const delta = [...transform.delta] as Vec3;
  if (transform.axis) for (let c = 0; c < 3; c++) if (c !== 'xyz'.indexOf(transform.axis)) delta[c] = transform.kind === 'scale' ? 1 : 0;
  const idx: number[] = [], disp: number[] = [];
  for (let i = 0; i < weights.length; i++) {
    const mirror = mirrorIndex(i, V);
    // Use the stronger seed, with a deterministic half-side tie break; never apply two displacements.
    const source = transform.symmetric && (weights[mirror] > weights[i] || weights[mirror] === weights[i] && i % V > V / 2) ? mirror : i;
    const w = weights[source];
    if (!w) continue;
    const p = g.pos, n = g.nrm, d: Vec3 = [0, 0, 0];
    if (transform.kind === 'translate') for (let c = 0; c < 3; c++) d[c] = delta[c];
    else if (transform.kind === 'normal') for (let c = 0; c < 3; c++) d[c] = n[source * 3 + c] * transform.delta[0];
    else {
      const v: Vec3 = [p[source * 3] - center[0], p[source * 3 + 1] - center[1], p[source * 3 + 2] - center[2]];
      const q = [...v];
      if (transform.kind === 'scale') for (let c = 0; c < 3; c++) q[c] *= delta[c];
      // Intrinsic XYZ Euler, matching the viewport gizmo (R_x R_y R_z).
      else for (let c = 2; c >= 0; c--) {
        const a = (c + 1) % 3, b = (c + 2) % 3, t = delta[c] * Math.PI / 180, x = q[a], y = q[b];
        q[a] = x * Math.cos(t) - y * Math.sin(t); q[b] = x * Math.sin(t) + y * Math.cos(t);
      }
      for (let c = 0; c < 3; c++) d[c] = q[c] - v[c];
    }
    if (source !== i) d[0] = -d[0];
    if (transform.symmetric && mirror === i) d[0] = 0;
    idx.push(i); disp.push(d[0] * w, d[1] * w, d[2] * w);
  }
  return { idx, disp };
}

/** New folds (cells flipped versus the drag-start surface) caused by the displacement. */
function foldsOf(g: SurfaceGrid, idx: number[], disp: number[]): number {
  const pos = Float64Array.from(g.pos);
  idx.forEach((i, k) => { for (let c = 0; c < 3; c++) pos[i * 3 + c] += disp[k * 3 + c]; });
  return countFolds(g.pos, pos, g.U, g.V, new Set(idx.flatMap((i) => [i, ...neighbours(i, g.U, g.V)])));
}

/** Like transformSelection, but with live fold checking: with opts.clamp the transform is scaled back (bisection) to the
 * largest fraction that creates no new folds. `factor` < 1 / `clamped` tells the UI to show a warning. */
export function morphSelection(design: CarDesign, sb: ShapeBuild, selected: number[], radius: number, curve: FalloffCurve, transform: MorphTransform, opts: MorphOptions = {}): MorphResult {
  if (sb.level !== SCULPT_LEVEL) throw new Error('Select & Morph needs level 2');
  const g = sb.grid;
  const weights = softWeights(g, selected, radius, curve, opts.creases ?? 'ignore', opts.creaseAngle);
  const run = (f: number) => displacements(sb, selected, weights, f === 1 ? transform : scaleTransform(transform, f));
  let factor = 1, out = run(1), folds = foldsOf(g, out.idx, out.disp);
  const fullFolds = folds;
  if (opts.clamp && folds > 0) {
    let lo = 0, hi = 1;
    for (let k = 0; k < 14; k++) {
      const mid = (lo + hi) / 2;
      const t = run(mid);
      if (foldsOf(g, t.idx, t.disp) === 0) lo = mid; else hi = mid;
    }
    factor = lo; out = run(lo); folds = foldsOf(g, out.idx, out.disp);
  }
  const off = denseOffsets(design.body.sculpt, g.U * g.V);
  addWorld(off, sb.frames, out.idx, new Float64Array(out.disp));
  return { layer: toLayer(off), factor, folds: opts.clamp ? fullFolds : folds, clamped: factor < 1 };
}

/** Cumulative transform evaluated from the drag-start shape; returns a BASE layer (sliders stay separate). */
export function transformSelection(design: CarDesign, sb: ShapeBuild, selected: number[], radius: number, curve: FalloffCurve, transform: MorphTransform, opts: MorphOptions = {}): SculptLayer {
  return morphSelection(design, sb, selected, radius, curve, transform, opts).layer;
}
