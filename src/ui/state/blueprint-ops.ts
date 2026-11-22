import { type PackageFloor } from '../../body/blueprint';
import { extractBlueprintFull, solveBlueprint, type BlueprintSolveResult } from '../../body/blueprint-solve';
import { featureCurvesFrom } from '../../body/blueprint-features';
import { builtFeatures } from '../../body/blueprint-fidelity';
import { buildCar } from '../../core/pipeline';
import { changeBodyType } from './design-ops';
import type { BlueprintCurve, BodyBlueprint, CarDesign } from '../../core/design';
import { extractPanelLines, linesToCuts } from '../../body/panel-lines';

const withBp = (d: CarDesign, bp: BodyBlueprint | undefined): CarDesign => {
  const { blueprint: _drop, ...body } = d.body;
  return { ...d, body: bp ? { ...body, blueprint: bp } : body };
};

let pkgKey = '', pkgVal: PackageFloor[] = [];
/** Length of one engine floor step along the car (m) and the overlap each step gets on both sides. */
const FLOOR_STEP = 0.05, FLOOR_SLACK = 0.03, FLOOR_END = 0.12, CAMBER = 0.1;
/**
 * Packaging limits from the slider body with its engine installed: the profile top stays above the engine's real top
 * (plus margin) over the engine's own footprint, and above driver head room over the cabin.
 *
 * The engine floor follows the engine's shape: its top height is taken in 5 cm steps along the car, with the engine
 * as low as the sump clearance allows, at the engine's own position, so the bonnet only needs clearance over the block
 * where it really sits and the nose ahead of it (and the cowl behind it) can drop.
 */
export function packageFloors(d: CarDesign): PackageFloor[] {
  const key = JSON.stringify([d.body.template, d.body.values, d.wheels, d.engines, d.activeEngine, d.drivetrain?.['engine.orientation']]);
  if (key === pkgKey) return pkgVal;
  const { blueprint: _drop, ...body } = d.body;
  const car = buildCar({ ...d, body, fixtures: [], references: undefined }, { quality: 'preview' });
  const out: PackageFloor[] = [];
  const meshes = car.engineVariants.find((e) => e.id === d.activeEngine)?.meshes ?? [];
  let y0 = Infinity, y1 = -Infinity, z0 = Infinity;
  for (const m of meshes) for (let i = 0; i < m.positions.length; i += 3) { y0 = Math.min(y0, m.positions[i + 1]); y1 = Math.max(y1, m.positions[i + 1]); z0 = Math.min(z0, m.positions[i + 2]); }
  const layout = car.body.surface.layout, bay = layout.engineBay;
  if (Number.isFinite(z0) && y1 > y0) {
    const lowest = Math.min(bay.min[2], Math.max(0.1, layout.floorZ - 0.03));
    // placeEngine takes the first position that fits, scanning from the nose: on the slider body a short transverse
    // engine often lands far forward, ahead of the front axle. Hold the bonnet over it centred in its bay instead (it
    // slides back there once the nose drops), never past the firewall. Longitudinal engines stay where they are.
    const toCabin = Math.sign((layout.cabin.min[1] + layout.cabin.max[1]) / 2 - (bay.min[1] + bay.max[1]) / 2) || 1;
    const fw = layout.firewallY ?? (toCabin > 0 ? bay.max[1] : bay.min[1]);
    const room = Math.max(0, toCabin > 0 ? fw - 0.005 - y1 : y0 - (fw + 0.005));
    const want = toCabin * ((bay.min[1] + bay.max[1]) / 2 - (y0 + y1) / 2);
    const dy = d.drivetrain?.['engine.orientation'] !== 'transverse' ? 0 : toCabin * Math.min(room, Math.max(0, Math.floor(want / 0.05 + 1e-6) * 0.05));
    const n = Math.max(1, Math.ceil((y1 - y0) / FLOOR_STEP));
    const top = new Array<number>(n).fill(-Infinity);
    for (const m of meshes) for (let i = 0; i < m.positions.length; i += 3) {
      const k = Math.min(n - 1, Math.floor((m.positions[i + 1] - y0) / FLOOR_STEP));
      // the floor holds the bonnet's centre line; off-centre the cambered bonnet sits lower, so a block point off the
      // centre asks for a little more height at the centre
      const xr = m.positions[i] / 0.5;
      top[k] = Math.max(top[k], m.positions[i + 2] + CAMBER * xr * xr);
    }
    // a step whose few vertices miss the block's top (a gap between parts) takes its neighbours' height
    const near = top.map((_, k) => Math.max(top[k], top[k - 1] ?? -Infinity, top[k + 1] ?? -Infinity));
    for (let k = 0; k < n; k++) if (Number.isFinite(near[k]))
      // the end steps reach a little past the block: the fitted bonnet is smooth and would otherwise sag over its edges
      out.push({ y0: y0 + dy + k * FLOOR_STEP - FLOOR_SLACK - (k === 0 ? FLOOR_END : 0), y1: y0 + dy + (k + 1) * FLOOR_STEP + FLOOR_SLACK + (k === n - 1 ? FLOOR_END : 0), z: lowest + (near[k] - z0) + 0.03, label: 'engine' });
  }
  const eye = layout.driverEye;
  out.push({ y0: eye[1] - 0.3, y1: eye[1] + 0.3, z: eye[2] + 0.12, label: 'driver head room' });
  pkgKey = key; pkgVal = out;
  return out;
}

/**
 * Solves the design's curves and stores the result (does not change `enabled`): cabin pin sliders from the windscreen /
 * rear-window side lines, the cage fit and the arch lips (src/body/blueprint-solve.ts).
 */
export function fitDesign(d: CarDesign): { design: CarDesign; result: BlueprintSolveResult | null } {
  const bp = d.body.blueprint;
  if (!bp || !bp.curves.length) return { design: d, result: null };
  return solveBlueprint(d, packageFloors(d));
}

/** "Start from current body": replaces the curves with ones measured on the slider body; keeps enabled/live. */
export function startFromBody(d: CarDesign): CarDesign {
  const fresh = extractBlueprintFull(d);
  const prev = d.body.blueprint;
  let panelLines: BlueprintCurve[] = [];
  try { panelLines = extractPanelLines(d); } catch { /* panel lines are optional: a body whose panels cannot be read just starts without them */ }
  return withBp(d, { ...fresh, ...(panelLines.length ? { panelLines } : {}), enabled: prev?.enabled ?? false, ...(prev?.live ? { live: true } : {}) });
}

/** The per-design switch "Body driven by". Turning Blueprint on creates and fits curves when there are none. */
export function setBlueprintEnabled(d: CarDesign, on: boolean): CarDesign {
  let cur = d;
  if (on && !cur.body.blueprint?.curves.length) cur = startFromBody(cur);
  const bp = cur.body.blueprint;
  if (!bp) return cur;
  cur = withBp(cur, { ...bp, enabled: on });
  return on && !cur.body.blueprint!.fit ? fitDesign(cur).design : cur;
}

export function patchCurve(d: CarDesign, c: BlueprintCurve): CarDesign {
  const bp = d.body.blueprint;
  if (!bp) return d;
  if (bp.panelLines?.some((x) => x.id === c.id)) return withBp(d, { ...bp, panelLines: bp.panelLines.map((x) => (x.id === c.id ? c : x)) });
  return withBp(d, { ...bp, curves: bp.curves.map((x) => (x.id === c.id ? c : x)) });
}
/** Character curves followed by the panel-line curves (what the editor draws). */
export const allCurves = (bp: BodyBlueprint): BlueprintCurve[] => [...bp.curves, ...(bp.panelLines ?? [])];

/** Projects the panel-line curves onto the body and stores the result as the design's panel cuts. */
export function applyPanelLines(d: CarDesign): { design: CarDesign; applied: string[]; warnings: string[] } {
  if (!d.body.blueprint?.panelLines?.length) return { design: d, applied: [], warnings: ['No panel lines to apply.'] };
  const r = linesToCuts(d);
  return { design: r.applied.length ? { ...d, body: { ...d.body, cuts: r.cuts } } : d, applied: r.applied, warnings: r.warnings };
}
/** Back to the template's own panels (the panel-line curves are kept). */
export function resetPanels(d: CarDesign): CarDesign {
  return { ...d, body: { ...d.body, cuts: [] } };
}
export function patchBlueprint(d: CarDesign, p: Partial<BodyBlueprint>): CarDesign {
  const bp = d.body.blueprint;
  return bp ? withBp(d, { ...bp, ...p }) : d;
}
/** Adds the opening curves (windows, windscreen, rear window, doors, arch lips) measured on the built car, keeping the
 * existing curves; ids already present are left alone. */
export function addFeatureCurves(d: CarDesign): CarDesign {
  const bp = d.body.blueprint;
  if (!bp) return d;
  const have = new Set(bp.curves.map((c) => c.id));
  // measured on the body as it is built now (fitted when the blueprint is on)
  const add = featureCurvesFrom(builtFeatures(d).features).filter((c) => !have.has(c.id));
  return add.length ? withBp(d, { ...bp, curves: [...bp.curves, ...add] }) : d;
}
export function clearBlueprint(d: CarDesign): CarDesign {
  return withBp(d, undefined);
}

export const BLUEPRINT_TEMPLATES: { id: string; label: string }[] = [
  { id: 'hatchback', label: 'Hatchback' }, { id: 'sedan', label: 'Sedan' }, { id: 'coupe', label: 'Coupe / sports' },
  { id: 'wagon', label: 'Wagon' }, { id: 'suv', label: 'SUV' }, { id: 'pickup', label: 'Pickup' }, { id: 'van', label: 'Van' }
];

/** Start a car from scratch: the body preset's character curves, fitted and switched on. No reference image needed. */
export function startFromTemplate(d: CarDesign, id: string): CarDesign {
  const changed = changeBodyType(d, id);
  // Like choosing a body type; additionally a still-default title ("Untitled Coupe") follows the new body style.
  const base = d.meta.name === `Untitled ${d.meta.bodyStyle}` ? { ...changed, meta: { ...changed.meta, name: `Untitled ${changed.meta.bodyStyle}` } } : changed;
  const { blueprint: _drop, ...body } = base.body;
  const fresh = startFromBody({ ...base, body });
  return fitDesign(setBlueprintEnabled(fresh, true)).design;
}
