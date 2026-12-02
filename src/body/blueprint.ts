/**
 * Blueprint mode: a curve-first way to shape the body. A handful of character curves (drawn in the side / top / front /
 * rear views) are fitted onto the EXISTING control cage by smoothed least squares; the solved cage offsets are stored in
 * `design.body.blueprint.fit` and replayed deterministically by buildShape (before sculpt, morphs and lines). A design
 * without an enabled blueprint never reaches this code, so its build is unchanged.
 *
 * View plane coordinates follow src/ui/reference VIEW_AXES: side (h, v) = (y, z), top = (x, y), front = (x, z).
 * Outline curves are functions of world y (side: z(y); top: x(y)); section curves are half sections (x >= 0,
 * bottom centre to roof centre). Both carry coherent cross-section/along-car bands, with crease-aware offset
 * fairness and a hard feasibility projection after each pass. Caps are closed faces, not outline functions.
 */
import type { BlueprintCurve, BlueprintFit, BlueprintHandle, BodyBlueprint, CarDesign, ReferenceView } from '../core/design';
import { buildCage, KH, NS, RING, ROW, ST, ringIndex, type Cage } from './cage';
import { subdivide } from './subdiv';
import { blueprintCreases, blueprintDetail } from './blueprint-resolution';
import { bandFalloff, constrainBlueprint, constrainOffsets, constrainPackaging, fairSystem, adaptBreaks, fitBasis, BASE_BREAKS, type FairSystem } from './blueprint-regularize';
import { isSharp, sharpStations, SHARP_CREASE } from './blueprint-sharp';
import { FEATURE_CURVES } from './blueprint-feature-defs';
import { LEGACY_DOOR_LINES, panelLineDef, type PanelLineDef } from './panel-line-defs';

export interface BlueprintCurveDef {
  id: string;
  label: string;
  view: ReferenceView;
  /** outline/section shape the cage; loop/line are openings and edges of the built car (blueprint-features.ts). */
  kind: 'outline' | 'section' | 'loop' | 'line';
  /** Outline: cage row and which world coordinate it sets. */
  row?: number;
  axis?: 'x' | 'z';
  station?: number;
}

export const BLUEPRINT_CURVES: BlueprintCurveDef[] = [
  { id: 'top', label: 'Profile top (bonnet, roof, boot)', view: 'side', kind: 'outline', row: ROW.roof, axis: 'z' },
  { id: 'shoulder', label: 'Shoulder line', view: 'side', kind: 'outline', row: ROW.shoulder, axis: 'z' },
  { id: 'belt', label: 'Beltline', view: 'side', kind: 'outline', row: ROW.belt, axis: 'z' },
  { id: 'rocker', label: 'Rocker / sill line', view: 'side', kind: 'outline', row: ROW.rocker, axis: 'z' },
  { id: 'rail', label: 'Roof rail / pillars (side)', view: 'side', kind: 'outline', row: ROW.rail, axis: 'z' },
  { id: 'sill', label: 'Sill bottom (side)', view: 'side', kind: 'outline', row: ROW.sillBottom, axis: 'z' },
  { id: 'plan', label: 'Plan outline (half)', view: 'top', kind: 'outline', axis: 'x' },
  { id: 'roofPlan', label: 'Roof / greenhouse plan (half)', view: 'top', kind: 'outline', row: ROW.roofSide, axis: 'x' },
  { id: 'secF', label: 'Front section (half)', view: 'front', kind: 'section', station: 4 },
  { id: 'secM', label: 'Cabin section (half)', view: 'front', kind: 'section', station: 21 },
  { id: 'secR', label: 'Rear section (half)', view: 'rear', kind: 'section', station: 37 }
];
/** Cage curves plus the feature curves (windows, windscreen, doors, arch lips). */
export const ALL_BLUEPRINT_CURVES: BlueprintCurveDef[] = [...BLUEPRINT_CURVES, ...FEATURE_CURVES];
export const curveDef = (id: string): BlueprintCurveDef | PanelLineDef | undefined => ALL_BLUEPRINT_CURVES.find((c) => c.id === id) ?? panelLineDef(id);
const STEEP_WALL = 4, FLOOR_RAMP = 1;
const cageCurve = (d: BlueprintCurveDef | undefined) => d?.kind === 'outline' || d?.kind === 'section';

type P2 = [number, number];
const sub2 = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];

/** Hermite end tangent of a handle's Bezier-style tangent override (the control point offset times 3). */
export const tanM = (t: readonly [number, number]): P2 => [3 * t[0], 3 * t[1]];
/** The tangent override of handle `i` as it would be without one (the Bezier offset the automatic tangent implies), for display. */
export function autoTangent(pts: BlueprintHandle[], i: number): [number, number] {
  const n = pts.length, p = pts[i], last = i === n - 1;
  const o = last ? pts[i - 1] : pts[i + 1];
  const c: P2 = last ? [p.h - o.h, p.v - o.v] : [o.h - p.h, o.v - p.v], L = Math.hypot(c[0], c[1]) || 1;
  let d = c;
  if (!last && !p.corner && i > 0) d = [pts[i + 1].h - pts[i - 1].h, pts[i + 1].v - pts[i - 1].v];
  const l = Math.hypot(d[0], d[1]) || 1;
  return [(d[0] / l) * L / 3, (d[1] / l) * L / 3];
}

/** Dense polyline through the handles: Hermite segments, smooth tangents (or a handle's own `t`), sharp at corner handles. */
export function sampleCurve(pts: BlueprintHandle[], per = 14): P2[] {
  const n = pts.length;
  if (n < 2) return pts.map((p) => [p.h, p.v] as P2);
  const P = pts.map((p) => [p.h, p.v] as P2);
  const unit = (i: number): P2 => {
    const d = sub2(P[Math.min(n - 1, i + 1)], P[Math.max(0, i - 1)]);
    const l = Math.hypot(d[0], d[1]) || 1;
    return [d[0] / l, d[1] / l];
  };
  const out: P2[] = [];
  for (let i = 0; i < n - 1; i++) {
    const a = P[i], b = P[i + 1], c = sub2(b, a), L = Math.hypot(c[0], c[1]);
    const m0: P2 = pts[i].t ? tanM(pts[i].t!) : pts[i].corner || i === 0 ? c : [unit(i)[0] * L, unit(i)[1] * L];
    const m1: P2 = pts[i + 1].t ? tanM(pts[i + 1].t!) : pts[i + 1].corner || i + 1 === n - 1 ? c : [unit(i + 1)[0] * L, unit(i + 1)[1] * L];
    for (let j = 0; j < per; j++) {
      const t = j / per, t2 = t * t, t3 = t2 * t;
      const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
      out.push([h00 * a[0] + h10 * m0[0] + h01 * b[0] + h11 * m1[0], h00 * a[1] + h10 * m0[1] + h01 * b[1] + h11 * m1[1]]);
    }
  }
  out.push(P[n - 1]);
  return out;
}

/** Value of a sampled curve at a parameter (coordinate `pi`, the other coordinate is returned); null outside its span. */
export function evalAt(poly: P2[], t: number, pi: 0 | 1): number | null {
  const vi = 1 - pi;
  for (let i = 0; i + 1 < poly.length; i++) {
    const a = poly[i][pi], b = poly[i + 1][pi];
    if ((a - t) * (b - t) <= 0 && a !== b) return poly[i][vi] + (poly[i + 1][vi] - poly[i][vi]) * ((t - a) / (b - a));
  }
  return null;
}

/* ------------------------------------------------------------------ cage geometry */

const refine = (cage: Cage, pos: Float64Array, level = 1) => subdivide({ U: NS, V: RING, pos, sharpU: cage.sharpU, sharpV: cage.sharpV }, level);
/** Refined-surface vertex that sits on cage vertex (station s, row k, left side); any subdivision level. */
const at1 = (g: { pos: Float64Array; U?: number }, s: number, k: number, c: number) => {
  const f = g.U ? Math.round((g.U - 1) / (NS - 1)) : 2;
  return g.pos[((f * s) * RING * f + f * k) * 3 + c];
};

/** Adds fitted offsets (mirrored to the right side) to a cage. */
export function applyOffsets(pos: Float64Array, offsets: ArrayLike<number>, strength: number): void {
  for (let s = 0; s < NS; s++) for (let k = 0; k < KH; k++) {
    const o = (s * KH + k) * 3;
    const l = (s * RING + k) * 3;
    // Points the slider body puts on the centre line (the nose / tail end caps) must stay there: a sideways offset
    // would be mirrored to the other half and open a slit down the middle of the face.
    const dx = Math.abs(pos[l]) < 1e-9 ? 0 : offsets[o] * strength, dy = offsets[o + 1] * strength, dz = offsets[o + 2] * strength;
    if (!dx && !dy && !dz) continue;
    pos[l] += dx; pos[l + 1] += dy; pos[l + 2] += dz;
    if (k > 0 && k < KH - 1) {
      const r = (s * RING + RING - k) * 3;
      pos[r] -= dx; pos[r + 1] += dy; pos[r + 2] += dz;
    }
  }
}

export function blueprintActive(b: BodyBlueprint | undefined): b is BodyBlueprint {
  return !!b && b.enabled === true;
}

/**
 * The cabin cross-creases (roof end, deck start, tail top) belong to a template that bends there. A fit can draw the surface
 * straight through such a station (a hatch glass running on into the tailgate): a crease that is left on a nearly straight
 * profile only rounds a few millimetres and shows as a dimple in the reflections, so its sharpness follows the bend that is
 * really there (under 6 degrees none, full from 24).
 */
export function softenStraightCreases(cage: Cage): void {
  const at = (s: number, k: number): number[] => [0, 1, 2].map((c) => cage.pos[(s * RING + k) * 3 + c]);
  for (const st of [ST.roofEnd, ST.deckStart, ST.tailTop]) for (let k = ROW.belt; k < KH; k++) {
    const m = ringIndex(k, 1);
    if (cage.sharpU[st * RING + m] <= 0 || cage.sharpU[st * RING + m] >= SHARP_CREASE) continue; // (a corner the user drew stays crisp)
    const a = at(st - 1, m), b = at(st, m), c = at(st + 1, m);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
    const lu = Math.hypot(...u), lv = Math.hypot(...v);
    if (lu < 1e-6 || lv < 1e-6) continue;
    const bend = Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (lu * lv)))) * 180 / Math.PI;
    const t = Math.max(0, Math.min(1, (bend - 6) / 18)), keep = t * t * (3 - 2 * t);
    for (const side of [1, -1]) cage.sharpU[st * RING + ringIndex(k, side)] *= keep;
  }
}

/** Replays the stored fit on a freshly built cage. Pushes a warning instead of failing when the data is unusable. */
export function applyBlueprint(cage: Cage, b: BodyBlueprint | undefined, warnings: string[]): void {
  if (!blueprintActive(b)) return;
  const f = b.fit;
  if (!f) { warnings.push('Blueprint curves are on but not fitted yet; press Fit in the Blueprint tab.'); return; }
  if (!Array.isArray(f.offsets) || f.offsets.length !== NS * KH * 3 || !f.offsets.every(Number.isFinite)) { warnings.push('Blueprint fit data is invalid; ignored. Press Fit again.'); return; }
  const strength = Number.isFinite(f.strength) ? Math.min(1, Math.max(0, f.strength)) : 1;
  blueprintCreases(cage, b);
  const reference = { ...cage, pos: new Float64Array(cage.pos) };
  applyOffsets(cage.pos, f.offsets, strength);
  constrainBlueprint(reference, cage.pos);
  softenStraightCreases(cage);
  if (strength < 0.999) warnings.push(`Blueprint fit was eased to ${Math.round(strength * 100)}% so the surface does not fold; smooth the curves or reduce the change.`);
}

/* ------------------------------------------------------------------ extraction */

function dpIndices(pts: P2[], tol: number): number[] {
  const keep = new Set<number>([0, pts.length - 1]);
  const rec = (a: number, b: number) => {
    let best = -1, bd = tol;
    const [ax, ay] = pts[a], [bx, by] = pts[b], dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy) || 1e-12;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / l;
      if (d > bd) { bd = d; best = i; }
    }
    if (best >= 0) { keep.add(best); rec(a, best); rec(best, b); }
  };
  rec(0, pts.length - 1);
  return [...keep].sort((x, y) => x - y);
}

const r5 = (x: number) => Math.round(x * 1e5) / 1e5;

function handlesFor(pts: P2[], section: boolean, tol = 0.01): BlueprintHandle[] {
  const maxDev = (hs: BlueprintHandle[]) => {
    const poly = sampleCurve(hs);
    let m = 0;
    for (const p of pts) {
      let d = Infinity;
      for (let i = 0; i + 1 < poly.length; i++) d = Math.min(d, segDist(p, poly[i], poly[i + 1]));
      m = Math.max(m, d);
    }
    return m;
  };
  // Dense start: Ramer-Douglas-Peucker at a tight tolerance, with corner flags where the measured tangent turns sharply
  // (tangents taken ~5 cm either side so surface noise does not read as a corner).
  const idx = dpIndices(pts, 0.003);
  const arc = [0];
  for (let i = 1; i < pts.length; i++) arc.push(arc[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const turnCos = (i: number) => {
    let a = i, b = i;
    while (a > 0 && arc[i] - arc[a] < 0.04) a--;
    while (b < pts.length - 1 && arc[b] - arc[i] < 0.04) b++;
    const u = sub2(pts[i], pts[a]), w = sub2(pts[b], pts[i]);
    return (u[0] * w[0] + u[1] * w[1]) / ((Math.hypot(...u) * Math.hypot(...w)) || 1);
  };
  let hs: BlueprintHandle[] = idx.map((i, j) => {
    const h: BlueprintHandle = { h: r5(pts[i][0]), v: r5(pts[i][1]) };
    if (j > 0 && j < idx.length - 1 && turnCos(i) < 0.9) h.corner = true;
    return h;
  });
  if (section) { hs[0].h = 0; hs[hs.length - 1].h = 0; }
  // Prune greedily: drop the handle whose removal moves the curve least, while the whole curve stays within 1 cm.
  const TOL = tol;
  for (;;) {
    let best = -1, bd = Infinity;
    for (let j = 1; j < hs.length - 1; j++) {
      if (hs.length <= 3) continue;
      const d = maxDev(hs.filter((_, k) => k !== j));
      if (d < bd) { bd = d; best = j; }
    }
    if (best < 0 || bd > TOL) break;
    hs = hs.filter((_, k) => k !== best);
  }
  return hs;
}

function segDist(p: P2, a: P2, b: P2): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1e-12;
  const t = Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dy * t));
}

/** Points of a cage-governed curve measured on a refined surface (h, v in the curve's view plane). */
/** Stations whose cage vertex on `row` advances along y (the nose / tail caps fold back and are left to the smoothing). */
export function usableStations(cage: Cage, row: number): boolean[] {
  let last = -Infinity;
  return Array.from({ length: NS }, (_, s) => {
    // low rows inside the wheel arches are shaped by the arch parameters, not by a sill line
    if (row <= ROW.rocker && ((s >= ST.fArch0 && s <= ST.fArch1) || (s >= ST.rArch0 && s <= ST.rArch1))) return false;
    const y = cage.pos[(s * RING + row) * 3 + 1];
    if (y <= last + 0.001) return false;
    last = y;
    return true;
  });
}

/** The roof-rail row is a greenhouse line (A-pillar, roof side, C-pillar): over the bonnet and the deck it is not governed. */
export const inSpan = (row: number, s: number) => row !== ROW.rail || (s >= ST.cowl - 1 && s <= ST.deckStart + 1);

function surfacePoints(cage: Cage, g: { pos: Float64Array }, def: BlueprintCurveDef, row: number | undefined, station: number | undefined): P2[] {
  const out: P2[] = [];
  if (def.kind === 'section') {
    for (let k = 0; k < KH; k++) out.push([k === 0 || k === KH - 1 ? 0 : at1(g, station!, k, 0), at1(g, station!, k, 2)]);
    return out;
  }
  const ok = usableStations(cage, row!);
  for (let s = 0; s < NS; s++) {
    if (!ok[s] || !inSpan(row!, s)) continue;
    const y = at1(g, s, row!, 1);
    out.push(def.axis === 'z' ? [y, at1(g, s, row!, 2)] : [at1(g, s, row!, 0), y]);
  }
  return out;
}

/** The slider cage (plus the stored fit when `withFit`) refined once. */
function surfaceOf(design: CarDesign, withFit: boolean) {
  const cage = buildCage(design.body.values, design.wheels);
  if (withFit) applyBlueprint(cage, design.body.blueprint, []);
  return { cage, g: refine(cage, cage.pos) };
}

/** Widest cage row (rows between sill and roof rail) of the slider body: the row the plan outline governs. */
function widestRow(g: { pos: Float64Array }): number {
  let best: number = ROW.char, bx = -1;
  for (let k = ROW.rocker; k <= ROW.rail; k++) {
    let m = 0;
    for (let s = 8; s < NS - 8; s++) m = Math.max(m, at1(g, s, k, 0));
    if (m > bx + 1e-6) { bx = m; best = k; }
  }
  return best;
}

/** Top-view outline of a surface grid (left half): the widest point of every station line, nose to tail. */
export function planEnvelope(g: { U: number; V: number; pos: Float64Array }, bin = 0.01): P2[] {
  // widest surface point per 1 cm band along y, over the vertices and the edge midpoints of the left half
  let y0 = Infinity, y1 = -Infinity;
  for (let k = 0; k < g.U * g.V; k++) { y0 = Math.min(y0, g.pos[k * 3 + 1]); y1 = Math.max(y1, g.pos[k * 3 + 1]); }
  const n = Math.ceil((y1 - y0) / bin) + 1, mx = new Float64Array(n).fill(-Infinity), my = new Float64Array(n);
  const put = (x: number, y: number) => { const b = Math.round((y - y0) / bin); if (x > mx[b]) { mx[b] = x; my[b] = y; } };
  for (let i = 0; i < g.U; i++) for (let j = 0; j <= g.V / 2; j++) {
    const k = (i * g.V + j) * 3;
    put(g.pos[k], g.pos[k + 1]);
    if (i + 1 < g.U) { const q = k + g.V * 3; for (const t of [0.25, 0.5, 0.75]) put(g.pos[k] + (g.pos[q] - g.pos[k]) * t, g.pos[k + 1] + (g.pos[q + 1] - g.pos[k + 1]) * t); }
  }
  const out: P2[] = [[0, y0]];
  for (let b = 0; b < n; b++) if (mx[b] > -Infinity) out.push([Math.max(0, mx[b]), my[b]]);
  out.push([0, y1]);
  return out;
}

/** "Start from current body": character curves measured on the current slider surface (no sculpt, morphs or lines). */
export function extractBlueprint(design: CarDesign): BodyBlueprint {
  const { cage, g } = surfaceOf(design, false);
  const curves: BlueprintCurve[] = [];
  for (const def of BLUEPRINT_CURVES) {
    const row = def.row ?? widestRow(g);
    // the plan outline is the top-view silhouette (the widest point along the car), ends included
    const pts = def.id === 'plan' ? planEnvelope(refine(cage, cage.pos, 2)).filter((p) => p[0] > 0.02).map(([x, y]) => [x, y] as P2) : surfacePoints(cage, g, def, row, def.station);
    curves.push({
      id: def.id, view: def.view, ...(def.kind === 'outline' ? { row } : { station: def.station }),
      points: handlesFor(pts, def.kind === 'section', def.id === 'top' ? 0.012 : def.kind === 'section' ? 0.025 : def.id === 'rocker' ? 0.03 : def.view === 'top' ? 0.02 : 0.016), visible: true
    });
  }
  // Measured curves already have a known slider seed; retain it for a lossless round trip.
  return { enabled: false, curves, inferGlobals: false };
}

/** The cage row an outline curve governs (the plan outline measures the widest row of this design's body). */
export function outlineRow(design: CarDesign, id: string): number | undefined {
  const def = BLUEPRINT_CURVES.find((c) => c.id === id);
  return def?.kind === 'outline' ? def.row ?? widestRow(surfaceOf(design, false).g) : undefined;
}

/** Where the curves currently sit on the surface (for drawing next to the handles), keyed by curve id. */
export function surfaceCurves(design: CarDesign): Record<string, P2[]> {
  const { cage, g } = surfaceOf(design, true);
  const out: Record<string, P2[]> = {};
  for (const c of design.body.blueprint?.curves ?? []) {
    const def = curveDef(c.id);
    if (def && cageCurve(def)) out[c.id] = surfacePoints(cage, g, def, c.row ?? def.row, c.station ?? def.station);
  }
  return out;
}

/* ------------------------------------------------------------------ editing helpers */

export function moveHandle(c: BlueprintCurve, i: number, h: number, v: number): BlueprintCurve {
  const def = curveDef(c.id);
  const pts = c.points.map((p) => ({ ...p }));
  if (!pts[i]) return c;
  let nh = h, nv = v;
  if (def && 'panel' in def) {
    // panel lines: free handles; half lines (not the side view) stay on the left of the centre line
    if (def.view !== 'side') nh = Math.max(0, nh);
  } else if (def?.kind === 'section') {
    if (i === 0 || i === pts.length - 1) nh = 0;
    else nh = Math.max(0, nh);
  } else if (cageCurve(def)) {
    // outline curves are functions of y: keep the handles ordered along the car
    const pk = def?.view === 'top' ? 'v' : 'h';
    const val = pk === 'h' ? nh : nv;
    const lo = i > 0 ? pts[i - 1][pk] + 0.005 : -Infinity, hi = i < pts.length - 1 ? pts[i + 1][pk] - 0.005 : Infinity;
    const cl = Math.min(hi, Math.max(lo, val));
    if (pk === 'h') nh = cl; else nv = cl;
  }
  pts[i].h = r5(nh);
  pts[i].v = r5(nv);
  return { ...c, points: pts };
}
export function toggleCorner(c: BlueprintCurve, i: number): BlueprintCurve {
  return { ...c, points: c.points.map((p, j) => { if (j !== i) return p; const { corner, t: _t, ...rest } = p; return corner ? rest : { ...rest, corner: true }; }) };
}
/** Closed outlines have no privileged first/last handle; open curves keep their endpoints and every curve keeps 3 handles. */
export function canRemoveHandle(c: BlueprintCurve, i: number): boolean {
  if (i < 0 || i >= c.points.length || c.points.length <= 3) return false;
  const d = curveDef(c.id), closed = !!d && (('kind' in d && d.kind === 'loop') || ('closed' in d && !!d.closed));
  return closed || (i > 0 && i < c.points.length - 1);
}
export function removeHandle(c: BlueprintCurve, i: number): BlueprintCurve {
  return canRemoveHandle(c, i) ? { ...c, points: c.points.filter((_, j) => j !== i) } : c;
}
/** Inserts a handle on the curve nearest to (h, v). */
export function insertHandle(c: BlueprintCurve, h: number, v: number): BlueprintCurve {
  const d = curveDef(c.id), closed = !!d && (('kind' in d && d.kind === 'loop') || ('closed' in d && !!d.closed));
  const per = 14, source = closed ? [...c.points, { ...c.points[0], corner: true }] : c.points;
  const poly = sampleCurve(source, per);
  let best = 0, bd = Infinity, at: P2 = poly[0] ?? [h, v];
  for (let i = 0; i + 1 < poly.length; i++) {
    const a = poly[i], b = poly[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1e-12;
    const t = Math.min(1, Math.max(0, ((h - a[0]) * dx + (v - a[1]) * dy) / l2));
    const q: P2 = [a[0] + dx * t, a[1] + dy * t], dd = Math.hypot(h - q[0], v - q[1]);
    if (dd < bd) { bd = dd; best = i; at = q; }
  }
  const seg = Math.min(c.points.length - (closed ? 1 : 2), Math.floor(best / per));
  const pts = [...c.points];
  const straight = c.points.every((p) => p.corner && !p.t);
  pts.splice(seg + 1, 0, { h: r5(at[0]), v: r5(at[1]), ...(straight ? { corner: true } : {}) });
  return { ...c, points: pts };
}

/* ------------------------------------------------------------------ fit */

interface Targets { x: Float64Array; z: Float64Array; nx: Float64Array; nz: Float64Array }

function nearestOn(poly: P2[], near: P2): P2 | null {
  let best: P2 | null = null, bd = Infinity;
  for (let i = 0; i + 1 < poly.length; i++) {
    const dx = poly[i + 1][0] - poly[i][0], dy = poly[i + 1][1] - poly[i][1], l2 = dx * dx + dy * dy || 1e-12;
    const t = Math.min(1, Math.max(0, ((near[0] - poly[i][0]) * dx + (near[1] - poly[i][1]) * dy) / l2));
    const p: P2 = [poly[i][0] + dx * t, poly[i][1] + dy * t], dd = Math.hypot(p[0] - near[0], p[1] - near[1]);
    if (dd < bd) { bd = dd; best = p; }
  }
  return best;
}

/** Absolute target coordinates per cage vertex (half cage), from the curves and the slider cage's geometry. */
/** Packaging limit: the profile top must stay at or above `z` between `y0` and `y1` (engine bay, head room). */
export interface PackageFloor { y0: number; y1: number; z: number; label: string }

/** The undeformed cage's level-2 surface per cage object: curveTargets asks for it on every measuring pass of a fit. */
const restSurface = new WeakMap<Cage, ReturnType<typeof refine>>();
export function curveTargets(curves: BlueprintCurve[], cage: Cage, g?: { pos: Float64Array }, floors: PackageFloor[] = [], hit?: Set<string>, holdCabin = false, holdSections = false): Targets {
  const N = NS * KH, t: Targets = { x: new Float64Array(N), z: new Float64Array(N), nx: new Float64Array(N), nz: new Float64Array(N) };
  // Exact curve samples outrank falloff bands; outline samples outrank crossing sections.
  const priorityX = new Uint8Array(N), priorityZ = new Uint8Array(N);
  let priority = 3;
  const add = (s: number, k: number, x: number | null, z: number | null, weight = 1, rank = priority) => {
    const i = s * KH + k;
    for (const [value, sum, count, ranks] of [[x, t.x, t.nx, priorityX], [z, t.z, t.nz, priorityZ]] as const) {
      if (value === null || (sum === t.x && (k === 0 || k === KH - 1)) || rank < ranks[i]) continue;
      if (rank > ranks[i]) { sum[i] = 0; count[i] = 0; ranks[i] = rank; }
      sum[i] += value * weight; count[i] += weight;
    }
  };
  const P = cage.pos;
  // Coordinate of vertex (s, k): on the refined surface when given (what the fit must hit), else on the cage.
  const co = (s: number, k: number, c: number) => (g ? at1(g, s, k, c) : P[(s * RING + k) * 3 + c]);
  let rest = g ? restSurface.get(cage) : undefined;
  if (g && !rest) { rest = refine(cage, cage.pos, 2); restSurface.set(cage, rest); }
  const baseCo = (s: number, k: number, c: number) => rest ? at1(rest, s, k, c) : co(s, k, c);
  // Tensor-product compact C1 support: every target carries its cross-section neighbours and nearby stations.
  // Distances use the undeformed cage, so the band cannot shrink as the solver converges.
  // Rows governed by their own height outline: a band from one outline must not drag the rows beyond the next one
  // (the shoulder's shift would otherwise pull the glass base below the beltline, folding the belt over).
  const heightRows: number[] = [];
  for (const c of curves) {
    const def = curveDef(c.id), r = c.row ?? def?.row;
    if (def && def.kind === 'outline' && def.axis === 'z' && r !== undefined && r >= 0 && r < KH && c.points.length >= 2) heightRows.push(r);
  }
  const band = (s: number, row: number, dx: number | null, dz: number | null, section = false) => {
    let lo = -1, hi = KH;
    if (dz !== null && !section) for (const r of heightRows) { if (r < row && r > lo) lo = r; if (r > row && r < hi) hi = r; }
    // A section drawn once through the cabin describes the whole greenhouse cross-section: a band of only a few stations
    // would pinch the roof sides into a dent at that one station, so it holds over the cabin and fades out beyond it.
    const cabin = holdCabin && section && s >= ST.header && s <= ST.roofEnd;
    // Body: Sharp: a section describes the flat flank of its whole stretch (front / cabin / rear), not a few stations around it
    const hold: [number, number] | null = cabin ? [ST.header, ST.roofEnd] : holdSections && section ? (s < ST.cowl ? [3, ST.cowl] : s <= ST.roofEnd ? [ST.cowl, ST.roofEnd] : [ST.roofEnd, NS - 4]) : null;
    const lo0 = hold ? hold[0] - 3 : Math.max(0, s - 3), hi0 = hold ? hold[1] + 3 : Math.min(NS - 1, s + 3);
    for (let ss = Math.max(0, lo0); ss <= Math.min(NS - 1, hi0); ss++) {
      const along = hold ? (ss < hold[0] ? bandFalloff((hold[0] - ss) / 3.5) : ss > hold[1] ? bandFalloff((ss - hold[1]) / 3.5) : 1) : bandFalloff((ss - s) / 3.5);
      const archSt = (ss >= ST.fArch0 && ss <= ST.fArch1) || (ss >= ST.rArch0 && ss <= ST.rArch1);
      for (let k = 0; k < KH; k++) {
        if (ss === s && k === row) continue;
        if ((k <= lo || k >= hi) && ss >= ST.fArch0) continue; // (the nose cap keeps its full band: bumper seams sit there)
        const a = (s * RING + row) * 3, b = (s * RING + k) * 3;
        const dist = Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]);
        const cross = section ? (k === row ? 1 : 0) : bandFalloff(dist / 1.5);
        const w = along * cross;
        if (w < 0.01) continue;
        const scaleX = Math.min(1, Math.abs(P[(ss * RING + k) * 3]) / Math.max(0.05, Math.abs(P[a])));
        // inside the cabin the drawn section is held as firmly at every station as at its own (equal, not a lone pinch)
        const held = !!hold && ss >= hold[0] && ss <= hold[1] && ss !== s && (cabin || (k >= ROW.shoulder || !archSt));
        add(ss, k, dx === null ? null : baseCo(ss, k, 0) + dx * w * scaleX,
          dz === null ? null : baseCo(ss, k, 2) + dz * w, held ? 1 : 0.35 * w, held ? 2 : 1);
      }
    }
  };
  for (const c of curves) {
    const def = curveDef(c.id);
    if (!def || !cageCurve(def) || c.points.length < 2) continue;
    const poly = sampleCurve(c.points);
    priority = def.kind === 'outline' ? 4 : 3;
    if (def.kind === 'outline') {
      let row = c.row ?? def.row;
      if (row === undefined || row < 0 || row >= KH) continue;
      const pi = def.axis === 'z' ? 0 : 1; // parameter coordinate: z(y) in side view (h = y); x(y) in top view (v = y)
      const ok = usableStations(cage, row);
      for (let s = 0; s < NS; s++) {
        // A plan target is a silhouette: govern this station's widest reference row, not one global row.
        if (c.id === 'plan') {
          row = 1;
          for (let k = 2; k < KH - 1; k++) if (P[(s * RING + k) * 3] > P[(s * RING + row) * 3]) row = k;
        }
        if (!ok[s] || !inSpan(row, s)) continue;
        if (def.axis === 'x' && (s < 3 || s > NS - 4)) continue; // cap widths are not single-valued x(y)
        if (row <= ROW.rocker && row > ROW.sillBottom && (s < 3 || s > NS - 4)) continue; // cap faces are not flank rows
        const y = co(s, row, 1);
        const v = evalAt(poly, y, pi);
        if (v === null) continue;
        if (def.axis === 'z') {
          let z = v;
          // On a near-vertical stretch (a cab-back wall drawn as a few centimetres of run) z(y) is ill-conditioned: a few
          // millimetres of y error would slide the node by decimetres along the wall and collapse the rows there. Such nodes
          // are held to the curve by distance instead (they keep their height unless they are off the wall).
          const dz = evalAt(poly, y + 0.004, 0), dz0 = evalAt(poly, y - 0.004, 0);
          if (dz !== null && dz0 !== null && Math.abs(dz - dz0) / 0.008 > STEEP_WALL) { const near = nearestOn(poly, [y, co(s, row, 2)]); if (near) z = near[1]; }
          // packaging floors hold the centre of the bonnet / roof (the two upper rows)
          if (row >= ROW.roofSide) for (const f of floors) {
            // the floor's edges ramp off (slope-limited) instead of stepping: a stair-stepped engine top would dent the bonnet
            const z1 = f.z - FLOOR_RAMP * Math.max(0, f.y0 - y, y - f.y1);
            if (z < z1) { z = z1; hit?.add(f.label); }
          }
          add(s, row, null, z);
          band(s, row, null, z - baseCo(s, row, 2));
        } else {
          add(s, row, v, null);
          band(s, row, v - baseCo(s, row, 0), null);
        }
      }
    } else {
      const s = c.station ?? def.station!;
      if (s < 0 || s >= NS) continue;
      add(s, 0, null, poly[0][1]);
      band(s, 0, null, poly[0][1] - baseCo(s, 0, 2), true);
      add(s, KH - 1, null, poly[poly.length - 1][1]);
      band(s, KH - 1, null, poly[poly.length - 1][1] - baseCo(s, KH - 1, 2), true);
      for (let k = 1; k < KH - 1; k++) {
        const x = co(s, k, 0), z = co(s, k, 2);
        const hit = nearestOn(poly, [x, z]);
        // nearest point: widths on the flanks, heights on the roof / bonnet (outline curves still win where they govern)
        if (hit) {
          let z = hit[1];
          const y = co(s, k, 1);
          if (k >= ROW.roofSide) for (const f of floors) if (y >= f.y0 && y <= f.y1 && z < f.z) z = f.z;
          add(s, k, Math.max(0.01, hit[0]), z);
          band(s, k, Math.max(0.01, hit[0]) - baseCo(s, k, 0), z - baseCo(s, k, 2), true);
        }
      }
    }
  }
  for (let i = 0; i < N; i++) {
    if (t.nx[i]) t.x[i] /= t.nx[i];
    if (t.nz[i]) t.z[i] /= t.nz[i];
    t.nx[i] = priorityX[i] > 1 ? 1 : Math.min(0.35, t.nx[i]);
    t.nz[i] = priorityZ[i] > 1 ? 1 : Math.min(0.35, t.nz[i]);
  }
  return t;
}

function foldCount(ref: Float64Array, pos: Float64Array, U: number, V: number): number {
  let folds = 0;
  const cross = (p: Float64Array, a: number, b: number, c: number) => {
    const x = p[b] - p[a], y = p[b + 1] - p[a + 1], z = p[b + 2] - p[a + 2], u = p[c] - p[a], v = p[c + 1] - p[a + 1], w = p[c + 2] - p[a + 2];
    return [y * w - z * v, z * u - x * w, x * v - y * u];
  };
  for (let i = 0; i < U - 1; i++) for (let j = 0; j < V; j++) {
    const a = (i * V + j) * 3, b = ((i + 1) * V + j) * 3, c = (i * V + (j + 1) % V) * 3;
    const n = cross(ref, a, b, c), m = cross(pos, a, b, c);
    // nose / tail cap cells (under ~15 cm^2) flip on small shifts and are not judged
    if (n[0] * m[0] + n[1] * m[1] + n[2] * m[2] < -1e-10 && Math.hypot(n[0], n[1], n[2]) > 1.5e-3 && Math.hypot(m[0], m[1], m[2]) > 1.5e-3) folds++;
  }
  return folds;
}

export interface BlueprintFitResult {
  fit: BlueprintFit;
  /** Largest governed sample residual (metres), including detail; excludes cap/arch spans that are not outline
   * functions. Use blueprintFidelity for distances along the entire drawn curves on the built car. */
  residual: number;
  folds: number;
  constrained: number;
  /** Packaging limits the curves asked to go below (the fit was held at the limit). */
  warnings: string[];
}

/** Fits the slider cage of `design` to its blueprint curves (ignores any stored fit, sculpt, morphs and lines). */
const KNOT_TOL = 0.003;
export function fitBlueprint(design: CarDesign, floors: PackageFloor[] = [], quick = false, holdCabin = false): BlueprintFitResult {
  const curves = (design.body.blueprint?.curves ?? []).filter((c) => c.visible !== false);
  const cage = buildCage(design.body.values, design.wheels);
  if (design.body.blueprint) blueprintCreases(cage, design.body.blueprint);
  const clamped = new Set<string>();
  const tg0 = curveTargets(curves, cage, undefined, floors, clamped, holdCabin, isSharp(design.body.blueprint));
  const N = NS * KH;
  const wx = new Float32Array(N), wz = new Float32Array(N);
  let constrained = 0;
  for (let i = 0; i < N; i++) {
    if (tg0.nx[i]) { wx[i] = tg0.nx[i]; constrained++; }
    if (tg0.nz[i]) { wz[i] = tg0.nz[i]; constrained++; }
  }
  // the floor keeps the slider shape unless a curve moves it (the engine and the seats sit on it): soft anchor at 0
  if (constrained) for (let i = 0; i < N; i++) if (!tg0.nz[i] && i % KH <= ROW.floorEdge) wz[i] = 0.25;
  const offsets = new Array<number>(N * 3).fill(0);
  // the fit is measured on the level-2 surface (close to the limit surface the build shows)
  const fitted = (strength: number, level = 2) => {
    const pos: Float64Array = new Float64Array(cage.pos);
    applyOffsets(pos, offsets, strength);
    return refine(cage, pos, level);
  };
  const needX = new Float64Array(N), needZ = new Float64Array(N);
  const measure = (g: { pos: Float64Array }, learn: boolean) => {
    const tg = curveTargets(curves, cage, g, floors, clamped, holdCabin, isSharp(design.body.blueprint));
    let res = 0;
    for (let s = 0; s < NS; s++) for (let k = 0; k < KH; k++) {
      const i = s * KH + k;
      if (wx[i] > 0 && tg.nx[i]) { const e = tg.x[i] - at1(g, s, k, 0); if (learn) needX[i] = offsets[i * 3] + 0.9 * e; if (tg.nx[i] === 1 && s >= 3 && s <= NS - 4) res = Math.max(res, Math.abs(e)); }
      if (wz[i] > 0 && tg.nz[i]) {
        let e = tg.z[i] - at1(g, s, k, 2);
        // A packaging floor is an inequality: excess clearance is not a failed equality target.
        if (e < 0 && k >= ROW.roofSide && floors.some((f) => at1(g, s, k, 1) >= f.y0 && at1(g, s, k, 1) <= f.y1 && Math.abs(tg.z[i] - f.z) < 1e-6)) e = 0;
        if (learn) needZ[i] = offsets[i * 3 + 2] + 0.9 * e;
        if (tg.nz[i] === 1 && s >= 3 && s <= NS - 4) res = Math.max(res, Math.abs(e));
      }
    }
    return res;
  };
  const store = (dx: Float64Array, dz: Float64Array, round: boolean) => {
    for (let i = 0; i < N; i++) { const k = i % KH; if (k === 0 || k === KH - 1) dx[i] = 0; offsets[i * 3] = (round ? r5(dx[i]) : dx[i]) || 0; offsets[i * 3 + 2] = (round ? r5(dz[i]) : dz[i]) || 0; }
    // live dragging: the fold projection (a subdivision pass per round) runs on the final pass only
    constrainOffsets(cage, offsets, 1, !quick || round);
  };
  if (constrained) {
    // The smooth basis starts coarse; knots are added only where it cannot follow what the unrestricted fair solve wants.
    const full: [FairSystem, FairSystem] = [fairSystem(wx, cage, undefined, null), fairSystem(wz, cage, undefined, null)];
    let breaks = isSharp(design.body.blueprint) ? [...BASE_BREAKS, ...sharpStations(cage, design.body.blueprint!).flatMap((s) => [s, s, s])].sort((a, b) => a - b) : BASE_BREAKS, fairX = full[0], fairZ = full[1];
    // Subdivision pulls the surface in from the cage and the curves are functions of the surface's own y: iterate,
    // correcting the cage by the remaining surface error each pass.
    for (let pass = 0; pass < (quick ? 4 : 16); pass++) {
      if (pass >= 1 && pass < (quick ? 2 : 3)) { // (pass 0 solves zero targets) the targets sharpen as the surface is corrected: let the knots follow
        const next = adaptBreaks(wx, wz, cage, needX, needZ, KNOT_TOL, quick ? 3 : 8, breaks, full);
        if (next !== breaks || pass === 1) { breaks = next; const basis = fitBasis(breaks); fairX = fairSystem(wx, cage, undefined, basis); fairZ = fairSystem(wz, cage, undefined, basis); }
      }
      store(fairX.solve(needX), fairZ.solve(needZ), false);
      if (measure(fitted(1), true) < (quick ? 7e-4 : 2e-4)) break;
    }
    store(fairX.solve(needX), fairZ.solve(needZ), true);
    constrainPackaging(cage, offsets, floors, quick);
  }
  // Same conservative fold test as buildShape; ease the fit off until it no longer folds.
  const base = refine(cage, cage.pos);
  let strength = 1, folds = 0;
  for (let n = 0; n < 12; n++) {
    folds = foldCount(base.pos, fitted(strength, 1).pos, base.U, base.V);
    if (folds <= 8) break;
    strength = Math.max(0, strength * 0.8);
  }
  const final = fitted(strength);
  if (design.body.blueprint && !quick) blueprintDetail(final, cage, { ...design.body.blueprint, enabled: true, fit: { offsets, strength } });
  const residual = constrained ? measure(final, false) : 0;
  return { fit: { offsets, strength: Math.round(strength * 1000) / 1000 }, residual, folds, constrained, warnings: [...clamped].map((l) => `The roofline you drew is lower than the ${l} fits under, so it was held at the lowest height that works.`) };
}

/** Wheelbase-based scale for a design's side image: re-export for the tab (see src/ui/reference). */
export function blueprintBounds(design: CarDesign): { yF: number; yR: number; xMax: number; zMax: number } {
  const c = buildCage(design.body.values, design.wheels), g = refine(c, c.pos);
  let xMax = 0, zMax = 0;
  for (let i = 0; i < g.pos.length; i += 3) { xMax = Math.max(xMax, g.pos[i]); zMax = Math.max(zMax, g.pos[i + 2]); }
  return { yF: c.info.yF, yR: c.info.yR, xMax, zMax };
}

const tOf = (p: BlueprintHandle): { t?: [number, number] } => (Array.isArray(p.t) && p.t.length === 2 && p.t.every((x) => typeof x === 'number' && Number.isFinite(x)) ? { t: [p.t[0], p.t[1]] } : {});

/** Defensive load: keeps only well-formed curves and a well-formed fit. */
export function normalizeBlueprint(input: unknown): BodyBlueprint | undefined {
  const b = input as Partial<BodyBlueprint> | null;
  if (!b || typeof b !== 'object') return undefined;
  const fin = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
  // the former panel-line door outlines become the door feature curves (the one door mechanism) unless those exist
  const rawCurves: BlueprintCurve[] = Array.isArray(b.curves) ? [...b.curves] : [];
  const rawLines: BlueprintCurve[] = Array.isArray(b.panelLines) ? b.panelLines : [];
  for (const c of rawLines) {
    const id = c && LEGACY_DOOR_LINES[c.id];
    if (id && !rawCurves.some((x) => x?.id === id)) rawCurves.push({ ...c, id, view: 'side' });
  }
  const curves: BlueprintCurve[] = rawCurves.filter((c): c is BlueprintCurve =>
    !!c && typeof c.id === 'string' && !!curveDef(c.id) && Array.isArray(c.points) && c.points.length >= 2 && c.points.every((p) => p && fin(p.h) && fin(p.v))
  ).map((c) => ({ ...c, points: c.points.map((p) => ({ h: p.h, v: p.v, ...(p.corner ? { corner: true } : {}), ...tOf(p) })) }));
  const f = b.fit;
  const fit = f && Array.isArray(f.offsets) && f.offsets.length === NS * KH * 3 && f.offsets.every(fin) ? { offsets: f.offsets, strength: fin(f.strength) ? Math.min(1, Math.max(0, f.strength)) : 1, ...(typeof f.sig === 'string' ? { sig: f.sig } : {}), ...(f.resolved === true ? { resolved: true } : {}) } : undefined;
  const panelLines: BlueprintCurve[] = rawLines.filter((c): c is BlueprintCurve =>
    !!c && typeof c.id === 'string' && !!panelLineDef(c.id) && Array.isArray(c.points) && c.points.length >= 2 && c.points.every((p) => p && fin(p.h) && fin(p.v))
  ).map((c) => ({ id: c.id, view: panelLineDef(c.id)!.view, points: c.points.map((p) => ({ h: p.h, v: p.v, ...(p.corner ? { corner: true } : {}), ...tOf(p) })), ...(c.visible === false ? { visible: false } : {}) }));
  return { enabled: b.enabled === true, curves, ...(typeof b.inferGlobals === 'boolean' ? { inferGlobals: b.inferGlobals } : {}), ...(fit ? { fit } : {}), ...(b.live ? { live: true } : {}), ...(b.lineStyle === 'smooth' || b.lineStyle === 'straight' ? { lineStyle: b.lineStyle } : {}), ...(b.bodyStyle === 'sharp' ? { bodyStyle: 'sharp' as const } : {}), ...(b.sharpSaved && typeof b.sharpSaved === 'object' && Object.values(b.sharpSaved).every(fin) ? { sharpSaved: { ...b.sharpSaved } } : {}), ...(b.detail === true ? { detail: true } : {}), ...(panelLines.length ? { panelLines } : {}) };
}
