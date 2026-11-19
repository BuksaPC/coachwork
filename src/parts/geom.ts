/**
 * Small procedural-geometry toolkit for the parts module: a mesh builder with a transform stack and the
 * primitives (lathe, sweep, loft, extrude, rounded slab...) the wheel / fixture / interior generators share.
 *
 * Winding rule used by every grid-style primitive: the outward normal is t_j x t_i, i.e. when walking a lathe
 * profile in the (r, z) plane the outside is on the RIGHT-hand side of the direction of travel.
 */
import { computeNormals, type MaterialId, type MeshData, type Vec3 } from '../core/mesh';

export type V3 = Vec3;
export type P2 = [number, number];
export type Mat = number[]; // column-major 4x4

export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: V3): V3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const lerp3 = (a: V3, b: V3, t: number): V3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
export const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
export const smooth = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a || 1e-9), 0, 1);
  return t * t * (3 - 2 * t);
};
export const RAD = Math.PI / 180;
export const PI2 = Math.PI * 2;

// ---- matrices ---------------------------------------------------------------------------------------------
export const IDENT: Mat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
export const mmul = (a: Mat, b: Mat): Mat => {
  const o = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
};
export const mTrans = (x: number, y: number, z: number): Mat => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
export const mScale = (x: number, y = x, z = x): Mat => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1];
export const mRotX = (a: number): Mat => [1, 0, 0, 0, 0, Math.cos(a), Math.sin(a), 0, 0, -Math.sin(a), Math.cos(a), 0, 0, 0, 0, 1];
export const mRotY = (a: number): Mat => [Math.cos(a), 0, -Math.sin(a), 0, 0, 1, 0, 0, Math.sin(a), 0, Math.cos(a), 0, 0, 0, 0, 1];
export const mRotZ = (a: number): Mat => [Math.cos(a), Math.sin(a), 0, 0, -Math.sin(a), Math.cos(a), 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** Matrix whose columns are the given basis vectors and origin. */
export const mBasis = (x: V3, y: V3, z: V3, o: V3 = [0, 0, 0]): Mat => [...x, 0, ...y, 0, ...z, 0, ...o, 1];
export const mApply = (m: Mat, p: V3): V3 => [
  m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
  m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
  m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]
];
export const mDet3 = (m: Mat): number => dot(cross([m[0], m[1], m[2]], [m[4], m[5], m[6]]), [m[8], m[9], m[10]]);
/** Orthonormal frame with the given z axis; x is chosen near `hint`. */
export function frameFromZ(z: V3, hint: V3 = [1, 0, 0]): [V3, V3, V3] {
  const zn = norm(z);
  let x = sub(hint, mul(zn, dot(hint, zn)));
  if (len(x) < 1e-6) x = sub([0, 1, 0], mul(zn, zn[1]));
  x = norm(x);
  return [x, cross(zn, x), zn];
}

// ---- builder ----------------------------------------------------------------------------------------------
export class MB {
  pos: number[] = [];
  idx: number[] = [];
  m: Mat = IDENT;
  constructor(readonly material: MaterialId) {}
  get empty(): boolean {
    return this.idx.length === 0;
  }
  /** Runs fn with the transform stack extended by `mat` (applied to everything added inside). */
  at(mat: Mat, fn: () => void): void {
    const prev = this.m;
    this.m = mmul(prev, mat);
    fn();
    this.m = prev;
  }
  vert(p: V3): number {
    const q = this.m === IDENT ? p : mApply(this.m, p);
    this.pos.push(q[0], q[1], q[2]);
    return this.pos.length / 3 - 1;
  }
  tri(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }
  /** Flat-shaded convex polygon, vertices counter-clockwise seen from outside. */
  face(pts: V3[]): void {
    const base = this.pos.length / 3;
    for (const p of pts) this.vert(p);
    for (let k = 1; k < pts.length - 1; k++) this.tri(base, base + k, base + k + 1);
  }
  /** Surface from rows[i][j]; see the file header for the winding convention. */
  grid(rows: V3[][], o: { closedI?: boolean; closedJ?: boolean; flip?: boolean } = {}): void {
    const R = rows.length,
      C = rows[0].length;
    if (R < 2 && !o.closedI) return;
    const base = this.pos.length / 3;
    for (const row of rows) for (const p of row) this.vert(p);
    const ni = o.closedI ? R : R - 1;
    const nj = o.closedJ ? C : C - 1;
    for (let i = 0; i < ni; i++)
      for (let j = 0; j < nj; j++) {
        const i1 = (i + 1) % R,
          j1 = (j + 1) % C;
        const a = base + i * C + j,
          b = base + i * C + j1,
          c = base + i1 * C + j,
          d = base + i1 * C + j1;
        if (o.flip) {
          this.tri(a, c, b);
          this.tri(b, c, d);
        } else {
          this.tri(a, b, c);
          this.tri(b, d, c);
        }
      }
  }
  /** Fan cap over a ring that is counter-clockwise seen from the side the cap faces. */
  cap(ring: V3[], flip = false): void {
    const base = this.pos.length / 3;
    let c: V3 = [0, 0, 0];
    for (const p of ring) c = add(c, p);
    c = mul(c, 1 / ring.length);
    this.vert(c);
    for (const p of ring) this.vert(p);
    const n = ring.length;
    for (let j = 0; j < n; j++) {
      const a = base + 1 + j,
        b = base + 1 + ((j + 1) % n);
      if (flip) this.tri(base, b, a);
      else this.tri(base, a, b);
    }
  }
  build(name: string, part: string): MeshData | null {
    if (this.idx.length === 0) return null;
    const mesh: MeshData = {
      name,
      part,
      material: this.material,
      positions: new Float32Array(this.pos),
      indices: new Uint32Array(this.idx)
    };
    mesh.normals = computeNormals(mesh);
    mesh.uvs = autoUV(mesh.positions, mesh.normals);
    return mesh;
  }
}

function autoUV(p: Float32Array, n: Float32Array): Float32Array {
  const uv = new Float32Array((p.length / 3) * 2);
  for (let i = 0; i < p.length / 3; i++) {
    const ax = Math.abs(n[i * 3]),
      ay = Math.abs(n[i * 3 + 1]),
      az = Math.abs(n[i * 3 + 2]);
    let u: number, v: number;
    if (az >= ax && az >= ay) (u = p[i * 3]), (v = p[i * 3 + 1]);
    else if (ax >= ay) (u = p[i * 3 + 1]), (v = p[i * 3 + 2]);
    else (u = p[i * 3]), (v = p[i * 3 + 2]);
    uv[i * 2] = u;
    uv[i * 2 + 1] = v;
  }
  return uv;
}

/** Collects one builder per material and turns them into named meshes of one part. */
export class Kit {
  private map = new Map<MaterialId, MB>();
  private mat: Mat = IDENT;
  constructor(readonly part: string) {}
  m(material: MaterialId): MB {
    let b = this.map.get(material);
    if (!b) {
      this.map.set(material, (b = new MB(material)));
      b.m = this.mat;
    }
    return b;
  }
  /** Applies a transform to everything added inside fn, on every material. */
  at(mat: Mat, fn: () => void): void {
    const prev = this.mat;
    this.mat = mmul(prev, mat);
    for (const b of this.map.values()) b.m = this.mat;
    fn();
    this.mat = prev;
    for (const b of this.map.values()) b.m = prev;
  }
  done(base: string): MeshData[] {
    const out: MeshData[] = [];
    for (const [mat, b] of this.map) {
      const mesh = b.build(`${base}_${mat}`, this.part);
      if (mesh) out.push(mesh);
    }
    return out;
  }
}

// ---- mesh-level helpers -----------------------------------------------------------------------------------
/** Applies a matrix to a mesh (flipping winding for mirrored matrices) and recomputes normals. */
export function applyMat(mesh: MeshData, m: Mat, name = mesh.name, part = mesh.part): MeshData {
  const p = mesh.positions;
  const out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    const q = mApply(m, [p[i], p[i + 1], p[i + 2]]);
    out[i] = q[0];
    out[i + 1] = q[1];
    out[i + 2] = q[2];
  }
  const indices = mesh.indices.slice();
  if (mDet3(m) < 0) for (let i = 0; i < indices.length; i += 3) [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
  const res: MeshData = { ...mesh, name, part, positions: out, indices, normals: undefined };
  res.normals = computeNormals(res);
  return res;
}

// ---- primitives ---------------------------------------------------------------------------------------------
/** Superellipse ring in the plane z, counter-clockwise seen from +z. p=2 ellipse, larger = boxier. */
export function superRing(cx: number, cy: number, z: number, hx: number, hy: number, p = 2, n = 24): V3[] {
  const out: V3[] = [];
  for (let j = 0; j < n; j++) {
    const a = (j / n) * Math.PI * 2;
    const c = Math.cos(a),
      s = Math.sin(a);
    out.push([cx + hx * Math.sign(c) * Math.pow(Math.abs(c), 2 / p), cy + hy * Math.sign(s) * Math.pow(Math.abs(s), 2 / p), z]);
  }
  return out;
}

/** Lathe about the local z axis. profile = [radius, z][]; outside is on the right of travel. */
export function lathe(b: MB, profile: P2[], o: { n?: number; ey?: number; a0?: number; a1?: number; closedI?: boolean } = {}): void {
  const n = o.n ?? 32;
  const a0 = o.a0 ?? 0,
    a1 = o.a1 ?? Math.PI * 2;
  const full = Math.abs(a1 - a0 - Math.PI * 2) < 1e-6;
  const cols = full ? n : n + 1;
  const rows: V3[][] = profile.map(([r, z]) => {
    const row: V3[] = [];
    for (let j = 0; j < cols; j++) {
      const a = a0 + ((a1 - a0) * j) / n;
      row.push([r * Math.cos(a), r * (o.ey ?? 1) * Math.sin(a), z]);
    }
    return row;
  });
  b.grid(rows, { closedJ: full, closedI: o.closedI });
}

/**
 * Rounded slab (lamp bodies, scoops, mirror housings...) along +z from z0: superellipse section hx x hy,
 * `fillet` rounds the top edge, `taper` shrinks the top, `baseCap` closes the underside.
 */
export function slab(
  b: MB,
  o: { cx?: number; cy?: number; z0?: number; hx: number; hy: number; depth: number; p?: number; fillet?: number; taper?: number; n?: number; baseCap?: boolean; topCap?: boolean }
): void {
  const { cx = 0, cy = 0, z0 = 0, hx, hy, depth } = o;
  const p = o.p ?? 4,
    n = o.n ?? 28;
  const rr = Math.min(o.fillet ?? 0, depth, Math.min(hx, hy) * 0.95);
  const taper = o.taper ?? 0;
  const rows: V3[][] = [];
  const ring = (z: number, ax: number, ay: number, k: number) => {
    const s = 1 - taper * k;
    return superRing(cx, cy, z, Math.max(1e-4, ax * s), Math.max(1e-4, ay * s), p, n);
  };
  const zt = z0 + depth;
  rows.push(ring(z0, hx, hy, 0));
  if (rr < depth - 1e-6) rows.push(ring(zt - rr, hx, hy, 1 - rr / depth));
  const steps = rr > 1e-5 ? 4 : 0;
  for (let k = 1; k <= steps; k++) {
    const a = (k / steps) * (Math.PI / 2);
    rows.push(ring(zt - rr + rr * Math.sin(a), hx - rr * (1 - Math.cos(a)), hy - rr * (1 - Math.cos(a)), 1 - (rr / depth) * (1 - Math.sin(a))));
  }
  if (steps === 0) rows.push(ring(zt, hx, hy, 1));
  b.grid(rows, { closedJ: true });
  if (o.baseCap !== false) b.cap(rows[0].slice(), true);
  if (o.topCap !== false) b.cap(rows[rows.length - 1].slice(), false);
}

export interface SweepFrame {
  p: V3;
  a: V3;
  b: V3;
}
/** Parallel-transport frames along a path (a x b = tangent). */
export function framesAlong(path: V3[], closed = false): SweepFrame[] {
  const n = path.length;
  const tan = (i: number): V3 => {
    const p0 = path[closed ? (i - 1 + n) % n : Math.max(0, i - 1)];
    const p1 = path[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    return norm(sub(p1, p0));
  };
  const out: SweepFrame[] = [];
  let a: V3 | null = null;
  for (let i = 0; i < n; i++) {
    const t = tan(i);
    if (!a) a = frameFromZ(t, Math.abs(t[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])[0];
    else {
      a = sub(a, mul(t, dot(a, t)));
      if (len(a) < 1e-6) a = frameFromZ(t)[0];
      a = norm(a);
    }
    out.push({ p: path[i], a, b: cross(t, a) });
  }
  return out;
}

/** Sweeps a 2-D section (CCW in the a,b plane) along frames. Section may vary per frame. */
export function sweep(b: MB, frames: SweepFrame[], section: P2[] | ((i: number) => P2[]), o: { caps?: boolean; closed?: boolean } = {}): void {
  const rows = frames.map((f, i) => {
    const sec = typeof section === 'function' ? section(i) : section;
    return sec.map(([x, y]): V3 => add(f.p, add(mul(f.a, x), mul(f.b, y))));
  });
  b.grid(rows, { closedJ: true, closedI: o.closed });
  if (o.caps !== false && !o.closed) {
    b.cap(rows[0], true);
    b.cap(rows[rows.length - 1], false);
  }
}

export function circleSection(r: number, n = 8, ey = 1): P2[] {
  return Array.from({ length: n }, (_, j) => [r * Math.cos((j / n) * Math.PI * 2), r * ey * Math.sin((j / n) * Math.PI * 2)] as P2);
}
export function rectSection(w: number, h: number, chamfer = 0): P2[] {
  const x = w / 2,
    y = h / 2,
    c = Math.min(chamfer, x * 0.9, y * 0.9);
  if (c <= 0) return [[x, -y], [x, y], [-x, y], [-x, -y]];
  return [[x, -y + c], [x, y - c], [x - c, y], [-x + c, y], [-x, y - c], [-x, -y + c], [-x + c, -y], [x - c, -y]];
}

/** Round tube along a path. */
export function tube(b: MB, path: V3[], r: number | ((t: number) => number), sides = 8, o: { closed?: boolean; caps?: boolean } = {}): void {
  const frames = framesAlong(path, o.closed);
  sweep(b, frames, (i) => circleSection(typeof r === 'number' ? r : r(i / Math.max(1, path.length - 1)), sides), { caps: o.caps, closed: o.closed });
}

/** Straight round bar between two points. */
export function bar(b: MB, p0: V3, p1: V3, r: number, sides = 6): void {
  tube(b, [p0, p1], r, sides);
}

export function box(b: MB, min: V3, max: V3): void {
  const [x0, y0, z0] = min,
    [x1, y1, z1] = max;
  b.face([[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]]);
  b.face([[x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]]);
  b.face([[x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1]]);
  b.face([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]]);
  b.face([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]);
  b.face([[x0, y1, z0], [x1, y1, z0], [x1, y0, z0], [x0, y0, z0]]);
}
export function boxC(b: MB, c: V3, size: V3): void {
  box(b, [c[0] - size[0] / 2, c[1] - size[1] / 2, c[2] - size[2] / 2], [c[0] + size[0] / 2, c[1] + size[1] / 2, c[2] + size[2] / 2]);
}

/** Ear-clipping triangulation of a simple counter-clockwise polygon. */
export function triangulate(poly: P2[]): number[] {
  const n = poly.length;
  const idx = Array.from({ length: n }, (_, i) => i);
  const out: number[] = [];
  const cr = (a: P2, b: P2, c: P2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    let clipped = false;
    for (let k = 0; k < idx.length; k++) {
      const i0 = idx[(k + idx.length - 1) % idx.length],
        i1 = idx[k],
        i2 = idx[(k + 1) % idx.length];
      const a = poly[i0],
        bb = poly[i1],
        c = poly[i2];
      if (cr(a, bb, c) <= 1e-12) continue;
      let inside = false;
      for (const j of idx) {
        if (j === i0 || j === i1 || j === i2) continue;
        const p = poly[j];
        if (cr(a, bb, p) >= 0 && cr(bb, c, p) >= 0 && cr(c, a, p) >= 0) {
          inside = true;
          break;
        }
      }
      if (inside) continue;
      out.push(i0, i1, i2);
      idx.splice(k, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (idx.length === 3) out.push(idx[0], idx[1], idx[2]);
  return out;
}

/** Extrudes a CCW polygon (x,y) from z0 to z1 with flat caps and side walls. */
export function extrude(b: MB, poly: P2[], z0: number, z1: number, o: { caps?: boolean; bottom?: boolean } = {}): void {
  const tris = triangulate(poly);
  if (o.caps !== false) {
    const top = b.pos.length / 3;
    for (const [x, y] of poly) b.vert([x, y, z1]);
    for (let i = 0; i < tris.length; i += 3) b.tri(top + tris[i], top + tris[i + 1], top + tris[i + 2]);
    if (o.bottom !== false) {
      const bot = b.pos.length / 3;
      for (const [x, y] of poly) b.vert([x, y, z0]);
      for (let i = 0; i < tris.length; i += 3) b.tri(bot + tris[i], bot + tris[i + 2], bot + tris[i + 1]);
    }
  }
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const [ax, ay] = poly[i],
      [bx, by] = poly[(i + 1) % n];
    b.face([[ax, ay, z0], [bx, by, z0], [bx, by, z1], [ax, ay, z1]]);
  }
}

/** CCW annular sector polygon in the xy plane. */
export function sectorPoly(r0: number, r1: number, a0: number, a1: number, steps = 6): P2[] {
  const pts: P2[] = [];
  for (let k = 0; k <= steps; k++) {
    const a = lerp(a0, a1, k / steps);
    pts.push([r1 * Math.cos(a), r1 * Math.sin(a)]);
  }
  for (let k = steps; k >= 0; k--) {
    const a = lerp(a0, a1, k / steps);
    pts.push([r0 * Math.cos(a), r0 * Math.sin(a)]);
  }
  return pts;
}

export function circlePoly(r: number, n = 16, cx = 0, cy = 0): P2[] {
  return Array.from({ length: n }, (_, i) => [cx + r * Math.cos((i / n) * Math.PI * 2), cy + r * Math.sin((i / n) * Math.PI * 2)] as P2);
}
/** Rounded rectangle polygon (CCW). */
export function roundRectPoly(hx: number, hy: number, r: number, cx = 0, cy = 0, steps = 3): P2[] {
  const rr = Math.min(r, hx, hy);
  const pts: P2[] = [];
  const corners: [number, number, number][] = [
    [hx - rr, -hy + rr, -Math.PI / 2],
    [hx - rr, hy - rr, 0],
    [-hx + rr, hy - rr, Math.PI / 2],
    [-hx + rr, -hy + rr, Math.PI]
  ];
  for (const [x, y, a0] of corners) for (let k = 0; k <= steps; k++) pts.push([cx + x + rr * Math.cos(a0 + (k / steps) * (Math.PI / 2)), cy + y + rr * Math.sin(a0 + (k / steps) * (Math.PI / 2))]);
  return pts;
}

/** Signed volume of a mesh (positive for outward-wound closed solids). */
export function signedVolume(mesh: MeshData): number {
  const p = mesh.positions,
    ix = mesh.indices;
  let v = 0;
  for (let i = 0; i < ix.length; i += 3) {
    const a = ix[i] * 3,
      b = ix[i + 1] * 3,
      c = ix[i + 2] * 3;
    v +=
      (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) /
      6;
  }
  return v;
}
