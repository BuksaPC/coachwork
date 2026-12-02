/**
 * BodySurface over the final grid: bilinear evaluation in (u,v), closest point and ray queries accelerated by a
 * uniform bucket grid over the quads (built lazily on the first project/raycast).
 */
import type { BodySurface, CarLayout, SurfacePoint } from '../core/contracts';
import type { Vec3 } from '../core/mesh';
import { findCell, type SurfaceGrid } from './grid';

const wrap01 = (v: number) => v - Math.floor(v);

export function makeSurface(g: SurfaceGrid, layout: CarLayout): BodySurface {
  const { U, V, pos, nrm, us, vs } = g;
  const min: Vec3 = [Infinity, Infinity, Infinity],
    max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3)
    for (let k = 0; k < 3; k++) {
      if (pos[i + k] < min[k]) min[k] = pos[i + k];
      if (pos[i + k] > max[k]) max[k] = pos[i + k];
    }
  // v lines with the wrap point appended
  const vx = new Float64Array(V + 1);
  vx.set(vs);
  vx[V] = 1;

  const evalCell = (i: number, j: number, s: number, t: number): SurfacePoint => {
    const j1 = (j + 1) % V;
    const a = (i * V + j) * 3,
      b = ((i + 1) * V + j) * 3,
      c = ((i + 1) * V + j1) * 3,
      d = (i * V + j1) * 3;
    const w0 = (1 - s) * (1 - t),
      w1 = s * (1 - t),
      w2 = s * t,
      w3 = (1 - s) * t;
    const position: Vec3 = [0, 0, 0],
      normal: Vec3 = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      position[k] = pos[a + k] * w0 + pos[b + k] * w1 + pos[c + k] * w2 + pos[d + k] * w3;
      normal[k] = nrm[a + k] * w0 + nrm[b + k] * w1 + nrm[c + k] * w2 + nrm[d + k] * w3;
    }
    // A cell next to a crisp crease has corner normals that average the two faces: it is flat, so the true face normal is used
    // (offsets along the averaged normal would poke through the edge)
    let spread = 1;
    for (const o of [b, c, d]) spread = Math.min(spread, nrm[a] * nrm[o] + nrm[a + 1] * nrm[o + 1] + nrm[a + 2] * nrm[o + 2]);
    if (g.crisp && spread < 0.82) {
      const e1: Vec3 = [pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]], e2: Vec3 = [pos[d] - pos[b], pos[d + 1] - pos[b + 1], pos[d + 2] - pos[b + 2]];
      const f: Vec3 = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      const m = nrm[a] * f[0] + nrm[a + 1] * f[1] + nrm[a + 2] * f[2] + nrm[c] * f[0] + nrm[c + 1] * f[1] + nrm[c + 2] * f[2] < 0 ? -1 : 1;
      if (Math.hypot(...f) > 1e-12) { normal[0] = f[0] * m; normal[1] = f[1] * m; normal[2] = f[2] * m; }
    }
    const l = Math.hypot(normal[0], normal[1], normal[2]) || 1;
    normal[0] /= l;
    normal[1] /= l;
    normal[2] /= l;
    const u = us[i] + (us[i + 1] - us[i]) * s;
    const v = wrap01(vx[j] + (vx[j + 1] - vx[j]) * t);
    return { position, normal, u, v };
  };

  const pointAt = (u: number, v: number): SurfacePoint => {
    const uu = Math.min(1, Math.max(0, u));
    const vv = wrap01(v);
    const i = findCell(us, uu);
    const j = Math.min(V - 1, findCell(vx, vv));
    const s = Math.min(1, Math.max(0, (uu - us[i]) / Math.max(1e-12, us[i + 1] - us[i])));
    const t = Math.min(1, Math.max(0, (vv - vx[j]) / Math.max(1e-12, vx[j + 1] - vx[j])));
    const p = evalCell(i, j, s, t);
    return { ...p, u: uu, v: vv };
  };

  // ---------------- bucket grid over quads
  let index: { cell: number; nx: number; ny: number; nz: number; start: Int32Array; items: Int32Array } | null = null;
  const build = () => {
    const cell = 0.12;
    const nx = Math.max(1, Math.ceil((max[0] - min[0]) / cell) + 1),
      ny = Math.max(1, Math.ceil((max[1] - min[1]) / cell) + 1),
      nz = Math.max(1, Math.ceil((max[2] - min[2]) / cell) + 1);
    const counts = new Int32Array(nx * ny * nz + 1);
    const ranges: number[] = [];
    const quadCount = (U - 1) * V;
    for (let q = 0; q < quadCount; q++) {
      const i = Math.floor(q / V),
        j = q % V,
        j1 = (j + 1) % V;
      const ids = [i * V + j, (i + 1) * V + j, (i + 1) * V + j1, i * V + j1];
      let x0 = Infinity,
        y0 = Infinity,
        z0 = Infinity,
        x1 = -Infinity,
        y1 = -Infinity,
        z1 = -Infinity;
      for (const id of ids) {
        x0 = Math.min(x0, pos[id * 3]);
        x1 = Math.max(x1, pos[id * 3]);
        y0 = Math.min(y0, pos[id * 3 + 1]);
        y1 = Math.max(y1, pos[id * 3 + 1]);
        z0 = Math.min(z0, pos[id * 3 + 2]);
        z1 = Math.max(z1, pos[id * 3 + 2]);
      }
      const a = [Math.floor((x0 - min[0]) / cell), Math.floor((y0 - min[1]) / cell), Math.floor((z0 - min[2]) / cell)];
      const b = [Math.floor((x1 - min[0]) / cell), Math.floor((y1 - min[1]) / cell), Math.floor((z1 - min[2]) / cell)];
      ranges.push(a[0], a[1], a[2], b[0], b[1], b[2]);
      for (let x = a[0]; x <= b[0]; x++) for (let y = a[1]; y <= b[1]; y++) for (let z = a[2]; z <= b[2]; z++) counts[(x * ny + y) * nz + z]++;
    }
    const start = new Int32Array(nx * ny * nz + 1);
    for (let k = 0; k < nx * ny * nz; k++) start[k + 1] = start[k] + counts[k];
    const fill = start.slice();
    const items = new Int32Array(start[nx * ny * nz]);
    for (let q = 0; q < quadCount; q++) {
      const r = q * 6;
      for (let x = ranges[r]; x <= ranges[r + 3]; x++)
        for (let y = ranges[r + 1]; y <= ranges[r + 4]; y++) for (let z = ranges[r + 2]; z <= ranges[r + 5]; z++) items[fill[(x * ny + y) * nz + z]++] = q;
    }
    index = { cell, nx, ny, nz, start, items };
    return index;
  };

  /** Closest point on triangle (a,b,c) to p; returns barycentrics (wb, wc) and squared distance. */
  const closestTri = (p: Vec3, a: number, b: number, c: number): [number, number, number] => {
    const ax = pos[a],
      ay = pos[a + 1],
      az = pos[a + 2];
    const abx = pos[b] - ax,
      aby = pos[b + 1] - ay,
      abz = pos[b + 2] - az;
    const acx = pos[c] - ax,
      acy = pos[c + 1] - ay,
      acz = pos[c + 2] - az;
    const apx = p[0] - ax,
      apy = p[1] - ay,
      apz = p[2] - az;
    const d1 = abx * apx + aby * apy + abz * apz,
      d2 = acx * apx + acy * apy + acz * apz;
    const dist = (v: number, w: number): [number, number, number] => {
      const qx = ax + abx * v + acx * w - p[0],
        qy = ay + aby * v + acy * w - p[1],
        qz = az + abz * v + acz * w - p[2];
      return [v, w, qx * qx + qy * qy + qz * qz];
    };
    if (d1 <= 0 && d2 <= 0) return dist(0, 0);
    const bpx = p[0] - pos[b],
      bpy = p[1] - pos[b + 1],
      bpz = p[2] - pos[b + 2];
    const d3 = abx * bpx + aby * bpy + abz * bpz,
      d4 = acx * bpx + acy * bpy + acz * bpz;
    if (d3 >= 0 && d4 <= d3) return dist(1, 0);
    const vc = d1 * d4 - d3 * d2;
    if (vc <= 0 && d1 >= 0 && d3 <= 0) return dist(d1 / (d1 - d3), 0);
    const cpx = p[0] - pos[c],
      cpy = p[1] - pos[c + 1],
      cpz = p[2] - pos[c + 2];
    const d5 = abx * cpx + aby * cpy + abz * cpz,
      d6 = acx * cpx + acy * cpy + acz * cpz;
    if (d6 >= 0 && d5 <= d6) return dist(0, 1);
    const vb = d5 * d2 - d1 * d6;
    if (vb <= 0 && d2 >= 0 && d6 <= 0) return dist(0, d2 / (d2 - d6));
    const va = d3 * d6 - d5 * d4;
    if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
      const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
      return dist(1 - w, w);
    }
    const den = 1 / (va + vb + vc);
    return dist(vb * den, vc * den);
  };

  /** Converts a triangle hit on quad q into a surface point. tri 0 = (00,10,11), tri 1 = (00,11,01). */
  const quadPoint = (q: number, tri: number, wb: number, wc: number): SurfacePoint => {
    const i = Math.floor(q / V),
      j = q % V;
    const s = tri === 0 ? wb + wc : wb;
    const t = tri === 0 ? wc : wb + wc;
    return evalCell(i, j, Math.min(1, Math.max(0, s)), Math.min(1, Math.max(0, t)));
  };
  const quadTris = (q: number): [number, number, number, number] => {
    const i = Math.floor(q / V),
      j = q % V,
      j1 = (j + 1) % V;
    return [(i * V + j) * 3, ((i + 1) * V + j) * 3, ((i + 1) * V + j1) * 3, (i * V + j1) * 3];
  };

  const project = (p: Vec3): SurfacePoint => {
    const ix = index ?? build();
    const { cell, nx, ny, nz, start, items } = ix;
    const cx = Math.floor((p[0] - min[0]) / cell),
      cy = Math.floor((p[1] - min[1]) / cell),
      cz = Math.floor((p[2] - min[2]) / cell);
    let best = Infinity;
    let hit: [number, number, number, number] = [0, 0, 0, 0];
    const seen = new Set<number>();
    const maxR = Math.max(nx, ny, nz) + 2;
    for (let r = 0; r <= maxR; r++) {
      // once a hit is closer than the inner boundary of this shell, stop
      if (best < Infinity && (r - 1) * cell > Math.sqrt(best)) break;
      for (let x = cx - r; x <= cx + r; x++)
        for (let y = cy - r; y <= cy + r; y++)
          for (let z = cz - r; z <= cz + r; z++) {
            if (Math.max(Math.abs(x - cx), Math.abs(y - cy), Math.abs(z - cz)) !== r) continue;
            if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) continue;
            const b = (x * ny + y) * nz + z;
            for (let k = start[b]; k < start[b + 1]; k++) {
              const q = items[k];
              if (seen.has(q)) continue;
              seen.add(q);
              const [a, bb, c, d] = quadTris(q);
              const r0 = closestTri(p, a, bb, c);
              if (r0[2] < best) {
                best = r0[2];
                hit = [q, 0, r0[0], r0[1]];
              }
              const r1 = closestTri(p, a, c, d);
              if (r1[2] < best) {
                best = r1[2];
                hit = [q, 1, r1[0], r1[1]];
              }
            }
          }
    }
    return quadPoint(hit[0], hit[1], hit[2], hit[3]);
  };

  const raycast = (origin: Vec3, dir: Vec3): SurfacePoint | null => {
    const ix = index ?? build();
    const { cell, nx, ny, nz, start, items } = ix;
    const l = Math.hypot(dir[0], dir[1], dir[2]);
    if (l < 1e-12) return null;
    const d: Vec3 = [dir[0] / l, dir[1] / l, dir[2] / l];
    // clip to the grid box
    let t0 = 0,
      t1 = Infinity;
    const lo = min,
      hi: Vec3 = [min[0] + nx * cell, min[1] + ny * cell, min[2] + nz * cell];
    for (let k = 0; k < 3; k++) {
      if (Math.abs(d[k]) < 1e-12) {
        if (origin[k] < lo[k] || origin[k] > hi[k]) return null;
      } else {
        let a = (lo[k] - origin[k]) / d[k],
          b = (hi[k] - origin[k]) / d[k];
        if (a > b) [a, b] = [b, a];
        t0 = Math.max(t0, a);
        t1 = Math.min(t1, b);
      }
    }
    if (t0 > t1) return null;
    let t = t0 + 1e-9;
    const p: Vec3 = [origin[0] + d[0] * t, origin[1] + d[1] * t, origin[2] + d[2] * t];
    let x = Math.min(nx - 1, Math.max(0, Math.floor((p[0] - min[0]) / cell))),
      y = Math.min(ny - 1, Math.max(0, Math.floor((p[1] - min[1]) / cell))),
      z = Math.min(nz - 1, Math.max(0, Math.floor((p[2] - min[2]) / cell)));
    const step = [Math.sign(d[0]), Math.sign(d[1]), Math.sign(d[2])];
    const next = (k: number, c: number) => {
      if (step[k] === 0) return Infinity;
      const edge = min[k] + (c + (step[k] > 0 ? 1 : 0)) * cell;
      return (edge - origin[k]) / d[k];
    };
    let tx = next(0, x),
      ty = next(1, y),
      tz = next(2, z);
    const dt = [Math.abs(cell / d[0]), Math.abs(cell / d[1]), Math.abs(cell / d[2])];
    let bestT = Infinity;
    let hit: [number, number, number, number] | null = null;
    const tested = new Set<number>();
    const tri = (q: number, a: number, b: number, c: number, which: number) => {
      // Moller-Trumbore, two-sided
      const e1x = pos[b] - pos[a],
        e1y = pos[b + 1] - pos[a + 1],
        e1z = pos[b + 2] - pos[a + 2];
      const e2x = pos[c] - pos[a],
        e2y = pos[c + 1] - pos[a + 1],
        e2z = pos[c + 2] - pos[a + 2];
      const px = d[1] * e2z - d[2] * e2y,
        py = d[2] * e2x - d[0] * e2z,
        pz = d[0] * e2y - d[1] * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-14) return;
      const inv = 1 / det;
      const sx = origin[0] - pos[a],
        sy = origin[1] - pos[a + 1],
        sz = origin[2] - pos[a + 2];
      const uu = (sx * px + sy * py + sz * pz) * inv;
      if (uu < 0 || uu > 1) return;
      const qx = sy * e1z - sz * e1y,
        qy = sz * e1x - sx * e1z,
        qz = sx * e1y - sy * e1x;
      const vv = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
      if (vv < 0 || uu + vv > 1) return;
      const tt = (e2x * qx + e2y * qy + e2z * qz) * inv;
      if (tt > 1e-9 && tt < bestT) {
        bestT = tt;
        hit = [q, which, uu, vv];
      }
    };
    for (let guard = 0; guard < nx + ny + nz + 3; guard++) {
      const b = (x * ny + y) * nz + z;
      for (let k = start[b]; k < start[b + 1]; k++) {
        const q = items[k];
        if (tested.has(q)) continue;
        tested.add(q);
        const [a, bb, c, dd] = quadTris(q);
        tri(q, a, bb, c, 0);
        tri(q, a, c, dd, 1);
      }
      const tExit = Math.min(tx, ty, tz);
      if (bestT <= tExit) break;
      if (tExit > t1) break;
      if (tx === tExit) {
        x += step[0];
        tx += dt[0];
      } else if (ty === tExit) {
        y += step[1];
        ty += dt[1];
      } else {
        z += step[2];
        tz += dt[2];
      }
      if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) break;
      t = tExit;
    }
    if (!hit) return null;
    const h = hit as [number, number, number, number];
    return quadPoint(h[0], h[1], h[2], h[3]);
  };

  const section = (y: number, n: number): Vec3[] | null => {
    if (y < min[1] || y > max[1] || n < 1) return null;
    // crossing of each v line with the plane y
    const ring: Vec3[] = [];
    for (let j = 0; j < V; j++) {
      let found: Vec3 | null = null;
      for (let i = 0; i < U - 1; i++) {
        const a = (i * V + j) * 3,
          b = ((i + 1) * V + j) * 3;
        const ya = pos[a + 1],
          yb = pos[b + 1];
        if ((ya <= y && yb >= y) || (ya >= y && yb <= y)) {
          const t = Math.abs(yb - ya) < 1e-12 ? 0 : (y - ya) / (yb - ya);
          found = [pos[a] + (pos[b] - pos[a]) * t, y, pos[a + 2] + (pos[b + 2] - pos[a + 2]) * t];
          break;
        }
      }
      if (!found) {
        // line ends before the plane: use its nearest end
        const a = j * 3,
          b = ((U - 1) * V + j) * 3;
        found = Math.abs(pos[a + 1] - y) < Math.abs(pos[b + 1] - y) ? [pos[a], y, pos[a + 2]] : [pos[b], y, pos[b + 2]];
      }
      ring.push(found);
    }
    const out: Vec3[] = [];
    for (let k = 0; k < n; k++) {
      const v = k / n;
      const j = Math.min(V - 1, findCell(vx, v));
      const t = (v - vx[j]) / Math.max(1e-12, vx[j + 1] - vx[j]);
      const a = ring[j],
        b = ring[(j + 1) % V];
      out.push([a[0] + (b[0] - a[0]) * t, y, a[2] + (b[2] - a[2]) * t]);
    }
    return out;
  };

  return { bounds: { min, max }, pointAt, project, raycast, section, layout };
}
