/** Non-mutating geometric defect diagnostics. No inputs to the build/export path.
 * The slider-only surface is the baseline for designed styling/crease changes; no trace-to-trace score is used.
 */
import type { CarDesign, ReferenceView } from '../core/design';
import type { Vec3 } from '../core/mesh';
import { buildShape, type ShapeBuild } from './build';
import type { SurfaceGrid } from './grid';
import { curveDef } from './blueprint';
import { sampleAny, archEncroachment, gridPoint } from './blueprint-features';
import { computeLayout2D, Probe } from './panels';
import { gridMetric, regionField } from './mesher';
import { holeLoops } from './holes';
import { denseLine } from './panel-lines';
import { rippleScan } from './blueprint-ripple';
import { KH, NS, RING, ROW, ringIndex } from './cage';
import { drawnCreases, isSharp } from './blueprint-sharp';

export type DefectKind = 'slit' | 'fold' | 'dent' | 'crease' | 'intersection' | 'ripple';
export interface SurfaceDefect {
  kind: DefectKind;
  position: Vec3;
  /** Metres in plane / surface parameters; severity is mm except folds/creases (degrees). */
  u: number; v: number; magnitude: number;
  area: string;
  cells: number;
  /** Ripples only: the grid direction along which the surface oscillates. */
  dir?: 'row' | 'station';
}
export interface DefectReport {
  /** 100 = no detected defects; heuristic, NOT a solid/manufacturability certificate. */
  score: number;
  defects: SurfaceDefect[];
  checkedVertices: number;
  excludedVertices: number;
  intersectionStride: number;
}
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: Vec3) => Math.hypot(...a);
const point = (g: SurfaceGrid, i: number, j: number): Vec3 => {
  const p = (i * g.V + (j + g.V) % g.V) * 3; return [g.pos[p], g.pos[p + 1], g.pos[p + 2]];
};
const angle = (a: Vec3, b: Vec3) => Math.acos(Math.max(-1, Math.min(1, dot(a, b) / (len(a) * len(b) || 1)))) * 180 / Math.PI;
export function defectPlane(p: Vec3, view: ReferenceView): [number, number] {
  return view === 'side' ? [p[1], p[2]] : view === 'top' ? [p[0], p[1]] : [view === 'rear' ? -p[0] : p[0], p[2]];
}
function areaName(p: Vec3, u: number, v: number): string {
  if (u < 0.025 || u > 0.975) return `${u < 0.5 ? 'nose' : 'tail'} centre-line cap`;
  const end = u < 0.32 ? 'front' : u > 0.65 ? 'rear' : 'cabin';
  const side = p[0] >= 0 ? 'left' : 'right';
  if (v < 0.12 || v > 0.88) return `${end} floor / sill`;
  if (v > 0.4 && v < 0.6) return end === 'cabin' ? 'roof' : end === 'front' ? 'bonnet' : 'boot / rear deck';
  return `${side} ${end === 'cabin' ? 'door / pillar' : end + ' quarter / arch'}`;
}

/** Strict non-coplanar segment/triangle crossing. Contacts at triangle edges are excluded. */
function pierces(a: Vec3, b: Vec3, t: Vec3[]): boolean {
  const dir = sub(b, a), e1 = sub(t[1], t[0]), e2 = sub(t[2], t[0]), h = cross(dir, e2), det = dot(e1, h);
  if (Math.abs(det) < 1e-12) return false;
  const s = sub(a, t[0]), u = dot(s, h) / det, q = cross(s, e1), v = dot(dir, q) / det, f = dot(e2, q) / det;
  const eps = 1e-5;
  return u > eps && v > eps && u + v < 1 - eps && f > eps && f < 1 - eps;
}
export function trianglesCross(a: Vec3[], b: Vec3[]): boolean {
  for (let k = 0; k < 3; k++) if (pierces(a[k], a[(k + 1) % 3], b) || pierces(b[k], b[(k + 1) % 3], a)) return true;
  return false;
}

/** Spatial-hash broad phase on a bounded decimation of the final skin, followed by triangle intersection.
 * Does not claim to certify coplanar overlaps or sub-grid contacts. Cap seam contacts are intentional.
 */
function intersections(g: SurfaceGrid, ref: SurfaceGrid, stride: number, include: (i: number, j: number) => boolean, add: (kind: DefectKind, i: number, j: number, magnitude: number) => void) {
  const buckets = new Map<string, number[]>(), tris: { p: Vec3[]; ids: number[]; i: number; j: number; min: Vec3; max: Vec3 }[] = [];
  const cell = 0.15;
  for (let i = stride; i + stride < g.U - 1; i += stride) for (let j = 0; j < g.V; j += stride) {
    const j1 = (j + stride) % g.V;
    if (!include(i, j) || !include(i + stride, j) || !include(i, j1) || !include(i + stride, j1)) continue;
    for (const ids of [[i * g.V + j, (i + stride) * g.V + j, (i + stride) * g.V + j1],
      [i * g.V + j, (i + stride) * g.V + j1, i * g.V + j1]]) {
      const p = ids.map((id) => point(g, Math.floor(id / g.V), id % g.V));
      if (len(cross(sub(p[1], p[0]), sub(p[2], p[0]))) < 1e-8) continue;
      const min = [0, 1, 2].map((c) => Math.min(...p.map((q) => q[c]))) as Vec3;
      const max = [0, 1, 2].map((c) => Math.max(...p.map((q) => q[c]))) as Vec3;
      const id = tris.length, seen = new Set<number>();
      for (let x = Math.floor(min[0] / cell); x <= Math.floor(max[0] / cell); x++)
        for (let y = Math.floor(min[1] / cell); y <= Math.floor(max[1] / cell); y++)
          for (let z = Math.floor(min[2] / cell); z <= Math.floor(max[2] / cell); z++) {
            const key = `${x},${y},${z}`, others = buckets.get(key) ?? [];
            for (const n of others) {
              if (seen.has(n)) continue; seen.add(n);
              const t = tris[n];
              if (ids.some((v) => t.ids.includes(v)) || min.some((v, c) => v >= t.max[c] - 1e-6) || max.some((v, c) => v <= t.min[c] + 1e-6)) continue;
              const refTri = (indices: number[]) => indices.map((v) => point(ref, Math.floor(v / g.V), v % g.V));
              // Existing template contacts are not newly introduced defects.
              if (trianglesCross(p, t.p) && !trianglesCross(refTri(ids), refTri(t.ids))) { add('intersection', i, j, 1); add('intersection', t.i, t.j, 1); }
            }
            others.push(id); buckets.set(key, others);
          }
      tris.push({ p, ids, i, j, min, max });
    }
  }
}

/** Fit-offset spike (metres) between neighbouring stations that reads as a pinched station. Templates stay below 0.015. */
const PINCH_MIN = 0.02;
export interface DefectOptions { intersections?: boolean; includeVertex?: (i: number, j: number) => boolean; /** Vertices next to a crease the user drew (Body: Sharp): their turn is intended, so no dent / crease is reported there (folds still are). */ creaseVertex?: (i: number, j: number) => boolean; }
/** Public grid-level entry for regressions and diagnostic tooling; baseline topology must match. */
export function inspectSurface(g: SurfaceGrid, ref: SurfaceGrid, isDrawn: (p: Vec3) => boolean = () => false, options: DefectOptions = {}): DefectReport {
  if (g.U !== ref.U || g.V !== ref.V || g.pos.length !== g.U * g.V * 3 || ref.pos.length !== g.pos.length || !g.pos.every(Number.isFinite) || !ref.pos.every(Number.isFinite)) throw new Error('Defect baseline topology mismatch');
  const { U, V } = g, raw: (SurfaceDefect & { i: number; j: number })[] = [];
  const add = (kind: DefectKind, i: number, j: number, magnitude: number) => {
    const p = point(g, i, j), u = g.us[i] ?? i / (U - 1), v = g.vs[j] ?? j / V;
    raw.push({ kind, position: p, u, v, magnitude, area: areaName(p, u, v), cells: 1, i, j });
  };
  // Intended collapsed cap pairs must coincide, including the centre line after subdivision/sculpt.
  for (const i of [0, U - 1]) for (let j = 1; j < V / 2; j++) {
    if (len(sub(point(ref, i, j), point(ref, i, V - j))) > 1e-5) continue;
    const gap = len(sub(point(g, i, j), point(g, i, V - j)));
    if (gap > 0.003) add('slit', i, j, gap * 1000);
  }
  for (let i = 1; i < U - 2; i++) for (let j = 0; j < V; j++) {
    if (options.includeVertex && !options.includeVertex(i, j)) continue;
    const p = point(g, i, j), p0 = point(ref, i, j);
    const a = sub(point(g, i + 1, j), p), b = sub(point(g, i, j + 1), p);
    const ra = sub(point(ref, i + 1, j), p0), rb = sub(point(ref, i, j + 1), p0);
    const n = cross(a, b), rn = cross(ra, rb);
    // Fold checks must never be suppressed by a drawing: even drawn surfaces may intersect.
    if (len(n) > 1e-4 && len(rn) > 1e-4 && angle(n, rn) > 110) add('fold', i, j, angle(n, rn));
    if (isDrawn(p) || options.creaseVertex?.(i, j)) continue;
    // Metric chord sag (rather than unweighted Laplacian on highly nonuniform station spacing).
    for (const [di, dj] of [[1, 0], [0, 1], [2, 0], [0, 2], [4, 0], [0, 4], [8, 0], [0, 8]]) {
      if (i - di < 0 || i + di >= U) continue;
      if (options.includeVertex && (!options.includeVertex(i - di, (j - dj + V) % V) || !options.includeVertex(i + di, (j + dj) % V))) continue;
      const prev = point(g, i - di, j - dj), next = point(g, i + di, j + dj);
      const rprev = point(ref, i - di, j - dj), rnext = point(ref, i + di, j + dj);
      const left = sub(p, prev), right = sub(next, p), rl = sub(p0, rprev), rr = sub(rnext, p0);
      const turn = angle(left, right), refTurn = angle(rl, rr);
      const l = len(left), r = len(right);
      if (l < 0.003 || r < 0.003 || len(rl) < 0.003 || len(rr) < 0.003) continue;
      const chord = sub(next, prev), t = dot(sub(p, prev), chord) / (dot(chord, chord) || 1);
      const sag = len(sub(p, [prev[0] + chord[0] * t, prev[1] + chord[1] * t, prev[2] + chord[2] * t]));
      if (turn > 65 && turn - refTurn > 45 && sag > 0.006) add('crease', i, j, turn - refTurn);
      // Reversal of curvature relative to neighbours with a substantial inward normal displacement.
      const normal = [g.nrm[(i * V + j) * 3], g.nrm[(i * V + j) * 3 + 1], g.nrm[(i * V + j) * 3 + 2]] as Vec3;
      const chordPoint: Vec3 = [prev[0] + chord[0] * t, prev[1] + chord[1] * t, prev[2] + chord[2] * t];
      const rc = sub(rnext, rprev), rt = dot(sub(p0, rprev), rc) / (dot(rc, rc) || 1);
      const rSag = sub(p0, [rprev[0] + rc[0] * rt, rprev[1] + rc[1] * rt, rprev[2] + rc[2] * rt]);
      const rn = [ref.nrm[(i * V + j) * 3], ref.nrm[(i * V + j) * 3 + 1], ref.nrm[(i * V + j) * 3 + 2]] as Vec3;
      const inward = dot(sub(p, chordPoint), normal);
      if (turn > 30 && turn - refTurn > 20 && inward < -0.008 && inward - dot(rSag, rn) < -0.006) add('dent', i, j, -inward * 1000);
    }
  }
  const stride = Math.max(1, Math.round((U - 1) / 82));
  if (options.intersections !== false) intersections(g, ref, stride, options.includeVertex ?? (() => true), add);
  // Cluster connected same-kind anomalies in parameter space, preserving peak and affected-cell count.
  const byKind = new Map<DefectKind, Map<number, typeof raw[number]>>();
  for (const d of raw) {
    const m = byKind.get(d.kind) ?? new Map<number, typeof d>();
    const key = d.i * V + d.j, old = m.get(key);
    if (!old || old.magnitude < d.magnitude) m.set(key, d);
    byKind.set(d.kind, m);
  }
  const defects: SurfaceDefect[] = [];
  for (const m of byKind.values()) while (m.size) {
    const first = m.values().next().value!;
    let peak = first, cells = 0;
    const queue = [first]; m.delete(first.i * V + first.j);
    while (queue.length) {
      const d = queue.pop()!; cells++;
      if (d.magnitude > peak.magnitude) peak = d;
      for (let di = -stride; di <= stride; di++) for (let dj = -stride; dj <= stride; dj++) {
        const key = (d.i + di) * V + (d.j + dj + V) % V, other = m.get(key);
        if (other) { m.delete(key); queue.push(other); }
      }
    }
    const { i: _i, j: _j, ...d } = peak; defects.push({ ...d, cells });
  }
  let checkedVertices = 0;
  for (let i = 0; i < U; i++) for (let j = 0; j < V; j++) if (!options.includeVertex || options.includeVertex(i, j)) checkedVertices++;
  return { score: Math.max(0, 100 - defects.reduce((s, d) => s + (d.kind === 'slit' || d.kind === 'intersection' ? 20 : 10), 0)),
    defects: defects.sort((a, b) => b.magnitude - a.magnitude), checkedVertices,
    excludedVertices: U * V - checkedVertices, intersectionStride: stride };
}

/** Layout and the vertex mask of the checks: arch liners, collapsed caps and cut-out holes are not exposed sheet metal. */
export function defectMask(design: CarDesign, actual: ShapeBuild) {
  // The fixed topology contains deliberately doubled-back arch liners and collapsed nose/tail caps.
  // These are not exposed sheet metal. Slits are still checked on BOTH cap boundaries above.
  const probe = new Probe({ ...actual.grid, pos: actual.base }, actual.cage.info);
  const layout = computeLayout2D(probe, design.body.cuts?.length ? design.body.cuts : null, design.body.blueprint);
  const metric = gridMetric(actual.grid), removed = new Set(design.body.removedPanels ?? []);
  const holes = layout.ops.filter((o) => o.type === 'hole' || (o.type === 'panel' && removed.has(o.part)))
    .map((o) => regionField(actual.grid, metric, o.region));
  for (const h of design.body.holes ?? []) if (!h.recess) holes.push(regionField(actual.grid, metric,
    { loops: holeLoops(h, (u, v) => [probe.coordAt(u, v, 0), probe.coordAt(u, v, 1), probe.coordAt(u, v, 2)]) }));
  const f = (actual.grid.U - 1) / 41;
  const includeVertex = (i: number, j: number) => {
    if (holes.some((h) => h[i * actual.grid.V + j] < -0.003)) return false;
    const station = i / f, row = Math.min(j, actual.grid.V - j) / f;
    if (station < 3 || station > 38 || row < 2.5) return false;
    if (row < 5.5 && ((station >= 4.5 && station <= 13.5) || (station >= 27.5 && station <= 36.5))) return false;
    return true;
  };
  return { layout, includeVertex };
}

/** Blueprint curves can describe deliberate sharp edges. Mask only geometric features actually drawn on the car,
 * not the whole panel: an unintended fold/dent between two good curves must still be detected.
 */
export function blueprintDefects(design: CarDesign, sb?: ShapeBuild): DefectReport {
  const actual = sb ?? buildShape(design, 2);
  const baseline = buildShape({ ...design, body: { ...design.body, blueprint: undefined, sculpt: { topology: '', offsets: {} }, morphs: [], lines: [] } }, actual.level);
  const drawn: { view: ReferenceView; points: [number, number][]; y?: number; yRange?: [number, number] }[] = [];
  for (const c of design.body.blueprint?.curves ?? []) {
    const def = curveDef(c.id);
    if (c.visible === false || !def || (def.kind === 'outline' && def.axis === 'x')) continue;
    const station = c.station ?? def.station;
    const y = def.kind === 'section' && station !== undefined ? point(actual.grid, station * (actual.grid.U - 1) / 41, 0)[1] : undefined;
    const yRange: [number, number] | undefined = def.kind === 'loop' && c.view === 'front'
      ? [actual.cage.info.pins.cowl - 0.05, actual.cage.info.pins.header + 0.05]
      : def.kind === 'loop' && c.view === 'rear' ? [actual.cage.info.pins.roofEnd - 0.05, actual.cage.info.yR] : undefined;
    drawn.push({ view: c.view, points: sampleAny(c), y, yRange });
  }
  for (const c of design.body.blueprint?.panelLines ?? []) if (c.visible !== false) drawn.push({ view: c.view, points: denseLine(c) });
  const isDrawn = (p: Vec3) => drawn.some((d) => {
    if (d.yRange && (p[1] < d.yRange[0] || p[1] > d.yRange[1])) return false;
    if (d.y !== undefined && Math.abs(p[1] - d.y) > 0.04) return false;
    const q = defectPlane(p, d.view);
    return d.points.some((x) => Math.hypot((d.view === 'side' ? q[0] - x[0] : Math.abs(q[0]) - Math.abs(x[0])), q[1] - x[1]) < 0.012);
  });
  const { layout, includeVertex } = defectMask(design, actual);
  const report = inspectSurface(actual.grid, baseline.grid, isDrawn, { includeVertex, ...(isSharp(design.body.blueprint) ? { creaseVertex: drawnCreases(actual) } : {}) });
  // Low-amplitude waviness of the lower sides: clustered into a few defects (peak amplitude in mm).
  const lumps: { hit: ReturnType<typeof blueprintRipples>[number]; cells: number }[] = [];
  for (const hit of (design.body.blueprint?.enabled ? blueprintRipples(design, actual) : []).sort((a, b) => b.amp - a.amp)) {
    const near = lumps.find((l) => Math.hypot(l.hit.position[0] - hit.position[0], l.hit.position[1] - hit.position[1], l.hit.position[2] - hit.position[2]) < 0.2);
    if (near) near.cells++; else lumps.push({ hit, cells: 1 });
  }
  // Pinched stations: a section / sill / rocker target that disagrees with its neighbours leaves a narrow single-station
  // pinch in the fit that the band-pass can barely see on the skin. Judged on the fit offsets between the wheel arches.
  const fit = design.body.blueprint?.enabled ? design.body.blueprint.fit : undefined;
  if (fit) for (let st = 14; st <= 27; st++) for (let k = ROW.floorEdge; k <= ROW.belt; k++) {
    const i = (st * KH + k) * 3, o = fit.offsets, q = st * RING + k;
    if (actual.cage.sharpV[q] >= 0.5 || actual.cage.sharpV[q + 0] >= 0.5) continue;
    const spike = Math.hypot(...[0, 1, 2].map((c) => o[i + c] - (o[i - KH * 3 + c] + o[i + KH * 3 + c]) / 2)) * fit.strength;
    if (spike < PINCH_MIN) continue;
    const position: Vec3 = [0, 1, 2].map((c) => actual.cage.pos[(st * RING + ringIndex(k, 1)) * 3 + c] + o[i + c] * fit.strength) as Vec3;
    const u = st / 41, v = k / 13;
    report.defects.push({ kind: 'ripple', position, u, v, magnitude: spike * 1000, area: areaName(position, u, v), cells: 1, dir: 'station' });
    report.score = Math.max(0, report.score - 5);
  }
  for (const { hit, cells } of lumps) {
    const u = actual.grid.us[hit.i] ?? hit.i / (actual.grid.U - 1), v = actual.grid.vs[hit.j] ?? hit.j / actual.grid.V;
    report.defects.push({ kind: 'ripple', position: hit.position, u, v, magnitude: hit.amp * 1000, area: areaName(hit.position, u, v), cells, dir: hit.dir });
    report.score = Math.max(0, report.score - 5);
  }
  // Door cuts against the wheel arches. The arch liner / lip zone is excluded from the surface checks above (it doubles back
  // by design), so a door edge running into the lip, which tears the lip edge and exposes the door frame, is checked on the
  // cut loops themselves: they must stay clear of the lip's facing edge.
  // (only where the blueprint drives the door lines: the template doors are not clamped, and are not a Blueprint fit result)
  for (const cut of design.body.blueprint?.enabled ? layout.used : []) {
    if (cut.kind !== 'door' || cut.side !== 'L') continue;
    for (const arch of ['archF', 'archR'] as const) {
      const depth = archEncroachment(actual.grid, cut.loop, arch);
      if (depth <= 0) continue;
      const q = cut.loop.reduce((b, [u, v]) => (gridPoint(actual.grid, u, v)[1] * (arch === 'archR' ? 1 : -1) > gridPoint(actual.grid, b[0], b[1])[1] * (arch === 'archR' ? 1 : -1) ? [u, v] : b), cut.loop[0]);
      report.defects.push({ kind: 'intersection', position: gridPoint(actual.grid, q[0], q[1]), u: q[0], v: q[1], magnitude: depth * 1000, area: `${arch === 'archR' ? 'rear' : 'front'} wheel arch edge (door cut runs into the arch)`, cells: 1 });
      report.score = Math.max(0, report.score - 5);
    }
  }
  return report;
}

/** Ripple hits on the evaluated surface (same vertex mask as the other checks). */
export function blueprintRipples(design: CarDesign, sb?: ShapeBuild, minAmp?: number) {
  const actual = sb ?? buildShape(design, 2);
  const { includeVertex } = defectMask(design, actual);
  const f = (actual.grid.U - 1) / 41, V = actual.grid.V;
  // lower body side: floor edge up to the belt line (the roof, glass and bonnet are shaped by the drawn curves)
  const lower = (i: number, j: number) => { const row = Math.min(j, V - j) / f; const st = i / f; return includeVertex(i, j) && row >= 2.5 && row <= 8.5 && st >= 4 && st <= 36; };
  return rippleScan(actual.grid, { include: lower, minAmp });
}
