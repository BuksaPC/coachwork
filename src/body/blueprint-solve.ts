/**
 * Full blueprint solve: cabin pins from the windscreen / rear-window side lines (slider values), the cage fit to the
 * outline and section curves (blueprint.ts), then the arch-lip offsets. Openings and door cuts need no solve: the
 * build projects their curves onto the fitted surface (blueprint-features.ts).
 */
import type { BodyBlueprint, CarDesign } from '../core/design';
import { applyOffsets, extractBlueprint, fitBlueprint, type BlueprintFitResult, type PackageFloor } from './blueprint';
import { cabinValuesFromCurves, featureCurvesFrom, fitArchLips } from './blueprint-features';
import { builtFeatures } from './blueprint-fidelity';
import { buildCage } from './cage';

export interface BlueprintSolveResult extends BlueprintFitResult {
  /** Slider values changed to put the cabin pins on the drawn lines. */
  values: Record<string, number>;
  /** Worst remaining arch-lip miss (metres), 0 without arch curves. */
  archResidual: number;
}

/**
 * The cabin pin solve (about 70% of a fit) only reads the windscreen / rear-window side lines, the corner handles of the
 * profile top, the slider values and the wheels: while a handle of any other curve is dragged the answer is the same, so
 * the last few answers are kept.
 */
const cabinMemo = new Map<string, Record<string, number>>();
export function cabinValuesCached(design: CarDesign): Record<string, number> {
  const bp = design.body.blueprint!, one = (id: string) => bp.curves.find((c) => c.id === id);
  const key = JSON.stringify([one('wsSide')?.points, one('rwSide')?.points, one('top')?.points.filter((p) => p.corner), design.body.values, design.wheels]);
  const hit = cabinMemo.get(key);
  if (hit) return { ...hit };
  const out = cabinValuesFromCurves(design) as Record<string, number>;
  if (cabinMemo.size >= 8) cabinMemo.delete(cabinMemo.keys().next().value!);
  cabinMemo.set(key, { ...out });
  return out;
}

/**
 * Solves everything the curves of `design` ask for; returns the updated design (values and fit) and the report.
 * `quick` is for live dragging: fewer solver passes (the fit lands within about a millimetre), the full solve follows on release.
 */
export function solveBlueprint(design: CarDesign, floors: PackageFloor[] = [], quick = false): { design: CarDesign; result: BlueprintSolveResult } {
  const bp = design.body.blueprint!;
  const values = cabinValuesCached(design);
  const d1: CarDesign = Object.keys(values).length ? { ...design, body: { ...design.body, values: { ...design.body.values, ...values } } } : design;
  const r = fitBlueprint(d1, floors, quick);
  const offsets = r.fit.offsets.slice();
  const archResidual = fitArchLips(buildCage(d1.body.values, d1.wheels), bp, offsets, r.fit.strength, applyOffsets);
  const fit = { ...r.fit, offsets };
  return { design: { ...d1, body: { ...d1.body, blueprint: { ...bp, fit } } }, result: { ...r, fit, values, archResidual, residual: Math.max(r.residual, archResidual) } };
}

/**
 * "Start from current body" with the openings: the cage curves measured on the slider surface plus the window,
 * windscreen, rear window, door and arch-lip curves measured on the built car.
 */
export function extractBlueprintFull(design: CarDesign): BodyBlueprint {
  const cage = extractBlueprint(design);
  const { blueprint: _drop, ...body } = design.body;
  const { features } = builtFeatures({ ...design, body });
  return { ...cage, curves: [...cage.curves, ...featureCurvesFrom(features)] };
}
