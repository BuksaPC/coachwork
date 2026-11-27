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
import { constrainOffsets } from './blueprint-regularize';
import { blueprintCreases } from './blueprint-resolution';
import { cleanPass } from './blueprint-clean';
import { linesToCuts } from './panel-lines';

export interface BlueprintSolveResult extends BlueprintFitResult {
  /** Global slider values inferred from the drawing, including the existing cabin-pin solve. */
  values: Values;
  inferred: InferredSetting[];
  wheelValues: Values;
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
 * First infers global dimensions and body sliders from the drawing (when `inferGlobals` is on), then fits the local cage.
 * `quick` is for live dragging: global inference is skipped (the sliders of the last full fit stay), fewer solver passes;
 * the full solve follows on release.
 */
export function solveBlueprint(design: CarDesign, floors: PackageFloor[] | ((design: CarDesign) => PackageFloor[]) = [], quick = false): { design: CarDesign; result: BlueprintSolveResult } {
  const bp = design.body.blueprint!;
  const global = !quick && bp.inferGlobals !== false ? inferBlueprintGlobals(design) : null;
  const values = global?.values ?? cabinValuesCached(design);
  const d1: CarDesign = global?.design ?? (Object.keys(values).length ? { ...design, body: { ...design.body, values: { ...design.body.values, ...values } } } : design);
  const r = fitBlueprint(d1, typeof floors === 'function' ? floors(d1) : floors, quick);
  r.warnings.push(...(global?.warnings ?? []));
  const offsets = r.fit.offsets.slice();
  const cage = buildCage(d1.body.values, d1.wheels);
  const fittedBp = d1.body.blueprint!;
  blueprintCreases(cage, fittedBp);
  const applyConstrained: typeof applyOffsets = (pos, off, strength) => {
    // Arch fitting is another solver pass, not an exemption from the hard constraints.
    // Hard limits only: the fold projection attenuates offsets in place and would fight each lip correction, so it
    // runs once, after the arch pass (below).
    constrainOffsets(cage, offsets, strength, false);
    applyOffsets(pos, off, strength);
  };
  const archResidual = fitArchLips(cage, fittedBp, offsets, r.fit.strength, applyConstrained, quick ? 7e-4 : 0);
  constrainOffsets(cage, offsets, r.fit.strength);
  // Clean base body first: smooth locally wherever the defect checker still finds a dent, crease, fold or intersection.
  const clean = quick ? null : cleanPass({ ...d1, body: { ...d1.body, blueprint: fittedBp } }, cage, offsets, r.fit.strength);
  if (clean) r.warnings.push(...clean.warnings);
  const fit = { ...r.fit, offsets };
  let solved = { ...d1, body: { ...d1.body, blueprint: { ...fittedBp, fit } } };
  // Saved cut UVs belong to the previous surface: reproject the drawn seams after the surface changes.
  if (bp.panelLines?.some((c) => c.visible !== false)) solved = { ...solved, body: { ...solved.body, cuts: linesToCuts(solved).cuts } };
  return { design: solved, result: { ...r, fit, values, inferred: global?.inferred ?? [], wheelValues: global?.wheels ?? {}, archResidual, residual: Math.max(r.residual, archResidual) } };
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
