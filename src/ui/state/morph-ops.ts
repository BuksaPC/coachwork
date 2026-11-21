import { buildShape, SCULPT_LEVEL } from '../../body/build';
import { morphSelection, type MorphTransform } from '../../body/select-morph';
import type { CarDesign, SculptLayer } from '../../core/design';
import { designStore, notify, ui } from './app';

export function commitMorph(base: CarDesign, after: SculptLayer): void {
  // An undo/load/other edit during a drag cancels the stale result.
  if (designStore.design !== base) return;
  const keys = new Set([...Object.keys(base.body.sculpt.offsets), ...Object.keys(after.offsets)]);
  if (![...keys].some((k) => (base.body.sculpt.offsets[k] ?? [0, 0, 0]).some((v, c) => Math.abs(v - (after.offsets[k]?.[c] ?? 0)) > 1e-7))) return;
  designStore.commit({ ...base, body: { ...base.body, sculpt: after } });
  ui.patch({ lastMorph: { before: base.body.sculpt, after } });
}
export function applyNumericMorph(transform: MorphTransform): void {
  const d = designStore.design, m = ui.get().morph;
  if (!m.ids.length) return;
  const shape = buildShape(d, SCULPT_LEVEL);
  const r = morphSelection(d, shape, m.ids, m.falloff, m.curve, transform, { creases: m.creases ?? 'ignore', clamp: m.clamp ?? false });
  if (r.clamped) notify(`Morph limited to ${(r.factor * 100).toFixed(0)}% to avoid folding the surface`);
  commitMorph(d, r.layer);
}
