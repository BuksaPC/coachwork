/**
 * Freeform sculpting. Offsets live on the level-2 grid in each vertex's local frame (normal, u-tangent, v-tangent of
 * the unsculpted surface), so they ride along when sliders change the base shape. Brushes work in world space with a
 * spherical falloff around the 3D hit point, so they are independent of the camera and cross panel seams.
 */
import type { CarDesign, SculptLayer } from '../core/design';
import type { Vec3 } from '../core/mesh';
import { NS, RING } from './cage';
import { SCULPT_LEVEL, TOPOLOGY, type ShapeBuild } from './build';
import { subdivideField } from './subdiv';

export type BrushKind = 'grab' | 'smooth' | 'inflate' | 'flatten' | 'crease' | 'pinch';

export interface BrushStroke {
  kind: BrushKind;
  /** World-space hit point and normal under the cursor at the stroke start. */
  point: Vec3;
  normal: Vec3;
  /** For grab: world-space drag delta since the stroke start. Others: ignored. */
  delta: Vec3;
  radius: number; // metres
  strength: number; // 0..1
  symmetric: boolean;
  /** Invert the brush (e.g. deflate, sharpen). */
  invert: boolean;
}

/** Offsets as a dense array (3 per level-2 vertex) from a layer; empty when the topology does not match. */
export function denseOffsets(layer: SculptLayer | undefined, count: number): Float64Array {
  const out = new Float64Array(count * 3);
  if (!layer || layer.topology !== TOPOLOGY || !layer.offsets) return out;
  for (const k of Object.keys(layer.offsets)) {
    const i = Number(k);
    const o = layer.offsets[k];
    if (!Number.isInteger(i) || i < 0 || i >= count || !Array.isArray(o)) continue;
    for (let c = 0; c < 3; c++) out[i * 3 + c] = Number.isFinite(o[c]) ? o[c] : 0;
  }
  return out;
}

export function toLayer(off: Float64Array): SculptLayer {
  const offsets: Record<string, [number, number, number]> = {};
  for (let i = 0; i < off.length / 3; i++) {
    const a = off[i * 3],
      b = off[i * 3 + 1],
      c = off[i * 3 + 2];
    if (Math.abs(a) + Math.abs(b) + Math.abs(c) < 2e-6) continue;
    offsets[String(i)] = [round(a), round(b), round(c)];
  }
  return { topology: TOPOLOGY, offsets };
}
const round = (x: number) => Math.round(x * 1e6) / 1e6 || 0; // canonical JSON zero (not -0)

/** Adds world-space displacements (sparse) to the offsets, converted into the local frames. */
export function addWorld(off: Float64Array, frames: Float64Array, idx: number[], disp: Float64Array) {
  for (let k = 0; k < idx.length; k++) {
    const i = idx[k];
    const dx = disp[k * 3],
      dy = disp[k * 3 + 1],
      dz = disp[k * 3 + 2];
    const q = i * 9;
    off[i * 3] += dx * frames[q] + dy * frames[q + 1] + dz * frames[q + 2];
    off[i * 3 + 1] += dx * frames[q + 3] + dy * frames[q + 4] + dz * frames[q + 5];
    off[i * 3 + 2] += dx * frames[q + 6] + dy * frames[q + 7] + dz * frames[q + 8];
  }
}

const falloff = (x: number) => {
  const t = 1 - x * x;
  return t <= 0 ? 0 : t * t;
};

export function brush(design: CarDesign, sb: ShapeBuild, stroke: BrushStroke): SculptLayer {
  if (sb.level !== SCULPT_LEVEL) throw new Error('brush needs a level-2 build');
  const { U, V, pos, nrm } = sb.grid;
  const off = denseOffsets(design.body.sculpt, U * V);
  const r = Math.max(1e-3, stroke.radius);
  const strength = Math.min(1, Math.max(0, stroke.strength));
  const sign = stroke.invert ? -1 : 1;
  const passes: { p: Vec3; n: Vec3; d: Vec3 }[] = [{ p: stroke.point, n: stroke.normal, d: stroke.delta }];
  if (stroke.symmetric) {
    passes.push({ p: [-stroke.point[0], stroke.point[1], stroke.point[2]], n: [-stroke.normal[0], stroke.normal[1], stroke.normal[2]], d: [-stroke.delta[0], stroke.delta[1], stroke.delta[2]] });
    // a stroke right on the centreline would apply twice
    if (Math.abs(stroke.point[0]) < r * 0.05) passes.pop();
  }
  const acc = new Map<number, [number, number, number]>();
  const add = (i: number, x: number, y: number, z: number) => {
    const a = acc.get(i);
    if (a) {
      a[0] += x;
      a[1] += y;
      a[2] += z;
    } else acc.set(i, [x, y, z]);
  };
  const r2 = r * r;
  for (const { p, n, d } of passes) {
    const idx: number[] = [];
    const w: number[] = [];
    const nl = Math.hypot(n[0], n[1], n[2]) || 1;
    const sn: Vec3 = [n[0] / nl, n[1] / nl, n[2] / nl];
    for (let i = 0; i < U * V; i++) {
      const dx = pos[i * 3] - p[0],
        dy = pos[i * 3 + 1] - p[1],
        dz = pos[i * 3 + 2] - p[2];
      const q = dx * dx + dy * dy + dz * dz;
      if (q >= r2) continue;
      // ignore the far side of thin features (e.g. the inside of a wheel well) facing away from the stroke
      const facing = nrm[i * 3] * sn[0] + nrm[i * 3 + 1] * sn[1] + nrm[i * 3 + 2] * sn[2];
      if (stroke.kind !== 'grab' && facing < -0.3) continue;
      idx.push(i);
      w.push(falloff(Math.sqrt(q) / r));
    }
    if (!idx.length) continue;
    if (stroke.kind === 'grab') {
      for (let k = 0; k < idx.length; k++) add(idx[k], d[0] * w[k] * strength, d[1] * w[k] * strength, d[2] * w[k] * strength);
    } else if (stroke.kind === 'inflate') {
      const amt = r * 0.1 * strength * sign;
      for (let k = 0; k < idx.length; k++) {
        const i = idx[k];
        add(i, nrm[i * 3] * amt * w[k], nrm[i * 3 + 1] * amt * w[k], nrm[i * 3 + 2] * amt * w[k]);
      }
    } else if (stroke.kind === 'smooth') {
      const k0 = (stroke.invert ? -0.25 : 0.6) * strength;
      for (let k = 0; k < idx.length; k++) {
        const i = idx[k];
        const a = Math.floor(i / V),
          b = i % V;
        let sx = 0,
          sy = 0,
          sz = 0,
          cnt = 0;
        for (const [da, db] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const aa = a + da;
          if (aa < 0 || aa >= U) continue;
          const j = aa * V + ((b + db + V) % V);
          sx += pos[j * 3];
          sy += pos[j * 3 + 1];
          sz += pos[j * 3 + 2];
          cnt++;
        }
        add(i, (sx / cnt - pos[i * 3]) * k0 * w[k], (sy / cnt - pos[i * 3 + 1]) * k0 * w[k], (sz / cnt - pos[i * 3 + 2]) * k0 * w[k]);
      }
    } else if (stroke.kind === 'flatten') {
      let cx = 0,
        cy = 0,
        cz = 0,
        nx = 0,
        ny = 0,
        nz = 0,
        ws = 0;
      for (let k = 0; k < idx.length; k++) {
        const i = idx[k];
        cx += pos[i * 3] * w[k];
        cy += pos[i * 3 + 1] * w[k];
        cz += pos[i * 3 + 2] * w[k];
        nx += nrm[i * 3] * w[k];
        ny += nrm[i * 3 + 1] * w[k];
        nz += nrm[i * 3 + 2] * w[k];
        ws += w[k];
      }
      cx /= ws;
      cy /= ws;
      cz /= ws;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l;
      ny /= l;
      nz /= l;
      const k0 = 0.5 * strength * sign;
      for (let k = 0; k < idx.length; k++) {
        const i = idx[k];
        const h = (pos[i * 3] - cx) * nx + (pos[i * 3 + 1] - cy) * ny + (pos[i * 3 + 2] - cz) * nz;
        add(i, -nx * h * k0 * w[k], -ny * h * k0 * w[k], -nz * h * k0 * w[k]);
      }
    } else {
      // pinch / crease: pull tangentially toward the stroke point; crease also cuts a groove (or ridge when inverted)
      const kp = (stroke.kind === 'crease' ? 0.18 : 0.25) * strength * sign;
      const kc = stroke.kind === 'crease' ? r * 0.06 * strength * sign : 0;
      for (let k = 0; k < idx.length; k++) {
        const i = idx[k];
        let tx = p[0] - pos[i * 3],
          ty = p[1] - pos[i * 3 + 1],
          tz = p[2] - pos[i * 3 + 2];
        const dn = tx * sn[0] + ty * sn[1] + tz * sn[2];
        tx -= dn * sn[0];
        ty -= dn * sn[1];
        tz -= dn * sn[2];
        const dist = Math.hypot(pos[i * 3] - p[0], pos[i * 3 + 1] - p[1], pos[i * 3 + 2] - p[2]) / r;
        const groove = kc * w[k] * (1 - dist);
        add(i, tx * kp * w[k] - sn[0] * groove, ty * kp * w[k] - sn[1] * groove, tz * kp * w[k] - sn[2] * groove);
      }
    }
  }
  const idx = [...acc.keys()];
  const disp = new Float64Array(idx.length * 3);
  idx.forEach((i, k) => disp.set(acc.get(i) as number[], k * 3));
  addWorld(off, sb.frames, idx, disp);
  return toLayer(off);
}

/**
 * Moves control-cage points by a world-space delta. The cage displacement is refined with the same creased
 * subdivision as the shape (subdivision is linear), giving a smooth level-2 displacement that is stored as sculpt.
 */
export function moveCage(design: CarDesign, sb: ShapeBuild, indices: number[], delta: Vec3, symmetric: boolean): SculptLayer {
  const { U, V } = sb.grid;
  const off = denseOffsets(design.body.sculpt, U * V);
  const field = new Float64Array(NS * RING * 3);
  const set = new Set<number>();
  for (const c of indices) {
    if (!Number.isInteger(c) || c < 0 || c >= NS * RING) continue;
    set.add(c);
  }
  for (const c of set) {
    const s = Math.floor(c / RING),
      m = c % RING;
    const mirror = s * RING + ((RING - m) % RING);
    if (symmetric && mirror === c) {
      field[c * 3] = 0;
      field[c * 3 + 1] = delta[1];
      field[c * 3 + 2] = delta[2];
      continue;
    }
    field[c * 3] = delta[0];
    field[c * 3 + 1] = delta[1];
    field[c * 3 + 2] = delta[2];
    if (symmetric) {
      field[mirror * 3] = -delta[0];
      field[mirror * 3 + 1] = delta[1];
      field[mirror * 3 + 2] = delta[2];
    }
  }
  const fine = subdivideField(NS, RING, field, sb.cage.sharpU, sb.cage.sharpV, SCULPT_LEVEL);
  const idx: number[] = [];
  for (let i = 0; i < U * V; i++) if (fine[i * 3] !== 0 || fine[i * 3 + 1] !== 0 || fine[i * 3 + 2] !== 0) idx.push(i);
  const disp = new Float64Array(idx.length * 3);
  idx.forEach((i, k) => {
    disp[k * 3] = fine[i * 3];
    disp[k * 3 + 1] = fine[i * 3 + 1];
    disp[k * 3 + 2] = fine[i * 3 + 2];
  });
  addWorld(off, sb.frames, idx, disp);
  return toLayer(off);
}
