/** JSON-only layer operations, shared by the shape builder and editing tools. */
import type { BodyMorph, CarDesign, SavedBodySelection, SculptLayer } from '../core/design';
import { SCULPT_VERTEX_COUNT } from './sculpt-topology';

const validIndex = (i: number) => Number.isInteger(i) && i >= 0 && i < SCULPT_VERTEX_COUNT;

export function combineSculpt(body: CarDesign['body'], topology: string): SculptLayer {
  const offsets: SculptLayer['offsets'] = {};
  const add = (layer: SculptLayer, weight: number) => {
    if (!layer || layer.topology !== topology || !Number.isFinite(weight) || !weight) return;
    for (const [key, v] of Object.entries(layer.offsets ?? {})) {
      if (!validIndex(+key) || !Array.isArray(v) || v.length !== 3 || !v.every(Number.isFinite)) continue;
      const out = offsets[key] ?? (offsets[key] = [0, 0, 0]);
      for (let c = 0; c < 3; c++) out[c] += v[c] * weight;
    }
  };
  add(body.sculpt, 1);
  for (const morph of body.morphs ?? []) add(morph.layer, Math.max(-1, Math.min(1, morph.value)));
  return { topology, offsets };
}

/** Capture ONLY the latest transform delta, removing it from base so a value of 1 doesn't double it. */
export function saveMorph(design: CarDesign, before: SculptLayer, name: string, id: string): CarDesign {
  const after = design.body.sculpt;
  const compatible = before.topology === after.topology;
  const offsets: SculptLayer['offsets'] = {};
  for (const key of new Set([...Object.keys(before.offsets), ...Object.keys(after.offsets)])) {
    const a = after.offsets[key] ?? [0, 0, 0], b = compatible ? before.offsets[key] ?? [0, 0, 0] : [0, 0, 0];
    const d: [number, number, number] = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    if (validIndex(+key) && d.every(Number.isFinite) && d.some((x) => Math.abs(x) > 1e-7)) offsets[key] = d;
  }
  return { ...design, body: { ...design.body, sculpt: before, morphs: [...(design.body.morphs ?? []), { id, name, value: 1, layer: { topology: after.topology, offsets } }] } };
}

export function normalizeSelections(input: unknown): SavedBodySelection[] {
  if (!Array.isArray(input)) return [];
  return input.filter((x) => x && typeof x.id === 'string' && typeof x.name === 'string' && typeof x.topology === 'string' && Array.isArray(x.indices))
    .map((x) => ({ id: x.id, name: x.name.slice(0, 100), topology: x.topology, indices: [...new Set<number>(x.indices.filter(validIndex))] }));
}
export function normalizeMorphs(input: unknown): BodyMorph[] {
  if (!Array.isArray(input)) return [];
  return input.filter((x) => x && typeof x.id === 'string' && typeof x.name === 'string' && x.layer && typeof x.layer.topology === 'string')
    .map((x) => {
      const offsets: SculptLayer['offsets'] = {};
      for (const [k, v] of Object.entries(x.layer.offsets ?? {})) {
        if (validIndex(+k) && Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)) offsets[k] = [...v] as [number, number, number];
      }
      return { id: x.id, name: x.name.slice(0, 100), value: Number.isFinite(x.value) ? Math.max(-1, Math.min(1, x.value)) : 0, layer: { topology: x.layer.topology, offsets } };
    });
}
