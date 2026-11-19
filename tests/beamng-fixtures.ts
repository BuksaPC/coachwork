/**
 * Hand-made VehicleBuildInput on the analytic mock surface, with panels (hood, doors, trunk, bumpers, fender, roof),
 * glass, lights and three engine variants (NA, twin-turbo, supercharged). Independent of the body/engine modules.
 */
import type { EngineSpec, PanelInfo } from '../src/core/contracts';
import { createDefaultDesign } from '../src/core/pipeline';
import { mockSurface } from '../src/core/mock-surface';
import { box } from '../src/core/shapes';
import type { MeshData, Vec3 } from '../src/core/mesh';
import { buildWheels } from '../src/parts';
import type { VehicleBuildInput } from '../src/beamng';
import type { Values } from '../src/core/design';

export function mockEngine(over: Partial<EngineSpec> = {}): EngineSpec {
  const torqueCurve: [number, number][] = [0, 800, 1500, 2500, 3500, 4500, 5500, 6500, 7000].map((rpm) => [rpm, rpm === 0 ? 0 : Math.round(200 + 120 * Math.sin((rpm / 7000) * Math.PI))]);
  return {
    torqueCurve,
    powerCurve: torqueCurve.map(([rpm, nm]) => [rpm, (nm * rpm) / 9549]),
    peakTorque: { rpm: 3500, nm: 320 },
    peakPower: { rpm: 6000, kw: 190 },
    displacementL: 3.0,
    cylinders: 6,
    idleRPM: 800,
    maxRPM: 7000,
    redlineRPM: 6800,
    inertia: 0.15,
    friction: 14,
    dynamicFriction: 0.022,
    engineBrakeTorque: 35,
    fuel: 'gasoline',
    bsfcMin: 240,
    massKg: 170,
    size: [0.6, 0.7, 0.65],
    thermal: { blockMassKg: 45, coolantLitres: 8, oilLitres: 6, radiatorArea: 0.35 },
    reliability: 85,
    firingOrder: [1, 5, 3, 6, 2, 4],
    firingIntervalsDeg: [120, 120, 120, 120, 120, 120],
    warnings: [],
    ...over
  };
}

const PANELS: PanelInfo[] = [
  { id: 'hood', kind: 'hood', side: 'C', hinge: 'rear', bounds: { min: [-0.62, -2.05, 0.6], max: [0.62, -0.95, 0.78] } },
  { id: 'trunk', kind: 'trunk', side: 'C', hinge: 'front', bounds: { min: [-0.6, 1.3, 0.62], max: [0.6, 2.05, 0.8] } },
  {
    id: 'door_FL',
    kind: 'door',
    side: 'L',
    hinge: 'front',
    hingeAxis: [
      [0.86, -0.75, 0.4],
      [0.84, -0.78, 0.95]
    ],
    bounds: { min: [0.78, -0.8, 0.25], max: [0.92, 0.45, 1.05] }
  },
  {
    id: 'door_FR',
    kind: 'door',
    side: 'R',
    hinge: 'front',
    hingeAxis: [
      [-0.86, -0.75, 0.4],
      [-0.84, -0.78, 0.95]
    ],
    bounds: { min: [-0.92, -0.8, 0.25], max: [-0.78, 0.45, 1.05] }
  },
  { id: 'bumper_F', kind: 'bumper_front', side: 'C', hinge: 'none', bounds: { min: [-0.7, -2.22, 0.22], max: [0.7, -2.0, 0.55] } },
  { id: 'bumper_R', kind: 'bumper_rear', side: 'C', hinge: 'none', bounds: { min: [-0.7, 2.0, 0.25], max: [0.7, 2.22, 0.6] } },
  { id: 'fender_FL', kind: 'fender', side: 'L', hinge: 'none', bounds: { min: [0.75, -1.95, 0.4], max: [0.9, -0.85, 0.75] } },
  { id: 'roof', kind: 'roof', side: 'C', hinge: 'none', bounds: { min: [-0.6, -0.3, 1.2], max: [0.6, 0.9, 1.38] } }
];

export interface MockOptions {
  chassis?: Values;
  drivetrain?: Values;
  engines?: EngineSpec[];
}

export function mockInput(opt: MockOptions = {}): VehicleBuildInput {
  const base = createDefaultDesign();
  const engines = opt.engines ?? [
    mockEngine(),
    mockEngine({
      massKg: 190,
      turbo: { count: 2, maxBoostBar: 1.1, boostCurve: [[0, 0], [2000, 0.4], [3000, 1.0], [7000, 1.0]], spoolFactor: 0.6, wastegateBar: 1.0, bovEnabled: true }
    }),
    mockEngine({ cylinders: 8, massKg: 230, size: [0.75, 0.75, 0.7], supercharger: { type: 'roots', maxBoostBar: 0.6, boostCurve: [[0, 0.3], [7000, 0.6]] } })
  ];
  const design = {
    ...base,
    meta: { ...base.meta, vehicleId: 'cw_mock', name: 'Mock GT' },
    chassis: { ...base.chassis, ...(opt.chassis ?? {}) },
    drivetrain: { ...base.drivetrain, ...(opt.drivetrain ?? {}) },
    engines: engines.map((_, i) => ({ id: `eng_${i}`, name: `Engine ${i}`, values: {} })),
    activeEngine: 'eng_0'
  };
  const surface = mockSurface();
  const layout = surface.layout;
  const meshes: MeshData[] = [box('body_shell', 'body', 'paint', surface.bounds.min, surface.bounds.max)];
  for (const p of PANELS) meshes.push(box(`${p.id}_skin`, p.id, 'paint', p.bounds.min, p.bounds.max));
  meshes.push(box('door_FL_glass', 'door_FL', 'glass', [0.8, -0.6, 0.85], [0.85, 0.3, 1.1]));
  meshes.push(box('windscreen', 'glass', 'glass', [-0.6, -0.9, 0.85], [0.6, -0.5, 1.2]));
  meshes.push(box('headlight_L', 'body', 'light_head', [0.5, -2.18, 0.55], [0.7, -2.1, 0.62]));
  meshes.push(box('taillight_L', 'body', 'light_tail', [0.5, 2.1, 0.6], [0.7, 2.18, 0.68]));
  meshes.push(box('seat', 'interior', 'interior_seat', [0.2, -0.1, 0.25], [0.55, 0.4, 0.9]));
  meshes.push(box('wheel_box', 'steer', 'interior', [0.3, -0.4, 0.75], [0.45, -0.3, 0.95]));
  meshes.push(box('wing', 'aero', 'carbon', [-0.7, 1.9, 0.95], [0.7, 2.1, 1.0]));
  const wheels = buildWheels(design, layout);
  meshes.push(...wheels.meshes);
  const bay = layout.engineBay;
  const engineMeshes = engines.map((e, i) => {
    const c: Vec3 = [(bay.min[0] + bay.max[0]) / 2, (bay.min[1] + bay.max[1]) / 2, Math.max(bay.min[2], layout.floorZ + 0.05)];
    return [box(`eng_${i}_block`, 'engine', 'engine_block', [c[0] - e.size[0] / 2, c[1] - e.size[1] / 2, c[2]], [c[0] + e.size[0] / 2, c[1] + e.size[1] / 2, c[2] + e.size[2]])];
  });
  meshes.push(...engineMeshes[0]);
  return {
    design,
    body: { meshes: meshes.filter((m) => !m.part.startsWith('wheel') && !m.part.startsWith('hub')), surface, panels: PANELS, cage: { positions: new Float32Array(), edges: new Uint32Array() }, warnings: [] },
    engines,
    wheels,
    meshes,
    engineMeshes
  };
}
