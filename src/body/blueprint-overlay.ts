/**
 * Orthographic line drawing of the BUILT car for blueprint checking: silhouette, glass openings, panel cut lines,
 * wheel-arch lips and wheels, as 2D segments in a reference view's plane (src/ui/reference VIEW_AXES: side (y, z),
 * front (x, z), rear (-x, z), top (x, y)). The Blueprint tab draws them over the editor and
 * scripts/blueprint-overlay.ts composites them over the reference images into PNGs.
 */
import type { CarDesign, ReferenceView } from '../core/design';
import { archLip3D, loop3D } from './blueprint-features';
import { builtFeatures } from './blueprint-fidelity';
import { fixtureDims, openingDef } from './blueprint-opening-defs';
import { Projector } from './panel-lines';

type P2 = [number, number];
export interface OverlaySeg { a: P2; b: P2; kind: 'silhouette' | 'glass' | 'cut' | 'arch' | 'wheel' | 'fixture'; /** Arch lips: the role (archF / archR) whose colour the line takes. */ role?: string }

const VIEW: Record<ReferenceView, { dir: [number, number, number]; plane: (p: [number, number, number]) => P2 }> = {
  // dir: from the car towards the viewer
  side: { dir: [1, 0, 0], plane: ([, y, z]) => [y, z] },
  front: { dir: [0, -1, 0], plane: ([x, , z]) => [x, z] },
  rear: { dir: [0, 1, 0], plane: ([x, , z]) => [-x, z] },
  top: { dir: [0, 0, 1], plane: ([x, y]) => [x, y] }
};

/** Depth of a world point towards the viewer (larger = nearer). */
const depthOf = (dir: [number, number, number], p: [number, number, number]) => p[0] * dir[0] + p[1] * dir[1] + p[2] * dir[2];

/** Z-buffer of the grid triangles in a view plane, `cell` metres per texel. */
function depthBuffer(g: { U: number; V: number; pos: Float64Array }, view: ReferenceView, cell: number) {
  const { U, V, pos } = g, { dir, plane } = VIEW[view];
  let h0 = Infinity, h1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  const pts: P2[] = [], dep: number[] = [];
  for (let k = 0; k < U * V; k++) {
    const p: [number, number, number] = [pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]], q = plane(p);
    pts.push(q); dep.push(depthOf(dir, p));
    h0 = Math.min(h0, q[0]); h1 = Math.max(h1, q[0]); v0 = Math.min(v0, q[1]); v1 = Math.max(v1, q[1]);
  }
  const W = Math.ceil((h1 - h0) / cell) + 3, H = Math.ceil((v1 - v0) / cell) + 3, z = new Float32Array(W * H).fill(-Infinity);
  const tri = (a: number, b: number, c: number) => {
    const A = pts[a], B = pts[b], C = pts[c];
    const x0 = Math.max(0, Math.floor((Math.min(A[0], B[0], C[0]) - h0) / cell)), x1 = Math.min(W - 1, Math.ceil((Math.max(A[0], B[0], C[0]) - h0) / cell));
    const y0 = Math.max(0, Math.floor((Math.min(A[1], B[1], C[1]) - v0) / cell)), y1 = Math.min(H - 1, Math.ceil((Math.max(A[1], B[1], C[1]) - v0) / cell));
    const det = (B[1] - C[1]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[1] - C[1]);
    if (Math.abs(det) < 1e-14) return;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const h = h0 + x * cell, v = v0 + y * cell;
      const l0 = ((B[1] - C[1]) * (h - C[0]) + (C[0] - B[0]) * (v - C[1])) / det, l1 = ((C[1] - A[1]) * (h - C[0]) + (A[0] - C[0]) * (v - C[1])) / det, l2 = 1 - l0 - l1;
      if (l0 < -1e-9 || l1 < -1e-9 || l2 < -1e-9) continue;
      const d = l0 * dep[a] + l1 * dep[b] + l2 * dep[c];
      if (d > z[y * W + x]) z[y * W + x] = d;
    }
  };
  for (let i = 0; i < U - 1; i++) for (let j = 0; j < V; j++) {
    const a = i * V + j, b = (i + 1) * V + j, c = (i + 1) * V + ((j + 1) % V), d = i * V + ((j + 1) % V);
    tri(a, b, c); tri(a, c, d);
  }
  /** Nearest surface depth at a plane point (-Infinity outside the drawing). */
  return (q: P2) => {
    const x = Math.round((q[0] - h0) / cell), y = Math.round((q[1] - v0) / cell);
    return x >= 0 && y >= 0 && x < W && y < H ? z[y * W + x] : -Infinity;
  };
}

/** Line drawing of the built car in one view, hidden lines removed with a depth buffer of the surface. */
export function overlaySegments(design: CarDesign, view: ReferenceView): OverlaySeg[] {
  const { sb, panes, cuts } = builtFeatures(design);
  const g = sb.grid, { U, V, pos, nrm } = g, { dir, plane } = VIEW[view];
  const P = (i: number, j: number): [number, number, number] => { const k = (i * V + (((j % V) + V) % V)) * 3; return [pos[k], pos[k + 1], pos[k + 2]]; };
  const zbuf = depthBuffer(g, view, 0.006);
  const out: OverlaySeg[] = [];
  // 3D segment -> visible 2D pieces (about 1 cm long)
  const add3 = (a: [number, number, number], b: [number, number, number], kind: OverlaySeg['kind'], role?: string) => {
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 0.01));
    for (let k = 0; k < n; k++) {
      const t0 = k / n, t1 = (k + 1) / n, tm = (t0 + t1) / 2;
      const at = (t: number): [number, number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      const m = at(tm);
      if (depthOf(dir, m) < zbuf(plane(m)) - 0.02) continue;
      out.push({ a: plane(at(t0)), b: plane(at(t1)), kind, ...(role ? { role } : {}) });
    }
  };
  // silhouette and folds: edges between quads facing the viewer and quads facing away
  const facing = new Int8Array((U - 1) * V);
  for (let i = 0; i < U - 1; i++) for (let j = 0; j < V; j++) {
    const a = P(i, j), b = P(i + 1, j), c = P(i, j + 1), d = P(i + 1, j + 1);
    const e1 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]], e2 = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const dot = n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2];
    facing[i * V + j] = dot > 1e-12 ? 1 : dot < -1e-12 ? -1 : 0;
  }
  // grid winding: make "1" mean facing the viewer (compare with the outward vertex normals)
  let agree = 0;
  for (let i = 0; i < U - 1; i++) for (let j = 0; j < V; j++) { const k = (i * V + j) * 3; agree += facing[i * V + j] * Math.sign(nrm[k] * dir[0] + nrm[k + 1] * dir[1] + nrm[k + 2] * dir[2]); }
  const sgn = agree >= 0 ? 1 : -1;
  const f = (i: number, j: number) => facing[i * V + ((j + V) % V)] * sgn;
  for (let i = 0; i < U - 1; i++) for (let j = 0; j < V; j++) {
    if (f(i, j) > 0 !== f(i, j + 1) > 0) add3(P(i, j + 1), P(i + 1, j + 1), 'silhouette');
    if (i + 1 < U - 1 && f(i, j) > 0 !== f(i + 1, j) > 0) add3(P(i + 1, j), P(i + 1, j + 1), 'silhouette');
  }
  // openings and panel cuts on the surface
  const addLoop = (loop: [number, number][], kind: OverlaySeg['kind']) => {
    const pts = loop3D(g, loop, 0.004);
    for (let i = 0; i + 1 < pts.length; i++) add3(pts[i], pts[i + 1], kind);
  };
  for (const pane of panes) { const r = pane.region as { loops?: [number, number][][] }; if (r.loops?.[0]) addLoop(r.loops[0], 'glass'); }
  for (const c of cuts) addLoop(c.loop as [number, number][], 'cut');
  // arch lips (both sides)
  if (!sb.cage.info.openWheels) for (const id of ['archF', 'archR'] as const) {
    const lip = archLip3D(g, id);
    for (const s of [1, -1]) for (let i = 0; i + 1 < lip.length; i++) {
      const a = lip[i], b = lip[i + 1];
      add3([a[0] * s, a[1], a[2]], [b[0] * s, b[1], b[2]], 'arch', id);
    }
  }
  // fixtures linked to an opening outline: their footprint (width x height around the anchor), so the drawn outline and the
  // built fixture can be compared. Ellipse for round styles, rectangle otherwise.
  if (design.fixtures.some((f) => f.link)) {
    const proj = new Projector(sb.grid);
    for (const f of design.fixtures) {
      const def = f.link ? openingDef(f.link) : undefined;
      if (!def || (def.end === 'side' ? 'side' : def.end) !== view) continue;
      const c = proj.pointAt(f.anchor.u, f.anchor.v), [w, h] = fixtureDims(f);
      const v = f.values, round = v.style === 'round' || v.shape === 'oval';
      for (const sx of f.mirror && view !== 'side' ? [1, -1] : [1]) {
        const P = (a: number, b: number): [number, number, number] => (view === 'side' ? [c[0], c[1] + a * w / 2, c[2] + b * h / 2] : [sx * c[0] + a * w / 2, c[1], c[2] + b * h / 2]);
        const ring: [number, number][] = round ? Array.from({ length: 32 }, (_, i) => [Math.cos((i / 32) * 2 * Math.PI), Math.sin((i / 32) * 2 * Math.PI)]) : [[-1, -1], [1, -1], [1, 1], [-1, 1]];
        for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length]; out.push({ a: plane(P(a[0], a[1])), b: plane(P(b[0], b[1])), kind: 'fixture' }); }
      }
    }
  }
  // wheels
  for (const w of sb.cage.info.wheels) {
    if (view === 'side') {
      if (w.x < 0) continue;
      const n = 48;
      for (let k = 0; k < n; k++) {
        const t0 = (2 * Math.PI * k) / n, t1 = (2 * Math.PI * (k + 1)) / n;
        out.push({ a: [w.y + w.radius * Math.cos(t0), w.z + w.radius * Math.sin(t0)], b: [w.y + w.radius * Math.cos(t1), w.z + w.radius * Math.sin(t1)], kind: 'wheel' });
      }
    } else {
      const x0 = w.x - w.width / 2, x1 = w.x + w.width / 2;
      const box: [number, number, number][] = view === 'top'
        ? [[x0, w.y - w.radius, 0], [x1, w.y - w.radius, 0], [x1, w.y + w.radius, 0], [x0, w.y + w.radius, 0]]
        : [[x0, 0, w.z - w.radius], [x1, 0, w.z - w.radius], [x1, 0, w.z + w.radius], [x0, 0, w.z + w.radius]];
      for (let k = 0; k < 4; k++) out.push({ a: plane(box[k]), b: plane(box[(k + 1) % 4]), kind: 'wheel' });
    }
  }
  return out;
}

