/**
 * Blueprint feature curves (see blueprint-feature-defs.ts): side windows (DLO), windscreen / rear window outlines,
 * door cuts and wheel-arch lips traced in the drawing drive the built openings directly.
 *
 *  - Openings and door cuts: the drawn outline is projected along the view direction onto the visible body surface
 *    and the hit (u, v) parameters become the hole / cut loop, so the built edge lands on the drawn line in that view.
 *  - Windscreen / rear window side lines set the cabin pins (cowl, header, roof end, deck start) through the cabin
 *    sliders, so the cage stations (and the glass corners) sit where they are drawn.
 *  - Arch lips are fitted by cage offsets (y and z) on the arch stations.
 *
 * None of this runs for a design whose blueprint is off: callers check blueprintActive first.
 */
import type { BlueprintCurve, BlueprintHandle, BodyBlueprint, CarDesign, PanelCut, Values } from '../core/design';
import { num, resolveParams } from '../core/params';
import { blueprintActive, curveDef, sampleCurve, type BlueprintCurveDef } from './blueprint';
import { buildCage, KH, NS, RING, ROW, ST, type Cage } from './cage';
import type { Region, UV } from './mesher';
import { bodyParamDefs } from './params';
import { subdivide } from './subdiv';
import { bandFalloff } from './blueprint-regularize';

type P2 = [number, number];
type GridLike = { U: number; V: number; pos: Float64Array; us: Float64Array; vs: Float64Array };
export type FeatureView = 'side' | 'front' | 'rear';

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const r5 = (x: number) => Math.round(x * 1e5) / 1e5;
const EASE_ITERATIONS = 6, EASE_GAIN = 0.9, STACK = 0.8, STACK2 = 0.03;

/* ------------------------------------------------------------------ sampling */

/** Dense closed polyline through loop handles (smooth Hermite, sharp at corner handles); first point repeated at the end. */
export function sampleLoop(pts: BlueprintHandle[], per = 14): P2[] {
  const n = pts.length;
  if (n < 3) return pts.map((p) => [p.h, p.v] as P2);
  const P = pts.map((p) => [p.h, p.v] as P2);
  const unit = (i: number): P2 => {
    const a = P[(i - 1 + n) % n], b = P[(i + 1) % n], d: P2 = [b[0] - a[0], b[1] - a[1]], l = Math.hypot(d[0], d[1]) || 1;
    return [d[0] / l, d[1] / l];
  };
  const out: P2[] = [];
  for (let i = 0; i < n; i++) {
    const a = P[i], b = P[(i + 1) % n], c: P2 = [b[0] - a[0], b[1] - a[1]], L = Math.hypot(c[0], c[1]);
    const m0: P2 = pts[i].t ? [3 * pts[i].t![0], 3 * pts[i].t![1]] : pts[i].corner ? c : [unit(i)[0] * L, unit(i)[1] * L];
    const m1: P2 = pts[(i + 1) % n].t ? [3 * pts[(i + 1) % n].t![0], 3 * pts[(i + 1) % n].t![1]] : pts[(i + 1) % n].corner ? c : [unit(i + 1)[0] * L, unit(i + 1)[1] * L];
    for (let j = 0; j < per; j++) {
      const t = j / per, t2 = t * t, t3 = t2 * t;
      const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
      out.push([h00 * a[0] + h10 * m0[0] + h01 * b[0] + h11 * m1[0], h00 * a[1] + h10 * m0[1] + h01 * b[1] + h11 * m1[1]]);
    }
  }
  out.push([...out[0]] as P2);
  return out;
}

/** Dense polyline of any blueprint curve in its view plane (loops closed). */
export function sampleAny(c: BlueprintCurve, per = 14): P2[] {
  return curveDef(c.id)?.kind === 'loop' ? sampleLoop(c.points, per) : sampleCurve(c.points, per);
}

/** Polyline resampled at a fixed spacing (metres). */
export function resample(poly: P2[], step: number): P2[] {
  if (poly.length < 2) return poly.slice();
  const out: P2[] = [poly[0]];
  let carry = 0;
  for (let i = 0; i + 1 < poly.length; i++) {
    const a = poly[i], b = poly[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let d = step - carry;
    while (d <= L) { const t = d / L; out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); d += step; }
    carry = L - (d - step);
  }
  const last = poly[poly.length - 1], pl = out[out.length - 1];
  if (Math.hypot(last[0] - pl[0], last[1] - pl[1]) > step * 0.2) out.push(last);
  return out;
}

/* ------------------------------------------------------------------ view projection onto the surface grid */

/** Plane coordinates of a world point in a view (rear stores world x, like the section curves). */
export const planeOf = (view: FeatureView | 'top', x: number, y: number, z: number): P2 =>
  view === 'side' ? [y, z] : view === 'top' ? [x, y] : [x, z];
/** Visibility depth: larger is nearer the viewer. Side views look at the left (+x) flank. */
const depthOf = (view: FeatureView, x: number, y: number) => (view === 'side' ? x : view === 'front' ? -y : y);

/**
 * Finds the visible surface (u, v) under plane points of a view. Triangles of the grid quads in [i0, i1] x [j0, j1]
 * are projected to the view plane and bucketed; a query returns the hit nearest the viewer, or the nearest triangle
 * (clamped) when the point lies just outside the projected patch.
 */
export class ViewProjector {
  private tri: number[] = []; // vertex indices (3 per triangle)
  private buckets = new Map<number, number[]>();
  private cell = 0.04;
  constructor(readonly g: GridLike, readonly view: FeatureView, i0: number, i1: number, j0: number, j1: number) {
    const { U, V } = g;
    i0 = clamp(i0, 0, U - 2); i1 = clamp(i1, i0 + 1, U - 1);
    const vid = (i: number, j: number) => i * V + (((j % V) + V) % V);
    for (let i = i0; i < i1; i++) for (let j = j0; j < j1; j++) {
      const a = vid(i, j), b = vid(i + 1, j), c = vid(i + 1, j + 1), d = vid(i, j + 1);
      for (const t of [[a, b, c], [a, c, d]]) {
        const p = t.map((k) => this.pt(k));
        const area = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]);
        if (Math.abs(area) < 1e-12) continue;
        const id = this.tri.length / 3;
        this.tri.push(...t);
        this.quad.push(i, j);
        const h0 = Math.min(p[0][0], p[1][0], p[2][0]), h1 = Math.max(p[0][0], p[1][0], p[2][0]);
        const v0 = Math.min(p[0][1], p[1][1], p[2][1]), v1 = Math.max(p[0][1], p[1][1], p[2][1]);
        for (let a1 = Math.floor(h0 / this.cell); a1 <= Math.floor(h1 / this.cell); a1++) for (let b1 = Math.floor(v0 / this.cell); b1 <= Math.floor(v1 / this.cell); b1++) {
          const key = a1 * 100003 + b1;
          const l = this.buckets.get(key);
          if (l) l.push(id); else this.buckets.set(key, [id]);
        }
      }
    }
  }
  private quad: number[] = []; // (i, j) of each triangle's quad
  private pt(k: number): P2 {
    const p = this.g.pos;
    return planeOf(this.view, p[k * 3], p[k * 3 + 1], p[k * 3 + 2]);
  }
  /** (u, v) of the visible surface under plane point (h, v); null when nothing is near. */
  /** Set by query: false when the last hit was the nearest-triangle fallback (point off the projected patch). */
  exact = true;
  query(h: number, v: number): UV | null {
    this.exact = true;
    const key = (a: number, b: number) => a * 100003 + b;
    const ca = Math.floor(h / this.cell), cb = Math.floor(v / this.cell);
    let best = -Infinity, hit: UV | null = null;
    const ids = this.buckets.get(key(ca, cb)) ?? [];
    for (const id of ids) {
      const r = this.bary(id, h, v);
      if (!r || r[0] < -1e-9 || r[1] < -1e-9 || r[2] < -1e-9) continue;
      const d = this.depth(id, r);
      if (d > best) { best = d; hit = this.uvAt(id, r); }
    }
    if (hit) return hit;
    this.exact = false;
    // nearest triangle within a few cells (point slightly off the projected patch)
    let bd = Infinity;
    for (let ring = 0; ring <= 3 && !hit; ring++) {
      for (let a = ca - ring; a <= ca + ring; a++) for (let b = cb - ring; b <= cb + ring; b++) {
        if (Math.max(Math.abs(a - ca), Math.abs(b - cb)) !== ring) continue;
        for (const id of this.buckets.get(key(a, b)) ?? []) {
          const r = this.bary(id, h, v);
          if (!r) continue;
          const c = [Math.max(0, r[0]), Math.max(0, r[1]), Math.max(0, r[2])];
          const s = c[0] + c[1] + c[2] || 1;
          const w: [number, number, number] = [c[0] / s, c[1] / s, c[2] / s];
          const p = this.planeAt(id, w), dd = Math.hypot(p[0] - h, p[1] - v) - this.depth(id, w) * 1e-3;
          if (dd < bd) { bd = dd; hit = this.uvAt(id, w); }
        }
      }
    }
    return hit;
  }
  private bary(id: number, h: number, v: number): [number, number, number] | null {
    const [a, b, c] = [0, 1, 2].map((q) => this.pt(this.tri[id * 3 + q]));
    const det = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
    if (Math.abs(det) < 1e-14) return null;
    const l0 = ((b[1] - c[1]) * (h - c[0]) + (c[0] - b[0]) * (v - c[1])) / det;
    const l1 = ((c[1] - a[1]) * (h - c[0]) + (a[0] - c[0]) * (v - c[1])) / det;
    return [l0, l1, 1 - l0 - l1];
  }
  private planeAt(id: number, w: [number, number, number]): P2 {
    const p = [0, 1, 2].map((q) => this.pt(this.tri[id * 3 + q]));
    return [p[0][0] * w[0] + p[1][0] * w[1] + p[2][0] * w[2], p[0][1] * w[0] + p[1][1] * w[1] + p[2][1] * w[2]];
  }
  private depth(id: number, w: [number, number, number]): number {
    const p = this.g.pos;
    let d = 0;
    for (let q = 0; q < 3; q++) { const k = this.tri[id * 3 + q]; d += w[q] * depthOf(this.view, p[k * 3], p[k * 3 + 1]); }
    return d;
  }
  private uvAt(id: number, w: [number, number, number]): UV {
    // the quad's own (i, j) so a wrap around the periodic v seam interpolates to 1, not back to 0
    const j = this.quad[id * 2 + 1], { V, us, vs } = this.g;
    const vv = (jj: number) => (jj >= V ? 1 + vs[jj - V] : jj < 0 ? vs[jj + V] - 1 : vs[jj]);
    const corner = (k: number): UV => {
      const ki = Math.floor(k / V), kj = k % V;
      let jj = kj;
      if (jj < j - 1) jj += V; // wrapped
      return [us[ki], vv(jj)];
    };
    let u = 0, v = 0;
    for (let q = 0; q < 3; q++) { const c = corner(this.tri[id * 3 + q]); u += w[q] * c[0]; v += w[q] * c[1]; }
    return [u, v];
  }
}

/** Signed area of a uv loop (positive = counter-clockwise, the orientation the mesher expects). */
function area(loop: UV[]): number {
  let a = 0;
  for (let i = 0; i < loop.length; i++) { const p = loop[i], q = loop[(i + 1) % loop.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a / 2;
}
const ccw = (loop: UV[]): UV[] => (area(loop) < 0 ? loop.slice().reverse() : loop);
const mirrorLoop = (loop: UV[]): UV[] => loop.map(([u, v]) => [u, 1 - v] as UV).reverse();

function dedupe(loop: UV[]): UV[] {
  const out: UV[] = [];
  for (const p of loop) if (!out.length || Math.hypot(p[0] - out[out.length - 1][0], p[1] - out[out.length - 1][1]) > 1e-6) out.push(p);
  while (out.length > 2 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 1e-6) out.pop();
  return out;
}

/* ------------------------------------------------------------------ openings and door cuts from the curves */

const SIDE_GLASS: Record<string, string> = { dloF: 'glass_side_F', dloR: 'glass_side_R', dloQ: 'glass_quarter_' };
const curveOf = (bp: BodyBlueprint | undefined, id: string) => {
  const c = bp?.curves.find((x) => x.id === id && x.visible !== false);
  return c && c.points.length >= (curveDef(id)?.kind === 'loop' ? 3 : 2) ? c : undefined;
};
/** True when the blueprint is on and carries at least one opening / door curve (the slider layout is then overridden). */
export function hasFeatureCurves(bp: BodyBlueprint | undefined): boolean {
  return blueprintActive(bp) && ['dloF', 'dloR', 'dloQ', 'wsFront', 'rwRear', 'doorF', 'doorR'].some((id) => curveOf(bp, id));
}

function projectLoop(proj: ViewProjector, c: BlueprintCurve, mirrorX = false): UV[] | null {
  const pts = resample(sampleLoop(c.points, 10), 0.015);
  const out: UV[] = [], off: boolean[] = [];
  for (const [h, v] of pts) {
    const uv = proj.query(mirrorX ? -h : h, v);
    if (uv) { out.push(uv); off.push(!proj.exact); }
  }
  // points off the visible patch snap to the nearest triangle: smooth those runs so the edge does not zigzag
  for (let pass = 0; pass < 6; pass++) {
    const prev = out.map((p) => [...p] as UV);
    for (let i = 0; i < out.length; i++) if (off[i]) {
      const a = prev[(i - 1 + out.length) % out.length], b = prev[(i + 1) % out.length];
      out[i] = [(a[0] + 2 * prev[i][0] + b[0]) / 4, (a[1] + 2 * prev[i][1] + b[1]) / 4];
    }
  }
  const loop = dedupe(out);
  return loop.length >= 3 && Math.abs(area(loop)) > 1e-7 ? ccw(loop) : null;
}

function inside(loop: UV[], p: UV): boolean {
  let ins = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const a = loop[i], b = loop[j];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1] || 1e-12) + a[0]) ins = !ins;
  }
  return ins;
}
const centroid = (l: UV[]): UV => [l.reduce((s, p) => s + p[0], 0) / l.length, l.reduce((s, p) => s + p[1], 0) / l.length];

const fOf = (g: GridLike) => Math.round((g.U - 1) / (NS - 1));

/** Left-side (u, v) loop of a door curve ('doorF' / 'doorR') projected onto the grid, or null without that curve. */
export function doorLoopFromCurve(g: GridLike, bp: BodyBlueprint | undefined, id: 'doorF' | 'doorR'): UV[] | null {
  if (!blueprintActive(bp)) return null;
  const c = curveOf(bp, id);
  if (!c) return null;
  const f = fOf(g);
  const loop = projectLoop(new ViewProjector(g, 'side', ST.fSupF * f, ST.rSupR * f, 0, (KH - 1) * f), c);
  return loop && keepClearOfArch(g, loop, id === 'doorF' ? 'archF' : 'archR');
}

/** The facing edge of a wheel arch's lip (left side) as y at height z: the REAR arch's front edge, the FRONT arch's rear edge. */
function archFacingEdge(g: GridLike, arch: 'archF' | 'archR') {
  const lip = archLip3D(g, arch); // left side, front to back
  const front = arch === 'archR';
  if (lip.length < 3) return null;
  const apex = lip.reduce((b, p, i) => (p[2] > lip[b][2] ? i : b), 0);
  const edge = front ? lip.slice(0, apex + 1) : lip.slice(apex).reverse(); // facing half, low to high z
  const yAt = (z: number): number | null => {
    if (z < edge[0][2]) return edge[0][1]; // below the lip start the edge is the well's vertical front
    if (z > edge[edge.length - 1][2]) return null;
    for (let i = 1; i < edge.length; i++) if (z <= edge[i][2] + 1e-9) {
      const a = edge[i - 1], b = edge[i], t = b[2] - a[2] < 1e-9 ? 0 : clamp((z - a[2]) / (b[2] - a[2]), 0, 1);
      return a[1] + (b[1] - a[1]) * t;
    }
    return edge[edge.length - 1][1];
  };
  return { front, yAt, z0: edge[0][2] };
}

/** Distance by which the loop's points come closer than `margin` (y, metres) to the arch's facing lip edge: 0 when clear. */
export function archEncroachment(g: GridLike, loop: UV[], arch: 'archF' | 'archR', margin = 0.06): number {
  const e = archFacingEdge(g, arch);
  if (!e) return 0;
  let worst = 0;
  for (const [u, v] of loop) {
    const p = gridPoint(g, u, v), yE = p[0] > 0 ? e.yAt(p[2]) : null;
    if (yE !== null) worst = Math.max(worst, e.front ? p[1] - (yE - margin) : yE + margin - p[1]);
  }
  return worst;
}

/**
 * A door edge drawn along the wheel arch would run into the arch lip: the arch opening and the door cut overlap, and the door's
 * inner frame / shut line then show through the torn lip edge (light and dark shards at the arch's edge). Pulls the loop
 * points back from the lip's facing edge (along their row), so the door and the arch stay separate panels.
 */
function keepClearOfArch(g: GridLike, loop: UV[], arch: 'archF' | 'archR', margin = 0.14): UV[] {
  const e = archFacingEdge(g, arch);
  if (!e) return loop;
  const { front, yAt, z0 } = e;
  return loop.map(([u, v]) => {
    const p = gridPoint(g, u, v), yE = p[0] > 0 ? yAt(p[2]) : null; // the lip is the +x side's
    if (yE === null) return [u, v] as UV;
    const lim = front ? yE - margin : yE + margin;
    // the arch stations' lower rows double back (liner, well floor): never let a door edge reach into them
    const f = fOf(g), uSt = (st: number) => g.us[Math.round(st * f)];
    const low = p[2] < z0 + 0.03; // only the low rows (liner / well floor)
    if (front ? p[1] <= lim && (!low || u <= uSt(ST.rArch0 - 1)) : p[1] >= lim && (!low || u >= uSt(ST.fArch1 + 1))) return [u, v] as UV;
    // walk u along the row until y is back inside the limit (the lower rows are not monotonic in y, so no bisection)
    // (the rows slope, so the height and with it the limit change as u moves: re-evaluate at every step)
    const over = (m: number): boolean => {
      const q = gridPoint(g, m, v), ye = yAt(q[2]);
      return ye === null ? false : front ? q[1] > ye - margin : q[1] < ye + margin;
    };
    let m = u;
    for (let it = 0; it < 200 && over(m); it++) m += front ? -0.002 : 0.002;
    const lo = m, hi = m;
    return [front ? (low ? Math.min(lo, uSt(ST.rArch0 - 1)) : lo) : (low ? Math.max(hi, uSt(ST.fArch1 + 1)) : hi), v] as UV;
  });
}

/**
 * Door cuts from the door curves (left side projected, mirrored to the right). The door curves are the one source of
 * the door lines: they drive the template layout and any stored (panel-line) cut set alike. With `fender` (the
 * template layout) the front fender's rear edge follows the new front door edge so the panels keep meeting.
 */
export function blueprintDoorCuts(g: GridLike, bp: BodyBlueprint | undefined, cuts: PanelCut[], fender = true): void {
  if (!blueprintActive(bp)) return;
  for (const [id, cutId] of [['doorF', 'door_F'], ['doorR', 'door_R']] as const) {
    const left = doorLoopFromCurve(g, bp, id);
    const L = cuts.find((x) => x.id === `${cutId}L`), R = cuts.find((x) => x.id === `${cutId}R`);
    if (!left || !L) continue;
    L.loop = left;
    if (R) R.loop = mirrorLoop(left);
    if (!fender) continue;
    if (id === 'doorF') {
      const fl = cuts.find((x) => x.id === 'fender_FL'), fr = cuts.find((x) => x.id === 'fender_FR');
      if (fl) {
        // fender points behind the front arch: pull them to the door's front edge at the same v
        const uFrontAt = (v: number): number | null => {
          let best: number | null = null;
          for (let i = 0; i < left.length; i++) {
            const a = left[i], b = left[(i + 1) % left.length];
            if ((a[1] - v) * (b[1] - v) > 0 || a[1] === b[1]) continue;
            const u = a[0] + ((b[0] - a[0]) * (v - a[1])) / (b[1] - a[1]);
            if (best === null || u < best) best = u;
          }
          return best;
        };
        // fender loop (panels.ts): [arch front, lip], [arch rear, lip], [arch rear, door bottom], door edge (17), ...
        // below the door's rounded bottom corner keep the edge vertical (the corner's lowest point lies far back)
        const v0 = Math.min(...left.map((p) => p[1])), v1 = Math.max(...left.map((p) => p[1])), vLo = v0 + 0.12 * (v1 - v0), vHi = v1 - 1e-4;
        fl.loop = fl.loop.map(([u, v], i) => {
          if (i < 2 || i > 19) return [u, v] as UV;
          const n = uFrontAt(clamp(v, vLo, vHi));
          return [n === null ? u : n, v] as UV;
        });
        if (fr) fr.loop = mirrorLoop(fl.loop);
      }
    }
  }
}

/**
 * Replaces the slider glass openings with the projected curve outlines: side windows (left projected, mirrored),
 * windscreen from the front view, rear window from the rear view. `holes` is the panel layout's opening list.
 */
export function blueprintGlass(g: GridLike, bp: BodyBlueprint | undefined, holes: { name: string; region: Region; doorOf?: string }[], cuts: PanelCut[]): void {
  if (!blueprintActive(bp)) return;
  const f = fOf(g), half = (KH - 1) * f, V = g.V;
  const replace = (pred: (n: string) => boolean) => { for (let i = holes.length - 1; i >= 0; i--) if (pred(holes[i].name)) holes.splice(i, 1); };
  const sideCurves = Object.keys(SIDE_GLASS).filter((id) => curveOf(bp, id));
  if (sideCurves.length) {
    replace((n) => n.startsWith('glass_side_') || n.startsWith('glass_quarter_'));
    const proj = new ViewProjector(g, 'side', (ST.cowl - 4) * f, ST.tailTop * f, ROW.char * f, half);
    for (const id of sideCurves) {
      const raw = projectLoop(proj, curveOf(bp, id)!);
      if (!raw) continue;
      // side glass ends at the roof rail: a window line drawn close to the roof line would otherwise reach the crown and cut the
      // roof away (and zigzag where its points land off the visible patch)
      const vRail = g.vs[Math.min(V - 1, Math.round((ROW.rail + 0.4) * f))];
      const left = raw.map(([u, v]) => [u, Math.min(v, vRail)] as UV);
      for (const side of ['L', 'R'] as const) {
        const loop = side === 'L' ? left : mirrorLoop(left);
        const c = centroid(loop);
        const door = cuts.find((x) => x.kind === 'door' && x.side === side && inside(x.loop, c));
        holes.push({ name: `${SIDE_GLASS[id]}${side}`, region: { loops: [loop] }, ...(door ? { doorOf: door.id } : {}) });
      }
    }
  }
  const ws = curveOf(bp, 'wsFront');
  if (ws) {
        // from the windscreen base station on: a base drawn a little low must not land on the bonnet
    const proj = new ViewProjector(g, 'front', ST.cowl * f - 1, ST.roofEnd * f, ROW.belt * f, V - ROW.belt * f);
    const loop = projectLoop(proj, ws);
    if (loop) { replace((n) => n === 'glass_windscreen'); holes.push({ name: 'glass_windscreen', region: { loops: [loop] } }); }
  }
  const rw = curveOf(bp, 'rwRear');
  if (rw) {
    // Hatch glass can extend beyond the deck-start pin. Clip only at the tail,
    // not at deckStart + one grid cell (which depends on subdivision quality).
    // Rear handles store world x; only the editor/overlay negates it (R = -X).
    const proj = new ViewProjector(g, 'rear', ST.header * f, ST.tailTop * f, ROW.belt * f, V - ROW.belt * f);
    const loop = projectLoop(proj, rw);
    if (loop) { replace((n) => n === 'glass_rear'); holes.push({ name: 'glass_rear', region: { loops: [loop] } }); }
  }
}

/* ------------------------------------------------------------------ cabin pins from the side lines */

const ends = (c: BlueprintCurve) => {
  const s = sampleCurve(c.points);
  let lo = s[0], hi = s[0];
  for (const p of s) { if (p[1] < lo[1]) lo = p; if (p[1] > hi[1]) hi = p; }
  return { lo, hi };
};

/**
 * Cabin sliders that put the cage pins on the drawn windscreen / rear-window side lines: windscreen base (cowl) and
 * header, roof end and deck start (y of the lowest / highest point of each line). Returns only the changed values.
 */
export function cabinValuesFromCurves(design: CarDesign): Values {
  const bp = design.body.blueprint;
  const out: Values = {};
  const ws = curveOf(bp, 'wsSide'), rw = curveOf(bp, 'rwSide');
  if (!ws && !rw) return out;
  const P = resolveParams(bodyParamDefs, design.body.values);
  const values: Values = { ...design.body.values };
  const lim = (id: string) => {
    const d = bodyParamDefs.find((x) => x.id === id) as { min?: number; max?: number } | undefined;
    return [d?.min ?? -Infinity, d?.max ?? Infinity];
  };
  const pinsOf = () => buildCage(values, design.wheels).info.pins;
  const solve = (id: string, pin: 'cowl' | 'header' | 'roofEnd' | 'deckStart' | 'tailTop', target: number, start?: number) => {
    const [lo, hi] = lim(id);
    // Pins have long clamped plateaus (deck minimum, tail corner, neighbouring pins).
    // A local Newton derivative is zero there even when the target is reachable elsewhere.
    // Bracket across the slider range, then bisect the crossing; retain the nearest reachable pin.
    let x = start ?? num({ ...P, ...values }, id);
    values[id] = x;
    let best = Math.abs(pinsOf()[pin] - target);
    let prevX = lo, prevF = 0;
    for (let i = 0; i <= 40 && best > 1e-7; i++) {
      const v = lo + (hi - lo) * i / 40;
      values[id] = v;
      const f = pinsOf()[pin] - target;
      if (Math.abs(f) < best) { best = Math.abs(f); x = v; }
      if (i && f * prevF <= 0 && f !== prevF) {
        let a = prevX, b = v, fa = prevF;
        for (let it = 0; it < 24; it++) {
          const mid = (a + b) / 2;
          values[id] = mid;
          const fm = pinsOf()[pin] - target;
          if (Math.abs(fm) < best) { best = Math.abs(fm); x = mid; }
          if (fa * fm <= 0) b = mid; else { a = mid; fa = fm; }
        }
        break;
      }
      prevX = v; prevF = f;
    }
    out[id] = Math.round(x * 1e4) / 1e4;
    values[id] = out[id];
  };
  // The windscreen base / deck start crease is drawn on the centreline profile: a corner handle of the profile top
  // near the side line's end wins (the side line's end sits at the pillar, often well behind / ahead of it).
  const top = curveOf(bp, 'top');
  const corner = (y: number) => {
    let best: number | null = null;
    for (const p of top?.points ?? []) if (p.corner && Math.abs(p.h - y) < 0.25 && (best === null || Math.abs(p.h - y) < Math.abs(best - y))) best = p.h;
    return best ?? y;
  };
  if (ws) {
    const { lo, hi } = ends(ws);
    solve('cabin.aPillar', 'cowl', corner(lo[0]));
    solve('cabin.windscreenAngle', 'header', hi[0]);
  }
  // A deck-lid tail has a horizontal deck beyond the glass; a hatch has only a
  // short landing at its foot. Both still need the tail corner freed before
  // solving the glass angle. Snapping a hatch's lower glass end to that corner
  // would consume the landing and hit the minimum pin gap again.
  const hatch = ['hatch', 'kammback', 'wagon'].includes(String(P['rear.tailType']));
  const tail = rw && (top?.points ?? []).filter((p) => p.corner && p.h > ends(rw).lo[0] + (hatch ? 0.02 : 0.3)).sort((a, b) => a.h - b.h)[0];
  if (tail) solve('details.cornerRear', 'tailTop', tail.h, buildCage(values, design.wheels).info.yR - tail.h);
  if (rw) {
    const { lo, hi } = ends(rw);
    const target = hatch ? lo[0] : corner(lo[0]);
    // Roof end and deck start constrain one another. Retry the roof after freeing
    // a deck-length plateau; solving only once leaves it stranded on the old cap.
    for (let pass = 0; pass < 2; pass++) {
      solve(P['cabin.roofAnchor'] === 'end' ? 'cabin.roofEnd' : 'cabin.roofLength', 'roofEnd', corner(hi[0]));
      solve('rear.windowAngle', 'deckStart', target);
      if (Math.abs(pinsOf().deckStart - target) > 0.005) {
        solve('rear.deckLength', 'deckStart', target);
        solve('rear.windowAngle', 'deckStart', target);
      }
    }
  }

  for (const k of Object.keys(out)) if (Math.abs((out[k] as number) - num(P, k)) < 1e-6) delete out[k];
  return out;
}

/* ------------------------------------------------------------------ plan outline */

export { planEnvelope } from './blueprint';

/* ------------------------------------------------------------------ arch lips */

const ARCHES = [{ id: 'archF', s0: ST.fArch0, s1: ST.fArch1 }, { id: 'archR', s0: ST.rArch0, s1: ST.rArch1 }] as const;

/**
 * Adds y / z cage offsets on the arch stations so the lip row lands on the drawn arch-lip curves. `offsets` is the
 * blueprint fit array (station * KH + row) * 3; it is changed in place. Returns the worst remaining miss (metres).
 */
export function fitArchLips(cage: Cage, bp: BodyBlueprint, offsets: number[], strength: number, apply: (pos: Float64Array, off: ArrayLike<number>, s: number) => void, stopAt = 0): number {
  const arches = ARCHES.map((a) => ({ ...a, c: curveOf(bp, a.id) })).filter((a) => a.c);
  if (!arches.length) return 0;
  const f = 4;
  const refineAt = () => {
    const pos = new Float64Array(cage.pos);
    apply(pos, offsets, strength);
    return { pos, g: subdivide({ U: NS, V: RING, pos, sharpU: cage.sharpU, sharpV: cage.sharpV }, 2) };
  };
  const V2 = RING * f;
  const at2 = (g: { pos: Float64Array }, s: number, k: number, c: number) => g.pos[((f * s) * V2 + f * k) * 3 + c];
  // targets: lip vertex i of 7 at arc fraction i/6 of the drawn curve (ordered front to back)
  const targets = arches.map((a) => {
    let poly = resample(sampleCurve(a.c!.points), 0.005);
    if (poly[0][0] > poly[poly.length - 1][0]) poly = poly.reverse();
    const cum = [0];
    for (let i = 1; i < poly.length; i++) cum.push(cum[i - 1] + Math.hypot(poly[i][0] - poly[i - 1][0], poly[i][1] - poly[i - 1][1]));
    const L = cum[cum.length - 1];
    const n = a.s1 - a.s0;
    return Array.from({ length: n + 1 }, (_, i) => {
      const d = (L * i) / n;
      let j = 1;
      while (j < cum.length - 1 && cum[j] < d) j++;
      const t = (d - cum[j - 1]) / Math.max(1e-9, cum[j] - cum[j - 1]);
      return [poly[j - 1][0] + (poly[j][0] - poly[j - 1][0]) * t, poly[j - 1][1] + (poly[j][1] - poly[j - 1][1]) * t] as P2;
    });
  });
  const lipRows = [ROW.floorEdge, ROW.sillBottom, ROW.lip];
  const add = (s: number, k: number, c: number, d: number) => { offsets[(s * KH + k) * 3 + c] = r5((offsets[(s * KH + k) * 3 + c] || 0) + d / Math.max(0.05, strength)); };
  let worst = 0;
  for (let pass = 0; pass < 8; pass++) {
    const { pos, g } = refineAt();
    worst = 0;
    // (live dragging passes a tolerance: the lips are within it already, no further passes)
    if (stopAt) {
      arches.forEach((a, ai) => { for (let i = 0; i <= a.s1 - a.s0; i++) worst = Math.max(worst, Math.hypot(targets[ai][i][0] - at2(g, a.s0 + i, ROW.lip, 1), targets[ai][i][1] - at2(g, a.s0 + i, ROW.lip, 2))); });
      if (worst < stopAt) break;
      worst = 0;
    }
    arches.forEach((a, ai) => {
      for (let i = 0; i <= a.s1 - a.s0; i++) {
        const s = a.s0 + i, t = targets[ai][i];
        const ey = t[0] - at2(g, s, ROW.lip, 1), ez = t[1] - at2(g, s, ROW.lip, 2);
        worst = Math.max(worst, Math.hypot(ey, ez));
        if (pass === 7) continue;
        // the lip and the liner top follow the drawn lip; the liner bottom (on the floor) only slides along y
        for (const k of lipRows) { add(s, k, 1, ey * 0.9); if (k !== ROW.floorEdge) add(s, k, 2, ez * 0.9); }
      }
      // Fitting the lip can lift the rocker through the character row. Use the UPDATED offsets, not the pre-correction
      // positions, to order the whole band. The cage rows are slanted in y (upper rows sit further back), so "above"
      // means above the row below at the SAME y, not at the same station: ordering per station lets a lifted rocker
      // cross the character row diagonally and fold the flank (rear quarter fold).
      const yAt = (s: number, k: number) => cage.pos[(s * RING + k) * 3 + 1] + offsets[(s * KH + k) * 3 + 1] * strength;
      const zAt = (s: number, k: number) => cage.pos[(s * RING + k) * 3 + 2] + offsets[(s * KH + k) * 3 + 2] * strength;
      const lo = Math.max(3, a.s0 - 3), hi = Math.min(NS - 4, a.s1 + 3);
      const below = (k: number, y: number): number => {
        let best = -Infinity;
        for (let t = lo; t < hi; t++) {
          const y0 = yAt(t, k - 1), y1 = yAt(t + 1, k - 1);
          if (y < Math.min(y0, y1) - 1e-9 || y > Math.max(y0, y1) + 1e-9) continue;
          const u = Math.abs(y1 - y0) < 1e-9 ? 0 : (y - y0) / (y1 - y0);
          best = Math.max(best, zAt(t, k - 1) + (zAt(t + 1, k - 1) - zAt(t, k - 1)) * u);
        }
        return best;
      };
      for (let k: number = ROW.rocker; k <= ROW.belt; k++) for (let st = lo; st <= hi; st++) {
        const lower = st >= a.s0 && st <= a.s1 && k === ROW.rocker ? zAt(st, ROW.lip) : -Infinity;
        const need = Math.max(lower, below(k, yAt(st, k))) + (k === ROW.rocker ? 0.02 : 0.012);
        if (need > zAt(st, k)) add(st, k, 2, need - zAt(st, k));
      }
      for (const [sup, end, dir] of [[a.s0 - 1, a.s0, -1], [a.s1 + 1, a.s1, 1]] as const) {
        const yEnd = pos[(end * RING + ROW.lip) * 3 + 1], ySup = pos[(sup * RING + ROW.lip) * 3 + 1];
        const need = dir < 0 ? Math.min(0, yEnd - 0.015 - ySup) : Math.max(0, yEnd + 0.015 - ySup);
        if (need) for (const k of [...lipRows, ROW.rocker]) add(sup, k, 1, need);
      }
    });
  }
  return worst;
}

/**
 * The rocker and character rows are dragged up and sheared by a high arch lip (they climb over the crown within centimetres of
 * it, and the cells between lip, rocker and character rows degenerate and fold). Used by the clean pass when such a defect
 * remains: the ROWS yield (not the lip), faired with a smooth falloff so the character line blends into the arch.
 * Fairs rows rocker..char (positions, then back to offsets) over an arch band; the lip rows are left exactly where they are. */
export function easeRowsOverArches(cage: Cage, offsets: number[], strength: number): void {
  for (const a of ARCHES) easeRowsOverArch(cage, offsets, strength, a.s0, a.s1);
}

function easeRowsOverArch(cage: Cage, offsets: number[], strength: number, s0: number, s1: number) {
  const lo = Math.max(3, s0 - 3), hi = Math.min(NS - 4, s1 + 3);
  const rows = [ROW.rocker, ROW.char];
  const P = (s: number, k: number, c: number) => cage.pos[(s * RING + k) * 3 + c] + offsets[(s * KH + k) * 3 + c] * strength;
  // Stack the rows over the lip: where the rows lean back (upper rows set behind the lip) the cells between rocker, character
  // and lip degenerate into slivers that fold; pulling the rows' y toward the lip's y keeps the net orthogonal.
  for (let s = lo; s <= hi; s++) {
    const w = STACK * bandFalloff((s - (s0 + s1) / 2) / ((s1 - s0) / 2 + 3.2));
    const yLip = P(s, ROW.lip, 1);
    rows.forEach((k, n) => { const i = (s * KH + k) * 3 + 1; offsets[i] = r5(offsets[i] + w * (yLip + n * STACK2 - P(s, k, 1)) / Math.max(0.05, strength)); });
  }
  for (let it = 0; it < EASE_ITERATIONS; it++) {
    const want = new Map<number, number>();
    for (let s = lo; s <= hi; s++) for (const k of rows) for (const c of [1, 2]) {
      const w = EASE_GAIN * bandFalloff((s - (s0 + s1) / 2) / ((s1 - s0) / 2 + 3.2));
      if (w > 0) want.set((s * KH + k) * 3 + c, P(s, k, c) + w * ((P(s - 1, k, c) + P(s + 1, k, c)) / 2 - P(s, k, c)));
    }
    for (const [i, v] of want) { const s = Math.floor(i / 3 / KH), k = (i / 3) % KH | 0, c = i % 3; offsets[i] = r5((v - cage.pos[(s * RING + k) * 3 + c]) / Math.max(0.05, strength)); }
  }
}

/* ------------------------------------------------------------------ extraction from a built car */

function rdp(pts: P2[], tol: number): number[] {
  const keep = new Set<number>([0, pts.length - 1]);
  const rec = (a: number, b: number) => {
    let best = -1, bd = tol;
    const [ax, ay] = pts[a], [bx, by] = pts[b], dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy);
    for (let i = a + 1; i < b; i++) {
      const d = l < 1e-9 ? Math.hypot(pts[i][0] - ax, pts[i][1] - ay) : Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / l;
      if (d > bd) { bd = d; best = i; }
    }
    if (best >= 0) { keep.add(best); rec(a, best); rec(best, b); }
  };
  rec(0, pts.length - 1);
  return [...keep].sort((x, y) => x - y);
}

/** Few handles for a measured polyline (closed when `loop`), corners where the outline turns sharply. */
export function handlesFromPolyline(poly: P2[], loop: boolean, tol = 0.004, maxHandles = Infinity): BlueprintHandle[] {
  // loosen the tolerance until the curve fits in the handle budget
  for (let t = tol; ; t *= 1.4) {
    const hs = handlesAt(poly, loop, t);
    if (hs.length <= maxHandles || t > 0.05) return hs;
  }
}

function handlesAt(poly: P2[], loop: boolean, tol: number): BlueprintHandle[] {
  let pts = resample(poly, 0.005);
  if (loop && pts.length > 3 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 0.01) pts = pts.slice(0, -1);
  const n = pts.length;
  const turn = (i: number) => {
    const at = (k: number) => pts[loop ? ((k % n) + n) % n : clamp(k, 0, n - 1)];
    const a = at(i - 6), b = at(i), c = at(i + 6);
    const u = [b[0] - a[0], b[1] - a[1]], w = [c[0] - b[0], c[1] - b[1]];
    return (u[0] * w[0] + u[1] * w[1]) / ((Math.hypot(u[0], u[1]) * Math.hypot(w[0], w[1])) || 1);
  };
  let idx: number[];
  if (loop) {
    // split at the point farthest from the first so both halves are open chains
    let far = 0, fd = -1;
    for (let i = 0; i < n; i++) { const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]); if (d > fd) { fd = d; far = i; } }
    const a = rdp(pts.slice(0, far + 1), tol), b = rdp([...pts.slice(far), pts[0]], tol).map((i) => i + far);
    idx = [...new Set([...a, ...b.filter((i) => i < n)])].sort((x, y) => x - y);
  } else idx = rdp(pts, tol);
  // corner flags, and an extra handle next to each sharp turn so the Hermite does not overshoot
  return idx.map((i, j) => {
    const h: BlueprintHandle = { h: r5(pts[i][0]), v: r5(pts[i][1]) };
    if ((loop || (j > 0 && j < idx.length - 1)) && turn(i) < 0.55) h.corner = true;
    return h;
  });
}

/** Opening / cut / arch features of a built shape as plane polylines (also used by the fidelity report). */
export interface BuiltFeatures {
  /** Opening loops by hole name, 3D (left side for side windows). */
  holes: Record<string, [number, number, number][]>;
  /** Door cut loops by cut id, 3D. */
  cuts: Record<string, [number, number, number][]>;
  /** Arch lip polylines (left side) by curve id, 3D. */
  arches: Record<string, [number, number, number][]>;
}

/** Bilinear point of a grid at (u, v) (same interpolation the panel probe uses). */
export function gridPoint(g: GridLike, u: number, v: number): [number, number, number] {
  const { U, V, pos, us, vs } = g;
  v = v - Math.floor(v);
  let i = 0;
  while (i < U - 2 && us[i + 1] <= u) i++;
  let j = 0;
  while (j < V - 1 && vs[j + 1] <= v) j++;
  const j1 = (j + 1) % V, v1 = j1 === 0 ? 1 : vs[j1];
  const s = clamp((u - us[i]) / Math.max(1e-12, us[i + 1] - us[i]), 0, 1), t = clamp((v - vs[j]) / Math.max(1e-12, v1 - vs[j]), 0, 1);
  const out: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const P = (a: number, b: number) => pos[(a * V + b) * 3 + c];
    out[c] = (P(i, j) * (1 - s) + P(i + 1, j) * s) * (1 - t) + (P(i, j1) * (1 - s) + P(i + 1, j1) * s) * t;
  }
  return out;
}

/** uv loop to a dense 3D loop on the grid (closed: first point repeated). */
export function loop3D(g: GridLike, loop: UV[], step = 0.0025): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i], b = loop[(i + 1) % loop.length], sub = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = 0; k < sub; k++) { const t = k / sub; out.push(gridPoint(g, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)); }
  }
  if (out.length) out.push([...out[0]] as [number, number, number]);
  return out;
}

/** Lip row of the arch stations on a grid (left side), front to back. */
export function archLip3D(g: GridLike, id: 'archF' | 'archR'): [number, number, number][] {
  const a = ARCHES.find((x) => x.id === id)!, f = fOf(g), out: [number, number, number][] = [];
  for (let i = a.s0 * f; i <= a.s1 * f; i++) { const k = (i * g.V + ROW.lip * f) * 3; out.push([g.pos[k], g.pos[k + 1], g.pos[k + 2]]); }
  return out;
}

export const featureHoleName: Record<string, string> = { dloF: 'glass_side_FL', dloR: 'glass_side_RL', dloQ: 'glass_quarter_L', wsFront: 'glass_windscreen', wsSide: 'glass_windscreen', rwRear: 'glass_rear', rwSide: 'glass_rear' };

/** Built feature as a polyline in the curve's view plane; null when the car has no such feature. */
export function builtFeaturePolyline(def: BlueprintCurveDef, f: BuiltFeatures): P2[] | null {
  const view = def.view as FeatureView;
  const flat = (p: [number, number, number][]) => p.map(([x, y, z]) => planeOf(view, x, y, z));
  if (def.id === 'archF' || def.id === 'archR') return f.arches[def.id] ? flat(f.arches[def.id]) : null;
  if (def.id === 'doorF' || def.id === 'doorR') { const l = f.cuts[def.id === 'doorF' ? 'door_FL' : 'door_RL']; return l ? flat(l) : null; }
  let name = featureHoleName[def.id];
  if (def.id === 'dloF' && !f.holes[name]) name = 'glass_side_L';
  const l = f.holes[name];
  if (!l) return null;
  if (def.id === 'wsSide' || def.id === 'rwSide') return flat(l.filter((p) => p[0] >= -1e-6));
  return flat(l);
}

/**
 * Feature curves measured on a built car (its glass, door cuts and arch lips): "Start from current body" for the
 * opening curves. `features` comes from blueprint-fidelity's builtFeatures.
 */
export function featureCurvesFrom(f: BuiltFeatures): BlueprintCurve[] {
  const out: BlueprintCurve[] = [];
  for (const id of ['dloF', 'dloR', 'dloQ', 'wsSide', 'rwSide', 'archF', 'archR', 'doorF', 'doorR', 'wsFront', 'rwRear']) {
    const def = curveDef(id)!;
    let poly = builtFeaturePolyline(def, f);
    if (!poly || poly.length < 4) continue;
    if (id === 'wsSide' || id === 'rwSide') {
      // the outermost edge of the glass seen from the side: for each height the point nearest the pillar
      const lo = Math.min(...poly.map((p) => p[1])), hi = Math.max(...poly.map((p) => p[1]));
      const n = 12, edge: P2[] = [];
      for (let i = 0; i <= n; i++) {
        const z = lo + ((hi - lo) * i) / n, band = poly.filter((p) => Math.abs(p[1] - z) <= (hi - lo) / (2 * n));
        if (!band.length) continue;
        const pick = band.reduce((a, b) => (id === 'wsSide' ? (b[0] < a[0] ? b : a) : (b[0] > a[0] ? b : a)));
        if (!edge.length || Math.hypot(pick[0] - edge[edge.length - 1][0], pick[1] - edge[edge.length - 1][1]) > 0.01) edge.push([pick[0], pick[1]]);
      }
      poly = id === 'rwSide' ? edge.reverse() : edge;
    }
    out.push({ id, view: def.view, points: handlesFromPolyline(poly, def.kind === 'loop', def.kind === 'loop' ? 0.004 : 0.003, 14), visible: true });
  }
  return out;
}

