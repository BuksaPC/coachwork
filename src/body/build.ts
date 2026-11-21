import { applyBodyLines } from './lines';
/**
 * Shape pipeline: sliders -> cage -> Catmull-Clark -> sculpt offsets -> wheel clearance -> final grid.
 */
import { constrainTub, tubHalfWidth } from './open-wheel';
import type { CarDesign, SculptLayer } from '../core/design';
import { combineSculpt } from './sculpt-layers';
import { buildCage, KH, NS, RING, type Cage } from './cage';
import { bodyPreset } from './params';
import { subdivide } from './subdiv';
import { gridFrames, gridNormals, pushClear, type SurfaceGrid } from './grid';
import { SCULPT_LEVEL, TOPOLOGY, gridSize } from './sculpt-topology';

export { SCULPT_LEVEL, TOPOLOGY, gridSize } from './sculpt-topology';

// Fixed u per station and v per ring index (part of the topology: panel cuts and fixtures refer to them).
// Computed once from the reference coupe to follow the conventions of the contract (and the mock surface the
// other modules were developed against): u ~ (y - front) / length, v ~ angle around the section centre
// (0 bottom, 0.25 left side, 0.5 roof).
let UV: { su: Float64Array; sv: Float64Array } | null = null;
export function stationUV(): { su: Float64Array; sv: Float64Array } {
  if (UV) return UV;
  const cage = buildCage(bodyPreset('coupe'), {});
  const p = cage.pos;
  const { yF, yR } = cage.info;
  const L = yR - yF;
  const su = new Float64Array(NS);
  for (let s = 3; s <= NS - 4; s++) {
    let y = 0;
    for (const k of [5, 6, 7, 8]) y += p[(s * RING + k) * 3 + 1];
    su[s] = (y / 4 - yF) / L;
  }
  su[0] = 0;
  su[1] = 0.008;
  su[2] = 0.02;
  su[NS - 1] = 1;
  su[NS - 2] = 0.992;
  su[NS - 3] = 0.98;
  for (let s = 3; s <= NS - 4; s++) su[s] = Math.max(su[s], su[s - 1] + 0.004);
  for (let s = NS - 4; s >= 3; s--) su[s] = Math.min(su[s], su[s + 1] - 0.004);
  // v: angle around the centre of a mid-cabin section
  const s0 = 20;
  const zc = (p[(s0 * RING) * 3 + 2] + p[(s0 * RING + KH - 1) * 3 + 2]) / 2;
  const sv = new Float64Array(RING);
  for (let k = 0; k < KH; k++) {
    const x = p[(s0 * RING + k) * 3],
      z = p[(s0 * RING + k) * 3 + 2];
    let v = k === 0 ? 0 : k === KH - 1 ? 0.5 : 0.25 + Math.atan2(z - zc, Math.max(1e-6, x)) / (2 * Math.PI);
    if (k > 0) v = Math.max(v, sv[k - 1] + 0.006);
    sv[k] = Math.min(v, 0.5 - 0.006 * (KH - 1 - k));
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
  const sourceLayers = [design.body.sculpt, ...(design.body.morphs ?? []).map((m) => m.layer)];
  for (const l of sourceLayers) {
    if (l && Object.keys(l.offsets ?? {}).length && l.topology !== TOPOLOGY) warnings.push(`Sculpt/morph topology "${l.topology}" does not match "${TOPOLOGY}"; layer ignored`);
  }
  const layer = combineSculpt(design.body, TOPOLOGY);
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
  const params = lineParams(level);
  if (design.body.lines?.length && applyBodyLines({ U, V, pos, nrm: gridNormals(pos, U, V), us: params.us, vs: params.vs }, design.body.lines)) sculptApplied = true;
  if (cage.info.openWheels) constrainTub(pos, tubHalfWidth(cage.info.values, design.wheels));
  // Local orientation reversals are a conservative fold / self-intersection warning, not a solid validator.
  if (sculptApplied) {
    let folds = 0;
    for (let i = 0; i < U - 1; i++) for (let j = 0; j < V; j++) {
      const a = (i * V + j) * 3, b = ((i + 1) * V + j) * 3, c = (i * V + (j + 1) % V) * 3;
      const cross = (p: Float64Array) => {
        const x = p[b] - p[a], y = p[b + 1] - p[a + 1], z = p[b + 2] - p[a + 2];
        const u = p[c] - p[a], v = p[c + 1] - p[a + 1], w = p[c + 2] - p[a + 2];
        return [y * w - z * v, z * u - x * w, x * v - y * u];
      };
      const n = cross(base), m = cross(pos);
      if (n[0] * m[0] + n[1] * m[1] + n[2] * m[2] < -1e-10) folds++;
    }
    if (folds > 8) warnings.push(`Morph folds ${folds} surface cells; possible severe self-intersection. Reduce the transform or slider.`);
  }
  const beforeClear = sculptApplied ? new Float64Array(pos) : null;
  const pushed = pushClear(pos, cage.info.arches);
  if (pushed && beforeClear) {
    let max = 0, count = 0;
    for (let i = 0; i < pos.length; i += 3) {
      const distance = Math.hypot(pos[i] - beforeClear[i], pos[i + 1] - beforeClear[i + 1], pos[i + 2] - beforeClear[i + 2]);
      max = Math.max(max, distance);
      if (distance > 1e-8) count++;
    }
    warnings.push(`Sculpt wheel clearance: pushed ${count} vertices, maximum ${(max * 1000).toFixed(1)} mm.`);
  }
  const nrm = sculptApplied || pushed ? gridNormals(pos, U, V) : baseN;
  const { us, vs } = lineParams(level);
  return { cage, level, base, frames, grid: { U, V, pos, nrm, us, vs }, sculptApplied, pushed, warnings };
}
