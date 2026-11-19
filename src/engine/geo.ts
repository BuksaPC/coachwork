/** Small procedural-geometry kit used by the engine mesh builder. Output is grouped by (group, material). */
import type { MaterialId, MeshData } from '../core/mesh';
import { computeNormals } from '../core/mesh';

export type V3 = [number, number, number];
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: V3): V3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const lerp = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Two unit vectors u, v with u x v = a (a must be unit). */
export function frameOf(a: V3): [V3, V3] {
  const h: V3 = Math.abs(a[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const u = norm(cross(h, a));
  const v = cross(a, u);
  return [u, v];
}

/** Catmull-Rom smoothing through waypoints. */
export function smoothPath(pts: V3[], samples = 4): V3[] {
  if (pts.length < 3) return pts;
  const out: V3[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let s = 0; s < samples; s++) {
      const t = s / samples, t2 = t * t, t3 = t2 * t;
      const q: V3 = [0, 0, 0];
      for (let k = 0; k < 3; k++) q[k] = 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3);
      out.push(q);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

export function bezier(p0: V3, p1: V3, p2: V3, p3: V3, n: number): V3[] {
  const out: V3[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
    out.push([a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1], a * p0[2] + b * p1[2] + c * p2[2] + d * p3[2]]);
  }
  return out;
}

class Bucket {
  pos: number[] = [];
  idx: number[] = [];
}

export class Kit {
  private buckets = new Map<string, { group: string; material: MaterialId; b: Bucket }>();
  constructor(private part = 'engine') {}

  private bucket(group: string, material: MaterialId): Bucket {
    const key = `${group}|${material}`;
    let e = this.buckets.get(key);
    if (!e) {
      e = { group, material, b: new Bucket() };
      this.buckets.set(key, e);
    }
    return e.b;
  }

  /** Oriented box centred at c with axes (ax, ay, az) (unit, right-handed) and full sizes (sx, sy, sz). */
  obox(group: string, mat: MaterialId, c: V3, ax: V3, ay: V3, az: V3, sx: number, sy: number, sz: number): void {
    const b = this.bucket(group, mat);
    const hx = Math.abs(sx) / 2, hy = Math.abs(sy) / 2, hz = Math.abs(sz) / 2;
    const P = (i: number, j: number, k: number): V3 => [c[0] + ax[0] * hx * i + ay[0] * hy * j + az[0] * hz * k, c[1] + ax[1] * hx * i + ay[1] * hy * j + az[1] * hz * k, c[2] + ax[2] * hx * i + ay[2] * hy * j + az[2] * hz * k];
    const face = (a: V3, bq: V3, cq: V3, d: V3): void => {
      const base = b.pos.length / 3;
      b.pos.push(...a, ...bq, ...cq, ...d);
      b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };
    face(P(1, -1, -1), P(1, 1, -1), P(1, 1, 1), P(1, -1, 1));
    face(P(-1, 1, -1), P(-1, -1, -1), P(-1, -1, 1), P(-1, 1, 1));
    face(P(1, 1, -1), P(-1, 1, -1), P(-1, 1, 1), P(1, 1, 1));
    face(P(-1, -1, -1), P(1, -1, -1), P(1, -1, 1), P(-1, -1, 1));
    face(P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1));
    face(P(-1, 1, -1), P(1, 1, -1), P(1, -1, -1), P(-1, -1, -1));
  }

  /** Axis-aligned box from min/max. */
  box(group: string, mat: MaterialId, a: V3, b: V3): void {
    const min: V3 = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])];
    const max: V3 = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])];
    this.obox(group, mat, [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2], [1, 0, 0], [0, 1, 0], [0, 0, 1], max[0] - min[0], max[1] - min[1], max[2] - min[2]);
  }

  /**
   * Swept tube along a polyline with per-point radii (or a constant radius). Smooth normals along the tube.
   * Optionally closes the ends with flat caps.
   */
  tube(group: string, mat: MaterialId, pts: V3[], radius: number | number[], seg = 8, capStart = true, capEnd = true): void {
    if (pts.length < 2) return;
    const b = this.bucket(group, mat);
    const base0 = b.pos.length / 3;
    const n = pts.length;
    let tan = norm(sub(pts[1], pts[0]));
    let [u, v] = frameOf(tan);
    const rings: number[] = [];
    for (let i = 0; i < n; i++) {
      const next = i < n - 1 ? norm(sub(pts[i + 1], pts[i])) : tan;
      const tNew = i === 0 ? next : norm([tan[0] + next[0], tan[1] + next[1], tan[2] + next[2]]);
      // parallel transport u onto the new tangent
      const proj = dot(u, tNew);
      let uu: V3 = [u[0] - tNew[0] * proj, u[1] - tNew[1] * proj, u[2] - tNew[2] * proj];
      if (len(uu) < 1e-6) uu = frameOf(tNew)[0];
      u = norm(uu);
      v = cross(tNew, u);
      tan = next;
      const r = Array.isArray(radius) ? radius[Math.min(i, radius.length - 1)] : radius;
      rings.push(b.pos.length / 3);
      for (let j = 0; j < seg; j++) {
        const a = (j / seg) * Math.PI * 2;
        const cs = Math.cos(a) * r, sn = Math.sin(a) * r;
        b.pos.push(pts[i][0] + u[0] * cs + v[0] * sn, pts[i][1] + u[1] * cs + v[1] * sn, pts[i][2] + u[2] * cs + v[2] * sn);
      }
    }
    for (let i = 0; i < n - 1; i++)
      for (let j = 0; j < seg; j++) {
        const A = rings[i] + j, B = rings[i] + ((j + 1) % seg), C = rings[i + 1] + ((j + 1) % seg), D = rings[i + 1] + j;
        b.idx.push(A, B, C, A, C, D);
      }
    const cap = (ring: number, p: V3, start: boolean): void => {
      const c = b.pos.length / 3;
      b.pos.push(...p);
      // duplicate ring for flat cap
      const first = b.pos.length / 3;
      for (let j = 0; j < seg; j++) b.pos.push(b.pos[(ring + j) * 3], b.pos[(ring + j) * 3 + 1], b.pos[(ring + j) * 3 + 2]);
      for (let j = 0; j < seg; j++) {
        const a = first + j, bb = first + ((j + 1) % seg);
        if (start) b.idx.push(c, bb, a);
        else b.idx.push(c, a, bb);
      }
    };
    if (capStart) cap(rings[0], pts[0], true);
    if (capEnd) cap(rings[n - 1], pts[n - 1], false);
    void base0;
  }

  /** Frustum between p0 and p1 (radii r0, r1). */
  cyl(group: string, mat: MaterialId, p0: V3, p1: V3, r0: number, r1 = r0, seg = 12, caps = true): void {
    this.tube(group, mat, [p0, p1], [r0, r1], seg, caps, caps);
  }

  /** Cylinder with axis direction a, centred at c, total length l. */
  cylC(group: string, mat: MaterialId, c: V3, a: V3, r: number, l: number, seg = 12): void {
    const n = norm(a);
    this.cyl(group, mat, sub(c, mul(n, l / 2)), add(c, mul(n, l / 2)), r, r, seg);
  }

  /** Extrude a star-shaped polygon (in the x-z plane) along y from y0 to y1. */
  extrudeY(group: string, mat: MaterialId, poly: [number, number][], y0: number, y1: number, cx = 0, cz = 0): void {
    const b = this.bucket(group, mat);
    let area = 0;
    for (let i = 0; i < poly.length; i++) { const q = poly[(i + 1) % poly.length]; area += poly[i][0] * q[1] - q[0] * poly[i][1]; }
    if (area < 0) poly = poly.slice().reverse();
    const n = poly.length;
    const side = b.pos.length / 3;
    for (let i = 0; i < n; i++) {
      b.pos.push(poly[i][0], y0, poly[i][1], poly[i][0], y1, poly[i][1]);
    }
    for (let i = 0; i < n; i++) {
      const a = side + i * 2, c = side + ((i + 1) % n) * 2;
      // polygon is CCW seen from +y toward -y? we orient with a test below
      b.idx.push(a, a + 1, c + 1, a, c + 1, c);
    }
    for (const [yy, up] of [[y0, false], [y1, true]] as [number, boolean][]) {
      const c0 = b.pos.length / 3;
      b.pos.push(cx, yy, cz);
      const first = b.pos.length / 3;
      for (let i = 0; i < n; i++) b.pos.push(poly[i][0], yy, poly[i][1]);
      for (let i = 0; i < n; i++) {
        const a = first + i, c = first + ((i + 1) % n);
        if (up) b.idx.push(c0, c, a);
        else b.idx.push(c0, a, c);
      }
    }
  }

  /** Flat ribbon (belt) around a closed 2D polygon in the x-z plane, width along y centred on y. */
  ribbon(group: string, mat: MaterialId, poly: [number, number][], y: number, width: number, thick: number): void {
    const n = poly.length;
    // outward offset via centroid direction
    let cx = 0, cz = 0;
    for (const p of poly) { cx += p[0]; cz += p[1]; }
    cx /= n; cz /= n;
    const off = (p: [number, number], d: number): [number, number] => {
      const dx = p[0] - cx, dz = p[1] - cz;
      const l = Math.hypot(dx, dz) || 1;
      return [p[0] + (dx / l) * d, p[1] + (dz / l) * d];
    };
    const outer = poly.map((p) => off(p, thick));
    const y0 = y - width / 2, y1 = y + width / 2;
    const b = this.bucket(group, mat);
    const quad = (a: V3, bq: V3, c: V3, d: V3): void => {
      const base = b.pos.length / 3;
      b.pos.push(...a, ...bq, ...c, ...d);
      b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      quad([outer[j][0], y0, outer[j][1]], [outer[i][0], y0, outer[i][1]], [outer[i][0], y1, outer[i][1]], [outer[j][0], y1, outer[j][1]]);
      quad([poly[i][0], y0, poly[i][1]], [poly[j][0], y0, poly[j][1]], [poly[j][0], y1, poly[j][1]], [poly[i][0], y1, poly[i][1]]);
      quad([outer[i][0], y0, outer[i][1]], [outer[j][0], y0, outer[j][1]], [poly[j][0], y0, poly[j][1]], [poly[i][0], y0, poly[i][1]]);
      quad([poly[i][0], y1, poly[i][1]], [poly[j][0], y1, poly[j][1]], [outer[j][0], y1, outer[j][1]], [outer[i][0], y1, outer[i][1]]);
    }
  }

  /** Spiral scroll (snail) around axis through c with direction a: used for turbo and blower volutes. */
  scroll(group: string, mat: MaterialId, c: V3, a: V3, rMin: number, rMax: number, tubeMax: number, seg = 10, steps = 22, startAngle = 0): V3 {
    const n = norm(a);
    const [u, v] = frameOf(n);
    const pts: V3[] = [];
    const rad: number[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const th = startAngle + t * Math.PI * 2;
      const R = rMin + (rMax - rMin) * t;
      pts.push([c[0] + R * (Math.cos(th) * u[0] + Math.sin(th) * v[0]), c[1] + R * (Math.cos(th) * u[1] + Math.sin(th) * v[1]), c[2] + R * (Math.cos(th) * u[2] + Math.sin(th) * v[2])]);
      rad.push(tubeMax * (0.4 + 0.6 * t));
    }
    this.tube(group, mat, pts, rad, seg, true, true);
    // returns the tangent exit point (end of the scroll) so a pipe can be attached
    return pts[pts.length - 1];
  }

  finish(): MeshData[] {
    const out: MeshData[] = [];
    for (const { group, material, b } of this.buckets.values()) {
      if (b.idx.length === 0) continue;
      const mesh: MeshData = { name: `${group}_${material}`, material, part: this.part, positions: new Float32Array(b.pos), indices: new Uint32Array(b.idx) };
      mesh.normals = computeNormals(mesh);
      out.push(mesh);
    }
    return out;
  }
}
