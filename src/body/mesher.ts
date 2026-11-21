import { adaptiveCells } from './adaptive';
/**
 * Splits the final surface grid into meshes along regions in (u,v) space.
 *
 * Regions are closed loops in (u,v) (segments lying on the domain border u=0, u=1, v=0, v=1 are seams, not cuts)
 * or analytic functions. Each region becomes a signed field sampled at the grid vertices (metres for loops, using
 * the local surface metric, negative inside). Grid cells are clipped against the fields' level sets (marching-
 * squares style linear interpolation along cell edges), so cut lines follow the loops smoothly and neighbouring
 * cells share cut points exactly (watertight).
 *
 * Operations, in order:
 *   hole     - opening (glass): removed from the skin, a dark seal flange lines the edge.
 *   panel    - separate part: inside the loop shrunk by gap/2 goes to the panel, a band of width `gap` is sunk by the
 *              flange depth (dark gap floor), panel and shell edges get return flanges down to that floor.
 *   recess   - sunk area (grille, intakes) with walls, keeps the owner part.
 *   material - changes the material (black trim, liners, two-tone roof).
 * Glass panes are a separate pass: the region slightly enlarged, offset inward under the seal flanges.
 */
import { computeNormals, type Vec3, type MaterialId, type MeshData } from '../core/mesh';
import type { SurfaceGrid } from './grid';

export type UV = [number, number];

export type Region = { loops: UV[][] } | { fn: (u: number, v: number) => number };

export type Op =
  | { type: 'hole'; region: Region; sealDepth: number; sealMaterial: MaterialId; name?: string }
  | { type: 'panel'; region: Region; part: string; gap: number; depth: number }
  | RecessOp
  /** cellwise: decided per grid cell (use only when the border lies on grid lines) — no clipping. */
  | { type: 'material'; region: Region; material: MaterialId; cellwise?: boolean };

/** Optional profile maps both floor and return walls, preserving identical seam positions. */
export interface RecessOp {
  type: 'recess'; region: Region; depth: number; material: MaterialId;
  name?: string;
  profile?: (p: Vec3, n: Vec3, u: number, v: number, t: number) => Vec3;
  wallSteps?: number;
}

export interface GlassPane {
  name: string;
  part: string;
  region: Region;
  overlap: number; // metres the pane extends under the opening edge
  inset: number; // metres below the skin
  material: MaterialId;
}

// ------------------------------------------------------------------------------------------------------------
// Fields

interface Seg {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  seam: boolean;
}

const isBorder = (a: UV, b: UV) => {
  const e = 1e-7;
  return (
    (a[0] <= e && b[0] <= e) || (a[0] >= 1 - e && b[0] >= 1 - e) || (a[1] <= e && b[1] <= e) || (a[1] >= 1 - e && b[1] >= 1 - e)
  );
};

export interface Metric {
  su: Float32Array; // metres per unit u at each vertex
  sv: Float32Array;
}

export function gridMetric(g: SurfaceGrid): Metric {
  const { U, V, pos, us, vs } = g;
  const su = new Float32Array(U * V);
  const sv = new Float32Array(U * V);
  for (let i = 0; i < U; i++) {
    const ia = Math.max(0, i - 1),
      ib = Math.min(U - 1, i + 1);
    const du = us[ib] - us[ia];
    for (let j = 0; j < V; j++) {
      const ja = (j + V - 1) % V,
        jb = (j + 1) % V;
      const a = (ia * V + j) * 3,
        b = (ib * V + j) * 3;
      su[i * V + j] = Math.max(0.05, Math.hypot(pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]) / Math.max(1e-6, du));
      const c = (i * V + ja) * 3,
        d = (i * V + jb) * 3;
      let dv = vs[jb] - vs[ja];
      if (dv < 0) dv += 1;
      sv[i * V + j] = Math.max(0.05, Math.hypot(pos[d] - pos[c], pos[d + 1] - pos[c + 1], pos[d + 2] - pos[c + 2]) / Math.max(1e-6, dv));
    }
  }
  return { su, sv };
}

const FAR = 1;

/** Samples a region as a signed field (metres, negative inside) at every grid vertex. */
export function regionField(g: SurfaceGrid, metric: Metric, region: Region): Float32Array {
  const { U, V, us, vs } = g;
  const out = new Float32Array(U * V).fill(FAR);
  if ('fn' in region) {
    for (let i = 0; i < U; i++) for (let j = 0; j < V; j++) out[i * V + j] = region.fn(us[i], vs[j]);
    return out;
  }
  for (const loop of region.loops) {
    if (loop.length < 3) continue;
    const segs: Seg[] = [];
    let u0 = Infinity,
      u1 = -Infinity,
      v0 = Infinity,
      v1 = -Infinity;
    for (let k = 0; k < loop.length; k++) {
      const a = loop[k],
        b = loop[(k + 1) % loop.length];
      segs.push({ ax: a[0], ay: a[1], bx: b[0], by: b[1], seam: isBorder(a, b) });
      u0 = Math.min(u0, a[0]);
      u1 = Math.max(u1, a[0]);
      v0 = Math.min(v0, a[1]);
      v1 = Math.max(v1, a[1]);
    }
    const mu = 0.03,
      mv = 0.04;
    for (let i = 0; i < U; i++) {
      const u = us[i];
      if (u < u0 - mu || u > u1 + mu) continue;
      for (let j = 0; j < V; j++) {
        const v = vs[j];
        if (v < v0 - mv || v > v1 + mv) continue;
        const idx = i * V + j;
        const sx = metric.su[idx],
          sy = metric.sv[idx];
        let inside = false;
        let best = Infinity;
        // points on the domain border count as just inside it (seam edges lie exactly there)
        const ui = Math.min(1 - 1e-7, Math.max(1e-7, u)),
          vi = Math.min(1 - 1e-7, Math.max(1e-7, v));
        for (const s of segs) {
          if (s.ay > vi !== s.by > vi && ui < ((s.bx - s.ax) * (vi - s.ay)) / (s.by - s.ay) + s.ax) inside = !inside;
          if (s.seam) continue;
          // distance in metric-scaled space
          const ax = s.ax * sx,
            ay = s.ay * sy,
            bx = s.bx * sx,
            by = s.by * sy;
          const px = u * sx,
            py = v * sy;
          const dx = bx - ax,
            dy = by - ay;
          const l2 = dx * dx + dy * dy;
          let t = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const ex = ax + dx * t - px,
            ey = ay + dy * t - py;
          const d = ex * ex + ey * ey;
          if (d < best) best = d;
        }
        best = Math.min(Math.sqrt(best), FAR);
        const f = inside ? -best : best;
        out[idx] = Math.min(out[idx], f); // union of loops
      }
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------------------------
// Clipping

interface PV {
  key: string | number;
  u: number;
  v: number;
  p: [number, number, number];
  n: [number, number, number];
  f: Float32Array;
}

type Kind = 0 | 1 | 2 | 3; // surface, gap floor, recess floor, removed

interface Poly {
  v: PV[];
  t: number[]; // tag of the edge from v[i] to v[i+1], -1 = none
  owner: number; // 0 = shell, else op index + 1 of the panel op
  kind: Kind;
  mat: MaterialId | null;
  recessOp: number;
}

class Bucket {
  positions: number[] = [];
  normals: number[] = [];
  uvs: number[] = [];
  indices: number[] = [];
  map = new Map<string | number, number>();
  dense: Int32Array | null = null;
  constructor(
    public name: string,
    public part: string,
    public material: MaterialId,
    denseSize = 0
  ) {
    if (denseSize) this.dense = new Int32Array(denseSize);
  }
  vert(key: string | number, p: ArrayLike<number>, n: ArrayLike<number>, u: number, v: number): number {
    if (typeof key === 'number' && this.dense && (key >> 2) % 32 === 0) {
      const slot = ((key >> 7) << 2) | (key & 3);
      const d = this.dense[slot];
      if (d) return d - 1;
      const i = this.raw(p, n, u, v);
      this.dense[slot] = i + 1;
      return i;
    }
    const hit = this.map.get(key);
    if (hit !== undefined) return hit;
    const i = this.positions.length / 3;
    this.positions.push(p[0], p[1], p[2]);
    this.normals.push(n[0], n[1], n[2]);
    this.uvs.push(u, v);
    this.map.set(key, i);
    return i;
  }
  raw(p: ArrayLike<number>, n: ArrayLike<number>, u: number, v: number): number {
    const i = this.positions.length / 3;
    this.positions.push(p[0], p[1], p[2]);
    this.normals.push(n[0], n[1], n[2]);
    this.uvs.push(u, v);
    return i;
  }
  mesh(): MeshData | null {
    if (!this.indices.length) return null;
    return {
      name: this.name,
      part: this.part,
      material: this.material,
      positions: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      uvs: new Float32Array(this.uvs),
      indices: new Uint32Array(this.indices)
    };
  }
}

export interface MeshOutput {
  meshes: MeshData[];
  /** Area of each panel op (by part) for tests/diagnostics. */
  partArea: Record<string, number>;
  adaptive?: { refined: number; triangles: number; minimumExceeded: boolean };
}

/** Per-vertex normals with creases split: returns the normal of vertex (i,j) as seen from cell (ci,cj). */
function makeNormalFn(g: SurfaceGrid) {
  const { U, V, pos, nrm } = g;
  const split = new Uint8Array(U * V); // bit0: split across v (row crease), bit1: split across u
  const P = (i: number, j: number) => ((i * V + ((j + V) % V)) * 3);
  const sub = (a: number, b: number): [number, number, number] => [pos[a] - pos[b], pos[a + 1] - pos[b + 1], pos[a + 2] - pos[b + 2]];
  const cross = (a: number[], b: number[]): [number, number, number] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a: number[]) => {
    const l = Math.hypot(a[0], a[1], a[2]);
    return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : null;
  };
  for (let id = 0; id < U * V; id++) {
    split[id] = ((g.sharpV?.[id] ?? 0) >= 1 ? 1 : 0) | ((g.sharpU?.[id] ?? 0) >= 1 ? 2 : 0);
  }
  const cache = new Map<number, [number, number, number]>();
  return {
    split,
    /** di, dj in {0,1}: which side of the vertex the cell lies on (+1 side = 1). */
    normal(i: number, j: number, di: number, dj: number): { n: [number, number, number]; code: number } {
      const id = i * V + j;
      const s = split[id];
      if (!s) return { n: [nrm[id * 3], nrm[id * 3 + 1], nrm[id * 3 + 2]], code: 0 };
      const code = 1 + ((s & 1 ? dj : 0) | ((s & 2 ? di : 0) << 1)) + ((s & 1 ? 1 : 0) << 2) + ((s & 2 ? 1 : 0) << 3);
      const ck = id * 32 + code;
      const hit = cache.get(ck);
      if (hit) return { n: hit, code };
      const c = P(i, j);
      const du = s & 2 ? (di ? sub(P(Math.min(U - 1, i + 1), j), c) : sub(c, P(Math.max(0, i - 1), j))) : sub(P(Math.min(U - 1, i + 1), j), P(Math.max(0, i - 1), j));
      const dv = s & 1 ? (dj ? sub(P(i, j + 1), c) : sub(c, P(i, j - 1))) : sub(P(i, j + 1), P(i, j - 1));
      const n = (norm(cross(du, dv)) as [number, number, number]) ?? [nrm[id * 3], nrm[id * 3 + 1], nrm[id * 3 + 2]];
      cache.set(ck, n);
      return { n, code };
    }
  };
}

export function buildMeshes(g: SurfaceGrid, ops: Op[], panes: GlassPane[], shellPart = 'body', adaptive?: { triangleBudget: number; maxRefined?: number }): MeshOutput {
  const { U, V, pos, us, vs } = g;
  const metric = gridMetric(g);
  const F = ops.length;
  const fields = ops.map((op) => regionField(g, metric, op.region));
  const nf = makeNormalFn(g);
  const buckets = new Map<string, Bucket>();
  const bucket = (name: string, part: string, material: MaterialId) => {
    let b = buckets.get(name);
    if (!b) {
      b = new Bucket(name, part, material, U * V * 4);
      buckets.set(name, b);
    }
    return b;
  };
  const partOf = (owner: number) => (owner === 0 ? shellPart : (ops[owner - 1] as { part: string }).part);
  const skinName = (part: string, mat: MaterialId) =>
    part === shellPart ? (mat === 'paint' ? 'body_shell' : mat === 'trim_black' ? 'body_trim' : `body_${mat}`) : mat === 'paint' ? `${part}_skin` : mat === 'trim_black' ? `${part}_trim` : `${part}_${mat}`;
  const partArea: Record<string, number> = {};

  // levels per op
  const levels = ops.map((op) => (op.type === 'panel' ? [-op.gap / 2, op.gap / 2] : [0]));

  const emitPoly = (poly: Poly) => {
    const part = partOf(poly.owner);
    let b: Bucket;
    let depth = 0;
    if (poly.kind === 1) {
      const op = ops[poly.recessOp] as { depth: number };
      depth = op.depth;
      b = bucket('body_gaps', shellPart, 'trim_black');
    } else if (poly.kind === 2) {
      const op = ops[poly.recessOp] as RecessOp;
      depth = op.depth;
      b = bucket(op.name ? `${op.name}_${part}_floor` : `${part}_recess`, part, op.material);
    } else {
      const mat = poly.mat ?? 'paint';
      b = bucket(skinName(part, mat), part, mat);
    }
    const kc = poly.kind;
    const ids = poly.v.map((pv) => {
      const op = poly.kind === 2 ? ops[poly.recessOp] as RecessOp : null;
      const p = op?.profile ? op.profile(pv.p as Vec3, pv.n as Vec3, pv.u, pv.v, 1) : depth ? [pv.p[0] - pv.n[0] * depth, pv.p[1] - pv.n[1] * depth, pv.p[2] - pv.n[2] * depth] : pv.p;
      return b.vert(typeof pv.key === 'number' ? pv.key * 4 + kc : pv.key + '#' + kc, p, pv.n, pv.u, pv.v);
    });
    for (let k = 1; k + 1 < ids.length; k++) b.indices.push(ids[0], ids[k], ids[k + 1]);
    if (poly.kind === 0 && poly.owner !== 0) {
      let a = 0;
      for (let k = 1; k + 1 < poly.v.length; k++) a += triArea(poly.v[0].p, poly.v[k].p, poly.v[k + 1].p);
      partArea[part] = (partArea[part] ?? 0) + a;
    }
    // walls
    if (poly.kind !== 0) return;
    for (let k = 0; k < poly.v.length; k++) {
      const tag = poly.t[k];
      if (tag < 0) continue;
      const oi = tag >> 1,
        lv = tag & 1;
      const op = ops[oi];
      let d = 0;
      let wb: Bucket | null = null;
      if (op.type === 'panel') {
        if (lv === 0 && poly.owner === oi + 1) {
          d = op.depth;
          wb = b;
        } else if (lv === 1 && poly.owner === 0) {
          d = op.depth;
          wb = b;
        }
      } else if (op.type === 'hole') {
        d = op.sealDepth;
        wb = bucket(op.name ?? `${part === shellPart ? 'body' : part}_seal`, part, op.sealMaterial);
      } else if (op.type === 'recess') {
        d = op.depth;
        wb = bucket(op.name ? `${op.name}_${part}_wall` : `${part === shellPart ? 'body' : part}_seal`, part, op.name ? op.material : 'trim_black');
      }
      if (!wb) continue;
      const pa = poly.v[k],
        pb = poly.v[(k + 1) % poly.v.length];
      if (op.type === 'recess' && op.profile) {
        const steps = op.wallSteps ?? 1;
        const at = (p: PV, t: number): PV => ({ ...p, p: op.profile!(p.p as Vec3, p.n as Vec3, p.u, p.v, t) });
        for (let k = 0; k < steps; k++) wallBetween(wb, at(pa, k / steps), at(pb, k / steps), at(pa, (k + 1) / steps).p, at(pb, (k + 1) / steps).p);
      } else wall(wb, pa, pb, d);
    }
  };

  const wall = (b: Bucket, a: PV, c: PV, d: number) => {
    const a2 = [a.p[0] - a.n[0] * d, a.p[1] - a.n[1] * d, a.p[2] - a.n[2] * d];
    const c2 = [c.p[0] - c.n[0] * d, c.p[1] - c.n[1] * d, c.p[2] - c.n[2] * d];
    wallBetween(b, a, c, a2, c2);
  };
  const wallBetween = (b: Bucket, a: PV, c: PV, a2: number[], c2: number[]) => {
    // face normal of (a, a2, c)
    const e1 = [a2[0] - a.p[0], a2[1] - a.p[1], a2[2] - a.p[2]];
    const e2 = [c.p[0] - a.p[0], c.p[1] - a.p[1], c.p[2] - a.p[2]];
    let nx = e1[1] * e2[2] - e1[2] * e2[1],
      ny = e1[2] * e2[0] - e1[0] * e2[2],
      nz = e1[0] * e2[1] - e1[1] * e2[0];
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-14) return;
    nx /= l;
    ny /= l;
    nz /= l;
    const nn = [nx, ny, nz];
    const i0 = b.raw(a.p, nn, a.u, a.v),
      i1 = b.raw(a2, nn, a.u, a.v),
      i2 = b.raw(c.p, nn, c.u, c.v),
      i3 = b.raw(c2, nn, c.u, c.v);
    b.indices.push(i0, i1, i2, i2, i1, i3);
  };

  const interp = (a: PV, b: PV, t: number, tag: number): PV => {
    const f = new Float32Array(F);
    for (let k = 0; k < F; k++) f[k] = a.f[k] + (b.f[k] - a.f[k]) * t;
    const n: [number, number, number] = [a.n[0] + (b.n[0] - a.n[0]) * t, a.n[1] + (b.n[1] - a.n[1]) * t, a.n[2] + (b.n[2] - a.n[2]) * t];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    n[0] /= l;
    n[1] /= l;
    n[2] /= l;
    let dv = b.v - a.v;
    if (dv > 0.5) dv -= 1;
    else if (dv < -0.5) dv += 1;
    return {
      key: String(a.key) < String(b.key) ? `(${a.key}~${b.key}~${tag})` : `(${b.key}~${a.key}~${tag})`,
      u: a.u + (b.u - a.u) * t,
      v: a.v + dv * t,
      p: [a.p[0] + (b.p[0] - a.p[0]) * t, a.p[1] + (b.p[1] - a.p[1]) * t, a.p[2] + (b.p[2] - a.p[2]) * t],
      n,
      f
    };
  };

  /** Splits poly at level c of field fi; returns [below, above]. */
  const split = (poly: Poly, fi: number, c: number, tag: number): [Poly | null, Poly | null] => {
    const n = poly.v.length;
    let below = 0;
    for (const pv of poly.v) if (pv.f[fi] < c) below++;
    if (below === n) return [poly, null];
    if (below === 0) return [null, poly];
    const B: PV[] = [],
      Bt: number[] = [],
      A: PV[] = [],
      At: number[] = [];
    for (let i = 0; i < n; i++) {
      const p = poly.v[i],
        q = poly.v[(i + 1) % n];
      const dp = p.f[fi] - c,
        dq = q.f[fi] - c;
      const te = poly.t[i];
      if (dp < 0) {
        B.push(p);
        Bt.push(te);
        if (dq >= 0) {
          const x = interp(p, q, dp / (dp - dq), tag);
          B.push(x);
          Bt.push(tag);
          A.push(x);
          At.push(te);
        }
      } else {
        A.push(p);
        At.push(te);
        if (dq < 0) {
          const x = interp(p, q, dp / (dp - dq), tag);
          A.push(x);
          At.push(tag);
          B.push(x);
          Bt.push(te);
        }
      }
    }
    return [B.length >= 3 ? { ...poly, v: B, t: Bt } : null, A.length >= 3 ? { ...poly, v: A, t: At } : null];
  };

  const process = (start: Poly) => {
    let polys: Poly[] = [start];
    for (let oi = 0; oi < F; oi++) {
      const op = ops[oi];
      if (!straddle[oi]) {
        // the whole cell is on one side of this op: classify without splitting
        for (const poly of polys) {
          const inside = cellwise[oi] ? cellIn[oi] === 1 : poly.v[0].f[oi] < 0;
          if (op.type === 'hole') {
            if (inside && (poly.kind === 0 || poly.kind === 1)) poly.kind = 3 as Kind;
          } else if (op.type === 'panel') {
            if (poly.owner === 0 && poly.kind !== 2 && poly.kind !== (3 as Kind)) {
              const f = poly.v[0].f[oi];
              if (f < -op.gap / 2) poly.owner = oi + 1;
              else if (f < op.gap / 2) {
                poly.kind = 1;
                poly.recessOp = oi;
              }
            }
          } else if (op.type === 'recess') {
            if (poly.kind === 0 && inside) {
              poly.kind = 2;
              poly.recessOp = oi;
            }
          } else if (poly.kind === 0 && inside) poly.mat = op.material;
        }
        polys = polys.filter((p) => p.kind !== (3 as Kind));
        continue;
      }
      const next: Poly[] = [];
      for (const poly of polys) {
        if (op.type === 'hole') {
          if (poly.kind !== 0 && poly.kind !== 1) {
            next.push(poly);
            continue;
          }
          const [, above] = split(poly, oi, 0, oi * 2);
          if (above) next.push(above);
        } else if (op.type === 'panel') {
          if (poly.owner !== 0 || poly.kind === 2) {
            next.push(poly);
            continue;
          }
          const [inside, rest] = split(poly, oi, -op.gap / 2, oi * 2);
          if (inside) next.push({ ...inside, owner: oi + 1, kind: 0 });
          if (rest) {
            const [band, outside] = split(rest, oi, op.gap / 2, oi * 2 + 1);
            if (band) next.push({ ...band, kind: 1, recessOp: oi });
            if (outside) next.push(outside);
          }
        } else if (op.type === 'recess') {
          if (poly.kind !== 0) {
            next.push(poly);
            continue;
          }
          const [inside, outside] = split(poly, oi, 0, oi * 2);
          if (inside) next.push({ ...inside, kind: 2, recessOp: oi });
          if (outside) next.push(outside);
        } else {
          if (poly.kind !== 0) {
            next.push(poly);
            continue;
          }
          const [inside, outside] = split(poly, oi, 0, oi * 2);
          if (inside) next.push({ ...inside, mat: op.material });
          if (outside) next.push(outside);
        }
      }
      polys = next;
    }
    for (const p of polys) emitPoly(p);
  };

  // per-vertex field vectors (shared by the cells)
  const fv = (idx: number) => {
    const f = new Float32Array(F);
    for (let k = 0; k < F; k++) f[k] = fields[k][idx];
    return f;
  };

  const cellwise = ops.map((op) => op.type === 'material' && !!op.cellwise);
  const cellIn = new Uint8Array(F); // per cell: cellwise op applies
  const straddle = new Uint8Array(F);
  // u-index range where each op can matter (fields are FAR outside their region's box)
  const active: [number, number][] = fields.map((f, oi) => {
    if (cellwise[oi] || 'fn' in ops[oi].region) return [0, U];
    let a = U,
      b = -1;
    for (let i = 0; i < U; i++)
      for (let j = 0; j < V; j++)
        if (f[i * V + j] < FAR * 0.5) {
          if (i < a) a = i;
          if (i > b) b = i;
          break;
        }
    return [a - 1, b + 1];
  });
  let cellI = 0;
  const fastCell = (ids: number[]): boolean => {
    let owner = 0,
      kind: Kind = 0,
      recessOp = -1;
    let mat: MaterialId | null = null;
    let slow = false;
    for (let oi = 0; oi < F; oi++) {
      straddle[oi] = 0;
      if (cellI < active[oi][0] || cellI > active[oi][1]) continue;
      const f = fields[oi];
      const a = f[ids[0]],
        b = f[ids[1]],
        c = f[ids[2]],
        d = f[ids[3]];
      straddle[oi] = 0;
      if (cellwise[oi]) {
        cellIn[oi] = a + b + c + d < 0 ? 1 : 0;
        continue;
      }
      const lo = Math.min(a, b, c, d),
        hi = Math.max(a, b, c, d);
      for (const lv of levels[oi]) if (lo < lv && hi >= lv) straddle[oi] = 1;
      if (straddle[oi]) slow = true;
    }
    if (slow) return false;
    for (let oi = 0; oi < F; oi++) {
      if (cellI < active[oi][0] || cellI > active[oi][1]) continue;
      const a = cellwise[oi] ? (cellIn[oi] ? -1 : 1) : fields[oi][ids[0]];
      const op = ops[oi];
      if (op.type === 'hole') {
        if (a < 0 && (kind === 0 || kind === 1)) return true; // fully inside an opening
      } else if (op.type === 'panel') {
        if (owner === 0 && kind !== 2) {
          if (a < -op.gap / 2) owner = oi + 1;
          else if (a < op.gap / 2) {
            kind = 1;
            recessOp = oi;
          }
        }
      } else if (op.type === 'recess') {
        if (kind === 0 && a < 0) {
          kind = 2;
          recessOp = oi;
        }
      } else if (kind === 0 && a < 0) mat = op.material;
    }
    const part = partOf(owner);
    let b: Bucket;
    let depth = 0;
    if (kind === 1) {
      depth = (ops[recessOp] as { depth: number }).depth;
      b = bucket('body_gaps', shellPart, 'trim_black');
    } else if (kind === 2) {
      const op = ops[recessOp] as RecessOp;
      depth = op.depth;
      b = bucket(op.name ? `${op.name}_${part}_floor` : `${part}_recess`, part, op.material);
    } else {
      const m = mat ?? 'paint';
      b = bucket(skinName(part, m), part, m);
    }
    const vi: number[] = [];
    for (let k = 0; k < 4; k++) {
      const id = ids[k];
      const ci = k === 1 || k === 2 ? 1 : 0,
        cj = k >= 2 ? 1 : 0;
      let code = 0;
      let nx = g.nrm[id * 3],
        ny = g.nrm[id * 3 + 1],
        nz = g.nrm[id * 3 + 2];
      if (nf.split[id]) {
        const r = nf.normal(Math.floor(id / V), id % V, ci === 0 ? 1 : 0, cj === 0 ? 1 : 0);
        code = r.code;
        [nx, ny, nz] = r.n;
      }
      const key = (id * 32 + code) * 4 + kind;
      let idx: number | undefined;
      const slot = id * 4 + kind;
      const dense = b.dense as Int32Array;
      if (code === 0) idx = dense[slot] ? dense[slot] - 1 : undefined;
      else idx = b.map.get(key);
      if (idx === undefined) {
        const px = pos[id * 3] - nx * depth,
          py = pos[id * 3 + 1] - ny * depth,
          pz = pos[id * 3 + 2] - nz * depth;
        idx = b.positions.length / 3;
        const op = kind === 2 ? ops[recessOp] as RecessOp : null;
        const mapped = op?.profile?.([pos[id * 3], pos[id * 3 + 1], pos[id * 3 + 2]], [g.nrm[id * 3], g.nrm[id * 3 + 1], g.nrm[id * 3 + 2]], us[Math.floor(id / V)], vs[id % V], 1);
        b.positions.push(...(mapped ?? [px, py, pz]));
        b.normals.push(nx, ny, nz);
        const ii = (id / V) | 0;
        b.uvs.push(us[ii], cj === 1 && id % V === 0 ? 1 : vs[id % V]);
        if (code === 0) dense[slot] = idx + 1;
        else b.map.set(key, idx);
      }
      vi.push(idx);
    }
    b.indices.push(vi[0], vi[1], vi[2], vi[0], vi[2], vi[3]);
    if (owner !== 0 && kind === 0) {
      const ps = ids.map((id) => [pos[id * 3], pos[id * 3 + 1], pos[id * 3 + 2]]);
      partArea[part] = (partArea[part] ?? 0) + triArea(ps[0], ps[1], ps[2]) + triArea(ps[0], ps[2], ps[3]);
    }
    return true;
  };

  // The full L4 surface is sampled once; only feature cells consume L4 triangles.
  const plan = adaptive ? adaptiveCells(g, fields, adaptive.maxRefined ?? Math.max(0, Math.floor((adaptive.triangleBudget - (U - 1) * V / 2) / 18))) : null;
  if (plan) {
    const pvAt = (a: number, b: number, ci: number, cj: number): PV => {
      const id = a * V + b % V;
      const { n, code } = nf.normal(a, b % V, ci >= a ? 1 : 0, cj >= b ? 1 : 0);
      return { key: id * 32 + code, u: us[a], v: b === V ? 1 : vs[b], p: [pos[id*3],pos[id*3+1],pos[id*3+2]], n, f: fv(id) };
    };
    for (const cell of plan.cells) {
      const { i, j, size, boundary } = cell;
      cellI = i;
      const ci = i + size / 2, cj = j + size / 2;
      if (!cell.transition) {
        const ids = boundary.map(([a,b]) => a * V + b % V);
        if (fastCell(ids)) continue;
        process({ v: boundary.map(([a,b]) => pvAt(a,b,ci,cj)), t: [-1,-1,-1,-1], owner:0, kind:0, mat:null, recessOp:-1 });
      } else {
        // Centre fans stitch hanging nodes without T-junctions or zero-area corner fans.
        straddle.fill(1);
        for (let k = 0; k < boundary.length; k++) {
          const a = boundary[k], b = boundary[(k+1)%boundary.length];
          for (let oi = 0; oi < F; oi++) if (cellwise[oi]) {
            straddle[oi] = 0;
            cellIn[oi] = fields[oi][ci * V + cj % V] < 0 ? 1 : 0;
          }
          process({ v:[pvAt(ci,cj,ci,cj),pvAt(a[0],a[1],ci,cj),pvAt(b[0],b[1],ci,cj)], t:[-1,-1,-1], owner:0, kind:0, mat:null, recessOp:-1 });
        }
      }
    }
  } else {
    for (let i = 0; i < U - 1; i++) {
      for (let j = 0; j < V; j++) {
        const jn = (j + 1) % V;
        cellI = i;
        if (fastCell([i * V + j, (i + 1) * V + j, (i + 1) * V + jn, i * V + jn])) continue;
        const corners: [number, number, number, number][] = [
          [i, j, 0, 0],
          [i + 1, j, 1, 0],
          [i + 1, jn, 1, 1],
          [i, jn, 0, 1]
        ];
        const ids = corners.map(([a, b]) => a * V + b);
        // skip cells that collapse to a line/point (cap ends) — they have no area
        const pv: PV[] = corners.map(([a, b, ci, cj], k) => {
          const id = ids[k];
          // the corner sees the cell on its +side when ci/cj == 0
          const { n, code } = nf.normal(a, b, ci === 0 ? 1 : 0, cj === 0 ? 1 : 0);
          return {
            key: id * 32 + code,
            u: us[a],
            v: cj === 1 && jn === 0 ? 1 : vs[b],
            p: [pos[id * 3], pos[id * 3 + 1], pos[id * 3 + 2]],
            n,
            f: fv(id)
          };
        });
        process({ v: pv, t: [-1, -1, -1, -1], owner: 0, kind: 0, mat: null, recessOp: -1 });
      }
    }

  }

  // glass panes
  const paneMeshes: MeshData[] = [];
  for (const pane of panes) {
    const same = ops.findIndex((o) => o.region === pane.region);
    const f = same >= 0 ? fields[same] : regionField(g, metric, pane.region);
    const b = new Bucket(pane.name, pane.part, pane.material);
    let iA = U,
      iB = -1;
    for (let i = 0; i < U; i++)
      for (let j = 0; j < V; j++)
        if (f[i * V + j] < pane.overlap) {
          iA = Math.min(iA, i);
          iB = Math.max(iB, i);
          break;
        }
    for (let i = Math.max(0, iA - 1); i < Math.min(U - 1, iB + 1); i++)
      for (let j = 0; j < V; j++) {
        const jn = (j + 1) % V;
        const ids = [i * V + j, (i + 1) * V + j, (i + 1) * V + jn, i * V + jn];
        let any = false;
        for (const id of ids) if (f[id] < pane.overlap) any = true;
        if (!any) continue;
        const cs: [number, number][] = [
          [i, j],
          [i + 1, j],
          [i + 1, jn],
          [i, jn]
        ];
        let poly: Poly | null = {
          v: cs.map(([a, c], k) => {
            const id = ids[k];
            const n: [number, number, number] = [g.nrm[id * 3], g.nrm[id * 3 + 1], g.nrm[id * 3 + 2]];
            return {
              key: `${id}`,
              u: us[a],
              v: k >= 2 && jn === 0 ? 1 : vs[c],
              p: [pos[id * 3] - n[0] * pane.inset, pos[id * 3 + 1] - n[1] * pane.inset, pos[id * 3 + 2] - n[2] * pane.inset],
              n,
              f: Float32Array.of(f[id])
            };
          }),
          t: [-1, -1, -1, -1],
          owner: 0,
          kind: 0,
          mat: null,
          recessOp: -1
        };
        if (poly) {
          const n = poly.v.length;
          let below = 0;
          for (const p of poly.v) if (p.f[0] < pane.overlap) below++;
          if (below < n) {
            // clip with a 1-field splitter
            const B: PV[] = [];
            for (let k = 0; k < n; k++) {
              const p = poly.v[k],
                q = poly.v[(k + 1) % n];
              const dp = p.f[0] - pane.overlap,
                dq = q.f[0] - pane.overlap;
              if (dp < 0) B.push(p);
              if (dp < 0 !== dq < 0) {
                const t = dp / (dp - dq);
                const key = p.key < q.key ? `(${p.key}~${q.key})` : `(${q.key}~${p.key})`;
                B.push({
                  key,
                  u: p.u + (q.u - p.u) * t,
                  v: p.v + (q.v - p.v) * t,
                  p: [p.p[0] + (q.p[0] - p.p[0]) * t, p.p[1] + (q.p[1] - p.p[1]) * t, p.p[2] + (q.p[2] - p.p[2]) * t],
                  n: [p.n[0] + (q.n[0] - p.n[0]) * t, p.n[1] + (q.n[1] - p.n[1]) * t, p.n[2] + (q.n[2] - p.n[2]) * t],
                  f: Float32Array.of(pane.overlap)
                });
              }
            }
            poly = B.length >= 3 ? { ...poly, v: B } : null;
          }
        }
        if (!poly) continue;
        const vids = poly.v.map((p) => b.vert(p.key, p.p, p.n, p.u, p.v));
        for (let k = 1; k + 1 < vids.length; k++) b.indices.push(vids[0], vids[k], vids[k + 1]);
      }
    const m = b.mesh();
    if (m) paneMeshes.push(m);
  }

  const meshes: MeshData[] = [];
  for (const b of buckets.values()) {
    const m = b.mesh();
    if (m) {
      if (ops.some((op) => op.type === 'recess' && op.profile && op.name && m.name.startsWith(op.name + '_'))) m.normals = computeNormals(m);
      meshes.push(m);
    }
  }
  meshes.push(...paneMeshes);
  if (plan && adaptive) {
    const triangles = meshes.reduce((n, m) => n + m.indices.length / 3, 0);
    if (triangles > adaptive.triangleBudget && plan.refined > 0) {
      // Clipping, seals and panes count too. Retry with fewer feature cells, never truncate geometry.
      const next = Math.max(0, Math.min(plan.refined - 1, Math.floor(plan.refined * 0.5)));
      return buildMeshes(g, ops, panes, shellPart, { ...adaptive, maxRefined: next });
    }
    return { meshes, partArea, adaptive: { refined: plan.refined, triangles, minimumExceeded: triangles > adaptive.triangleBudget } };
  }
  return { meshes, partArea };
}

function triArea(a: number[], b: number[], c: number[]): number {
  const ux = b[0] - a[0],
    uy = b[1] - a[1],
    uz = b[2] - a[2];
  const vx = c[0] - a[0],
    vy = c[1] - a[1],
    vz = c[2] - a[2];
  return 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
}
