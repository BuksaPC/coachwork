/**
 * Full blueprint solve: cabin pins from the windscreen / rear-window side lines (slider values), the cage fit to the
 * outline and section curves (blueprint.ts), then the arch-lip offsets. Openings and door cuts need no solve: the
 * build projects their curves onto the fitted surface (blueprint-features.ts).
 */
import type { BodyBlueprint, CarDesign, Values } from '../core/design';
import { applyOffsets, extractBlueprint, fitBlueprint, type BlueprintFitResult, type PackageFloor } from './blueprint';
import { cabinValuesFromCurves, featureCurvesFrom, fitArchLips } from './blueprint-features';
import { builtFeatures } from './blueprint-fidelity';
import { buildCage, RING, ROW, ST } from './cage';
import { inferBlueprintGlobals, type InferredSetting } from './blueprint-infer';
import { constrainOffsets } from './blueprint-regularize';
import { blueprintCreases } from './blueprint-resolution';
import { cleanPass } from './blueprint-clean';
import { evenStations, followTailCap, TAIL_CAP_FOLLOW, tailWindow } from './blueprint-even';
import { boxEnds, boxEndValues, isSharp } from './blueprint-sharp';
import { isStraightLine, softenStraightLine } from './blueprint-draw';
import { linesToCuts } from './panel-lines';
import { resolveDrawing, resolveWithBody } from './blueprint-resolve';
import { saneEnds } from './blueprint-ends';
import { isSmooth, roughness } from './blueprint-smooth';
import { blueprintDefects } from './blueprint-defects';
import { buildShape } from './build';
import { regionMetrics, tailCapConcavity } from './surface-metrics';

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

/** Height of the sill-lip row between the wheel arches on the slider body (the lowest line the sill curve can be pulled to). */
function lipHeight(d: CarDesign): number {
  const cage = buildCage(d.body.values, d.wheels);
  let z = Infinity;
  for (let s = ST.fArch1 + 1; s < ST.rArch0; s++) z = Math.min(z, cage.pos[(s * RING + ROW.lip) * 3 + 2]);
  return z;
}

function stationYOf(d: CarDesign): (s: number) => number {
  const cage = buildCage(d.body.values, d.wheels);
  return (s) => cage.pos[(s * RING + ROW.roof) * 3 + 1];
}

/**
 * The packed tail stations kink under the rear glass when each moves on its own (blueprint-even.ts). Kept only when it leaves
 * the surface no worse: no new defect, and a tail at least as smooth.
 */
function evenTail(cage: ReturnType<typeof buildCage>, offsets: number[], strength: number, design: CarDesign): void {
  const withFit = (o: number[]): CarDesign => ({ ...design, body: { ...design.body, blueprint: { ...design.body.blueprint!, enabled: true, fit: { offsets: o, strength } } } });
  const tailOf = (o: number[]) => regionMetrics(buildShape(withFit(o), 2).grid, ['tail']).tail.p95Jump;
  const before = tailOf(offsets);
  if (before < TAIL_SMOOTH) return;
  // the fewest passes that bring the tail into the range of the presets: the move off the drawn lines stays as small as possible
  let best: { o: number[]; tail: number } | null = null;
  for (const passes of [3, 6, 10]) {
    const trial = offsets.slice();
    evenStations(cage, trial, strength, [tailWindow(passes)]);
    const tail = tailOf(trial);
    if (tail >= before || (best && tail >= best.tail)) continue;
    best = { o: trial, tail };
    if (tail < TAIL_SMOOTH) break;
  }
  // and never at the price of a new dent, crease or fold
  if (best && blueprintDefects(withFit(best.o)).defects.length <= blueprintDefects(withFit(offsets)).defects.length) offsets.splice(0, offsets.length, ...best.o);
}
/**
 * The dimple at the tail cap pole (see followTailCap): the cap follows the last station's lift by whichever fraction leaves the
 * profile into the pole smoothest. Smoothness beats fidelity: the cap is not drawn, only the tailgate above it.
 */
export const TAIL_CAP_OK = 6;
function closeTailCap(offsets: number[], strength: number, design: CarDesign): void {
  const withFit = (o: number[]): CarDesign => ({ ...design, body: { ...design.body, blueprint: { ...design.body.blueprint!, enabled: true, fit: { offsets: o, strength } } } });
  const turn = (o: number[]) => tailCapConcavity(buildShape(withFit(o), 2).grid);
  const before = turn(offsets);
  if (before <= TAIL_CAP_OK) return;
  let best: { o: number[]; t: number } | null = null;
  for (const f of TAIL_CAP_FOLLOW) {
    const o = followTailCap(offsets, f), t = turn(o);
    if (!best || t < best.t) best = { o, t };
    if (t <= TAIL_CAP_OK) break;
  }
  if (best && best.t < before && blueprintDefects(withFit(best.o)).defects.length <= blueprintDefects(withFit(offsets)).defects.length) offsets.splice(0, offsets.length, ...best.o);
}
/** 95th-percentile normal change (degrees) of the rear deck / hatch under which the tail counts as smooth (the presets sit at 3.5 - 7). */
const TAIL_SMOOTH = 4;

/** One solve; `resolve` settles contradictory lines and unsafe end shapes first (see solveBlueprint for when that is used). */
export function solveBlueprintMode(design0: CarDesign, floors: PackageFloor[] | ((design: CarDesign) => PackageFloor[]), quick: boolean, resolve: boolean): { design: CarDesign; result: BlueprintSolveResult } {
  const drawn0 = design0.body.blueprint!;
  // straight-line corners are rounded for the fit only (the stored lines stay straight, restored below)
  const sharp = isSharp(drawn0);
  // (the sharp body keeps the drawn corners as they are: nothing is rounded)
  const lineIds = new Set(drawn0.curves.filter((c) => isStraightLine(c.points)).map((c) => c.id));
  const straightIds = sharp ? new Set<string>() : lineIds;
  const design: CarDesign = straightIds.size ? { ...design0, body: { ...design0.body, blueprint: { ...drawn0, curves: drawn0.curves.map((c) => (straightIds.has(c.id) ? { ...c, points: softenStraightLine(c.points) } : c)) } } } : design0;
  const drawn = design.body.blueprint!;
  const original = (id: string) => drawn0.curves.find((x) => x.id === id);
  // Contradictory lines are settled on a copy before anything is fitted; the user's drawing is stored untouched.
  const notes: string[] = [];
  const drawing = resolve ? resolveDrawing(drawn.curves, notes) : { curves: drawn.curves, notes };
  const withCurves = (d: CarDesign, curves: typeof drawn.curves): CarDesign => ({ ...d, body: { ...d.body, blueprint: { ...d.body.blueprint!, curves } } });
  const bp = { ...drawn, curves: drawing.curves };
  const global = !quick && bp.inferGlobals !== false ? inferBlueprintGlobals(withCurves(design, drawing.curves)) : null;
  let values = global?.values ?? cabinValuesCached(withCurves(design, drawing.curves));
  const d00: CarDesign = global?.design ?? (Object.keys(values).length ? { ...design, body: { ...design.body, values: { ...design.body.values, ...values } } } : design);
  // the sharp body keeps the drawn square ends (no easing of the corner radius); the flat end faces follow the profile line
  const boxValues = sharp && global ? boxEndValues(drawn) : null;
  const boxed: CarDesign = boxValues ? { ...d00, body: { ...d00.body, values: { ...d00.body.values, ...boxValues } } } : d00;
  // the user's own values of the overridden sliders are kept aside (first sharp fit) and put back on Smooth (blueprint-ops setBodyStyle)
  const sharpSaved = !sharp ? undefined : drawn0.sharpSaved ?? (boxValues ? Object.fromEntries(Object.keys(boxValues).map((k) => [k, Number(design0.body.values[k])]).filter(([, v]) => Number.isFinite(v))) : undefined);
  const d0 = resolve && global && !quick && !sharp ? saneEnds(boxed, notes) : boxed;
  if (d0 !== d00) values = { ...values, ...Object.fromEntries(Object.keys(d0.body.values).filter((k) => d0.body.values[k] !== d00.body.values[k]).map((k) => [k, d0.body.values[k]])) } as Values;
  const floorList = typeof floors === 'function' ? floors(d0) : floors;
  const resolved = resolve ? resolveWithBody(drawing.curves, { lipZ: lipHeight(d0), stationY: stationYOf(d0), floors: floorList }, notes) : { curves: drawing.curves, floors: floorList };
  const d1 = withCurves(d0, resolved.curves);
  const r = fitBlueprint(d1, resolved.floors, quick, resolve);
  r.warnings.unshift(...notes);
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
  if (sharp) boxEnds(cage, offsets, r.fit.strength);
  // Clean base body first: smooth locally wherever the defect checker still finds a dent, crease, fold or intersection.
  // the stored design keeps the lines as drawn, and the defect report the user sees is made on that design: clean against it
  const stored = fittedBp.curves.map((c) => { const o = original(c.id); return o && (c.id === 'belt' || c.id === 'rocker' || lineIds.has(c.id)) ? { ...c, points: o.points } : c; });
  const clean = quick ? null : cleanPass({ ...d1, body: { ...d1.body, blueprint: { ...fittedBp, curves: stored } } }, cage, offsets, r.fit.strength, resolve);
  if (clean) r.warnings.push(...clean.warnings);
  if (!quick && !sharp) evenTail(cage, offsets, r.fit.strength, { ...d1, body: { ...d1.body, blueprint: { ...fittedBp, curves: stored } } });
  if (!quick && !sharp) closeTailCap(offsets, r.fit.strength, { ...d1, body: { ...d1.body, blueprint: { ...fittedBp, curves: stored } } });
  const fit = { ...r.fit, offsets, ...(resolve ? { resolved: true } : {}) };
  // the stored design keeps the lines as drawn; the fit is what the relaxed copy produced
  let solved = { ...d1, body: { ...d1.body, blueprint: { ...fittedBp, curves: stored, fit, ...(sharpSaved ? { sharpSaved } : {}) } } };
  // Saved cut UVs belong to the previous surface: reproject the drawn seams after the surface changes.
  if (bp.panelLines?.some((c) => c.visible !== false)) solved = { ...solved, body: { ...solved.body, cuts: linesToCuts(solved).cuts } };
  return { design: solved, result: { ...r, fit, values, inferred: global?.inferred ?? [], wheelValues: global?.wheels ?? {}, archResidual, residual: Math.max(r.residual, archResidual) } };
}

/**
 * Solves everything the curves of `design` ask for; returns the updated design (values and fit) and the report.
 * First infers global dimensions and body sliders from the drawing (when `inferGlobals` is on), then fits the local cage.
 * `quick` is for live dragging: global inference is skipped (the sliders of the last full fit stay), fewer solver passes;
 * the full solve follows on release.
 *
 * A trace that fits cleanly is left exactly as drawn. Only when the plain fit still shows a defect (or the body is not smooth)
 * are the contradictory lines settled first and the fit repeated (blueprint-resolve.ts, blueprint-ends.ts); the user is told
 * what was adjusted. A drag follows the mode of the last full fit so the two never disagree.
 */
export function solveBlueprint(design: CarDesign, floors: PackageFloor[] | ((design: CarDesign) => PackageFloor[]) = [], quick = false): { design: CarDesign; result: BlueprintSolveResult } {
  if (quick) return solveBlueprintMode(design, floors, true, design.body.blueprint?.fit?.resolved === true);
  const plain = solveBlueprintMode(design, floors, false, false);
  if (isSmooth(plain.design)) return plain;
  const settled = solveBlueprintMode(design, floors, false, true);
  return roughness(settled.design) <= roughness(plain.design) ? settled : plain;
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
