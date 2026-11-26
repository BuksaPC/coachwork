/** Explicit, undoable resets: never silently remove an inherited appearance choice during Fit. */
import type { CarDesign, Values } from '../core/design';
import { drawnTail } from './blueprint-infer';
export interface BlueprintConflict { id: string; message: string; reset: Values }
export function blueprintConflicts(d: CarDesign): BlueprintConflict[] {
  const bp = d.body.blueprint;
  if (!bp?.curves.length) return [];
  const out: BlueprintConflict[] = [], v = d.body.values, has = (id: string) => bp.curves.some(c => c.id === id);
  if (v['layout.lowerTrim'] === true) out.push({ id: 'lowerTrim', message: 'Inherited black lower trim is not described by the drawing; confirm the finish or reset to body paint.', reset: { 'layout.lowerTrim': false } });
  if (d.fixtures.some(f => f.type === 'grille') || d.body.holes.some(h => /grille|intake/i.test(h.id) || ((h.center?.u ?? 1) < 0.08 && (h.size?.[0] ?? 0) > 0.15 && (!h.recess || h.recess.material === 'black')))) {
    for (const id of ['nose.grilleSize', 'nose.intakeSize']) if (Number(v[id]) > 0)
      out.push({ id, message: `${id} adds a built-in opening alongside the grille fixture/opening.`, reset: { [id]: 0 } });
  }
  const doors = has('doorR') ? '4' : has('doorF') ? '2' : undefined;
  if (doors && v['layout.doors'] !== doors) out.push({ id: 'doors', message: `Drawing describes ${doors} doors; inherited setting is ${v['layout.doors']}.`, reset: { 'layout.doors': doors } });
  const tail = drawnTail(d);
  if (tail && v['rear.tailType'] !== tail) out.push({ id: 'tail', message: `Profile/glass imply ${tail}; inherited tail is ${v['rear.tailType']}.`, reset: { 'rear.tailType': tail, 'rear.profile': 'legacy' } });
  return out;
}
export function resetBlueprintConflicts(d: CarDesign, id?: string): CarDesign {
  const reset = Object.assign({}, ...blueprintConflicts(d).filter(c => !id || c.id === id).map(c => c.reset));
  if (!Object.keys(reset).length) return d;
  const bp = d.body.blueprint!;
  const { fit: _drop, ...rest } = bp;
  return { ...d, body: { ...d.body, values: { ...d.body.values, ...reset }, blueprint: rest } };
}
