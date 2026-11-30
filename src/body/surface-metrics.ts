/** Objective outer-skin smoothness of a built surface grid: normal-angle jumps, curvature change, concave pockets, by region. */
import type { SurfaceGrid } from './grid';
import { ST } from './cage';

export interface RegionQuality { p95Jump: number; maxJump: number; p95DH: number; dents: number; worstDent: number }
export type RegionName = 'hood' | 'roof' | 'nose' | 'tail';
export type RegionMetrics = Record<RegionName, RegionQuality>;

const REGIONS: Record<RegionName, { s: [number, number]; k: [number, number] }> = {
  hood: { s: [ST.hoodFront + 0.5, ST.cowl - 1], k: [10.5, 13] },
  roof: { s: [ST.header + 1, ST.roofEnd - 1], k: [10.5, 13] },
  nose: { s: [1.5, 5], k: [4, 13] },
  tail: { s: [ST.deckStart, 39.5], k: [10.5, 13] }
};
/** A concave pocket: mean curvature below this (1/m) with the outward normal. Presets stay above it on these regions. */
export const DENT_H = -0.6;

export function regionMetrics(grid: SurfaceGrid, only?: RegionName[]): RegionMetrics {
  const { U, V, pos, nrm } = grid, f = (U - 1) / 41;
  const P = (i: number, j: number) => { const q = (i * V + j) * 3; return [pos[q], pos[q + 1], pos[q + 2]]; };
  const N = (i: number, j: number) => { const q = (i * V + j) * 3; return [nrm[q], nrm[q + 1], nrm[q + 2]]; };
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const sub = (a: number[], b: number[]) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const ang = (a: number[], b: number[]) => Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * 180 / Math.PI;
  const kap = (i0: number, j0: number, i1: number, j1: number) => {
    const c = sub(P(i1, j1), P(i0, j0)), l = Math.hypot(c[0], c[1], c[2]) || 1;
    return dot(sub(N(i1, j1), N(i0, j0)), c) / (l * l);
  };
  const H = (i: number, j: number) => (kap(i - 1, j, i + 1, j) + kap(i, j - 1, i, j + 1)) / 2;
  const out = {} as RegionMetrics;
  for (const name of (only ?? Object.keys(REGIONS)) as RegionName[]) {
    const r = REGIONS[name];
    const i0 = Math.ceil(r.s[0] * f), i1 = Math.min(U - 2, Math.floor(r.s[1] * f)), j0 = Math.ceil(r.k[0] * f), j1 = Math.floor(r.k[1] * f);
    const jumps: number[] = []; const dhs: number[] = []; const pocket = new Set<number>(); let worst = 0;
    for (let i = Math.max(1, i0); i <= i1; i++) for (let j = j0; j <= j1; j++) {
      if (i + 1 <= i1) jumps.push(ang(N(i, j), N(i + 1, j)));
      if (j + 1 <= j1) jumps.push(ang(N(i, j), N(i, j + 1)));
      const h = H(i, j);
      if (i + 1 <= i1) dhs.push(Math.abs(H(i + 1, j) - h) / (Math.hypot(...sub(P(i + 1, j), P(i, j))) || 1));
      if (j + 1 <= j1) dhs.push(Math.abs(H(i, j + 1) - h) / (Math.hypot(...sub(P(i, j + 1), P(i, j))) || 1));
      if (h < DENT_H) { pocket.add(i * V + j); worst = Math.min(worst, h); }
    }
    // connected pockets
    let dents = 0; const seen = new Set<number>();
    for (const c of pocket) if (!seen.has(c)) {
      dents++; const q = [c]; seen.add(c);
      while (q.length) { const x = q.pop()!, xi = Math.floor(x / V), xj = x % V; for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const y = (xi + a) * V + xj + b; if (pocket.has(y) && !seen.has(y)) { seen.add(y); q.push(y); } } }
    }
    jumps.sort((a, b) => a - b); dhs.sort((a, b) => a - b);
    out[name] = { p95Jump: jumps[Math.floor(jumps.length * 0.95)] ?? 0, maxJump: jumps[jumps.length - 1] ?? 0, p95DH: dhs[Math.floor(dhs.length * 0.95)] ?? 0, dents, worstDent: worst };
  }
  return out;
}

/**
 * Concave step of the centre profile at the tail cap, in degrees (largest turn at one vertex).
 *
 * The tail cap (last station) is a ring collapsed onto the centre plane, so the profile over the top of the tailgate runs down
 * the centre column and on over the cap ring: one polyline in the centre plane. When the fit lifts the tailgate but the cap stays
 * where the slider body put it, the profile falls steeply into the cap and turns rearwards in one vertex; the whole ring fans
 * out of that point, so it reads as a round dimple (a bullseye in the Zebra view) just below the rear glass. A smooth tail
 * turns convexly there (presets: 0, a rounded deck edge) or at most a few degrees concavely.
 */
export function tailCapConcavity(grid: SurfaceGrid, stations = 4, ring = 14): number {
  const { U, V, pos } = grid, top = V / 2;
  const P = (i: number, j: number): [number, number] => [pos[(i * V + j) * 3 + 1], pos[(i * V + j) * 3 + 2]];
  const pts: [number, number][] = [];
  for (let i = U - 1 - stations; i < U; i++) pts.push(P(i, top));
  for (let d = 1; d <= ring; d++) pts.push(P(U - 1, top - d));
  let worst = 0;
  for (let k = 1; k < pts.length - 1; k++) {
    const a = pts[k - 1], b = pts[k], c = pts[k + 1];
    const u = [b[0] - a[0], b[1] - a[1]], v = [c[0] - b[0], c[1] - b[1]];
    const lu = Math.hypot(u[0], u[1]), lv = Math.hypot(v[0], v[1]);
    if (lu < 1e-7 || lv < 1e-7 || u[0] * v[1] - u[1] * v[0] <= 0) continue; // convex turns are a rounded edge, not a dimple
    worst = Math.max(worst, Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (lu * lv)))) * 180 / Math.PI);
  }
  return worst;
}
