import { normalizeTrims, exportDesign, resolveTrim, structuralChanges, BASE_TRIM } from './trims';
import { eraWarnings } from './era';
import { normalizeReferenceMeasurement } from './reference-calibration';
import { normalizeLines } from '../body/lines';
import { normalizeBlueprint } from '../body/blueprint';
import { normalizeArtwork, normalizePartPaint } from '../parts/paint-design';
import { prepareBodyPaint, applyPaintMaterials } from '../parts/paint-meshes';
/**
 * Builds everything from a CarDesign: body, engines, wheels, fixtures, interior, BeamNG structure.
 * Pure and synchronous so it can run in a Web Worker or a Node test.
 */
import { normalizeMorphs, normalizeSelections } from '../body/sculpt-layers';
import { classWheelValues } from './proportions';
import { openWheelStarter } from './open-wheel-presets';
import { buildAccessoryMeshes } from '../beamng/detail-meshes';
import { buildOpenWheelMeshes } from '../beamng/open-wheel';
import { currentDyno, detailedExportSpec } from '../engine/cycle/stored';
import { BODY_TYPES, bodyParamDefs, bodyPreset, buildBody } from '../body';
import { chassisParamDefs, drivetrainParamDefs, buildVehicle, loadVehicle } from '../beamng';
import { ENGINE_PRESETS, buildEngineMeshes, engineParamDefs, simulateEngine } from '../engine';
import { buildFixtures, buildInterior, buildWheels, defaultFixtures, interiorParamDefs, paintParamDefs, wheelParamDefs } from '../parts';
import type { BodySurface, BuiltCar, CarLayout, EngineSpec } from './contracts';
import { DESIGN_FORMAT, DESIGN_VERSION, type CarDesign, type ReferenceImage } from './design';
import { transformMesh, type MeshData, type Vec3 } from './mesh';
import { defaultsOf, resolveParams } from './params';
import { suspensionWarnings } from '../analysis/suspension-warnings';
import { installElectricMotors } from '../engine/electric-installation';

/**
 * A typical starting drivetrain per body type: engine preferences (first that fits wins), orientation and driven
 * wheels. Small and boxy cars are transverse FWD like their real counterparts; sports cars stay longitudinal RWD.
 */
const STARTERS: Record<string, { engines: string[]; orientation: 'longitudinal' | 'transverse'; drive: 'FWD' | 'RWD' | 'AWD' }> = {
  hatchback: { engines: ['i4_turbo_2_0', 'i4_na_1_6', 'i3_turbo_1_0'], orientation: 'transverse', drive: 'FWD' },
  sedan: { engines: ['i4_turbo_2_0', 'i6_twinturbo_3_0', 'i4_na_1_6'], orientation: 'longitudinal', drive: 'RWD' },
  wagon: { engines: ['i4_diesel_2_0', 'i4_turbo_2_0', 'i4_na_1_6'], orientation: 'transverse', drive: 'FWD' },
  coupe: { engines: ['i6_twinturbo_3_0', 'v8_cross_5_0', 'i4_turbo_2_0', 'i4_na_highrev_2_0'], orientation: 'longitudinal', drive: 'RWD' },
  convertible: { engines: ['i4_turbo_2_0', 'i4_na_highrev_2_0', 'i4_na_1_6'], orientation: 'longitudinal', drive: 'RWD' },
  pickup: { engines: ['v8_pushrod_6_2', 'i6_diesel_3_0', 'v6_na_3_5'], orientation: 'longitudinal', drive: 'RWD' },
  van: { engines: ['i4_diesel_2_0', 'i4_na_1_6', 'i3_turbo_1_0'], orientation: 'transverse', drive: 'FWD' },
  suv: { engines: ['i6_twinturbo_3_0', 'i6_diesel_3_0', 'v6_na_3_5'], orientation: 'longitudinal', drive: 'AWD' },
  supercar: { engines: ['v8_flat_tt_4_0', 'v8_flat_na_4_5', 'v6_twinturbo_3_0'], orientation: 'longitudinal', drive: 'RWD' },
  prototype: { engines: ['v8_flat_tt_4_0', 'v6_twinturbo_3_0', 'flat4_turbo_2_5'], orientation: 'longitudinal', drive: 'RWD' },
  kei: { engines: ['i3_turbo_1_0'], orientation: 'transverse', drive: 'FWD' },
  minibus: { engines: ['i4_diesel_2_0', 'i4_turbo_2_0', 'i4_na_1_6'], orientation: 'transverse', drive: 'FWD' },
  cabover_truck: { engines: ['i4_diesel_2_0', 'i6_diesel_3_0', 'i4_na_1_6'], orientation: 'longitudinal', drive: 'RWD' },
  muscle: { engines: ['v8_pushrod_6_2', 'v8_cross_5_0', 'i6_twinturbo_3_0'], orientation: 'longitudinal', drive: 'RWD' },
  roadster: { engines: ['i4_na_highrev_2_0', 'i4_turbo_2_0', 'i4_na_1_6'], orientation: 'longitudinal', drive: 'RWD' },
  shooting_brake: { engines: ['i6_twinturbo_3_0', 'v8_cross_5_0', 'i4_turbo_2_0'], orientation: 'longitudinal', drive: 'RWD' },
  offroader: { engines: ['i6_diesel_3_0', 'v6_na_3_5', 'i4_diesel_2_0'], orientation: 'longitudinal', drive: 'AWD' },
  limousine: { engines: ['v8_cross_5_0', 'i6_twinturbo_3_0', 'v6_na_3_5'], orientation: 'longitudinal', drive: 'RWD' },
  microcar: { engines: ['i3_turbo_1_0'], orientation: 'transverse', drive: 'FWD' },
  hot_hatch: { engines: ['i4_turbo_2_0', 'i4_na_highrev_2_0', 'i3_turbo_1_0'], orientation: 'transverse', drive: 'FWD' },
  coupe_utility: { engines: ['v8_pushrod_6_2', 'v6_na_3_5', 'i6_diesel_3_0'], orientation: 'longitudinal', drive: 'RWD' },
  formula: { engines: ['i4_na_highrev_2_0', 'i4_na_1_6'], orientation: 'longitudinal', drive: 'RWD' },
  buggy: { engines: ['flat4_turbo_2_5', 'i4_na_1_6'], orientation: 'longitudinal', drive: 'RWD' },
  hotrod: { engines: ['v8_pushrod_6_2', 'v8_cross_5_0'], orientation: 'longitudinal', drive: 'RWD' },
  roadster_cycle: { engines: ['i4_na_highrev_2_0', 'i4_na_1_6'], orientation: 'longitudinal', drive: 'RWD' }
};

export function createDefaultDesign(template = BODY_TYPES[0]?.id ?? 'coupe'): CarDesign {
  const starter = STARTERS[template];
  const drivetrain = { ...defaultsOf(drivetrainParamDefs) };
  if (starter) {
    if ('engine.orientation' in drivetrain) drivetrain['engine.orientation'] = starter.orientation;
    if ('drive' in drivetrain) drivetrain.drive = starter.drive;
  }
  const design: CarDesign = {
    format: DESIGN_FORMAT,
    version: DESIGN_VERSION,
    meta: { name: 'Untitled Coupe', brand: 'Coachwork', vehicleId: 'cw_untitled', author: '', year: 2026, bodyStyle: 'Coupe' },
    // Catalogue grilles replace the two old, flat black holes cut directly into the nose.
    // Keeping those legacy openings as well as a grille fixture produced a stacked pair of
    // featureless slots on a new car.
    body: { template, values: { ...defaultsOf(bodyParamDefs), ...bodyPreset(template), 'nose.grilleSize': 0, 'nose.intakeSize': 0 }, sculpt: { topology: '', offsets: {} }, cuts: [], removedPanels: [], holes: [] },
    fixtures: [],
    wheels: { ...defaultsOf(wheelParamDefs), ...classWheelValues(template) },
    chassis: defaultsOf(chassisParamDefs),
    drivetrain,
    engines: [],
    activeEngine: 'engine_a',
    interior: defaultsOf(interiorParamDefs),
    paint: defaultsOf(paintParamDefs)
  };
  openWheelStarter(design);
  // Start with the first preferred engine that actually fits this body (checked against the real surface).
  const candidates = [
    ...(starter?.engines ?? []).map((id) => ENGINE_PRESETS.find((p) => p.id === id)).filter((p): p is (typeof ENGINE_PRESETS)[number] => !!p),
    ...ENGINE_PRESETS
  ];
  let chosen = candidates[0];
  let starterBody: ReturnType<typeof buildBody> | undefined;
  if (candidates.length) {
    const body = starterBody = (buildBody as (d: CarDesign, o?: { quality: 'preview' | 'export' }) => ReturnType<typeof buildBody>)(design, { quality: 'preview' });
    const transverse = drivetrain['engine.orientation'] === 'transverse';
    for (const preset of candidates.slice(0, 8)) {
      const values = { ...defaultsOf(engineParamDefs), ...preset.values };
      const spec = simulateEngine(values);
      const placed = placeEngine(buildEngineMeshes(values, spec), body.surface.layout, spec, transverse, 'probe_', body.surface);
      if (placed.fit.fits) {
        chosen = preset;
        break;
      }
    }
  }
  design.engines = [{ id: 'engine_a', name: chosen?.label ?? 'Engine', values: { ...defaultsOf(engineParamDefs), ...(chosen?.values ?? {}) } }];
  // A deterministic, body-fitted fixture set makes a new template read as a finished car.
  // Reuse the body already made for engine fit so this adds no second startup body build.
  starterBody ??= (buildBody as (d: CarDesign, o?: { quality: 'preview' | 'export' }) => ReturnType<typeof buildBody>)(design, { quality: 'preview' });
  // Catalogue wings are optional styling and add a large breakable aero part to the physics
  // model. Keep the starter car neutral and stable; the remaining fitted fixtures are trim.
  design.fixtures = defaultFixtures(template, starterBody.surface).filter((fixture) => fixture.id !== 'spoiler');
  return design;
}

/** Validates and upgrades a loaded design (missing params get defaults, unknown ones are dropped). */
function normalizeReferences(input: unknown[]): ReferenceImage[] {
  const views = ['side', 'front', 'rear', 'top'];
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const out: ReferenceImage[] = [];
  for (const r of input as Partial<ReferenceImage>[]) {
    if (!r || typeof r.dataUrl !== 'string' || !r.dataUrl.startsWith('data:image/')) continue;
    const off = Array.isArray(r.offset) ? r.offset : [];
    out.push({
      id: String(r.id ?? `ref_${out.length + 1}`),
      name: String(r.name ?? 'Reference'),
      view: views.includes(r.view as string) ? (r.view as ReferenceImage['view']) : 'side',
      dataUrl: r.dataUrl,
      width: Math.max(1, num(r.width, 1)),
      height: Math.max(1, num(r.height, 1)),
      opacity: Math.min(1, Math.max(0, num(r.opacity, 0.5))),
      visible: r.visible !== false,
      flipX: !!r.flipX,
      flipY: !!r.flipY,
      scale: Math.max(1e-5, num(r.scale, 0.005)),
      ...normalizeReferenceMeasurement(r),
      offset: [num(off[0], 0), num(off[1], 0)],
      front: r.front !== false
    });
  }
  return out;
}

export function normalizeDesign(input: unknown): CarDesign {
  const d = input as Partial<CarDesign> | null;
  if (!d || typeof d !== 'object' || d.format !== DESIGN_FORMAT) throw new Error('Not a Coachwork design file');
  if (typeof d.version !== 'number' || d.version > DESIGN_VERSION) throw new Error('This design was made with a newer version');
  const base = createDefaultDesign(d.body?.template);
  const id = String(d.meta?.vehicleId ?? base.meta.vehicleId).toLowerCase().replace(/[^a-z0-9_]/g, '_');
  const engines = Array.isArray(d.engines) && d.engines.length ? d.engines : base.engines;
  // sanitise engine ids, keep them unique, and remember old -> new so activeEngine follows its engine
  const used = new Set<string>();
  const idMap = new Map<string, string>();
  const engineIds = engines.map((e, i) => {
    const raw = String(e.id ?? `engine_${i}`);
    let nid = raw.replace(/[^a-z0-9_]/g, '_');
    for (let n = 2; used.has(nid); n++) nid = `${raw.replace(/[^a-z0-9_]/g, '_')}_${n}`;
    used.add(nid);
    if (!idMap.has(raw)) idMap.set(raw, nid);
    return nid;
  });
  return {
    ...base,
    meta: { ...base.meta, ...d.meta, vehicleId: /^[a-z]/.test(id) ? id.slice(0, 32) : `cw_${id}`.slice(0, 32) },
    body: {
      template: d.body?.template ?? base.body.template,
      values: resolveParams(bodyParamDefs, d.body?.values),
      sculpt: d.body?.sculpt ?? base.body.sculpt,
      cuts: Array.isArray(d.body?.cuts) ? d.body.cuts : [],
      removedPanels: Array.isArray(d.body?.removedPanels) ? d.body.removedPanels.filter((x): x is string => typeof x === 'string') : [],
      holes: Array.isArray(d.body?.holes) ? d.body.holes : [],
      ...(d.body?.blueprint !== undefined && normalizeBlueprint(d.body.blueprint) ? { blueprint: normalizeBlueprint(d.body.blueprint) } : {}),
      ...(d.body?.lines !== undefined ? { lines: normalizeLines(d.body.lines) } : {}),
      ...(d.body?.selections !== undefined ? { selections: normalizeSelections(d.body.selections) } : {}),
      ...(d.body?.morphs !== undefined ? { morphs: normalizeMorphs(d.body.morphs) } : {})
    },
    fixtures: Array.isArray(d.fixtures) ? d.fixtures : [],
    wheels: resolveParams(wheelParamDefs, d.wheels),
    chassis: resolveParams(chassisParamDefs, d.chassis),
    drivetrain: resolveParams(drivetrainParamDefs, d.drivetrain),
    engines: engines.map((e, i) => {
      const detailedDyno = currentDyno(e);
      return {
        id: engineIds[i],
        name: String(e.name ?? `Engine ${i + 1}`),
        values: resolveParams(engineParamDefs, e.values),
        ...(detailedDyno ? { detailedDyno } : {}),
        ...(typeof e.useDetailedCurve === 'boolean' ? { useDetailedCurve: e.useDetailedCurve } : {})
      };
    }),
    activeEngine: idMap.get(String(d.activeEngine)) ?? engineIds[0],
    interior: resolveParams(interiorParamDefs, d.interior),
    ...(d.partPaint !== undefined ? { partPaint: normalizePartPaint(d.partPaint) } : {}),
    ...(d.artwork !== undefined ? { artwork: normalizeArtwork(d.artwork) } : {}),
    ...(d.exportQuality !== undefined ? { exportQuality: d.exportQuality === 'high' ? 'high' as const : 'standard' as const } : {}),
    paint: resolveParams(paintParamDefs, d.paint),
    ...(Array.isArray(d.references) ? { references: normalizeReferences(d.references) } : {}),
    ...normalizeTrims(d)
  };
}

/** Lowest the engine's underside may sit: road clearance under the sump. */
const ENGINE_MIN_CLEARANCE = 0.1;
/** Gap kept between the top of the engine and the underside of the hood. */
const HOOD_GAP = 0.015;

export type EngineFit = {
  /** How far the engine still sticks out, metres: [sides (wider than the body), length (nose/tail or firewall), top (hood)]. */
  over: [number, number, number];
  fits: boolean;
  exposed?: boolean;
  /** Where the length problem is, when there is one. */
  lengthAt: 'nose' | 'tail' | 'firewall' | null;
  shiftY: number;
};

type Ray = (o: Vec3, d: Vec3) => { position: Vec3; normal: Vec3 } | null;

/** Worst overhang (m) of points beyond the body skin hit by rays cast from outside along `dir` toward them. */
function overhang(ray: Ray, pts: number[], dx: number, dy: number, dz: number, dir: Vec3, maxReach = 0.8, minFacing = 0): number {
  let worst = -Infinity;
  for (let i = 0; i < pts.length; i += 3) {
    const p: Vec3 = [pts[i] + dx, pts[i + 1] + dy, pts[i + 2] + dz];
    // Start 4 m outside the point, opposite to dir.
    const hit = ray([p[0] - dir[0] * 4, p[1] - dir[1] * 4, p[2] - dir[2] * 4], dir);
    if (!hit) continue;
    // Only a surface facing the ray counts (a nose face for the nose check); grazing hits on the hood or windscreen
    // belong to the hood check.
    if (-(hit.normal[0] * dir[0] + hit.normal[1] * dir[1] + hit.normal[2] * dir[2]) < minFacing) continue;
    // Positive when the point lies before the skin along the ray, i.e. outside the body.
    const t = (hit.position[0] - p[0]) * dir[0] + (hit.position[1] - p[1]) * dir[1] + (hit.position[2] - p[2]) * dir[2];
    // A hit far beyond the point means the ray slipped past this end of the body (e.g. under a bumper) and found the
    // other end: that point is judged by the hood/underside checks instead.
    if (t > maxReach) continue;
    worst = Math.max(worst, t);
  }
  return worst;
}

function sample(pts: number[], max: number): number[] {
  const stride = Math.max(1, Math.floor(pts.length / 3 / max)) * 3;
  const out: number[] = [];
  for (let i = 0; i < pts.length; i += stride) out.push(pts[i], pts[i + 1], pts[i + 2]);
  return out;
}

/**
 * Places engine meshes (engine-local: crank along Y, centred on x/y, bottom at z=0) into the engine bay, checked
 * against the real body: the hood above, the nose (or tail) ahead, the body sides and the firewall to the cabin.
 * It tries positions along the car (never into the cabin) and, at each, the highest height that clears the hood
 * without going below the sump clearance, and keeps the one that sticks out least. What still sticks out is
 * reported in `fit` so the UI can offer a bigger hood, a longer nose, a wider body or moving the cabin back.
 */
export function placeEngine(
  meshes: MeshData[],
  layout: CarLayout,
  spec: EngineSpec,
  transverse: boolean,
  prefix: string,
  surface?: BodySurface
): { meshes: MeshData[]; fit: EngineFit } {
  if (spec.electric) return installElectricMotors(placeEngine, meshes, layout, spec, prefix, surface);
  const bay = layout.engineBay;
  const cx = (bay.min[0] + bay.max[0]) / 2;
  const cy = (bay.min[1] + bay.max[1]) / 2;
  const [sx, sy, sz] = spec.size;
  const footprint: [number, number] = transverse ? [sy, sx] : [sx, sy];
  const lowest = Math.min(bay.min[2], Math.max(ENGINE_MIN_CLEARANCE, layout.floorZ - 0.03));
  const rot = transverse ? [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0] : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
  const at = (x: number, y: number, z: number) => [...rot, x, y, z, 1];
  let z = Math.max(lowest, Math.min(bay.min[2], bay.max[2] - 0.02 - sz));
  let y = cy;
  let over: [number, number, number] = [
    Math.max(0, footprint[0] - (bay.max[0] - bay.min[0])),
    Math.max(0, footprint[1] - (bay.max[1] - bay.min[1])),
    Math.max(0, z + sz - bay.max[2])
  ];
  let lengthAt: EngineFit['lengthAt'] = over[1] > 0.01 ? 'firewall' : null;
  if (surface) {
    const local = meshes.map((m) => transformMesh(m, at(0, 0, 0)));
    const all: number[] = [];
    for (const m of local) for (let i = 0; i < m.positions.length; i += 3) all.push(m.positions[i], m.positions[i + 1], m.positions[i + 2]);
    let ymin = Infinity, ymax = -Infinity, xmax = 0;
    for (let i = 0; i < all.length; i += 3) {
      ymin = Math.min(ymin, all[i + 1]);
      ymax = Math.max(ymax, all[i + 1]);
      xmax = Math.max(xmax, Math.abs(all[i]));
    }
    const pick = (f: (x: number, y: number, z: number) => boolean, n: number) => {
      const sel: number[] = [];
      for (let i = 0; i < all.length; i += 3) if (f(all[i], all[i + 1], all[i + 2])) sel.push(all[i], all[i + 1], all[i + 2]);
      return sample(sel, n);
    };
    const len = ymax - ymin;
    const topPts = pick((_x, _y, zz) => zz > sz * 0.55, 400);
    const frontPts = pick((_x, yy) => yy < ymin + len * 0.3, 200);
    const rearPts = pick((_x, yy) => yy > ymax - len * 0.3, 200);
    const sidePts = pick((xx) => Math.abs(xx) > xmax * 0.7, 200);
    const ray: Ray = (o, d) => surface.raycast(o, d);
    // The cabin is on one side of the bay; the body's end (nose or tail) on the other.
    const cabinY = (layout.cabin.min[1] + layout.cabin.max[1]) / 2;
    const toCabin = Math.sign(cabinY - cy) || 1;
    const fw = (layout as CarLayout & { firewallY?: number }).firewallY;
    // Firewall face toward the engine; fallback: a pedal box ahead of the steering wheel / behind the seats.
    const firewall =
      fw ?? (toCabin > 0 ? Math.min(layout.cabin.min[1], layout.steeringWheel[1] - 0.4) : Math.max(layout.cabin.max[1], layout.seats[0][1] + 0.35));
    const endPts = toCabin > 0 ? frontPts : rearPts; // the end of the engine facing the nose (front engine) / tail
    const endDir: Vec3 = toCabin > 0 ? [0, 1, 0] : [0, -1, 0]; // ray from beyond the car's end toward the engine
    let best: { y: number; z: number; top: number; end: number; side: number; wall: number; cost: number } | null = null;
    for (let shift = -0.3; shift <= 0.7001; shift += 0.05) {
      const yy = cy + toCabin * shift;
      // Distance the engine reaches past the firewall (into the cabin).
      const wall = toCabin > 0 ? yy + ymax - firewall : firewall - (yy + ymin);
      if (wall > 0.005 && shift > 0) break; // sliding further toward the cabin only makes it worse
      const top0 = overhang(ray, topPts, cx, yy, 0, [0, 0, -1]);
      if (top0 === -Infinity) continue;
      const zz = Math.min(Math.max(lowest, -top0 - HOOD_GAP), Math.max(lowest, bay.min[2]));
      const top = top0 + zz;
      const end = Math.max(0, overhang(ray, endPts, cx, yy, zz, endDir, 0.8, 0.6));
      const side = Math.max(
        0,
        overhang(ray, sidePts, cx, yy, zz, [-1, 0, 0], 0.8, 0.6),
        mirrorSide(ray, sidePts, cx, yy, zz),
        wheelClash(layout, all, cx, yy, zz)
      );
      const cost = layout.exposedEngine
        ? wheelClash(layout, all, cx, yy, zz) + end + Math.max(0, wall) * 2
        : Math.max(0, top + HOOD_GAP) + end + side + Math.max(0, wall) * 2;
      if (!best || cost < best.cost - 0.002) best = { y: yy, z: zz, top, end, side, wall, cost };
      if (cost < 0.002) break;
    }
    if (best) {
      y = best.y;
      z = best.z;
      const lengthOver = Math.max(best.end, Math.max(0, best.wall));
      over = [layout.exposedEngine ? wheelClash(layout, all, cx, y, z) : best.side, lengthOver, layout.exposedEngine ? 0 : Math.max(0, best.top + HOOD_GAP)];
      lengthAt = lengthOver < 0.01 ? null : best.wall >= best.end ? 'firewall' : toCabin > 0 ? 'nose' : 'tail';
    }
  }
  const m = at(cx, y, z);
  return {
    meshes: meshes.map((mesh) => ({ ...transformMesh(mesh, m, `${prefix}${mesh.name}`), part: 'engine' })),
    fit: { over, fits: over.every((v) => v < 0.01), lengthAt, shiftY: y - cy, ...(layout.exposedEngine ? { exposed: true } : {}) }
  };
}

/**
 * How far (m) any engine point reaches into a wheel's swept envelope (tyre, with room to steer and to compress
 * the suspension). Transverse engines and wide V/flat/W engines usually hit the wheels before the body sides.
 */
function wheelClash(layout: CarLayout, pts: number[], dx: number, dy: number, dz: number): number {
  let worst = 0;
  const axles = [
    { y: layout.frontAxleY, r: layout.wheelRadiusFront, w: layout.wheelWidthFront, track: layout.trackFront, hub: layout.hubZFront, steer: 0.09 },
    { y: layout.rearAxleY, r: layout.wheelRadiusRear, w: layout.wheelWidthRear, track: layout.trackRear, hub: layout.hubZRear, steer: 0.03 }
  ];
  for (const a of axles) {
    const inner = a.track / 2 - a.w / 2 - a.steer; // inner face of the tyre, minus steering sweep
    const reach = a.r + 0.05; // tyre radius plus bump travel
    for (let i = 0; i < pts.length; i += 3) {
      const x = Math.abs(pts[i] + dx), y = pts[i + 1] + dy, z = pts[i + 2] + dz;
      if (x <= inner || Math.hypot(y - a.y, z - a.hub) > reach) continue;
      worst = Math.max(worst, x - inner);
    }
  }
  return worst;
}

/** Side overhang checked from both sides of the car. */
function mirrorSide(ray: Ray, pts: number[], dx: number, dy: number, dz: number): number {
  return Math.max(0, overhang(ray, pts, dx, dy, dz, [1, 0, 0], 0.8, 0.6));
}

function uniqueNames(meshes: MeshData[]): MeshData[] {
  const seen = new Map<string, number>();
  return meshes.map((m) => {
    const base = m.name.replace(/[^A-Za-z0-9_]/g, '_');
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n === 0 && base === m.name ? m : { ...m, name: n === 0 ? base : `${base}_${n}` };
  });
}

export interface BuildOptions {
  /**
   * 'preview' for live editing: skips the ride-height settle run in the BeamNG generator (about 140 ms) and asks the
   * body for its preview subdivision. 'export' (default) builds exactly what gets written to the mod.
   */
  quality?: 'preview' | 'export';
}

export function buildCar(design: CarDesign, opts: BuildOptions = {}): BuiltCar {
  const quality = opts.quality ?? 'export';
  // the export always builds the base trim with every trim's engine; each trim then becomes its own .pc (src/core/trims.ts)
  const original = design;
  if (quality === 'export') design = exportDesign(design);
  const warnings: string[] = [];
  const body = (buildBody as (d: CarDesign, o?: { quality: 'preview' | 'export' }) => ReturnType<typeof buildBody>)(design, { quality });
  warnings.push(...body.warnings);
  const layout = body.surface.layout;
  const transverse = design.drivetrain['engine.orientation'] === 'transverse';
  const engineVariants = design.engines.map((variant) => {
    const spec = detailedExportSpec(variant, simulateEngine(variant.values));
    const placed = placeEngine(buildEngineMeshes(variant.values, spec), layout, spec, transverse, `${variant.id}_`, body.surface);
    return { id: variant.id, spec, meshes: placed.meshes, fit: placed.fit, name: variant.name };
  });
  const active = engineVariants.find((e) => e.id === design.activeEngine) ?? engineVariants[0];
  warnings.push(...active.spec.warnings);
  for (const e of engineVariants) {
    if (e.fit.exposed) warnings.push(`Engine "${e.name}" is exposed: its cover is removed; protrusion beyond the open body is allowed. Wheel and firewall clearance still apply.`);
    if (e.fit.fits) continue;
    const cm = (v: number) => Math.round(v * 100);
    const parts = [
      e.fit.over[2] > 0.01 && `${cm(e.fit.over[2])} cm taller than the hood allows (raise the hood or nose, add a hood bulge, or fit a hood scoop)`,
      e.fit.over[1] > 0.01 &&
        (e.fit.lengthAt === 'firewall'
          ? `${cm(e.fit.over[1])} cm too long, it reaches into the cabin (lengthen the hood or move the cabin back)`
          : `${cm(e.fit.over[1])} cm too long for the ${e.fit.lengthAt ?? 'bay'} (lengthen the ${e.fit.lengthAt === 'tail' ? 'rear overhang' : 'nose or front overhang'})`),
      e.fit.over[0] > 0.01 && `${cm(e.fit.over[0])} cm too wide, it hits the wheels or body sides (widen the track or body, or turn the engine ${transverse ? 'longitudinal' : 'transverse'})`
    ].filter(Boolean);
    warnings.push(`Engine "${e.name}" doesn't fit: ${parts.join('; ')}.`);
  }
  body.meshes = prepareBodyPaint(body.meshes, layout);
  const wheels = buildWheels(design, layout);
  const fixtures = buildFixtures(design, body.surface, body.panels);
  const interior = buildInterior(design, layout);
  const openWheel = prepareBodyPaint(buildOpenWheelMeshes(design, layout, wheels, engineVariants.map(e => e.spec)), layout);
  const ice = active.spec.electric ? engineVariants.find(e => !e.spec.electric) : active;
  const accessoryMeshes = buildAccessoryMeshes(design, layout, wheels, ice?.spec, ice?.meshes ?? [], fixtures);
  const meshes = applyPaintMaterials(uniqueNames([...body.meshes, ...fixtures, ...wheels.meshes, ...openWheel, ...active.meshes, ...interior, ...(active.spec.electric ? [] : accessoryMeshes)]), design);
  const vehicle = buildVehicle({
    design,
    body,
    engines: engineVariants.map((e) => e.spec),
    wheels,
    meshes,
    engineMeshes: engineVariants.map((e) => e.meshes),
    accessoryMeshes,
    trimRideHeight: quality === 'export'
  });
  if (quality === 'export' && original.trims?.length) applyTrimVars(vehicle.files, original, design);
  warnings.push(...vehicle.issues.filter((i) => i.level === 'warning').map((i) => `${i.where}: ${i.message}`));
  warnings.push(...suspensionWarnings({ design, body, engine: active.spec, wheels, vehicle }));
  warnings.push(...eraWarnings(design));
  return { design, body, engine: active.spec, engineVariants, wheels, meshes, accessoryMeshes, vehicle, warnings };
}

const eq = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/**
 * Fills each trim's .pc "vars" with the tuning variables its overrides change. The values are not recomputed here: each trim
 * is built standalone (as its own design) and the defaults of its variables are compared with the shared build's defaults for
 * the same config, so springs, dampers, ARBs, alignment, gearing, diffs, tyres, brakes and aids use exactly the export's own
 * conversions. Variables of an axle or driveline whose structure (suspension/gearbox type, drive, ...) differs stay at the base.
 */
function applyTrimVars(files: Record<string, string>, original: CarDesign, exported: CarDesign): void {
  const base = resolveTrim(original, BASE_TRIM);
  for (const t of exported.trims ?? []) {
    const name = `trim_${t.id}.pc`;
    if (!files[name]) continue;
    const eff = resolveTrim(original, t.id);
    const alone = buildCar({ ...eff, trims: undefined, activeTrim: undefined, baseTrimName: undefined }, { quality: 'export' });
    const want = loadVehicle(alone.vehicle.files, 'default.pc').variables;
    const have = loadVehicle(files, name).variables;
    const sc = structuralChanges(base, eff);
    const vars: Record<string, number> = {};
    for (const [k, v] of Object.entries(want)) {
      if (!(k in have) || eq(v, have[k])) continue;
      if (sc.front && /_F$/.test(k) && /^\$(spring|damp|arb|camber|caster|toe|trackoffset)/.test(k)) continue;
      if (sc.rear && /_R$/.test(k) && /^\$(spring|damp|arb|camber|caster|toe|trackoffset)/.test(k)) continue;
      if (sc.driveline && /^\$(gear|finaldrive|cvt|lsd|diff|ev_)/.test(k)) continue;
      vars[k] = v;
    }
    // brake torque has no variable of its own: the exported torque is multiplied by $brakestrength (0.6..1.4)
    const tq = Number(eff.chassis['brakes.torque']) / Number(base.chassis['brakes.torque']);
    if (Number.isFinite(tq) && !eq(tq, 1)) vars['$brakestrength'] = Math.min(1.4, Math.max(0.6, Math.round(tq * 1e4) / 1e4));
    const pc = JSON.parse(files[name]);
    files[name] = JSON.stringify({ ...pc, vars: { ...pc.vars, ...vars } }, null, 2);
  }
}
