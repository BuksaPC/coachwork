/**
 * Builds everything from a CarDesign: body, engines, wheels, fixtures, interior, BeamNG structure.
 * Pure and synchronous so it can run in a Web Worker or a Node test.
 */
import { BODY_TYPES, bodyParamDefs, bodyPreset, buildBody } from '../body';
import { chassisParamDefs, drivetrainParamDefs, buildVehicle } from '../beamng';
import { ENGINE_PRESETS, buildEngineMeshes, engineParamDefs, simulateEngine } from '../engine';
import { buildFixtures, buildInterior, buildWheels, interiorParamDefs, paintParamDefs, wheelParamDefs } from '../parts';
import type { BodySurface, BuiltCar, CarLayout, EngineSpec } from './contracts';
import { DESIGN_FORMAT, DESIGN_VERSION, type CarDesign } from './design';
import { transformMesh, type MeshData } from './mesh';
import { defaultsOf, resolveParams } from './params';

export function createDefaultDesign(template = BODY_TYPES[0]?.id ?? 'coupe'): CarDesign {
  const engine = ENGINE_PRESETS[0];
  const design: CarDesign = {
    format: DESIGN_FORMAT,
    version: DESIGN_VERSION,
    meta: { name: 'Untitled Coupe', brand: 'Coachwork', vehicleId: 'cw_untitled', author: '', year: 2026, bodyStyle: 'Coupe' },
    body: { template, values: { ...defaultsOf(bodyParamDefs), ...bodyPreset(template) }, sculpt: { topology: '', offsets: {} }, cuts: [], removedPanels: [], holes: [] },
    fixtures: [],
    wheels: defaultsOf(wheelParamDefs),
    chassis: defaultsOf(chassisParamDefs),
    drivetrain: defaultsOf(drivetrainParamDefs),
    engines: [{ id: 'engine_a', name: engine?.label ?? 'Engine', values: { ...defaultsOf(engineParamDefs), ...(engine?.values ?? {}) } }],
    activeEngine: 'engine_a',
    interior: defaultsOf(interiorParamDefs),
    paint: defaultsOf(paintParamDefs)
  };
  // New cars start bare: the user installs fixtures from the catalogue (src/parts catalog.ts).
  return design;
}

/** Validates and upgrades a loaded design (missing params get defaults, unknown ones are dropped). */
export function normalizeDesign(input: unknown): CarDesign {
  const d = input as Partial<CarDesign> | null;
  if (!d || typeof d !== 'object' || d.format !== DESIGN_FORMAT) throw new Error('Not a Coachwork design file');
  if (typeof d.version !== 'number' || d.version > DESIGN_VERSION) throw new Error('This design was made with a newer version');
  const base = createDefaultDesign(d.body?.template);
  const id = String(d.meta?.vehicleId ?? base.meta.vehicleId).toLowerCase().replace(/[^a-z0-9_]/g, '_');
  const engines = Array.isArray(d.engines) && d.engines.length ? d.engines : base.engines;
  return {
    ...base,
    meta: { ...base.meta, ...d.meta, vehicleId: /^[a-z]/.test(id) ? id.slice(0, 32) : `cw_${id}`.slice(0, 32) },
    body: {
      template: d.body?.template ?? base.body.template,
      values: resolveParams(bodyParamDefs, d.body?.values),
      sculpt: d.body?.sculpt ?? base.body.sculpt,
      cuts: Array.isArray(d.body?.cuts) ? d.body.cuts : [],
      removedPanels: Array.isArray(d.body?.removedPanels) ? d.body.removedPanels.filter((x): x is string => typeof x === 'string') : [],
      holes: Array.isArray(d.body?.holes) ? d.body.holes : []
    },
    fixtures: Array.isArray(d.fixtures) ? d.fixtures : [],
    wheels: resolveParams(wheelParamDefs, d.wheels),
    chassis: resolveParams(chassisParamDefs, d.chassis),
    drivetrain: resolveParams(drivetrainParamDefs, d.drivetrain),
    engines: engines.map((e, i) => ({
      id: String(e.id ?? `engine_${i}`).replace(/[^a-z0-9_]/g, '_'),
      name: String(e.name ?? `Engine ${i + 1}`),
      values: resolveParams(engineParamDefs, e.values)
    })),
    activeEngine: engines.some((e) => e.id === d.activeEngine) ? String(d.activeEngine) : String(engines[0].id),
    interior: resolveParams(interiorParamDefs, d.interior),
    paint: resolveParams(paintParamDefs, d.paint)
  };
}

/** Lowest the engine's underside may sit: road clearance under the sump. */
const ENGINE_MIN_CLEARANCE = 0.1;
/** Gap kept between the top of the engine and the underside of the hood. */
const HOOD_GAP = 0.015;

type EngineFit = { over: [number, number, number]; fits: boolean; shiftY: number };

/** Highest amount (m) any sampled engine vertex sits above the body's top surface, or -Infinity if none is under it. */
function pokeThrough(surface: BodySurface, verts: number[], dx: number, dy: number, dz: number): number {
  let worst = -Infinity;
  for (let i = 0; i < verts.length; i += 3) {
    const hit = surface.raycast([verts[i] + dx, verts[i + 1] + dy, 4], [0, 0, -1]);
    if (hit) worst = Math.max(worst, verts[i + 2] + dz - hit.position[2]);
  }
  return worst;
}

/**
 * Places engine meshes (engine-local: crank along Y, centred on x/y, bottom at z=0) into the engine bay.
 * The engine is lowered as far as the sump clearance allows and, if it still breaks through the hood, slid toward
 * the cabin (under the cowl, as front-mid engines are) up to 0.45 m. Whatever still sticks out is reported in `fit`
 * so the UI can suggest a taller hood, a bulge or a scoop. Without a surface only the bay box is used.
 */
export function placeEngine(
  meshes: MeshData[],
  layout: CarLayout,
  spec: EngineSpec,
  transverse: boolean,
  prefix: string,
  surface?: BodySurface
): { meshes: MeshData[]; fit: EngineFit } {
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
  if (surface) {
    // Sample vertices of the placed-at-origin engine (rotation only), every ~4th vertex of each mesh.
    const local = meshes.map((m) => transformMesh(m, at(0, 0, 0)));
    // Only the upper part of the engine can reach the hood: keep vertices in the top 45% of its height, ~400 of them.
    const top: number[] = [];
    for (const m of local)
      for (let i = 0; i < m.positions.length; i += 3) if (m.positions[i + 2] > sz * 0.55) top.push(m.positions[i], m.positions[i + 1], m.positions[i + 2]);
    const stride = Math.max(1, Math.floor(top.length / 3 / 400)) * 3;
    const verts: number[] = [];
    for (let i = 0; i < top.length; i += stride) verts.push(top[i], top[i + 1], top[i + 2]);
    const toCabin = Math.sign((layout.cabin.min[1] + layout.cabin.max[1]) / 2 - cy) || 1;
    let best = { y, z, poke: Infinity };
    for (let shift = 0; shift <= 0.45001; shift += 0.05) {
      const yy = cy + toCabin * shift;
      // Raise to just under the hood, or lower until it clears, within the clearance limit.
      const poke0 = pokeThrough(surface, verts, cx, yy, 0);
      if (poke0 === -Infinity) continue;
      const zz = Math.max(lowest, -poke0 - HOOD_GAP);
      const zClamped = Math.min(zz, Math.max(lowest, bay.min[2]));
      const poke = poke0 + zClamped;
      if (poke < best.poke - 0.005) best = { y: yy, z: zClamped, poke };
      if (poke <= -HOOD_GAP + 0.001) break;
    }
    if (best.poke < Infinity) {
      y = best.y;
      z = best.z;
      over = [over[0], 0, Math.max(0, best.poke + HOOD_GAP)];
    }
  }
  const m = at(cx, y, z);
  return {
    meshes: meshes.map((mesh) => ({ ...transformMesh(mesh, m, `${prefix}${mesh.name}`), part: 'engine' })),
    fit: { over, fits: over.every((v) => v < 0.01), shiftY: y - cy }
  };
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
  const warnings: string[] = [];
  const body = (buildBody as (d: CarDesign, o?: { quality: 'preview' | 'export' }) => ReturnType<typeof buildBody>)(design, { quality });
  warnings.push(...body.warnings);
  const layout = body.surface.layout;
  const transverse = design.drivetrain['engine.orientation'] === 'transverse';
  const engineVariants = design.engines.map((variant) => {
    const spec = simulateEngine(variant.values);
    const placed = placeEngine(buildEngineMeshes(variant.values, spec), layout, spec, transverse, `${variant.id}_`, body.surface);
    return { id: variant.id, spec, meshes: placed.meshes, fit: placed.fit, name: variant.name };
  });
  const active = engineVariants.find((e) => e.id === design.activeEngine) ?? engineVariants[0];
  warnings.push(...active.spec.warnings);
  for (const e of engineVariants) {
    if (e.fit.fits) continue;
    const cm = (v: number) => Math.round(v * 100);
    const parts = [
      e.fit.over[2] > 0.01 && `${cm(e.fit.over[2])} cm taller than the hood allows (raise the hood or nose, add a hood bulge, or fit a hood scoop)`,
      e.fit.over[0] > 0.01 && `${cm(e.fit.over[0])} cm too wide for the bay`
    ].filter(Boolean);
    warnings.push(`Engine "${e.name}" doesn't fit: ${parts.join('; ')}.`);
  }
  const wheels = buildWheels(design, layout);
  const fixtures = buildFixtures(design, body.surface);
  const interior = buildInterior(design, layout);
  const meshes = uniqueNames([...body.meshes, ...fixtures, ...wheels.meshes, ...active.meshes, ...interior]);
  const vehicle = buildVehicle({
    design,
    body,
    engines: engineVariants.map((e) => e.spec),
    wheels,
    meshes,
    engineMeshes: engineVariants.map((e) => e.meshes),
    trimRideHeight: quality === 'export'
  });
  warnings.push(...vehicle.issues.filter((i) => i.level === 'warning').map((i) => `${i.where}: ${i.message}`));
  return { design, body, engine: active.spec, engineVariants, wheels, meshes, vehicle, warnings };
}
