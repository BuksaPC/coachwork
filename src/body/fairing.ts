/** Fair only the editable displacement, never the designed base surface or character-line profiles. */
import type { CarDesign, SculptLayer } from '../core/design';
import { buildShape, SCULPT_LEVEL, TOPOLOGY } from './build';
import type { Cage } from './cage';
import { NS, RING } from './cage';
import { denseOffsets, toLayer } from './sculpt';
import { applyBodyLines } from './lines';

/** Preserve the original crease paths even when semi-sharp subdivision has exhausted their sharpness. */
export function fairingWeights(cage: Cage, U: number, V: number): Float64Array {
  const weights = new Float64Array(U * V).fill(1);
  const f = (U - 1) / (NS - 1);
  for (let i = 0; i < U; i++) for (let j = 0; j < V; j++) {
    if (i === 0 || i === U - 1) { weights[i * V + j] = 0; continue; }
    const s = Math.floor(i / f), m = Math.floor(j / f), t = i / f - s, q = j / f - m;
    let sharp = 0;
    if (j % f === 0) sharp = cage.sharpV[s * RING + m] * (1 - t) + cage.sharpV[Math.min(NS - 1, s + 1) * RING + m] * t;
    if (i % f === 0) sharp = Math.max(sharp, cage.sharpU[s * RING + m] * (1 - q) + cage.sharpU[s * RING + (m + 1) % RING] * q);
    weights[i * V + j] = 1 - Math.min(1, sharp);
  }
  return weights;
}

/** Stable Jacobi Laplacian fairing; periodic around v, fixed open ends and crease vertices. */
export function fairField(field: Float64Array, U: number, V: number, weights: Float64Array, strength: number, passes = 12): Float64Array {
  let cur = new Float64Array(field);
  const step = Number.isFinite(strength) ? Math.min(1, Math.max(0, strength)) * 0.45 : 0;
  for (let pass = 0; pass < passes && step > 0; pass++) {
    const next = new Float64Array(cur);
    for (let i = 1; i < U - 1; i++) for (let j = 0; j < V; j++) {
      const id = i * V + j;
      if (!weights[id]) continue;
      const ns = [(i - 1) * V + j, (i + 1) * V + j, i * V + (j + V - 1) % V, i * V + (j + 1) % V];
      for (let c = 0; c < 3; c++) {
        const avg = ns.reduce((sum, n) => sum + cur[n * 3 + c], 0) / 4;
        next[id * 3 + c] += step * weights[id] * (avg - cur[id * 3 + c]);
      }
    }
    cur = next;
  }
  return cur;
}

/** Returns an immutable, single-undo edit of the base sculpt or a named morph layer (no baking/double-counting). */
export function fairSurface(design: CarDesign, strength = 0.5, morphId?: string): CarDesign {
  const source = morphId ? design.body.morphs?.find(m => m.id === morphId)?.layer : design.body.sculpt;
  if (!source || source.topology !== TOPOLOGY || !Object.keys(source.offsets ?? {}).length || !Number.isFinite(strength) || strength <= 0) return design;
  const sb = buildShape(design, SCULPT_LEVEL);
  const { U, V } = sb.grid;
  const weights = fairingWeights(sb.cage, U, V);
  // Authored character lines are fixed too; the profile itself is not part of the field being faired.
  applyBodyLines({ ...sb.grid, pos: new Float64Array(sb.base) }, design.body.lines, (_line, offsets) => {
    for (let id = 0; id < weights.length; id++) if (Math.abs(offsets[id]) > 1e-7) weights[id] = 0;
  });
  const local = denseOffsets(source, U * V), world = new Float64Array(local.length);
  for (let id = 0; id < U * V; id++) for (let c = 0; c < 3; c++) {
    const q = id * 9;
    world[id * 3 + c] = local[id * 3] * sb.frames[q + c] + local[id * 3 + 1] * sb.frames[q + 3 + c] + local[id * 3 + 2] * sb.frames[q + 6 + c];
  }
  const smooth = fairField(world, U, V, weights, strength);
  for (let id = 0; id < U * V; id++) for (let c = 0; c < 3; c++) {
    const q = id * 9 + c * 3;
    local[id * 3 + c] = smooth[id * 3] * sb.frames[q] + smooth[id * 3 + 1] * sb.frames[q + 1] + smooth[id * 3 + 2] * sb.frames[q + 2];
  }
  const layer: SculptLayer = toLayer(local);
  for (let id = 0; id < weights.length; id++) if (!weights[id]) {
    if (source.offsets[id]) layer.offsets[id] = [...source.offsets[id]];
    else delete layer.offsets[id];
  }
  return { ...design, body: { ...design.body, ...(morphId ? { morphs: design.body.morphs?.map(m => m.id === morphId ? { ...m, layer } : m) } : { sculpt: layer }) } };
}
