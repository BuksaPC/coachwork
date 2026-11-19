/** Helpers on the final (subdivided, sculpted) surface grid: normals, frames, wheel clearance. */
import type { ArchInfo } from './cage';

export interface SurfaceGrid {
  U: number;
  V: number;
  pos: Float64Array;
  nrm: Float64Array;
  /** Parameter of each u line / v line (fixed per topology). */
  us: Float64Array;
  vs: Float64Array;
}

const EPS = 1e-12;

/** Smooth vertex normals from central differences on the grid (one-sided at the open ends). */
export function gridNormals(pos: Float64Array, U: number, V: number): Float64Array {
  const nrm = new Float64Array(U * V * 3);
  for (let i = 0; i < U; i++) {
    const ia = Math.max(0, i - 1),
      ib = Math.min(U - 1, i + 1);
    for (let j = 0; j < V; j++) {
      const ja = (j + V - 1) % V,
        jb = (j + 1) % V;
      const a = (ia * V + j) * 3,
        b = (ib * V + j) * 3,
        c = (i * V + ja) * 3,
        d = (i * V + jb) * 3;
      let ux = pos[b] - pos[a],
        uy = pos[b + 1] - pos[a + 1],
        uz = pos[b + 2] - pos[a + 2];
      if (ux * ux + uy * uy + uz * uz < 1e-14) {
        // collapsed in u: look further
        const b2 = (Math.min(U - 1, ib + 1) * V + j) * 3,
          a2 = (Math.max(0, ia - 1) * V + j) * 3;
        ux = pos[b2] - pos[a2];
        uy = pos[b2 + 1] - pos[a2 + 1];
        uz = pos[b2 + 2] - pos[a2 + 2];
      }
      const vx = pos[d] - pos[c],
        vy = pos[d + 1] - pos[c + 1],
        vz = pos[d + 2] - pos[c + 2];
      let nx = uy * vz - uz * vy,
        ny = uz * vx - ux * vz,
        nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz);
      const o = (i * V + j) * 3;
      if (l > EPS) {
        nx /= l;
        ny /= l;
        nz /= l;
      } else {
        nx = 0;
        ny = 0;
        nz = 0;
      }
      nrm[o] = nx;
      nrm[o + 1] = ny;
      nrm[o + 2] = nz;
    }
  }
  // fill degenerate normals from neighbours
  for (let pass = 0; pass < 3; pass++) {
    let missing = 0;
    for (let i = 0; i < U; i++)
      for (let j = 0; j < V; j++) {
        const o = (i * V + j) * 3;
        if (nrm[o] !== 0 || nrm[o + 1] !== 0 || nrm[o + 2] !== 0) continue;
        missing++;
        let sx = 0,
          sy = 0,
          sz = 0;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ii = i + di;
          if (ii < 0 || ii >= U) continue;
          const q = (ii * V + ((j + dj + V) % V)) * 3;
          sx += nrm[q];
          sy += nrm[q + 1];
          sz += nrm[q + 2];
        }
        const l = Math.hypot(sx, sy, sz);
        if (l > EPS) {
          nrm[o] = sx / l;
          nrm[o + 1] = sy / l;
          nrm[o + 2] = sz / l;
        }
      }
    if (!missing) break;
  }
  return nrm;
}

/** Orthonormal sculpt frames (normal, u-tangent, v-tangent) per vertex: 9 floats each. */
export function gridFrames(pos: Float64Array, nrm: Float64Array, U: number, V: number): Float64Array {
  const f = new Float64Array(U * V * 9);
  for (let i = 0; i < U; i++) {
    const ia = Math.max(0, i - 1),
      ib = Math.min(U - 1, i + 1);
    for (let j = 0; j < V; j++) {
      const o = (i * V + j) * 3;
      const nx = nrm[o],
        ny = nrm[o + 1],
        nz = nrm[o + 2];
      const a = (ia * V + j) * 3,
        b = (ib * V + j) * 3;
      let tx = pos[b] - pos[a],
        ty = pos[b + 1] - pos[a + 1],
        tz = pos[b + 2] - pos[a + 2];
      const d = tx * nx + ty * ny + tz * nz;
      tx -= d * nx;
      ty -= d * ny;
      tz -= d * nz;
      let l = Math.hypot(tx, ty, tz);
      if (l < 1e-9) {
        // fall back to world +y projected
        tx = -ny * nx;
        ty = 1 - ny * ny;
        tz = -ny * nz;
        l = Math.hypot(tx, ty, tz);
        if (l < 1e-9) {
          tx = 1;
          ty = 0;
          tz = 0;
          l = 1;
        }
      }
      tx /= l;
      ty /= l;
      tz /= l;
      const q = (i * V + j) * 9;
      f[q] = nx;
      f[q + 1] = ny;
      f[q + 2] = nz;
      f[q + 3] = tx;
      f[q + 4] = ty;
      f[q + 5] = tz;
      f[q + 6] = ny * tz - nz * ty;
      f[q + 7] = nz * tx - nx * tz;
      f[q + 8] = nx * ty - ny * tx;
    }
  }
  return f;
}

/**
 * Pushes every vertex out of the wheel clearance envelopes (a cylinder per wheel, slightly larger than the tyre),
 * along the shortest exit: radially (over the tyre) or sideways. Returns the number of vertices moved.
 */
export function pushClear(pos: Float64Array, arches: ArchInfo[]): number {
  let moved = 0;
  const n = pos.length / 3;
  for (let v = 0; v < n; v++) {
    const o = v * 3;
    const ax = Math.abs(pos[o]);
    for (const a of arches) {
      const { r, xMin, xMax } = a.env;
      if (ax <= xMin || ax >= xMax) continue;
      const dy = pos[o + 1] - a.y,
        dz = pos[o + 2] - a.hz;
      const d = Math.hypot(dy, dz);
      if (d >= r) continue;
      const radial = r - d + 0.002;
      const inward = ax - xMin + 0.002;
      const outward = xMax - ax + 0.002;
      const sx = Math.sign(pos[o]) || 1;
      if (radial <= inward && radial <= outward && d > 1e-6) {
        const k = (r + 0.002) / d;
        pos[o + 1] = a.y + dy * k;
        pos[o + 2] = a.hz + dz * k;
      } else if (inward <= outward) pos[o] = sx * (xMin - 0.002);
      else pos[o] = sx * (xMax + 0.002);
      moved++;
    }
  }
  return moved;
}

/** Index of the last entry of a sorted array <= x (clamped to [0, len-2]). */
export function findCell(arr: Float64Array, x: number): number {
  let lo = 0,
    hi = arr.length - 2;
  if (x <= arr[0]) return 0;
  if (x >= arr[arr.length - 1]) return hi;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (arr[mid] <= x) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}
