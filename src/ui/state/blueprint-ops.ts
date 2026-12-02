import { reverseHandles } from '../../body/blueprint-draw';
import { outlineRow, type PackageFloor } from '../../body/blueprint';
import { ROLES, roleInfo, type RoleInfo } from '../../body/blueprint-roles';
import type { BlueprintHandle, ReferenceView } from '../../core/design';
import { extractBlueprintFull, solveBlueprint, type BlueprintSolveResult } from '../../body/blueprint-solve';
import { featureCurvesFrom } from '../../body/blueprint-features';
import { builtFeatures } from '../../body/blueprint-fidelity';
import { buildCar } from '../../core/pipeline';
import { changeBodyType } from './design-ops';
import type { BlueprintCurve, BodyBlueprint, CarDesign } from '../../core/design';
import { ALL_BLUEPRINT_CURVES } from '../../body/blueprint';
import { extractPanelLines, linesToCuts } from '../../body/panel-lines';
import { isOpeningId } from '../../body/blueprint-opening-defs';
import { unlinkOpening } from '../../body/blueprint-openings';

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
export function fitDesign(d: CarDesign, quick = false): { design: CarDesign; result: BlueprintSolveResult | null } {
  const bp = d.body.blueprint;
  if (!bp || !bp.curves.length) return { design: d, result: null };
  const r = solveBlueprint(d, packageFloors, quick);
  // a full fit is stamped with the curves it solved, so a later edit is recognised as making it stale; a quick (drag) fit is
  // stamped as provisional so the full fit still follows
  const fb = r.design.body.blueprint;
  return !fb?.fit ? r : { ...r, design: withBp(r.design, { ...fb, fit: { ...fb.fit, sig: quick ? 'quick' : curveSig(fb) } }) };
}

/** What a fit depends on: the cage curves (points, rows, visibility) and whether globals are inferred. */
export function curveSig(bp: BodyBlueprint): string {
  return JSON.stringify([bp.inferGlobals !== false, bp.curves.map((c) => [c.id, c.row, c.station, c.visible !== false, c.points]), ...(bp.bodyStyle === 'sharp' ? ['sharp'] : [])]);
}

/** True when the blueprint drives the body but its stored fit does not match its curves (never fitted, or edited since). */
export function isFitStale(d: CarDesign, legacySig?: string): boolean {
  const bp = d.body.blueprint;
  if (!bp || !bp.enabled || bp.live === false || !bp.curves.some((c) => c.visible !== false)) return false;
  if (!bp.fit) return true;
  return curveSig(bp) !== (bp.fit.sig ?? legacySig ?? curveSig(bp));
}

/** The design refitted when its fit is stale, else the same object. This is the automatic update after every line edit. */
export function refitIfStale(d: CarDesign, legacySig?: string): { design: CarDesign; result: BlueprintSolveResult | null } {
  return isFitStale(d, legacySig) ? fitDesign(d) : { design: d, result: null };
}

/** "Start from current body": replaces the curves with ones measured on the slider body; keeps enabled/live. */
export function startFromBody(d: CarDesign): CarDesign {
  const fresh = extractBlueprintFull(d);
  const prev = d.body.blueprint;
  let panelLines: BlueprintCurve[] = [];
  try { panelLines = extractPanelLines(d); } catch { /* panel lines are optional: a body whose panels cannot be read just starts without them */ }
  return withBp(d, { ...fresh, ...(panelLines.length ? { panelLines } : {}), enabled: prev?.enabled ?? false, ...(prev?.live ? { live: true } : {}), ...(prev?.lineStyle ? { lineStyle: prev.lineStyle } : {}), ...(prev?.bodyStyle ? { bodyStyle: prev.bodyStyle } : {}) });
}

/** The per-design switch "Body driven by". Turning Blueprint on creates and fits curves when there are none. */
export function setBlueprintEnabled(d: CarDesign, on: boolean): CarDesign {
  let cur = d;
  if (on && !cur.body.blueprint) cur = startFromBody(cur);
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
const SEED_TWEAKS: Record<string, Record<string, (v: number) => number>> = {
  van: { 'nose.hoodSlope': (v) => Math.min(18, v), 'rear.deckLength': (v) => Math.max(0.3, v) },
  wagon: { 'rear.deckLength': (v) => Math.max(0.3, v), 'arches.wellDepth': () => 0.04 }
};
export function startFromTemplate(d: CarDesign, id: string): CarDesign {
  let changed = changeBodyType(d, id);
  // A few slider cages carry a defect of their own (no fit involved: a van bonnet at 30 degrees ripples the front fender, its
  // rear arch folds the quarter; the wagon's tail ripples). The drawing seed starts from a nearby defect-free setting
  // (the stored default bodies stay byte-identical, only this blueprint start differs).
  const seed = SEED_TWEAKS[id];
  if (seed) changed = { ...changed, body: { ...changed.body, values: { ...changed.body.values, ...Object.fromEntries(Object.entries(seed).map(([k, f]) => [k, f(Number(changed.body.values[k]))])) } } };
  // Like choosing a body type; additionally a still-default title ("Untitled Coupe") follows the new body style.
  const base = d.meta.name === `Untitled ${d.meta.bodyStyle}` ? { ...changed, meta: { ...changed.meta, name: `Untitled ${changed.meta.bodyStyle}` } } : changed;
  const { blueprint: _drop, ...body } = base.body;
  const fresh = startFromBody({ ...base, body });
  // A preset is just a seed: subsequent Fits infer sliders from the edited drawing.
  return patchBlueprint(fitDesign(setBlueprintEnabled(fresh, true)).design, { inferGlobals: true });
}

/* ------------------------------------------------------------------ draw a line / change its role */

/** The editor plane's horizontal axis for a view: the rear view looks along -x, so handles hold the negated plane h. */
export const storedH = (view: ReferenceView, planeH: number) => (view === 'rear' ? -planeH : planeH);
const r5 = (x: number) => Math.round(x * 1e5) / 1e5;

/**
 * Turns clicked points (handle coordinates as stored: see storedH) into the handles of a role, the way the extracted
 * curves of that role look: outlines ordered along the car, half curves on x >= 0 (sections from the centre at the
 * bottom to the centre at the top), loops closed without repeating the first point, glass edges in build order.
 */
export function normalizeLine(role: RoleInfo, input: BlueprintHandle[]): { points?: BlueprintHandle[]; error?: string } {
  let pts: BlueprintHandle[] = input.map((p) => ({ h: r5(p.h), v: r5(p.v), ...(p.corner && !p.t ? { corner: true } : {}), ...(p.t ? { t: [r5(p.t[0]), r5(p.t[1])] as [number, number] } : {}) }));
  const far = (a: BlueprintHandle, b: BlueprintHandle, tol: number) => Math.hypot(a.h - b.h, a.v - b.v) > tol;
  pts = pts.filter((p, i) => i === 0 || far(p, pts[i - 1], 0.002));
  if (role.closed && pts.length > 3 && !far(pts[0], pts[pts.length - 1], 0.01)) pts.pop();
  if (role.half) pts = pts.map((p) => (p.h < 0 ? { ...p, h: -p.h, ...(p.t ? { t: [-p.t[0], p.t[1]] as [number, number] } : {}) } : p));
  if (role.kind === 'outline') {
    const k = role.views[0] === 'top' ? 'v' : 'h';
    // handles with tangents keep their order (sorting would break the tangent directions): only flip a backwards line
    if (pts.some((p) => p.t)) { if (pts[0][k] > pts[pts.length - 1][k]) pts = reverseHandles(pts); } else pts.sort((a, b) => a[k] - b[k]);
    pts = pts.filter((p, i) => i === 0 || p[k] - pts[i - 1][k] > 0.005);
  } else if (role.kind === 'section') {
    if (pts.length > 1 && pts[0].v > pts[pts.length - 1].v) pts = reverseHandles(pts);
    pts[0] = { ...pts[0], h: 0 }; pts[pts.length - 1] = { ...pts[pts.length - 1], h: 0 };
  } else if (role.id === 'wsSide' && pts[0].v > pts[pts.length - 1].v) pts = reverseHandles(pts);
  else if (role.id === 'rwSide' && pts[0].v < pts[pts.length - 1].v) pts = reverseHandles(pts);
  else if ((role.id === 'archF' || role.id === 'archR') && pts[0].h > pts[pts.length - 1].h) pts = reverseHandles(pts);
  if (pts.length < 3) return { error: `A ${role.short.toLowerCase()} needs at least 3 distinct points.` };
  return { points: pts };
}

const roleIndex = (id: string) => ROLES.findIndex((r) => r.id === id);
/** The drawn curve of a role, if any. */
export const curveOfRole = (bp: BodyBlueprint | undefined, id: string): BlueprintCurve | undefined => (bp ? allCurves(bp).find((c) => c.id === id) : undefined);
/** Ids of the roles already drawn. */
export const drawnRoles = (bp: BodyBlueprint | undefined): Set<string> => new Set(bp ? allCurves(bp).map((c) => c.id) : []);

/** Stores a curve in its role's array (replacing the role's existing curve), in role order like extracted blueprints. */
function putCurve(d: CarDesign, role: RoleInfo, c: BlueprintCurve, drop?: string): CarDesign {
  const bp = d.body.blueprint!;
  const keep = (x: BlueprintCurve) => x.id !== role.id && x.id !== drop;
  const byRole = (a: BlueprintCurve, b: BlueprintCurve) => roleIndex(a.id) - roleIndex(b.id);
  const curves = bp.curves.filter(keep), lines = (bp.panelLines ?? []).filter(keep);
  if (role.store === 'curves') curves.push(c); else lines.push(c);
  curves.sort(byRole); lines.sort(byRole);
  const { panelLines: _p, ...rest } = bp;
  return withBp(d, { ...rest, curves, ...(lines.length ? { panelLines: lines } : {}) });
}

const curveFor = (d: CarDesign, role: RoleInfo, points: BlueprintHandle[], visible = true): BlueprintCurve => {
  const view = role.views[0];
  if (role.kind === 'outline') return { id: role.id, view, row: outlineRow(d, role.id), points, visible };
  if (role.kind === 'section') return { id: role.id, view, station: ALL_STATIONS[role.id], points, visible };
  return { id: role.id, view, points, visible };
};
const ALL_STATIONS: Record<string, number | undefined> = Object.fromEntries(ALL_BLUEPRINT_CURVES.map((def) => [def.id, def.station]));

export interface LineResult { design: CarDesign; error?: string; /** The role already had a curve and `replace` was not set. */ exists?: boolean; replaced?: boolean }

/**
 * Adds the line drawn in the editor as the curve of `roleId` (points in editor plane coordinates: h across, v up). Stored
 * exactly like an extracted curve of that role. An existing curve of the role is only replaced with `replace`.
 */
export function addDrawnLine(d: CarDesign, roleId: string, planePoints: BlueprintHandle[], view: ReferenceView, replace = false): LineResult {
  const role = roleInfo(roleId);
  if (!role) return { design: d, error: `Unknown line type ${roleId}.` };
  if (!role.views.includes(view)) return { design: d, error: `${role.short} is drawn in the ${role.views.join(' / ')} view, not the ${view} view.` };
  if (!d.body.blueprint) return { design: d, error: 'Start a blueprint first.' };
  const had = curveOfRole(d.body.blueprint, roleId);
  if (had && !replace) return { design: d, exists: true, error: `${role.short} is already drawn.` };
  const n = normalizeLine(role, planePoints.map((p) => ({ ...p, h: storedH(view, p.h), ...(p.t ? { t: [storedH(view, p.t[0]), p.t[1]] as [number, number] } : {}) })));
  if (!n.points) return { design: d, error: n.error };
  return { design: putCurve(d, role, curveFor(d, role, n.points, had?.visible !== false)), replaced: !!had };
}

/**
 * Changes what a drawn line is, keeping its points. Refused (with a message) when the new role belongs to another view,
 * when a half curve (mirrored) would become a full outline or the other way round, when a closed outline would become an
 * open line, or when the points do not suit the role. An open line becomes a closed outline by joining its ends.
 */
export function reassignRole(d: CarDesign, curveId: string, roleId: string, replace = false): LineResult {
  const bp = d.body.blueprint, cur = curveOfRole(bp, curveId), from = roleInfo(curveId), to = roleInfo(roleId);
  if (!bp || !cur || !from || !to) return { design: d, error: 'Select a line first.' };
  if (from.id === to.id) return { design: d };
  if (!to.views.includes(cur.view)) return { design: d, error: `${to.short} is a ${to.views.join(' / ')}-view line; this one is in the ${cur.view} view.` };
  if (from.half !== to.half) return { design: d, error: from.half ? `${to.short} is a full outline; this line is a half curve mirrored across the centre line.` : `${to.short} is a half curve mirrored across the centre line; this line is a full outline.` };
  if (from.closed && !to.closed) return { design: d, error: `${to.short} is an open line; this is a closed outline. Draw the line again instead.` };
  const had = curveOfRole(bp, to.id);
  if (had && !replace) return { design: d, exists: true, error: `${to.short} is already drawn.` };
  const n = normalizeLine(to, cur.points);
  if (!n.points) return { design: d, error: n.error };
  return { design: putCurve(d, to, curveFor(d, to, n.points, cur.visible !== false), from.id), replaced: !!had };
}

/** Removes a drawn line. */
export function deleteCurve(d: CarDesign, id: string): CarDesign {
  const bp = d.body.blueprint;
  if (!bp) return d;
  if (isOpeningId(id)) d = unlinkOpening(d, id);
  const lines = (bp.panelLines ?? []).filter((c) => c.id !== id);
  const { panelLines: _p, ...rest } = bp;
  return withBp(d, { ...rest, curves: bp.curves.filter((c) => c.id !== id), ...(lines.length ? { panelLines: lines } : {}) });
}

import { startFromBlank } from '../../body/blueprint-start';
import { archSeeds } from '../../body/blueprint-setup';
export { startFromBlank };

/**
 * "Start from blank" as the Blueprint entry offers it: the neutral starting body of startFromBlank, but the fixtures and
 * the wheel choices stay in the design (nothing but the body shape is replaced; undo restores everything).
 */
export function startBlankKeepingParts(d: CarDesign): CarDesign {
  const b = startFromBlank(d);
  return { ...b, fixtures: d.fixtures, wheels: d.wheels };
}

/** Puts the arch-lip lines on the wheels set in the proportions step: missing ones only, or all of them (`replace`). */
export function seedArchLines(d: CarDesign, replace = false): CarDesign {
  const seeds = archSeeds(d);
  let out = d;
  for (const id of ['archF', 'archR'] as const) {
    if (!replace && curveOfRole(out.body.blueprint, id)) continue;
    const r = addDrawnLine(out, id, seeds[id], 'side', true);
    if (!r.error) out = r.design;
  }
  return out;
}

/** Style of newly drawn free lines (default straight). */
export const lineStyleOf = (bp: BodyBlueprint | undefined): 'straight' | 'smooth' => bp?.lineStyle ?? 'straight';

/** How the body follows the lines: smooth (default) rounds and fairs, sharp keeps the corners you drew as creases with flat panels between. */
export const bodyStyleOf = (bp: BodyBlueprint | undefined): 'smooth' | 'sharp' => bp?.bodyStyle ?? 'smooth';

/**
 * Switches the body style and refits. Going back to Smooth puts back the slider values the sharp style had overridden
 * (flat faces, no crowns); they were kept in `sharpSaved`.
 */
export function setBodyStyle(d: CarDesign, style: 'smooth' | 'sharp'): CarDesign {
  const bp = d.body.blueprint;
  if (!bp) return d;
  if (style === 'sharp') return fitDesign(patchBlueprint(d, { bodyStyle: 'sharp' })).design;
  const { sharpSaved, ...rest } = bp;
  const back = { ...d, body: { ...d.body, values: { ...d.body.values, ...(sharpSaved ?? {}) } } };
  return fitDesign(withBp(back, { ...rest, bodyStyle: 'smooth' })).design;
}
