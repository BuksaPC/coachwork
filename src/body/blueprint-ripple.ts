/**
 * Low-amplitude waviness detector on the evaluated surface. Complements the fold/dent/crease checks (which need large
 * turns): along every grid row and station line the surface is band-passed (fine Gaussian minus coarse Gaussian, in
 * arc length, breaking the line at deliberate crease vertices). A ripple is a run of three alternating-sign extremes of
 * the normal band-pass signal that all exceed the amplitude threshold inside one ~30 cm window; plain curvature or a
 * single S-bend does not alternate that way.
 */
import type { Vec3 } from '../core/mesh';
import type { SurfaceGrid } from './grid';

export interface RippleHit { i: number; j: number; amp: number; dir: 'row' | 'station'; position: Vec3 }
export interface RippleOptions {
  include?: (i: number, j: number) => boolean;
  /** Peak band-pass amplitude in metres that counts as visible waviness. */
  minAmp?: number;
  fine?: number; coarse?: number; window?: number;
  /** Slider-only surface of the same topology: only waviness the fit adds on top of it is reported. */
  ref?: SurfaceGrid;
}
export const RIPPLE_MIN_AMP = 0.0012;

function gauss(s: number[], v: number[][], alive: boolean[], sigma: number, out: number[][]) {
  const n = s.length, r = 3 * sigma;
  for (let k = 0; k < n; k++) {
    if (!alive[k]) continue;
    let w = 0; const acc = [0, 0, 0];
    for (let m = k; m >= 0 && s[k] - s[m] <= r; m--) {
      if (m !== k && !alive[m + 1]) break; // do not smooth across a break
      if (!alive[m]) break;
      const q = Math.exp(-0.5 * ((s[k] - s[m]) / sigma) ** 2); w += q; for (let c = 0; c < 3; c++) acc[c] += q * v[m][c];
    }
    for (let m = k + 1; m < n && s[m] - s[k] <= r; m++) {
      if (!alive[m] || !alive[m - 1]) break;
      const q = Math.exp(-0.5 * ((s[m] - s[k]) / sigma) ** 2); w += q; for (let c = 0; c < 3; c++) acc[c] += q * v[m][c];
    }
    out[k] = [acc[0] / w, acc[1] / w, acc[2] / w];
  }
}

/** Band-pass normal signal along one polyline; `alive[k]` false marks a break (crease / excluded vertex). */
export function bandSignal(pts: Vec3[], nrm: Vec3[], alive: boolean[], fine: number, coarse: number): number[] {
  const n = pts.length, s = [0];
  for (let k = 1; k < n; k++) s.push(s[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1], pts[k][2] - pts[k - 1][2]));
  const a: number[][] = new Array(n), b: number[][] = new Array(n);
  gauss(s, pts, alive, fine, a); gauss(s, pts, alive, coarse, b);
  const sig = new Array(n).fill(0);
  for (let k = 0; k < n; k++) if (alive[k] && a[k] && b[k]) sig[k] = (a[k][0] - b[k][0]) * nrm[k][0] + (a[k][1] - b[k][1]) * nrm[k][1] + (a[k][2] - b[k][2]) * nrm[k][2];
  // edge samples (within one coarse sigma of a break or end) are unreliable: zero them
  for (let k = 0; k < n; k++) {
    if (!alive[k]) { sig[k] = 0; continue; }
    for (let m = k; m >= 0; m--) { if (s[k] - s[m] > coarse) break; if (!alive[m] || m === 0) { sig[k] = 0; break; } }
    for (let m = k; m < n && sig[k] !== 0; m++) { if (s[m] - s[k] > coarse) break; if (!alive[m] || m === n - 1) { sig[k] = 0; break; } }
  }
  return Array.from({ length: n }, (_, k) => sig[k]);
}

/** Alternating extremes of a signal -> ripple runs; returns [index, amplitude] of the weakest-link amplitude per run. */
export function rippleRuns(sig: number[], s: number[], minAmp: number, window: number): [number, number][] {
  const ext: { k: number; v: number }[] = [];
  for (let k = 1; k < sig.length - 1; k++) {
    if ((sig[k] > sig[k - 1] && sig[k] >= sig[k + 1]) || (sig[k] < sig[k - 1] && sig[k] <= sig[k + 1])) {
      if (Math.abs(sig[k]) >= minAmp) {
        const last = ext[ext.length - 1];
        if (last && Math.sign(last.v) === Math.sign(sig[k])) { if (Math.abs(sig[k]) > Math.abs(last.v)) ext[ext.length - 1] = { k, v: sig[k] }; } else ext.push({ k, v: sig[k] });
      }
    }
  }
  const out: [number, number][] = [];
  for (let e = 0; e + 2 < ext.length; e++) {
    if (s[ext[e + 2].k] - s[ext[e].k] > window) continue;
    // the run must truly alternate with no unqualified swing in between (zero-crossings between them are implicit)
    const amp = Math.min(Math.abs(ext[e].v), Math.abs(ext[e + 1].v), Math.abs(ext[e + 2].v));
    out.push([ext[e + 1].k, amp]);
  }
  return out;
}

export function rippleScan(g: SurfaceGrid, opt: RippleOptions = {}): RippleHit[] {
  const { U, V } = g, minAmp = opt.minAmp ?? RIPPLE_MIN_AMP;
  // two scales: ~10-30 cm ripples and ~25-60 cm swells (mid-scale waviness reads in shading as much as fine ripple)
  const scales: [number, number, number][] = opt.fine ? [[opt.fine, opt.coarse ?? 0.1, opt.window ?? 0.4]] : [[0.03, 0.1, 0.4], [0.045, 0.14, 0.55]];
  const hits: RippleHit[] = [];
  const P = (i: number, j: number): Vec3 => { const p = (i * V + ((j % V) + V) % V) * 3; return [g.pos[p], g.pos[p + 1], g.pos[p + 2]]; };
  const N = (i: number, j: number): Vec3 => { const p = (i * V + ((j % V) + V) % V) * 3; return [g.nrm[p], g.nrm[p + 1], g.nrm[p + 2]]; };
  const inc = (i: number, j: number) => !opt.include || opt.include(i, ((j % V) + V) % V);
  // sharp vertices of the subdivided grid: rows (sharpV) and stations (sharpU) are deliberate creases
  const sharp = (i: number, j: number) => ((g.sharpU?.[i * V + j] ?? 0) > 0) || ((g.sharpV?.[i * V + j] ?? 0) > 0);
  const scan = (idx: number[][], dir: 'row' | 'station') => {
    const pts = idx.map(([i, j]) => P(i, j)), nrm = idx.map(([i, j]) => N(i, j));
    const alive = idx.map(([i, j]) => inc(i, j) && !sharp(i, j));
    const s = [0]; for (let k = 1; k < pts.length; k++) s.push(s[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1], pts[k][2] - pts[k - 1][2]));
   for (const [fine, coarse, window] of scales) {
    const sig = bandSignal(pts, nrm, alive, fine, coarse);
    if (opt.ref) {
      const r = opt.ref, rp = idx.map(([i, j]) => { const p = (i * V + ((j % V) + V) % V) * 3; return [r.pos[p], r.pos[p + 1], r.pos[p + 2]] as Vec3; });
      const rs = bandSignal(rp, nrm, alive, fine, coarse);
      for (let k = 0; k < sig.length; k++) sig[k] -= rs[k];
    }
    for (const [k, amp] of rippleRuns(sig, s, minAmp, window)) hits.push({ i: idx[k][0], j: idx[k][1], amp, dir, position: pts[k] });
   }
  };
  // left half only (the surface is symmetric apart from the cap seams)
  for (let i = 1; i < U - 1; i++) scan(Array.from({ length: V / 2 + 1 }, (_, j) => [i, j]), 'row');
  for (let j = 1; j < V / 2; j++) scan(Array.from({ length: U - 2 }, (_, i) => [i + 1, j]), 'station');
  return hits;
}
