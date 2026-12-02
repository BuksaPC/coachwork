/** Helpers on the final (subdivided, sculpted) surface grid: normals, frames, wheel clearance. */
import type { ArchInfo } from './cage';

export interface SurfaceGrid {
  U: number;
  V: number;
  pos: Float64Array;
  nrm: Float64Array;
  /** Residual subdivision crease flags, independent of panel ownership. */
  sharpU?: Float32Array;
  sharpV?: Float32Array;
  /** Body: Sharp: cells next to a crisp crease evaluate with their own face normal (see surface.ts). */
  crisp?: boolean;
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
  // the end columns collapse onto the centreline: left and right halves meet there, average them
  for (const i of [0, U - 1]) {
    for (let j = 0; j <= V / 2; j++) {
      const jm = (V - j) % V;
      const a = (i * V + j) * 3,
        b = (i * V + jm) * 3;
      if (Math.abs(pos[a] - pos[b]) + Math.abs(pos[a + 1] - pos[b + 1]) + Math.abs(pos[a + 2] - pos[b + 2]) > 1e-6) continue;
      const x = (nrm[a] + nrm[b]) / 2,
        y = (nrm[a + 1] + nrm[b + 1]) / 2,
        z = (nrm[a + 2] + nrm[b + 2]) / 2;
      const l = Math.hypot(x, y, z);
      if (l < 1e-9) continue;
      nrm[a] = nrm[b] = x / l;
      nrm[a + 1] = nrm[b + 1] = y / l;
      nrm[a + 2] = nrm[b + 2] = z / l;
      if (j === 0 || jm === j) continue;
      nrm[b] = x / l;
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
 * Pushes every vertex out of the tyres in all clearance poses (straight, steered left/right for the front axle,
 * at full bump), along the shortest exit in the tyre's frame: radially (over the tread) or sideways.
 * Returns the number of vertex moves.
 */
export function pushClear(pos: Float64Array | Float32Array, arches: ArchInfo[]): number {
  let moved = 0;
  const n = pos.length / 3;
  const m = 0.008; // margin
  for (const a of arches) {
    const poses: [number, number][] = [[0, 0], [0, a.env.bump]];
    for (const deg of a.env.steer ? [-a.env.steer, -a.env.steer / 2, a.env.steer / 2, a.env.steer] : []) poses.push([(deg * Math.PI) / 180, 0]);
    const r = a.radius + m;
    const hw = a.width / 2 + m;
    const reach2 = (r + hw + 0.05) ** 2;
    for (let v = 0; v < n; v++) {
      const o = v * 3;
      const dy0 = pos[o + 1] - a.y,
        dz0 = pos[o + 2] - a.hz;
      if (dy0 * dy0 + dz0 * dz0 > reach2) continue;
      for (let iter = 0, any = true; any && iter < 6; iter++) {
       any = false;
       for (const [th, bump] of poses) {
        const sx = Math.sign(pos[o]) || 1;
        const dx = Math.abs(pos[o]) - a.xc,
          dy = pos[o + 1] - a.y;
        const c = Math.cos(th),
          s = Math.sin(th);
        let lx = dx * c + dy * s;
        let ly = -dx * s + dy * c;
        let lz = pos[o + 2] - (a.hz + bump);
        if (Math.abs(lx) >= hw) continue;
        const d = Math.hypot(ly, lz);
        if (d >= r) continue;
        const radial = r - d,
          inward = lx + hw,
          outward = hw - lx;
        if (radial <= inward && radial <= outward && d > 1e-6) {
          ly *= (r + 0.001) / d;
          lz *= (r + 0.001) / d;
        } else if (inward <= outward) lx = -hw - 0.001;
        else lx = hw + 0.001;
        const nx = lx * c - ly * s,
          ny = lx * s + ly * c;
        pos[o] = sx * Math.max(0, a.xc + nx);
        pos[o + 1] = a.y + ny;
        pos[o + 2] = a.hz + bump + lz;
        moved++;
        any = true;
       }
      }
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
