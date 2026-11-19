/**
 * Builds everything from a CarDesign: body, engines, wheels, fixtures, interior, BeamNG structure.
 * Pure and synchronous so it can run in a Web Worker or a Node test.
 */
import { BODY_TYPES, bodyParamDefs, bodyPreset, buildBody } from '../body';
import { chassisParamDefs, drivetrainParamDefs, buildVehicle } from '../beamng';
import { ENGINE_PRESETS, buildEngineMeshes, engineParamDefs, simulateEngine } from '../engine';
import { buildFixtures, buildInterior, buildWheels, defaultFixtures, interiorParamDefs, paintParamDefs, wheelParamDefs } from '../parts';
import type { BuiltCar, CarLayout, EngineSpec } from './contracts';
import { DESIGN_FORMAT, DESIGN_VERSION, type CarDesign } from './design';
import { transformMesh, type MeshData } from './mesh';
import { defaultsOf, resolveParams } from './params';

export function createDefaultDesign(template = BODY_TYPES[0]?.id ?? 'coupe'): CarDesign {
  const engine = ENGINE_PRESETS[0];
  const design: CarDesign = {
    format: DESIGN_FORMAT,
    version: DESIGN_VERSION,
    meta: { name: 'Untitled Coupe', brand: 'Coachwork', vehicleId: 'cw_untitled', author: '', year: 2026, bodyStyle: 'Coupe' },
    body: { template, values: { ...defaultsOf(bodyParamDefs), ...bodyPreset(template) }, sculpt: { topology: '', offsets: {} }, cuts: [] },
    fixtures: [],
    wheels: defaultsOf(wheelParamDefs),
    chassis: defaultsOf(chassisParamDefs),
    drivetrain: defaultsOf(drivetrainParamDefs),
    engines: [{ id: 'engine_a', name: engine?.label ?? 'Engine', values: { ...defaultsOf(engineParamDefs), ...(engine?.values ?? {}) } }],
    activeEngine: 'engine_a',
    interior: defaultsOf(interiorParamDefs),
    paint: defaultsOf(paintParamDefs)
  };
  // Default fixtures are placed by looking at the real body surface (raycasts onto nose, tail and flanks).
  const body = (buildBody as (d: CarDesign, o?: { quality: 'preview' | 'export' }) => ReturnType<typeof buildBody>)(design, { quality: 'preview' });
  return { ...design, fixtures: defaultFixtures(template, body.surface) };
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
      cuts: Array.isArray(d.body?.cuts) ? d.body.cuts : []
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

/** Places engine meshes (engine-local: crank along Y, centred on x/y, bottom at z=0) into the engine bay. */
export function placeEngine(meshes: MeshData[], layout: CarLayout, spec: EngineSpec, transverse: boolean, prefix: string): MeshData[] {
  const bay = layout.engineBay;
  const cx = (bay.min[0] + bay.max[0]) / 2;
  const cy = (bay.min[1] + bay.max[1]) / 2;
  const z = Math.max(bay.min[2], layout.floorZ + 0.05);
  void spec;
  // column-major 4x4: optional 90° yaw for transverse engines, then translate
  const m = transverse ? [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, cx, cy, z, 1] : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, cx, cy, z, 1];
  return meshes.map((mesh) => ({ ...transformMesh(mesh, m, `${prefix}${mesh.name}`), part: 'engine' }));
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
    const meshes = placeEngine(buildEngineMeshes(variant.values, spec), layout, spec, transverse, `${variant.id}_`);
    return { id: variant.id, spec, meshes };
  });
  const active = engineVariants.find((e) => e.id === design.activeEngine) ?? engineVariants[0];
  warnings.push(...active.spec.warnings);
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
