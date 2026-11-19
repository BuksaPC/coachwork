/**
 * Shape pipeline: sliders -> cage -> Catmull-Clark -> sculpt offsets -> wheel clearance -> final grid.
 */
import type { CarDesign, SculptLayer } from '../core/design';
import { buildCage, KH, NS, RING, type Cage } from './cage';
import { bodyPreset } from './params';
import { subdivide } from './subdiv';
import { gridFrames, gridNormals, pushClear, type SurfaceGrid } from './grid';

/** Subdivision level the sculpt layer is stored at. */
export const SCULPT_LEVEL = 2;
export const TOPOLOGY = `cw-body-1:${NS}x${RING}:L${SCULPT_LEVEL}`;

export const gridSize = (level: number) => ({ U: (NS - 1) * (1 << level) + 1, V: RING * (1 << level) });

// Fixed u per station and v per ring index (part of the topology: panel cuts and fixtures refer to them).
// Frozen from arc lengths of the reference coupe so that u/v are roughly proportional to distance.
let UV: { su: Float64Array; sv: Float64Array } | null = null;
export function stationUV(): { su: Float64Array; sv: Float64Array } {
  if (UV) return UV;
  const cage = buildCage(bodyPreset('coupe'), {});
  const p = cage.pos;
  const su = new Float64Array(NS);
  // u: arc length along the character line row (k=6), left side
  let acc = 0;
  for (let s = 1; s < NS; s++) {
    const a = ((s - 1) * RING + 6) * 3,
      b = (s * RING + 6) * 3;
    acc += Math.hypot(p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]) + 0.004;
    su[s] = acc;
  }
  for (let s = 0; s < NS; s++) su[s] /= acc;
  // v: arc length around the left half of a mid-cabin section
  const s0 = 20;
  const half = new Float64Array(KH);
  acc = 0;
  for (let k = 1; k < KH; k++) {
    const a = (s0 * RING + k - 1) * 3,
      b = (s0 * RING + k) * 3;
    acc += Math.hypot(p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]) + 0.01;
    half[k] = acc;
  }
  const sv = new Float64Array(RING);
  for (let k = 0; k < KH; k++) {
    sv[k] = (0.5 * half[k]) / acc;
    if (k > 0 && k < KH - 1) sv[RING - k] = 1 - sv[k];
  }
  UV = { su, sv };
  return UV;
}

/** Parameters of the subdivided grid lines at a level. */
export function lineParams(level: number): { us: Float64Array; vs: Float64Array } {
  const { su, sv } = stationUV();
  const f = 1 << level;
  const { U, V } = gridSize(level);
  const us = new Float64Array(U);
  for (let i = 0; i < U; i++) {
    const s = Math.floor(i / f),
      t = (i % f) / f;
    us[i] = s >= NS - 1 ? 1 : su[s] + (su[s + 1] - su[s]) * t;
  }
  const vs = new Float64Array(V);
  for (let j = 0; j < V; j++) {
    const m = Math.floor(j / f),
      t = (j % f) / f;
    const a = sv[m],
      b = m + 1 >= RING ? 1 : sv[m + 1];
    vs[j] = a + (b - a) * t;
  }
  return { us, vs };
}

export interface ShapeBuild {
  cage: Cage;
  level: number;
  /** Unsculpted subdivided surface and its sculpt frames (at `level`). */
  base: Float64Array;
  frames: Float64Array;
  grid: SurfaceGrid;
  sculptApplied: boolean;
  pushed: number;
  warnings: string[];
}

/** Upsamples level-2 offsets (in local frame) to a finer level by bilinear interpolation in grid index space. */
function offsetsAtLevel(layer: SculptLayer, level: number): Float64Array | null {
  const keys = Object.keys(layer.offsets);
  if (!keys.length) return null;
  const s = gridSize(SCULPT_LEVEL);
  const src = new Float64Array(s.U * s.V * 3);
  for (const k of keys) {
    const idx = Number(k);
    const o = layer.offsets[k];
    if (!Number.isInteger(idx) || idx < 0 || idx >= s.U * s.V || !Array.isArray(o)) continue;
    for (let c = 0; c < 3; c++) src[idx * 3 + c] = Number.isFinite(o[c]) ? o[c] : 0;
  }
  if (level === SCULPT_LEVEL) return src;
  const d = gridSize(level);
  const out = new Float64Array(d.U * d.V * 3);
  const f = Math.pow(2, level - SCULPT_LEVEL);
  for (let i = 0; i < d.U; i++) {
    const fi = i / f;
    const i0 = Math.min(s.U - 1, Math.floor(fi)),
      i1 = Math.min(s.U - 1, i0 + 1),
      ti = fi - i0;
    for (let j = 0; j < d.V; j++) {
      const fj = j / f;
      const j0 = Math.floor(fj) % s.V,
        j1 = (j0 + 1) % s.V,
        tj = fj - Math.floor(fj);
      for (let c = 0; c < 3; c++) {
        const a = src[(i0 * s.V + j0) * 3 + c] * (1 - tj) + src[(i0 * s.V + j1) * 3 + c] * tj;
        const b = src[(i1 * s.V + j0) * 3 + c] * (1 - tj) + src[(i1 * s.V + j1) * 3 + c] * tj;
        out[(i * d.V + j) * 3 + c] = a * (1 - ti) + b * ti;
      }
    }
  }
  return out;
}

export function buildShape(design: CarDesign, level: number): ShapeBuild {
  const cage = buildCage(design.body.values, design.wheels);
  const warnings = [...cage.info.warnings];
  const sub = subdivide({ U: NS, V: RING, pos: cage.pos, sharpU: cage.sharpU, sharpV: cage.sharpV }, level);
  const { U, V } = sub;
  const base = sub.pos;
  const baseN = gridNormals(base, U, V);
  const frames = gridFrames(base, baseN, U, V);
  const pos = new Float64Array(base);
  let sculptApplied = false;
  const layer = design.body.sculpt;
  if (layer && layer.offsets && Object.keys(layer.offsets).length) {
    if (layer.topology !== TOPOLOGY) warnings.push(`Sculpt layer topology "${layer.topology}" does not match "${TOPOLOGY}"; sculpt ignored`);
    else {
      const off = offsetsAtLevel(layer, level);
      if (off) {
        for (let v = 0; v < U * V; v++) {
          const a = off[v * 3],
            b = off[v * 3 + 1],
            c = off[v * 3 + 2];
          if (a === 0 && b === 0 && c === 0) continue;
          const q = v * 9;
          pos[v * 3] += frames[q] * a + frames[q + 3] * b + frames[q + 6] * c;
          pos[v * 3 + 1] += frames[q + 1] * a + frames[q + 4] * b + frames[q + 7] * c;
          pos[v * 3 + 2] += frames[q + 2] * a + frames[q + 5] * b + frames[q + 8] * c;
        }
        sculptApplied = true;
      }
    }
  }
  const pushed = pushClear(pos, cage.info.arches);
  const nrm = sculptApplied || pushed ? gridNormals(pos, U, V) : baseN;
  const { us, vs } = lineParams(level);
  return { cage, level, base, frames, grid: { U, V, pos, nrm, us, vs }, sculptApplied, pushed, warnings };
}
