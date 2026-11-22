/**
 * Blueprint panel lines: bonnet / boot / bumper seams drawn in the side, top, front and rear views are projected
 * onto the built body surface and turned into PanelCut loops in surface (u, v) space (design.body.cuts).
 *
 *  - side lines project along X onto the left side, top lines along Z, front / rear lines along Y;
 *  - half lines (bonnet, boot, bumpers) are joined in `order` (side -> front/rear, centre first) and mirrored across the
 *    centre; the doors come from the blueprint door feature curves (doorF / doorR, the one door mechanism) and the
 *    front fender follows the bumper split, the bonnet edge and the front door's front edge;
 *  - every result is validated (closed, simple, in the right region); a panel whose lines do not validate keeps its
 *    template cut and a warning says why.
 * `extractPanelLines` goes the other way (current cuts -> editable lines) for "Start from current body".
 * Nothing here runs unless the user applies panel lines, so designs without them build exactly as before.
 */
import type { BlueprintCurve, BlueprintHandle, CarDesign, PanelCut, ReferenceView } from '../core/design';
import { sampleCurve } from './blueprint';
import { buildShape, SCULPT_LEVEL } from './build';
import type { SurfaceGrid } from './grid';
import { defaultCuts } from './index';
import { PANEL_LINE_DEFS, panelLineDef, type PanelLineDef } from './panel-line-defs';
import { doorLoopFromCurve } from './blueprint-features';

type P2 = [number, number];
type P3 = [number, number, number];
type UV = [number, number];
export interface Hit { u: number; v: number; p: P3 }

/* ------------------------------------------------------------------ projection onto the surface grid */

const AXIS: Record<ReferenceView, { axis: 0 | 1 | 2; pick: 1 | -1 }> = {
  side: { axis: 0, pick: 1 }, // along X, outermost left hit
  top: { axis: 2, pick: 1 }, // along Z, highest hit
  front: { axis: 1, pick: -1 }, // along Y, frontmost hit
  rear: { axis: 1, pick: 1 } // along Y, rearmost hit
};

/** World point of a view-plane point: unknown coordinate (the ray axis) is NaN. */
export function planeToWorld(view: ReferenceView, h: number, v: number): P3 {
  if (view === 'side') return [NaN, h, v];
  if (view === 'top') return [h, v, NaN];
  return [h, NaN, v];
}
/** View-plane point of a world point. */
export function worldToPlane(view: ReferenceView, p: P3): P2 {
  if (view === 'side') return [p[1], p[2]];
  if (view === 'top') return [p[0], p[1]];
  return [p[0], p[2]];
}

export class Projector {
  private tri: { u: Float64Array; v: Float64Array; p: Float64Array; n: number } | null = null;
  private buckets: (Int32Array | null)[][] = [];
  private bb: { lo: P2; hi: P2; nb: number }[] = [];
  constructor(readonly g: SurfaceGrid) {}

  private build() {
    if (this.tri) return this.tri;
    const { U, V, pos, us, vs } = this.g;
    const n = (U - 1) * V * 2;
    const u = new Float64Array(n * 3), v = new Float64Array(n * 3), p = new Float64Array(n * 9);
    let t = 0;
    const put = (i: number, j: number, k: number, t0: number) => {
      const jj = j % V;
      u[t0 * 3 + k] = us[i];
      v[t0 * 3 + k] = j === V ? 1 : vs[jj];
      for (let c = 0; c < 3; c++) p[t0 * 9 + k * 3 + c] = pos[(i * V + jj) * 3 + c];
    };
    for (let i = 0; i < U - 1; i++) for (let j = 0; j < V; j++) {
      put(i, j, 0, t); put(i + 1, j, 1, t); put(i + 1, j + 1, 2, t); t++;
      put(i, j, 0, t); put(i + 1, j + 1, 1, t); put(i, j + 1, 2, t); t++;
    }
    return (this.tri = { u, v, p, n });
  }

  private index(axis: number) {
    const T = this.build(), a = (axis + 1) % 3, b = (axis + 2) % 3;
    const lo: P2 = [Infinity, Infinity], hi: P2 = [-Infinity, -Infinity];
    for (let i = 0; i < T.n * 3; i++) {
      const x = T.p[i * 3 + a], y = T.p[i * 3 + b];
      lo[0] = Math.min(lo[0], x); hi[0] = Math.max(hi[0], x); lo[1] = Math.min(lo[1], y); hi[1] = Math.max(hi[1], y);
    }
    const nb = 64, lists: number[][] = Array.from({ length: nb * nb }, () => []);
    const cell = (x: number, lo0: number, hi0: number) => Math.max(0, Math.min(nb - 1, Math.floor(((x - lo0) / (hi0 - lo0 || 1)) * nb)));
    for (let t = 0; t < T.n; t++) {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (let k = 0; k < 3; k++) {
        const x = T.p[t * 9 + k * 3 + a], y = T.p[t * 9 + k * 3 + b];
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      for (let i = cell(x0, lo[0], hi[0]); i <= cell(x1, lo[0], hi[0]); i++) for (let j = cell(y0, lo[1], hi[1]); j <= cell(y1, lo[1], hi[1]); j++) lists[i * nb + j].push(t);
    }
    this.buckets[axis] = lists.map((l) => (l.length ? Int32Array.from(l) : null));
    this.bb[axis] = { lo, hi, nb };
  }

  /** First hit of the axis-parallel ray through plane point (a, b) (the two coordinates other than `axis`, in cyclic order). */
  ray(axis: 0 | 1 | 2, a: number, b: number, pick: 1 | -1): Hit | null {
    if (!this.buckets[axis]) this.index(axis);
    const T = this.build(), { lo, hi, nb } = this.bb[axis], ia = (axis + 1) % 3, ib = (axis + 2) % 3;
    const ci = Math.floor(((a - lo[0]) / (hi[0] - lo[0] || 1)) * nb), cj = Math.floor(((b - lo[1]) / (hi[1] - lo[1] || 1)) * nb);
    if (ci < 0 || cj < 0 || ci >= nb || cj >= nb) return null;
    const list = this.buckets[axis][ci * nb + cj];
    if (!list) return null;
    let best: Hit | null = null, bt = -Infinity;
    const eps = -1e-9;
    for (const t of list) {
      const o = t * 9;
      const ax = T.p[o + ia], ay = T.p[o + ib], bx = T.p[o + 3 + ia], by = T.p[o + 3 + ib], cx = T.p[o + 6 + ia], cy = T.p[o + 6 + ib];
      const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(d) < 1e-14) continue;
      const w0 = ((by - cy) * (a - cx) + (cx - bx) * (b - cy)) / d, w1 = ((cy - ay) * (a - cx) + (ax - cx) * (b - cy)) / d, w2 = 1 - w0 - w1;
      if (w0 < eps || w1 < eps || w2 < eps) continue;
      const s = (T.p[o + axis] * w0 + T.p[o + 3 + axis] * w1 + T.p[o + 6 + axis] * w2) * pick;
      if (s > bt) {
        bt = s;
        const P: P3 = [0, 0, 0];
        for (let c = 0; c < 3; c++) P[c] = T.p[o + c] * w0 + T.p[o + 3 + c] * w1 + T.p[o + 6 + c] * w2;
        best = { u: T.u[t * 3] * w0 + T.u[t * 3 + 1] * w1 + T.u[t * 3 + 2] * w2, v: T.v[t * 3] * w0 + T.v[t * 3 + 1] * w1 + T.v[t * 3 + 2] * w2, p: P };
      }
    }
    return best;
  }

  /** Projects a view-plane point along the view's ray direction onto the surface. */
  project(view: ReferenceView, h: number, v: number): Hit | null {
    const { axis, pick } = AXIS[view], w = planeToWorld(view, h, v);
    const hit = this.ray(axis, w[(axis + 1) % 3], w[(axis + 2) % 3], pick);
    // on the centre line the surface has two (mirrored) parameter values; lines are drawn for the left half
    if (hit && view !== 'side' && h < 0.002 && hit.v > 0.5) hit.v = 1 - hit.v;
    return hit;
  }

  /** Surface point at (u, v): bilinear on the grid (the same surface the mesher cuts). */
  pointAt(u: number, v: number): P3 {
    const { U, V, pos, us, vs } = this.g;
    let i = 0;
    while (i < U - 2 && us[i + 1] <= u) i++;
    const vv = ((v % 1) + 1) % 1;
    let j = 0;
    while (j < V - 1 && vs[j + 1] <= vv) j++;
    const j1 = (j + 1) % V, v1 = j1 === 0 ? 1 : vs[j1];
    const s = Math.min(1, Math.max(0, (u - us[i]) / Math.max(1e-12, us[i + 1] - us[i]))), t = Math.min(1, Math.max(0, (vv - vs[j]) / Math.max(1e-12, v1 - vs[j])));
    const out: P3 = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
      const A = (a: number, b: number) => pos[(a * V + b) * 3 + c];
      out[c] = (A(i, j) * (1 - s) + A(i + 1, j) * s) * (1 - t) + (A(i, j1) * (1 - s) + A(i + 1, j1) * s) * t;
    }
    return out;
  }
}

/* ------------------------------------------------------------------ sampling the drawn lines */

/** Dense polyline of a panel line in its view plane (closed lines repeat the first point), roughly `step` m apart. */
export function denseLine(c: BlueprintCurve, step = 0.012): P2[] {
  const def = panelLineDef(c.id);
  const pts = def?.closed && c.points.length > 2 ? [...c.points, { ...c.points[0], corner: true }] : c.points;
  const poly = sampleCurve(pts.map((p, i) => (def?.closed && i === 0 ? { ...p, corner: true } : p)), 12);
  const out: P2[] = [poly[0]];
  let acc = 0;
  for (let i = 1; i < poly.length; i++) {
    const l = Math.hypot(poly[i][0] - poly[i - 1][0], poly[i][1] - poly[i - 1][1]);
    acc += l;
    if (acc >= step || i === poly.length - 1) { out.push(poly[i]); acc = 0; }
  }
  return out;
}

/* ------------------------------------------------------------------ uv helpers and validation */

const mirrorUV = (p: UV): UV => [p[0], 1 - p[1]];
const dedupe = (loop: UV[], eps = 1e-6): UV[] => {
  const out: UV[] = [];
  for (const p of loop) if (!out.length || Math.hypot(p[0] - out[out.length - 1][0], p[1] - out[out.length - 1][1]) > eps) out.push(p);
  while (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= eps) out.pop();
  return out;
};
export const loopArea = (l: UV[]) => { let a = 0; for (let i = 0; i < l.length; i++) { const p = l[i], q = l[(i + 1) % l.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };

function segCross(a: UV, b: UV, c: UV, d: UV): boolean {
  const o = (p: UV, q: UV, r: UV) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(a, b, c), d2 = o(a, b, d), d3 = o(c, d, a), d4 = o(c, d, b);
  return d1 * d2 < -1e-18 && d3 * d4 < -1e-18;
}
export function selfIntersects(l: UV[]): boolean {
  const n = l.length;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    if (segCross(l[i], l[(i + 1) % n], l[j], l[(j + 1) % n])) return true;
  }
  return false;
}

/** Hinge that makes sense for a panel kind; kept when the stored one already does. */
const HINGES: Record<string, PanelCut['hinge'][]> = {
  door: ['front', 'rear', 'gullwing', 'scissor'], hood: ['rear', 'front', 'top'], trunk: ['top', 'bottom', 'rear', 'front', 'none'], bumper_front: ['none'], bumper_rear: ['none'], fender: ['none']
};
const saneHinge = (kind: PanelCut['kind'], h: PanelCut['hinge'] | undefined, fallback: PanelCut['hinge']) => (h && HINGES[kind]?.includes(h) ? h : fallback);

/* ------------------------------------------------------------------ lines -> cuts */

export interface PanelLineResult {
  cuts: PanelCut[];
  /** Panel ids whose lines were applied. */
  applied: string[];
  warnings: string[];
  /** Panels whose lines did not validate (their template cut was kept). */
  failed: string[];
  /** Per drawn line: projected uv points (for measuring) keyed by line id. */
  traces: Record<string, { view: ReferenceView; drawn: P2[]; uv: UV[]; /** Drawn-line point each uv sample came from. */ src: P2[] }>;
}

interface Chain { uv: UV[]; ok: boolean; why?: string }

function projectLine(proj: Projector, c: BlueprintCurve, def: PanelLineDef, traces: PanelLineResult['traces']): Chain {
  const drawn = denseLine(c);
  const uv: UV[] = [], kept: P2[] = [];
  let miss = 0;
  let prev: { h: P2; hit: Hit } | null = null;
  // Where the straight (u, v) chord between two projected samples drifts from the drawn line (steep or strongly curved
  // surface), project the drawn midpoint too, down to ~1.5 mm.
  const refine = (a: { h: P2; hit: Hit }, b: { h: P2; hit: Hit }, depth: number) => {
    if (depth > 4) return;
    const m: P2 = [(a.h[0] + b.h[0]) / 2, (a.h[1] + b.h[1]) / 2], hit = side(m, proj.project(def.view, m[0], m[1]));
    if (!hit) return;
    const mu = (a.hit.u + b.hit.u) / 2, mv = (a.hit.v + b.hit.v) / 2;
    // a jump in (u, v) is a crease / fold the ray passes over: do not chase it
    if (Math.hypot(hit.u - mu, hit.v - mv) > 0.35 * Math.hypot(a.hit.u - b.hit.u, a.hit.v - b.hit.v) + 0.001) return;
    // nor a midpoint beyond both ends along the car (the ray slid onto a nose / tail cap)
    if (hit.u < Math.min(a.hit.u, b.hit.u) - 0.001 || hit.u > Math.max(a.hit.u, b.hit.u) + 0.001) return;
    const chord = worldToPlane(def.view, proj.pointAt(mu, mv));
    if (Math.hypot(chord[0] - m[0], chord[1] - m[1]) < 0.0015) return;
    const mid = { h: m, hit };
    refine(a, mid, depth + 1);
    uv.push([hit.u, hit.v]); kept.push(m);
    refine(mid, b, depth + 1);
  };
  // a half line lies on the left (x >= 0, v < 0.5): a hit on the right half is a ray that slipped over a nose / tail
  // cap, where the v rings meet at the centre; the body is symmetric, so take the mirrored hit
  const side = (h: P2, hit: Hit | null): Hit | null => (hit && !def.closed && def.view !== 'side' && h[0] > 0.003 && hit.v > 0.5 ? { ...hit, v: 1 - hit.v, p: [-hit.p[0], hit.p[1], hit.p[2]] } : hit);
  for (const h of drawn) {
    const hit = side(h, proj.project(def.view, h[0], h[1]));
    if (!hit) { miss++; prev = null; continue; }
    const cur = { h, hit };
    if (prev) refine(prev, cur, 0);
    uv.push([hit.u, hit.v]); kept.push(h);
    prev = cur;
  }
  traces[c.id] = { view: def.view, drawn, uv, src: kept };
  if (miss > drawn.length * 0.15 || uv.length < 3) return { uv, ok: false, why: `${def.label}: ${miss} of ${drawn.length} points miss the body (the line lies outside the surface in this view)` };
  return { uv, ok: true };
}

const rectOf = (l: UV[]) => ({ u0: Math.min(...l.map((p) => p[0])), u1: Math.max(...l.map((p) => p[0])), v0: Math.min(...l.map((p) => p[1])), v1: Math.max(...l.map((p) => p[1])) });

/** Joins the chains of a half-line panel (in order) and mirrors it into a closed loop. */
function halfChain(chains: Chain[]): UV[] {
  const out: UV[] = [];
  for (const c of chains) out.push(...c.uv);
  // drop single-sample spikes along the car (a ray that slid onto a nose / tail cap between two good hits)
  for (let pass = 0; pass < 4; pass++) {
    const keep = out.filter((p, i) => i === 0 || i === out.length - 1 || (p[0] <= Math.max(out[i - 1][0], out[i + 1][0]) + 0.0015 && p[0] >= Math.min(out[i - 1][0], out[i + 1][0]) - 0.0015));
    if (keep.length === out.length) break;
    out.splice(0, out.length, ...keep);
  }
  return dedupe(out, 1e-5);
}
const mirrorClosed = (half: UV[], centreEnds: boolean): UV[] => {
  const m = half.map(mirrorUV).reverse();
  return dedupe(centreEnds ? [...half, ...m.slice(1, -1)] : [...half, ...m]);
};

export function linesToCuts(design: CarDesign, lines: BlueprintCurve[] | undefined = design.body.blueprint?.panelLines): PanelLineResult {
  const res: PanelLineResult = { cuts: [], applied: [], warnings: [], failed: [], traces: {} };
  const base = design.body.cuts.length ? design.body.cuts : defaultCuts(design);
  const sb = buildShape(design, SCULPT_LEVEL);
  const proj = new Projector(sb.grid);
  const byPanel = new Map<string, { def: PanelLineDef; c: BlueprintCurve }[]>();
  for (const c of lines ?? []) {
    const def = panelLineDef(c.id);
    if (!def || c.points.length < 2) continue;
    byPanel.set(def.panel, [...(byPanel.get(def.panel) ?? []), { def, c }].sort((a, b) => a.def.order - b.def.order));
  }
  const out = new Map<string, PanelCut>(base.map((c) => [c.id, c]));
  const warn = (panel: string, why: string) => { res.failed.push(panel); res.warnings.push(`${panel}: ${why}; the template panel was kept.`); };
  const chainsOf = (panel: string) => (byPanel.get(panel) ?? []).map(({ def, c }) => projectLine(proj, c, def, res.traces));
  const set = (cut: PanelCut) => { out.set(cut.id, cut); res.applied.push(cut.id); };
  const keep = (id: string) => base.find((c) => c.id === id);

  // doors: the blueprint door curves (feature curves doorF / doorR), projected as the build projects them
  const doorLoops: Record<string, UV[]> = {};
  const bp = design.body.blueprint;
  const doorBp = bp ? { ...bp, enabled: true } : undefined;
  for (const [id, cid] of [['door_F', 'doorF'], ['door_R', 'doorR']] as const) {
    const loop = doorLoopFromCurve(sb.grid, doorBp, cid);
    if (!loop) continue;
    doorLoops[id] = loop;
    const L = keep(`${id}L`), R = keep(`${id}R`);
    if (!L) continue;
    out.set(`${id}L`, { ...L, loop });
    if (R) out.set(`${id}R`, { ...R, loop: loop.map(mirrorUV).reverse() });
  }

  // bonnet: top-view half outline from the centre front to the centre rear
  if (byPanel.has('hood')) {
    const chains = chainsOf('hood');
    const bad = chains.find((c) => !c.ok);
    if (bad) warn('hood', bad.why!);
    else {
      const half = halfChain(chains);
      if (half.length) { half[0] = [half[0][0], 0.5]; half[half.length - 1] = [half[half.length - 1][0], 0.5]; }
      const loop = mirrorClosed(half, true), r = rectOf(loop), old = keep('hood');
      if (selfIntersects(loop) || loop.length < 6) warn('hood', 'the outline crosses itself');
      else if (r.v0 < 0.12 || r.v1 > 0.88) warn('hood', 'the outline runs down the sides of the car; keep it on the bonnet');
      else set({ id: 'hood', kind: 'hood', side: 'C', loop: loopArea(loop) < 0 ? loop.reverse() : loop, hinge: saneHinge('hood', old?.hinge, 'rear'), gap: old?.gap ?? 0.004 });
    }
  }

  // boot lid: top-view half (deck) then rear-view half (rear face), centre front -> centre bottom edge
  if (byPanel.has('trunk')) {
    const chains = chainsOf('trunk');
    const bad = chains.find((c) => !c.ok);
    if (bad) warn('trunk', bad.why!);
    else {
      const half = halfChain(chains);
      if (half.length) half[0] = [half[0][0], 0.5];
      const last = half[half.length - 1];
      const loop = mirrorClosed(half, Math.abs(last[1] - 0.5) < 0.02 && (half[half.length - 1] = [last[0], 0.5]) !== null), old = keep('trunk');
      if (selfIntersects(loop) || loop.length < 6) warn('trunk', 'the outline crosses itself');
      else if (rectOf(loop).u0 < 0.5) warn('trunk', 'the outline starts too far forward for a boot lid');
      else set({ id: 'trunk', kind: 'trunk', side: 'C', loop: loopArea(loop) < 0 ? loop.reverse() : loop, hinge: saneHinge('trunk', old?.hinge, 'top'), gap: old?.gap ?? 0.004 });
    }
  }

  // bumpers: side split from the underside up, then the front / rear split to the centre; closed over the underside
  for (const [panel, kind, rear] of [['bumper_F', 'bumper_front', false], ['bumper_R', 'bumper_rear', true]] as const) {
    if (!byPanel.has(panel)) continue;
    const chains = chainsOf(panel);
    const bad = chains.find((c) => !c.ok);
    if (bad) { warn(panel, bad.why!); continue; }
    // the front / rear view part lies on the nose / tail face: it only runs further toward the end of the car
    // (near the centre the cap's rings bunch up and the hits wobble back and forth by fractions of a millimetre)
    for (const ch of chains.slice(1)) for (let i = 1; i < ch.uv.length; i++) ch.uv[i] = [rear ? Math.max(ch.uv[i][0], ch.uv[i - 1][0]) : Math.min(ch.uv[i][0], ch.uv[i - 1][0]), ch.uv[i][1]];
    const half = halfChain(chains);
    if (half.length < 3) { warn(panel, 'too few points'); continue; }
    const first = half[0];
    half[half.length - 1] = [half[half.length - 1][0], Math.abs(half[half.length - 1][1] - 0.5) < 0.03 ? 0.5 : half[half.length - 1][1]];
    const m = half.map(mirrorUV).reverse();
    const closeUV: UV[] = rear ? [[1, 1], [1, 0]] : [[0, 1]];
    const loop = dedupe([...(rear ? [] : [[0, 0] as UV]), [first[0], 0], ...half, ...m.slice(Math.abs(half[half.length - 1][1] - 0.5) < 1e-9 ? 1 : 0), [first[0], 1], ...closeUV]);
    const old = keep(panel);
    if (selfIntersects(loop)) warn(panel, 'the split line crosses itself');
    else if (rear ? first[0] < 0.6 : first[0] > 0.4) warn(panel, 'the split line is on the wrong end of the car');
    else set({ id: panel, kind, side: 'C', loop, hinge: 'none', gap: old?.gap ?? 0.004 });
  }

  // front fenders: between the bumper split, the bonnet edge, the front door and the sill (follows the drawn lines)
  const fenderBase = keep('fender_FL');
  // without a bumper split line (or a front door line) the template fender is kept as it is
  // (only with a front door curve: the template door and fender already meet)
  const doorF = doorLoops.door_F;
  if (fenderBase && res.traces['pl.bumpFSide'] && doorF && (res.applied.includes('bumper_F') || res.applied.includes('hood'))) {
    const fl = fenderLoop(res, doorFrontEdge(doorF, proj), out.get('hood'), fenderBase);
    if (!fl) { out.delete('fender_FL'); out.delete('fender_FR'); res.failed.push('fender'); res.warnings.push('fender: could not follow the new bumper / door / bonnet lines; the front fender panel was removed (the body skin stays).'); }
    else {
      out.set('fender_FL', { ...fenderBase, loop: fl }); out.set('fender_FR', { ...(keep('fender_FR') ?? fenderBase), id: 'fender_FR', side: 'R', loop: fl.map(mirrorUV).reverse() });
      res.applied.push('fender_FL', 'fender_FR');
    }
  }
  res.cuts = [...out.values()];
  return res;
}

/**
 * Front edge of a (left) door loop, bottom to top: from the front-bottom corner up while the edge stays the door's
 * front (it ends where the outline turns back along the window frame / belt).
 */
function doorFrontEdge(loop: UV[], proj: Projector): UV[] {
  const s = densify(loop, 0.01, proj), n = s.length;
  if (n < 4) return [];
  let k0 = 0, lo = Infinity;
  s.forEach((q, i) => { const sc = q.p[1] + 0.5 * q.p[2]; if (sc < lo) { lo = sc; k0 = i; } });
  const dir = s[(k0 + 3) % n].p[2] >= s[(k0 - 3 + n) % n].p[2] ? 1 : -1;
  const out: UV[] = [];
  let yMin = Infinity;
  for (let k = 0; k < n; k++) {
    const q = s[(k0 + dir * k + n * 2) % n];
    yMin = Math.min(yMin, q.p[1]);
    if (q.p[1] > yMin + 0.03 && out.length > 3) break;
    out.push(q.uv);
  }
  return out;
}

/** Fender loop (left): bumper split line, along the bonnet edge back to the door's front-top corner, down the door's front edge, back under the arch. */
function fenderLoop(res: PanelLineResult, front: UV[], hood: PanelCut | undefined, base: PanelCut): UV[] | null {
  const split = res.traces['pl.bumpFSide']?.uv;
  if (!split || !hood || split.length < 3 || front.length < 2) return null;
  const vLip = Math.min(...base.loop.map((p) => p[1]), ...split.map((p) => p[1]));
  const top = front[front.length - 1], a = split[split.length - 1];
  const hoodEdge = hood.loop.filter((p) => p[1] < Math.max(top[1], a[1]) + 0.03 && p[0] > a[0] && p[0] < top[0]).sort((x, y) => x[0] - y[0]);
  const loop = dedupe([[split[0][0], vLip], ...split, ...hoodEdge, ...front.slice().reverse(), [front[0][0], vLip]]);
  if (loop.length < 5 || selfIntersects(loop) || Math.abs(loopArea(loop)) < 1e-4) return null;
  return loopArea(loop) < 0 ? loop.reverse() : loop;
}

/* ------------------------------------------------------------------ cuts -> lines (extraction) */

const r5 = (x: number) => Math.round(x * 1e5) / 1e5;

function dp(pts: P2[], tol: number): number[] {
  const keep = new Set<number>([0, pts.length - 1]);
  const rec = (a: number, b: number) => {
    let best = -1, bd = tol;
    const [ax, ay] = pts[a], [bx, by] = pts[b], dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy) || 1e-12;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / l; if (d > bd) { bd = d; best = i; } }
    if (best >= 0) { keep.add(best); rec(a, best); rec(best, b); }
  };
  rec(0, pts.length - 1);
  return [...keep].sort((x, y) => x - y);
}

function dpClosed(pts: P2[], tol: number): number[] {
  // pts repeats its first point at the end: simplify the two halves split at the point farthest from the start
  let far = 1, fd = -1;
  pts.forEach((p, i) => { const d = Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]); if (d > fd) { fd = d; far = i; } });
  const a = dp(pts.slice(0, far + 1), tol), b = dp(pts.slice(far), tol).map((i) => i + far);
  return [...new Set([...a, ...b])].sort((x, y) => x - y);
}

function handles(pts: P2[], tol: number, cornerDeg = 50, closed = false): BlueprintHandle[] {
  const idx = closed ? dpClosed(pts, tol) : dp(pts, tol);
  return idx.map((k, n) => {
    const h: BlueprintHandle = { h: r5(pts[k][0]), v: r5(pts[k][1]) };
    if (n > 0 && n < idx.length - 1) {
      const a = pts[idx[n - 1]], b = pts[k], c = pts[idx[n + 1]];
      const ang = Math.abs(Math.atan2((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]), (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])));
      if (ang * (180 / Math.PI) > cornerDeg) h.corner = true;
    }
    return h;
  });
}

function densify(loop: UV[], step = 0.012, grid: Projector): { uv: UV; p: P3 }[] {
  const out: { uv: UV; p: P3 }[] = [];
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i], b = loop[(i + 1) % loop.length];
    const pa = grid.pointAt(a[0], a[1]), pb = grid.pointAt(b[0], b[1]);
    const n = Math.max(1, Math.ceil(Math.hypot(pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]) / step));
    for (let k = 0; k < n; k++) { const t = k / n, uv: UV = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; out.push({ uv, p: grid.pointAt(uv[0], uv[1]) }); }
  }
  return out;
}

const onBorder = (u: number, v: number) => u < 1e-4 || u > 1 - 1e-4 || v < 1e-4 || v > 1 - 1e-4;
const mk = (id: string, pts: P2[], tol: number): BlueprintCurve | null => {
  const def = panelLineDef(id)!;
  if (pts.length < 2) return null;
  const hs = handles(pts, tol, 50, def.closed);
  if (def.closed) { hs[0].corner = true; if (hs.length > 1 && Math.hypot(hs[0].h - hs[hs.length - 1].h, hs[0].v - hs[hs.length - 1].v) < 0.004) hs.pop(); }
  return { id, view: def.view, points: hs, visible: true };
};

/** Current panel cuts -> editable panel-line curves (doors, bonnet, boot lid, bumpers). Missing panels give no line. */
export function extractPanelLines(design: CarDesign): BlueprintCurve[] {
  let lines = extractRaw(design);
  // ship only lines that project back to a valid panel (the sedan's bumpers or a hatch can be too irregular to be read as lines)
  for (let pass = 0; pass < 3 && lines.length; pass++) {
    const r = linesToCuts({ ...design, body: { ...design.body, blueprint: { enabled: false, curves: [], panelLines: lines } } });
    const bad = new Set(r.failed.map((f) => (f === 'fender' ? 'bumper_F' : f)));
    if (!bad.size) break;
    lines = lines.filter((l) => !bad.has(panelLineDef(l.id)?.panel ?? ''));
  }
  return lines;
}

function extractRaw(design: CarDesign): BlueprintCurve[] {
  const cuts = design.body.cuts.length ? design.body.cuts : defaultCuts(design);
  const sb = buildShape(design, SCULPT_LEVEL), proj = new Projector(sb.grid);
  const out: BlueprintCurve[] = [];
  const push = (c: BlueprintCurve | null) => { if (c) out.push(c); };
  const sample = (loop: UV[]) => densify(loop, 0.012, proj);
  const normal = (uv: UV): P3 => {
    const e = 0.004, a = proj.pointAt(Math.min(1, uv[0] + e), uv[1]), b = proj.pointAt(Math.max(0, uv[0] - e), uv[1]), c = proj.pointAt(uv[0], uv[1] + e), d = proj.pointAt(uv[0], uv[1] - e);
    const t1: P3 = [a[0] - b[0], a[1] - b[1], a[2] - b[2]], t2: P3 = [c[0] - d[0], c[1] - d[1], c[2] - d[2]];
    const n: P3 = [t1[1] * t2[2] - t1[2] * t2[1], t1[2] * t2[0] - t1[0] * t2[2], t1[0] * t2[1] - t1[1] * t2[0]], l = Math.hypot(...n) || 1;
    // outward = away from the car centre line
    const p = proj.pointAt(uv[0], uv[1]), s = n[0] * p[0] + n[2] * (p[2] - 0.6) < 0 ? -1 : 1;
    return [(n[0] / l) * s, (n[1] / l) * s, (n[2] / l) * s];
  };
  for (const cut of cuts) {
    if (cut.loop.length < 3) continue;
    const id = cut.id;
    if (cut.kind === 'door') continue; // doors are the blueprint feature curves doorF / doorR
    if (cut.kind === 'hood' || cut.kind === 'trunk') {
      const s = sample(cut.loop), half = halfOf(s.map((q) => q.p), s);
      if (!half.length) continue;
      if (cut.kind === 'hood') push(mk('pl.hood', half.map(({ p }) => [Math.max(0, p[0]), p[1]] as P2), 0.006));
      else {
        let k = half.findIndex((q, i) => i > 0 && Math.abs(normal(q.uv)[1]) > 0.75);
        if (k < 1) k = half.length - 1;
        push(mk('pl.trunkTop', half.slice(0, k + 1).map(({ p }) => [Math.max(0, p[0]), p[1]] as P2), 0.006));
        if (k < half.length - 2) push(mk('pl.trunkRear', half.slice(k).map(({ p }) => [Math.max(0, p[0]), p[2]] as P2), 0.006));
      }
    } else if (cut.kind === 'bumper_front' || cut.kind === 'bumper_rear') {
      const rear = cut.kind === 'bumper_rear', pre = rear ? 'pl.bumpR' : 'pl.bumpF';
      const s = sample(cut.loop).filter((q) => !onBorder(q.uv[0], q.uv[1]) && q.uv[1] < 0.5 + 1e-6 && q.p[0] >= -1e-6);
      // the line starts where the surface turns to the side (the underside is closed by the panel border) and
      // ends in the side view where the surface stops facing sideways; the rest is read in the front / rear view
      const a = s.findIndex((q) => normal(q.uv)[0] > 0.6);
      if (a < 0) continue;
      const chain = s.slice(a);
      let k = chain.findIndex((q, i) => i > 0 && normal(q.uv)[0] < 0.5);
      if (k < 1) k = chain.length - 1;
      // keep only the samples a projection along the view's ray finds again (a front view cannot see the top of a bonnet edge)
      const reads = (view: ReferenceView, q: { p: P3 }) => { const hit = proj.project(view, view === 'side' ? q.p[1] : Math.max(0, q.p[0]), q.p[2]); return !!hit && Math.hypot(hit.p[0] - q.p[0], hit.p[1] - q.p[1], hit.p[2] - q.p[2]) < 0.004; };
      const prefix = <T extends { p: P3 }>(view: ReferenceView, part: T[]) => { const n = part.findIndex((q) => !reads(view, q)); return n < 0 ? part : part.slice(0, n); };
      const sidePart = prefix('side', chain.slice(0, k + 1)), frontPart = sidePart.length === k + 1 ? prefix(rear ? 'rear' : 'front', chain.slice(k)) : [];
      if (sidePart.length > 1) push(mk(`${pre}Side`, sidePart.map(({ p }) => [p[1], p[2]] as P2), 0.006));
      if (frontPart.length > 1) push(mk(`${pre}${rear ? 'Rear' : 'Front'}`, frontPart.map(({ p }) => [Math.max(0, p[0]), p[2]] as P2), 0.006));
    }
  }
  return out;
}

/** The x >= 0 half of a closed sample loop as a chain from the centre line at the front to the centre line at the rear. */
function halfOf(pts: P3[], s: { uv: UV; p: P3 }[]): { uv: UV; p: P3 }[] {
  const n = pts.length;
  let start = -1;
  for (let i = 0; i < n; i++) if (pts[i][0] >= -1e-6 && pts[(i + n - 1) % n][0] < -1e-6) { start = i; break; }
  if (start < 0) return [];
  const half: { uv: UV; p: P3 }[] = [];
  for (let k = 0; k < n; k++) { const q = s[(start + k) % n]; if (q.p[0] < -1e-6) break; half.push(q); }
  if (half.length > 1 && half[0].p[1] > half[half.length - 1].p[1]) half.reverse();
  if (half.length) { half[0] = { uv: half[0].uv, p: [0, half[0].p[1], half[0].p[2]] }; const l = half.length - 1; half[l] = { uv: half[l].uv, p: [0, half[l].p[1], half[l].p[2]] }; }
  return half;
}

export { PANEL_LINE_DEFS };

/* ------------------------------------------------------------------ fidelity measurement */

export interface LineFit { id: string; samples: number; max: number; rms: number; /** Where the worst miss is (view plane). */ at: P2 }

const distPoly = (p: P2, poly: P2[]): number => {
  let best = Infinity;
  for (let i = 0; i + 1 < poly.length; i++) {
    const dx = poly[i + 1][0] - poly[i][0], dy = poly[i + 1][1] - poly[i][1], l2 = dx * dx + dy * dy || 1e-12;
    const t = Math.min(1, Math.max(0, ((p[0] - poly[i][0]) * dx + (p[1] - poly[i][1]) * dy) / l2));
    best = Math.min(best, Math.hypot(p[0] - (poly[i][0] + dx * t), p[1] - (poly[i][1] + dy * t)));
  }
  return best;
};

/**
 * Distance (metres, in the drawing's own view plane) between each drawn line and the seam as it sits on the built
 * surface: the projected (u, v) polyline is walked at 8 sub-steps per segment (the mesher interpolates linearly in
 * (u, v) as well) and compared with the drawn line in both directions.
 */
export function measureLines(design: CarDesign, res: PanelLineResult): LineFit[] {
  const proj = new Projector(buildShape(design, SCULPT_LEVEL).grid);
  const out: LineFit[] = [];
  for (const [id, t] of Object.entries(res.traces)) {
    if (t.uv.length < 2) continue;
    const built: P2[] = [];
    for (let i = 0; i + 1 < t.uv.length; i++) for (let k = 0; k < 8; k++) {
      const a = t.uv[i], b = t.uv[i + 1], f = k / 8;
      built.push(worldToPlane(t.view, proj.pointAt(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f)));
    }
    built.push(worldToPlane(t.view, proj.pointAt(t.uv[t.uv.length - 1][0], t.uv[t.uv.length - 1][1])));
    const pts = [...built, ...t.drawn], ds = [...built.map((p) => distPoly(p, t.drawn)), ...t.drawn.map((p) => distPoly(p, built))];
    const mi = ds.indexOf(Math.max(...ds));
    out.push({ id, samples: ds.length, max: ds[mi], rms: Math.sqrt(ds.reduce((s, d) => s + d * d, 0) / ds.length), at: pts[mi] });
  }
  return out;
}

