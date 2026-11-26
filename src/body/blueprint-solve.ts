/**
 * Full blueprint solve: cabin pins from the windscreen / rear-window side lines (slider values), the cage fit to the
 * outline and section curves (blueprint.ts), then the arch-lip offsets. Openings and door cuts need no solve: the
 * build projects their curves onto the fitted surface (blueprint-features.ts).
 */
import type { BodyBlueprint, CarDesign, Values } from '../core/design';
import { applyOffsets, extractBlueprint, fitBlueprint, type BlueprintFitResult, type PackageFloor } from './blueprint';
import { cabinValuesFromCurves, featureCurvesFrom, fitArchLips } from './blueprint-features';
import { builtFeatures } from './blueprint-fidelity';
import { buildCage } from './cage';
import { inferBlueprintGlobals, type InferredSetting } from './blueprint-infer';

export interface BlueprintSolveResult extends BlueprintFitResult {
  /** Global slider values inferred from the drawing, including the existing cabin-pin solve. */
  values: Values;
  inferred: InferredSetting[];
  wheelValues: Values;
  /** Worst remaining arch-lip miss (metres), 0 without arch curves. */
  archResidual: number;
}

/** Solves everything the curves of `design` ask for; returns the updated design (values and fit) and the report. */
export function solveBlueprint(design: CarDesign, floors: PackageFloor[] | ((design: CarDesign) => PackageFloor[]) = []): { design: CarDesign; result: BlueprintSolveResult } {
  const bp = design.body.blueprint!;
  const global = bp.inferGlobals !== false ? inferBlueprintGlobals(design) : null;
  const values = global?.values ?? cabinValuesFromCurves(design);
  const d1: CarDesign = global?.design ?? { ...design, body: { ...design.body, values: { ...design.body.values, ...values } } };
  const r = fitBlueprint(d1, typeof floors === 'function' ? floors(d1) : floors);
  r.warnings.push(...(global?.warnings ?? []));
  const offsets = r.fit.offsets.slice();
  const fittedBp = d1.body.blueprint!;
  const archResidual = fitArchLips(buildCage(d1.body.values, d1.wheels), fittedBp, offsets, r.fit.strength, applyOffsets);
  const fit = { ...r.fit, offsets };
  return { design: { ...d1, body: { ...d1.body, blueprint: { ...fittedBp, fit } } }, result: { ...r, fit, values, inferred: global?.inferred ?? [], wheelValues: global?.wheels ?? {}, archResidual, residual: Math.max(r.residual, archResidual) } };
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
