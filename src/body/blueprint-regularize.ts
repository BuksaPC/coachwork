/** Blueprint-only numerical machinery. No topology or slider-body changes. */
import { subdivide } from './subdiv';
import { KH, NS, RING, ROW, ST, type Cage } from './cage';

export const BLUEPRINT_FAIRNESS = 40;
const ORIENT_CAP = 0.03, OC = typeof process !== 'undefined' && process.env?.OC === '0' ? 0 : 1;
/** Successive over-relaxation factor of the fairness solve (plain Gauss-Seidel is 1). */
const OMEGA = 1.4;
/** Smallest smooth-panel bend; intentional creases, wheel wells and cap boundaries are exempt. */
export const MIN_PANEL_RADIUS = 0.05;
export const bandFalloff = (t: number) => Math.abs(t) >= 1 ? 0 : (1 - t * t) ** 2;

/** Screened bi-Laplacian: first differences + crease-aware second differences of OFFSETS, not the template. */
export interface FairSystem { solve(want: Float64Array): Float64Array }

/** The fairness normal equations for one weight field, assembled once (CSR) so a pass loop only re-solves. */
export function fairSystem(weights: Float32Array, cage: Cage, fairness = BLUEPRINT_FAIRNESS): FairSystem {
  const n = NS * KH, diag = new Float64Array(n).fill(0.015), data = new Float64Array(n);
  const matrix: Map<number, number>[] = Array.from({ length: n }, () => new Map());
  const term = (ids: number[], coeff: number[], w: number) => {
    for (let a = 0; a < ids.length; a++) for (let b = 0; b < ids.length; b++) {
      const i = ids[a], j = ids[b], v = w * coeff[a] * coeff[b];
      if (i === j) diag[i] += v;
      else matrix[i].set(j, (matrix[i].get(j) ?? 0) + v);
    }
  };
  for (let s = 0; s < NS; s++) for (let k = 0; k < KH; k++) {
    const i = s * KH + k, q = s * RING + k;
    data[i] = (weights[i] >= 0.999 ? 1600 : 400) * weights[i];
    diag[i] += data[i];
    if (s + 1 < NS) term([i, i + KH], [1, -1], 1);
    if (k + 1 < KH) term([i, i + 1], [1, -1], 1);
    if (s > 0 && s + 1 < NS && cage.sharpU[q] < 1) term([i - KH, i, i + KH], [1, -2, 1], fairness * (1 - cage.sharpU[q]));
    if (k > 0 && k + 1 < KH && cage.sharpV[q] < 1) term([i - 1, i, i + 1], [1, -2, 1], fairness * (1 - cage.sharpV[q]));
  }
  const start = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) start[i + 1] = start[i] + matrix[i].size;
  const col = new Int32Array(start[n]), val = new Float64Array(start[n]);
  for (let i = 0; i < n; i++) { let o = start[i]; for (const [j, a] of matrix[i]) { col[o] = j; val[o++] = a; } }
  // Each pass of the fit re-solves with a slightly corrected right-hand side: start from the previous answer.
  const last = new Float64Array(n);
  return {
    solve(want) {
      const d = new Float64Array(last);
      for (let it = 0; it < 1000; it++) {
        let moved = 0;
        for (let i = 0; i < n; i++) {
          let b = data[i] * want[i];
          for (let o = start[i]; o < start[i + 1]; o++) b -= val[o] * d[col[o]];
          const v = d[i] + OMEGA * (b / diag[i] - d[i]), m = Math.abs(v - d[i]);
          if (m > moved) moved = m;
          d[i] = v;
        }
        if (moved < 2e-7) break;
      }
      last.set(d);
      return d;
    }
  };
}

export function fairField(want: Float64Array, weights: Float32Array, cage: Cage, fairness = BLUEPRINT_FAIRNESS): Float64Array {
  return fairSystem(weights, cage, fairness).solve(want);
}

export function projectPanelBend(pos: Float64Array, a: number, b: number, c: number): void {
  const chord = [0, 1, 2].map((d) => pos[c + d] - pos[a + d]);
  const l = Math.hypot(...chord);
  if (l < 1e-8 || l >= 2 * MIN_PANEL_RADIUS) return;
  const t = [0, 1, 2].reduce((sum, d) => sum + (pos[b + d] - pos[a + d]) * chord[d], 0) / (l * l);
  const foot = chord.map((v, d) => pos[a + d] + v * Math.min(0.98, Math.max(0.02, t)));
  const delta = foot.map((v, d) => pos[b + d] - v), h = Math.hypot(...delta);
  const max = Math.sqrt(MIN_PANEL_RADIUS ** 2 - (l * (Math.min(0.98, Math.max(0.02, t)) - 0.5)) ** 2)
      - Math.sqrt(MIN_PANEL_RADIUS ** 2 - (l / 2) ** 2);
  if (h > max) for (let d = 0; d < 3; d++) pos[b + d] = foot[d] + delta[d] * max / h;
}

/**
 * Height of the row below (k - 1) at the y of node (s, k). The cage rows are slanted in y (upper rows sit further back), so
 * "row k is above row k - 1" must be judged at the same y, not at the same station: a wheel-arch row lifted at one station
 * crosses the next row diagonally otherwise and folds the flank. Falls back to the same station without a bracket.
 */
export function rowBelowZ(pos: ArrayLike<number>, s: number, k: number): number {
  const p = (t: number, r: number, c: number) => (t * RING + r) * 3 + c;
  const yb = pos[p(s, k, 1)];
  let found = false, z = -Infinity;
  for (let t = Math.max(3, s - 6); t < Math.min(NS - 4, s + 6); t++) { // cap stations are faces, not flank rows
    const y0 = pos[p(t, k - 1, 1)], y1 = pos[p(t + 1, k - 1, 1)];
    if (y1 - y0 < 1e-9 || yb < y0 || yb > y1) continue;
    found = true;
    z = Math.max(z, pos[p(t, k - 1, 2)] + (pos[p(t + 1, k - 1, 2)] - pos[p(t, k - 1, 2)]) * (yb - y0) / (y1 - y0));
  }
  return found ? z : pos[p(s, k - 1, 2)];
}

/** Exact projection of a half-cage onto the feasible set, mirrored afterwards (also repairs old saved fits). */
export function constrainBlueprint(cage: Cage, pos: Float64Array): void {
  const p = (s: number, k: number, c: number) => (s * RING + k) * 3 + c;
  const arch = (s: number) => s >= ST.fArch0 && s <= ST.fArch1 || s >= ST.rArch0 && s <= ST.rArch1;
  // Limit the sag of each smooth triple to that of a circle of the minimum radius. Projection is local, never
  // globally easing every fitted curve because of one bad cell. Only non-creased panel interiors participate.
  for (let pass = 0; pass < 8; pass++) {
    for (let s = 4; s < NS - 4; s++) for (let k = ROW.rocker; k < KH - 1; k++) {
      if (arch(s) && k <= ROW.rocker) continue;
      const q = s * RING + k;
      if (cage.sharpU[q] < 0.5) projectPanelBend(pos, p(s - 1, k, 0), p(s, k, 0), p(s + 1, k, 0));
      if (cage.sharpV[q] < 0.5) projectPanelBend(pos, p(s, k - 1, 0), p(s, k, 0), p(s, k + 1, 0));
    }
    for (let s = 0; s < NS; s++) {
      for (let k = 0; k < KH; k++) {
        const i = p(s, k, 0);
        pos[i] = Math.abs(cage.pos[i]) < 1e-9 || k === 0 || k === KH - 1 ? 0 : Math.max(0, pos[i]);
      }
      // Flank order. Wheel-well floor/liner rows deliberately double back and are not flank panels.
      for (let k = ROW.rocker; s >= 3 && s < NS - 3 && k <= ROW.belt; k++) {
        const a = p(s, k - 1, 2), b = p(s, k, 2);
        const gap = Math.min(0.012, Math.max(0, cage.pos[b] - cage.pos[a]));
        const lower = rowBelowZ(pos, s, k);
        if (pos[b] < lower + gap) pos[b] = lower + gap;
        // Cell orientation (what the fold test sees): the row also has to clear the line the row below climbs along towards the
        // next station, over the y distance between the two rows; the mirrored side of the same cell measures the upper row's
        // own slope instead. Bounded so a steep arch edge cannot ratchet the rows up.
        if (OC > 0 && k > ROW.rocker && s + 1 < NS) {
          const dyk = pos[b - 1] - pos[a - 1], dys = pos[p(s + 1, k - 1, 1)] - pos[a - 1], dysUp = pos[p(s + 1, k, 1)] - pos[b - 1];
          if (dyk > 0 && dys > 1e-6) {
            const slope = (pos[p(s + 1, k - 1, 2)] - pos[a]) / dys;
            if (slope > 0) pos[b] = Math.max(pos[b], pos[a] + Math.min(ORIENT_CAP, slope * dyk));
          }
          if (dyk > 0 && dysUp > 1e-6) {
            const r = dyk / dysUp;
            pos[b] = Math.max(pos[b], Math.min((pos[a] + r * pos[p(s + 1, k, 2)]) / (1 + r), pos[a] + ORIENT_CAP));
          }
        }
      }
      // Preserve each reference section's x ordering (including its intentional maximum-width row), not an
      // assumption that every row up to the roof grows wider. Pair projection preserves the local mean.
      for (let k = 1; k < KH; k++) {
        const a = p(s, k - 1, 0), b = p(s, k, 0), delta = cage.pos[b] - cage.pos[a];
        if (Math.abs(delta) < 1e-8) continue;
        const sign = Math.sign(delta), miss = sign * (pos[b] - pos[a]);
        if (miss < 0) {
          if (k === 1) pos[b] = pos[a];
          else if (k === KH - 1) pos[a] = pos[b];
          else { const m = (pos[a] + pos[b]) / 2; pos[a] = m; pos[b] = m; }
        }
      }
    }
  }
  // Finish the order projection exactly: reference widths give a topological ordering of the pair constraints.
  // This removes the tiny residual left by alternating mean-preserving projections, even for extreme old fits.
  for (let s = 0; s < NS; s++) {
    const rows = Array.from({ length: KH }, (_, k) => k).sort((a, b) => cage.pos[p(s, a, 0)] - cage.pos[p(s, b, 0)]);
    for (const k of rows) for (const neighbour of [k - 1, k + 1]) {
      if (neighbour < 0 || neighbour >= KH) continue;
      const a = p(s, k, 0), b = p(s, neighbour, 0);
      if (cage.pos[b] > cage.pos[a] + 1e-8) pos[b] = Math.max(pos[b], pos[a]);
    }
  }
  for (let s = 0; s < NS; s++) for (let k = 1; k < KH - 1; k++) {
    const a = p(s, k, 0), b = p(s, RING - k, 0);
    pos[b] = -pos[a]; pos[b + 1] = pos[a + 1]; pos[b + 2] = pos[a + 2];
  }
}

/** Project in-place and bake the feasible result into the persisted half-cage offsets. */
export function constrainOffsets(cage: Cage, offsets: number[], strength = 1, unfold = true): void {
  if (strength <= 0) return;
  const pos = new Float64Array(cage.pos);
  for (let s = 0; s < NS; s++) for (let k = 0; k < KH; k++) for (let c = 0; c < 3; c++)
    pos[(s * RING + k) * 3 + c] += offsets[(s * KH + k) * 3 + c] * strength;
  constrainBlueprint(cage, pos);
  for (let s = 0; s < NS; s++) for (let k = 0; k < KH; k++) for (let c = 0; c < 3; c++)
    offsets[(s * KH + k) * 3 + c] = (pos[(s * RING + k) * 3 + c] - cage.pos[(s * RING + k) * 3 + c]) / strength;
  if (unfold) projectBlueprintFolds(cage, offsets, strength);
}

/** Local feasibility projection on the refined surface. Attenuate only offending cells and their support, never
 * weaken every target because of one nose/arch cell. The old global strength fallback is a final diagnostic only. */
function projectBlueprintFolds(cage: Cage, offsets: number[], strength: number): void {
  const base = subdivide({ ...cage, U: NS, V: RING }, 1);
  const cross = (p: Float64Array, a: number, b: number, c: number) => {
    const u = [0, 1, 2].map((d) => p[b + d] - p[a + d]), v = [0, 1, 2].map((d) => p[c + d] - p[a + d]);
    return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  };
  for (let pass = 0; pass < 24; pass++) {
    const pos = new Float64Array(cage.pos);
    for (let s = 0; s < NS; s++) for (let k = 0; k < KH; k++) for (const side of k === 0 || k === KH - 1 ? [1] : [1, -1]) {
      const j = side > 0 ? k : RING - k;
      for (let c = 0; c < 3; c++) pos[(s * RING + j) * 3 + c] += offsets[(s * KH + k) * 3 + c] * strength * (c === 0 ? side : 1);
    }
    const g = subdivide({ ...cage, U: NS, V: RING, pos }, 1), affected = new Map<number, number>();
    for (let i = 0; i < g.U - 1; i++) for (let j = 0; j < g.V / 2; j++) {
      const a = (i * g.V + j) * 3, b = a + g.V * 3, c = a + 3;
      const n = cross(base.pos, a, b, c), m = cross(g.pos, a, b, c);
      if (n.reduce((sum, v, d) => sum + v * m[d], 0) >= -1e-10 || Math.hypot(...n) <= 1.5e-3 || Math.hypot(...m) <= 1.5e-3) continue;
      for (let s = Math.max(0, Math.floor(i / 2) - 1); s <= Math.min(NS - 1, Math.ceil((i + 1) / 2) + 1); s++)
        for (let k = Math.max(0, Math.floor(j / 2) - 1); k <= Math.min(KH - 1, Math.ceil((j + 1) / 2) + 1); k++) {
          const w = bandFalloff((s - (i + 0.5) / 2) / 2.5) * bandFalloff((k - (j + 0.5) / 2) / 2.5);
          const idx = s * KH + k; affected.set(idx, Math.max(w, affected.get(idx) ?? 0));
        }
    }
    if (!affected.size) break;
    for (const [i, w] of affected) for (let c = 0; c < 3; c++) offsets[i * 3 + c] *= 1 - 0.25 * w;
    constrainOffsets(cage, offsets, strength, false);
  }
}

/** Project packaging inequalities on the actual subdivision surface. Corrections use the subdivision support
 * rather than a wide heuristic lift: already-valid neighbouring profile targets must not be raised too. */
export function constrainPackaging(cage: Cage, offsets: number[], floors: readonly { y0: number; y1: number; z: number }[]): void {
  if (!floors.length) return;
  for (let pass = 0; pass < 8; pass++) {
    const pos = new Float64Array(cage.pos);
    for (let s = 0; s < NS; s++) for (let k = 0; k < KH; k++) for (const side of k === 0 || k === KH - 1 ? [1] : [1, -1]) {
      const j = side > 0 ? k : RING - k;
      for (let c = 0; c < 3; c++) pos[(s * RING + j) * 3 + c] += offsets[(s * KH + k) * 3 + c] * (c === 0 ? side : 1);
    }
    const g = subdivide({ ...cage, U: NS, V: RING, pos }, 2);
    let worst = 0;
    for (let s = 3; s < NS - 3; s++) for (let k = ROW.roofSide; k < KH; k++) {
      const i = ((s * 4) * g.V + k * 4) * 3;
      let lift = 0;
      for (const floor of floors) if (g.pos[i + 1] >= floor.y0 && g.pos[i + 1] <= floor.y1) lift = Math.max(lift, floor.z - g.pos[i + 2]);
      offsets[(s * KH + k) * 3 + 2] += lift * 1.1;
      worst = Math.max(worst, lift);
    }
    if (worst < 0.0001) break;
    constrainOffsets(cage, offsets);
  }
}

/** Independent diagnostic: second-difference RMS/max of offsets across smooth, non-creased panels (metres). */
export function blueprintFairness(cage: Cage, offsets: ArrayLike<number>): { rms: number; max: number } {
  let sum = 0, max = 0, n = 0;
  for (let s = 3; s < NS - 3; s++) for (let k = ROW.rocker; k < KH - 1; k++) {
    const i = (s * KH + k) * 3, q = s * RING + k;
    for (const [step, sharp] of [[KH * 3, cage.sharpU[q]], [3, cage.sharpV[q]]]) {
      if (sharp >= 1) continue;
      const d = Math.hypot(...[0, 1, 2].map((c) => offsets[i - step + c] - 2 * offsets[i + c] + offsets[i + step + c]));
      sum += d * d; max = Math.max(max, d); n++;
    }
  }
  return { rms: Math.sqrt(sum / (n || 1)), max };
}
