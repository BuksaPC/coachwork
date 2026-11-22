import { extractBlueprint, fitBlueprint, type BlueprintFitResult, type PackageFloor } from '../../body/blueprint';
import { buildCar } from '../../core/pipeline';
import { changeBodyType } from './design-ops';
import type { BlueprintCurve, BodyBlueprint, CarDesign } from '../../core/design';
import { extractPanelLines, linesToCuts } from '../../body/panel-lines';

const withBp = (d: CarDesign, bp: BodyBlueprint | undefined): CarDesign => {
  const { blueprint: _drop, ...body } = d.body;
  return { ...d, body: bp ? { ...body, blueprint: bp } : body };
};

let pkgKey = '', pkgVal: PackageFloor[] = [];
/**
 * Packaging limits from the slider body with its engine installed: the profile top stays above the engine's top
 * (plus margin) along the engine's length and above driver head room over the cabin.
 */
export function packageFloors(d: CarDesign): PackageFloor[] {
  const key = JSON.stringify([d.body.template, d.body.values, d.wheels, d.engines, d.activeEngine]);
  if (key === pkgKey) return pkgVal;
  const { blueprint: _drop, ...body } = d.body;
  const car = buildCar({ ...d, body, fixtures: [], references: undefined }, { quality: 'preview' });
  const out: PackageFloor[] = [];
  const meshes = car.engineVariants.find((e) => e.id === d.activeEngine)?.meshes ?? [];
  let y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const m of meshes) for (let i = 0; i < m.positions.length; i += 3) { y0 = Math.min(y0, m.positions[i + 1]); y1 = Math.max(y1, m.positions[i + 1]); z1 = Math.max(z1, m.positions[i + 2]); z0 = Math.min(z0, m.positions[i + 2]); }
  const layout = car.body.surface.layout, bay = layout.engineBay;
  // The engine is re-placed under the edited bonnet: as low as the sump clearance allows and up to 0.3 m along the bay.
  // Keep the bonnet above that lowest placement (plus margin) over the whole bay.
  const lowest = Math.min(bay.min[2], Math.max(0.1, layout.floorZ - 0.03));
  if (Number.isFinite(z1)) out.push({ y0: Math.min(y0, bay.min[1]) - 0.3, y1: Math.max(y1, bay.max[1]) + 0.3, z: lowest + (z1 - z0) + 0.03, label: 'engine' });
  const eye = layout.driverEye;
  out.push({ y0: eye[1] - 0.3, y1: eye[1] + 0.3, z: eye[2] + 0.12, label: 'driver head room' });
  pkgKey = key; pkgVal = out;
  return out;
}

/** Solves the cage fit for the design's curves and stores it (does not change `enabled`). */
export function fitDesign(d: CarDesign): { design: CarDesign; result: BlueprintFitResult | null } {
  const bp = d.body.blueprint;
  if (!bp || !bp.curves.length) return { design: d, result: null };
  const result = fitBlueprint(d, packageFloors(d));
  return { design: withBp(d, { ...bp, fit: result.fit }), result };
}

/** "Start from current body": replaces the curves with ones measured on the slider body; keeps enabled/live. */
export function startFromBody(d: CarDesign): CarDesign {
  const fresh = extractBlueprint(d);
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
