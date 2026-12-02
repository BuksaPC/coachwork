/** Blueprint-only crease tagging and residual-driven detail at the existing sculpt resolution.
 * This is a derived sculpt correction, not a topology change: panel UVs, saved sculpt and old files stay valid.
 */
import type { BodyBlueprint } from '../core/design';
import { curveDef, sampleCurve, planEnvelope } from './blueprint';
import { bandFalloff, projectPanelBend } from './blueprint-regularize';
import { KH, NS, RING, ROW, ST, ringIndex, type Cage } from './cage';
import type { CreasedGrid } from './subdiv';
import { applySharpCreases, isSharp } from './blueprint-sharp';

export const MAX_BLUEPRINT_DETAIL = 0.05;
const detailResidual = (e: number) => Math.abs(e) <= 0.025 ? e
  : Math.sign(e) * (0.025 + 0.025 * Math.tanh((Math.abs(e) - 0.025) / 0.025));

export function blueprintCreases(cage: Cage, bp: BodyBlueprint): void {
  if (isSharp(bp)) applySharpCreases(cage, bp);
  for (const c of bp.curves) {
    if (c.visible === false || c.points.length < 2) continue;
    const def = curveDef(c.id), row = c.row ?? def?.row;
    if (!def || def.kind !== 'outline' || row === undefined) continue;
    const param = def.axis === 'x' ? 'v' : 'h';
    const lo = Math.min(...c.points.map((p) => p[param])), hi = Math.max(...c.points.map((p) => p[param]));
    for (let s = 3; s < NS - 3; s++) {
      const y = cage.pos[(s * RING + row) * 3 + 1];
      if (y < lo || y > hi) continue;
      // Character rows use the cage's existing semi-sharp crease mechanism, not a narrow displacement ridge.
      if (c.id === 'shoulder' || c.id === 'belt') for (const side of [1, -1]) {
        const i = s * RING + ringIndex(row, side);
        cage.sharpV[i] = Math.max(cage.sharpV[i], 1.5);
      }
    }
  }
}

const monotone = new WeakMap<[number, number][], boolean>();
function valueAt(poly: [number, number][], y: number, axis: 0 | 1): number | null {
  let ordered = monotone.get(poly);
  if (ordered === undefined) { ordered = poly.every((p, i) => i === 0 || p[axis] >= poly[i - 1][axis]); monotone.set(poly, ordered); }
  let first = 1, last = poly.length;
  if (ordered) {
    if (y < poly[0][axis] || y > poly[poly.length - 1][axis]) return null;
    let lo = 1, hi = poly.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (poly[mid][axis] < y) lo = mid + 1; else hi = mid; }
    first = lo; last = lo + 1;
  }
  for (let i = first; i < last; i++) {
    const a = poly[i - 1], b = poly[i];
    if ((a[axis] - y) * (b[axis] - y) <= 0 && a[axis] !== b[axis])
      return a[1 - axis] + (b[1 - axis] - a[1 - axis]) * (y - a[axis]) / (b[axis] - a[axis]);
  }
  return null;
}

/** A smooth, mirrored residual band on the subdivided grid supplies sub-cage detail only where >2 mm is missing.
 * Large/inconsistent edits remain the constrained cage solver's responsibility; detail is bounded to 50 mm.
 */
export function blueprintDetail(g: CreasedGrid, cage: Cage, bp: BodyBlueprint | undefined): number {
  // Clean base body first: the sub-cage layer chases traced detail and adds dents, so it is opt-in (bp.detail).
  if (!bp?.enabled || !bp.detail || !bp.fit || bp.fit.strength <= 0 || bp.fit.offsets.length !== NS * KH * 3 || !bp.fit.offsets.every(Number.isFinite)) return 0;
  const strength = Math.max(0, Math.min(1, bp.fit.strength));
  const { U, V, pos } = g, f = (U - 1) / (NS - 1), half = V / 2;
  const original = new Float64Array(pos), dx = new Float64Array(U * (half + 1)), dz = new Float64Array(dx.length);
  const wx = new Float64Array(dx.length), wz = new Float64Array(dx.length);
  const exactX = new Map<number, number>(), exactZ = new Map<number, number>();
  let corrected = 0;
  for (const c of bp.curves) {
    const def = curveDef(c.id), row = c.row ?? def?.row;
    if (c.visible === false || c.points.length < 2 || !def) continue;
    if (def.kind === 'section') {
      const station = c.station ?? def.station;
      if (station === undefined) continue;
      const i0 = Math.round(station * f), poly = sampleCurve(c.points, 28);
      for (let j = 0; j <= half; j++) {
        const a = (i0 * V + j) * 3;
        let distance = Infinity, ex = 0, ez = 0;
        for (let q = 1; q < poly.length; q++) {
          const p = poly[q - 1], r = poly[q], ux = r[0] - p[0], uz = r[1] - p[1];
          const t = Math.max(0, Math.min(1, ((original[a] - p[0]) * ux + (original[a + 2] - p[1]) * uz) / (ux * ux + uz * uz || 1e-12)));
          const x = p[0] + t * ux - original[a], z = p[1] + t * uz - original[a + 2];
          if (Math.hypot(x, z) < distance) { distance = Math.hypot(x, z); ex = x; ez = z; }
        }
        for (let i = Math.max(0, i0 - Math.ceil(3 * f)); i <= Math.min(U - 1, i0 + 3 * f); i++) {
          const idx = i * (half + 1) + j, w = bandFalloff((i - i0) / (3 * f));
          if (i === i0) {
            if (!exactX.has(idx)) exactX.set(idx, detailResidual(ex));
            if (!exactZ.has(idx)) exactZ.set(idx, detailResidual(ez));
          }
          dx[idx] += detailResidual(ex) * w; wx[idx] += w;
          dz[idx] += detailResidual(ez) * w; wz[idx] += w;
        }
      }
      continue;
    }
    if (def.kind !== 'outline' || row === undefined) continue;
    if (c.id === 'plan') {
      const poly = sampleCurve(c.points, 28), envelope = planEnvelope(g);
      for (let i = 1; i < U - 1; i++) for (let j = 1; j < half; j++) {
        const a = (i * V + j) * 3, idx = i * (half + 1) + j;
        const target = valueAt(poly, original[a + 1], 1), width = valueAt(envelope, original[a + 1], 1);
        if (target === null || width === null || width < 0.05) continue;
        const scale = Math.max(0, original[a]) / width;
        // Scale the entire cross-section, never one envelope row. Near the caps this is still well conditioned.
        const cap = i < 3 * f ? bandFalloff((3 * f - i) / (3 * f))
          : i > (NS - 4) * f ? bandFalloff((i - (NS - 4) * f) / (3 * f)) : 1;
        const error = detailResidual(target - width) * scale * cap;
        dx[idx] += error; wx[idx] += 1;
        if (scale >= 0.999) exactX.set(idx, error);
      }
      continue;
    }
    const poly = sampleCurve(c.points, 28), axis = def.axis === 'x' ? 0 : 2;
    for (let i = Math.ceil(3 * f); i <= (NS - 4) * f; i++) {
      if (row === ROW.rail && (i < (ST.cowl - 1) * f || i > (ST.deckStart + 1) * f)) continue;
      if (row <= ROW.rocker && ((i >= (ST.fArch0 - 1) * f && i <= (ST.fArch1 + 1) * f) || (i >= (ST.rArch0 - 1) * f && i <= (ST.rArch1 + 1) * f))) continue;
      const j0 = Math.round(row * f);
      const a = (i * V + j0) * 3, y = original[a + 1];
      const target = valueAt(poly, y, def.axis === 'x' ? 1 : 0);
      if (target === null) continue;
      const residual = target - original[a + axis];
      // A profile below the solved cage may be held by packaging (engine/head room). Never detail it downward.
      const error = c.id === 'top' && residual < 0 ? 0 : detailResidual(residual);
      if (Math.abs(residual) > 0.002) corrected++;
      (axis === 0 ? exactX : exactZ).set(i * (half + 1) + j0, error);
      for (let j = 0; j <= half; j++) {
        const b = (i * V + j) * 3, idx = i * (half + 1) + j;
        const distance = Math.hypot(original[b] - original[a], original[b + 1] - original[a + 1], original[b + 2] - original[a + 2]);
        const w = bandFalloff(distance / 0.65);
        const scale = axis === 0 ? Math.min(1, Math.abs(original[b]) / Math.max(0.05, Math.abs(original[a]))) : 1;
        if (axis === 0) { dx[idx] += error * w * scale; wx[idx] += w; }
        else { dz[idx] += error * w; wz[idx] += w; }
      }
    }
  }
  for (let i = 0; i < U; i++) for (let j = 0; j <= half; j++) {
    const a = (i * V + j) * 3, idx = i * (half + 1) + j;
    if (j > 0 && j < half && Math.abs(original[a]) > 1e-9) pos[a] += strength * (exactX.get(idx) ?? dx[idx] / Math.max(1, wx[idx]));
    const correctionZ = exactZ.get(idx) ?? dz[idx] / Math.max(1, wz[idx]);
    // The upper panel is the packaging envelope. Its cage solve has already handled downward requests.
    pos[a + 2] += strength * (j >= ROW.roofSide * f ? Math.max(0, correctionZ) : correctionZ);
  }
  // Smooth-panel curvature is a hard constraint on the high-resolution correction too. Crease rows keep their
  // intentional tangent discontinuity; arch liners/caps are not panel interiors.
  for (let pass = 0; pass < 4; pass++) for (let i = Math.ceil(3 * f) + 1; i < (NS - 4) * f; i++) for (let j = Math.ceil(ROW.rocker * f); j < half; j++) {
    if (j <= ROW.rocker * f && ((i >= (ST.fArch0 - 1) * f && i <= (ST.fArch1 + 1) * f)
      || (i >= (ST.rArch0 - 1) * f && i <= (ST.rArch1 + 1) * f))) continue;
    const a = (i * V + j) * 3, q = i * V + j;
    const s = Math.min(NS - 1, Math.round(i / f)), k = Math.min(KH - 1, Math.round(j / f));
    const creaseU = i % f === 0 && cage.sharpU[s * RING + k] >= 0.5;
    const creaseV = j % f === 0 && cage.sharpV[s * RING + k] >= 0.5;
    if (!creaseU && g.sharpU[q] === 0) projectPanelBend(pos, a - V * 3, a, a + V * 3);
    if (!creaseV && g.sharpV[q] === 0) projectPanelBend(pos, a - 3, a, a + 3);
  }
  // The detail layer is subject to the same invariants as the cage. Keep the reference section's local ordering;
  // the wheel-well liner deliberately doubles back, so z ordering starts at the lip.
  for (let pass = 0; pass < 12; pass++) for (let i = 0; i < U; i++) for (let j = 1; j <= half; j++) {
    const a = (i * V + j - 1) * 3, b = a + 3;
    const sign = Math.sign(original[b] - original[a]);
    if (sign && sign * (pos[b] - pos[a]) < 0) {
      if (j === 1) pos[b] = pos[a]; else if (j === half) pos[a] = pos[b];
      else { const m = (pos[a] + pos[b]) / 2; pos[a] = m; pos[b] = m; }
    }
    if (i >= 3 * f && i <= (NS - 4) * f && j > ROW.lip * f && j <= ROW.belt * f && original[b + 2] >= original[a + 2] && pos[b + 2] < pos[a + 2]) {
      const ia = i * (half + 1) + j - 1, ib = ia + 1;
      // Carry the free neighbour with a constrained line; do not push the drawn row away to cure a crossing.
      if (exactZ.has(ib) && !exactZ.has(ia)) pos[a + 2] = pos[b + 2];
      else if (exactZ.has(ia) && !exactZ.has(ib)) pos[b + 2] = pos[a + 2];
      else { const z = (pos[a + 2] + pos[b + 2]) / 2; pos[a + 2] = z; pos[b + 2] = z; }
    }
  }
  for (let i = 0; i < U; i++) for (let j = 0; j <= half; j++) {
    const a = (i * V + j) * 3;
    if (j >= ROW.roofSide * f) pos[a + 2] = Math.max(pos[a + 2], original[a + 2]);
    if (j === 0 || j === half || Math.abs(original[a]) < 1e-9) pos[a] = 0;
    else {
      const b = (i * V + V - j) * 3;
      pos[b] = -pos[a]; pos[b + 1] = pos[a + 1]; pos[b + 2] = pos[a + 2];
    }
  }
  return corrected;
}
