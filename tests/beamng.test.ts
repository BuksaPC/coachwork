import { describe, expect, it } from 'vitest';
import { buildCar, createDefaultDesign } from '../src/core/pipeline';
import { isPlateFixtureMesh } from '../src/parts/light-meshes';
import { resolveParams } from '../src/core/params';
import {
  buildVehicle,
  chassisParamDefs,
  driveTest,
  dropTest,
  drivetrainParamDefs,
  lintVehicle,
  loadVehicle,
  settleTest,
  vehicleMass
} from '../src/beamng';
import { evalExpr } from '../src/beamng/jbeam';
import { dihedral, dihedralForces } from '../src/beamng/sim';
import { generatedWheelMass } from '../src/beamng/jbeam';
import type { BeamNGVehicle } from '../src/core/contracts';
import { mockEngine, mockInput } from './beamng-fixtures';

const errors = (v: BeamNGVehicle) => v.issues.filter((i) => i.level === 'error');
const fmt = (v: BeamNGVehicle) => errors(v).map((i) => `${i.where}: ${i.message}`);

describe('beamng params', () => {
  it('exposes engine.orientation, gear ratio ids and final drive as the pipeline and UI expect', () => {
    const o = drivetrainParamDefs.find((d) => d.id === 'engine.orientation');
    expect(o?.kind).toBe('choice');
    expect(o && o.kind === 'choice' ? o.options.map((x) => x.value).sort() : []).toEqual(['longitudinal', 'transverse']);
    for (let i = 1; i <= 10; i++) expect(drivetrainParamDefs.some((d) => d.id === `gearbox.gear${i}` && /gear|ratio/.test(d.id))).toBe(true);
    expect(drivetrainParamDefs.some((d) => d.id === 'gearbox.finalDrive')).toBe(true);
  });
  it('has unique ids and self-consistent defaults', () => {
    for (const defs of [chassisParamDefs, drivetrainParamDefs]) {
      const ids = defs.map((d) => d.id);
      expect(new Set(ids).size).toBe(ids.length);
      const values = resolveParams(defs, {});
      for (const d of defs) if (d.kind === 'number') expect(values[d.id]).toBe(d.auto ? 'auto' : d.default);
    }
  });
});

describe('beamng jbeam reader', () => {
  it('evaluates $variable expressions', () => {
    expect(evalExpr('-$a*2+(1-$b)/2', { $a: 3, $b: 0.5 })).toBeCloseTo(-5.75);
    expect(evalExpr('max(1, $a) ^ 2', { $a: 3 })).toBe(9);
  });
  it('torsionbar forces are the exact gradient of the twist energy and sum to zero', () => {
    const x = new Float64Array([0.3, 0.1, 0.2, 0, 0, 0, 1, 0, 0, 1.2, 0.3, -0.1]);
    const n: [number, number, number, number] = [0, 1, 2, 3];
    const k = 100,
      phi0 = dihedral(x, n) - 0.2;
    const E = (xx: Float64Array) => 0.5 * k * (dihedral(xx, n) - phi0) ** 2;
    const f = new Float64Array(12);
    dihedralForces(x, f, n, k * (dihedral(x, n) - phi0));
    for (let i = 0; i < 12; i++) {
      const a = new Float64Array(x),
        b = new Float64Array(x);
      a[i] += 1e-6;
      b[i] -= 1e-6;
      expect(f[i]).toBeCloseTo(-(E(a) - E(b)) / 2e-6, 3);
    }
    for (let d = 0; d < 3; d++) expect(f[d] + f[3 + d] + f[6 + d] + f[9 + d]).toBeCloseTo(0, 9);
  });
});

describe('beamng: default design through the real pipeline', () => {
  const car = buildCar(createDefaultDesign());
  const v = car.vehicle;
  it('writes valid JSON files with info, configs and jbeams', () => {
    expect(Object.keys(v.files).length).toBeGreaterThan(5);
    for (const [path, text] of Object.entries(v.files)) expect(() => JSON.parse(text), path).not.toThrow();
    expect(v.files['info.json']).toBeTruthy();
    expect(v.files['default.pc']).toBeTruthy();
    expect(v.files['info_default.json']).toBeTruthy();
  });
  it('has no lint errors', () => {
    expect(fmt(v)).toEqual([]);
    expect(lintVehicle(v).filter((i) => i.level === 'error')).toEqual([]);
  });
  it('maps every mesh to a flexbody and every engine variant to a part', () => {
    for (const m of car.meshes) if (!m.prop && !isPlateFixtureMesh(car.design.fixtures, m)) expect(v.flexbodies[m.name], m.name).toBeTruthy(); // prop meshes are animated; plates are BeamNG's own
    const lv = loadVehicle(v.files, 'default.pc');
    for (const e of car.design.engines) expect(Object.keys(lv.allParts)).toContain(`${car.design.meta.vehicleId}_engine_${e.id}`);
  });
  it('reports mass, weight distribution and CG that match the files', () => {
    const lv = loadVehicle(v.files, 'default.pc');
    let sum = 0;
    for (const n of lv.nodes.values()) sum += n.mass;
    for (const w of lv.wheels) {
      const g = generatedWheelMass(w);
      sum += g.tire + g.hub;
    }
    const fuel = Number(lv.sections.mainTank.startingFuelCapacity) * 0.74;
    expect(v.massKg).toBeCloseTo(sum + fuel, 0);
    expect(v.massKg).toBeGreaterThan(700);
    expect(v.massKg).toBeLessThan(2500);
    expect(v.frontWeightFraction).toBeGreaterThan(0.35);
    expect(v.frontWeightFraction).toBeLessThan(0.7);
    expect(v.centerOfGravity![2]).toBeGreaterThan(0.25);
    expect(v.centerOfGravity![2]).toBeLessThan(0.7);
  });
  it('settles stably at 2000 Hz near the design ride height', () => {
    const s = settleTest(v, 2);
    expect(s.stable, JSON.stringify(s)).toBe(true);
    expect(s.sag).toBeLessThan(0.05);
    expect(s.maxSpeed).toBeLessThan(0.3);
    expect(s.brokenBeams).toBe(0);
  });
  it('drives forward (−Y) under wheel torque and stays upright', () => {
    const r = driveTest(v, 3, 450);
    expect(r.ok).toBe(true);
    expect(r.displacement[1]).toBeLessThan(-2);
    expect(Math.abs(r.displacement[0])).toBeLessThan(0.5);
    expect(r.upright).toBeGreaterThan(0.97);
    expect(r.brokenBeams).toBe(0);
  });
  it('survives a 0.5 m drop', () => {
    const r = dropTest(v, 0.5);
    expect(r.ok).toBe(true);
    expect(r.brokenBeams).toBe(0);
    expect(r.maxSpeed).toBeLessThan(0.6);
    expect(r.upright).toBeGreaterThan(0.97);
  });
});

describe('beamng: hand-made input on the mock surface', () => {
  const input = mockInput();
  const v = buildVehicle(input);
  const lv = loadVehicle(v.files, 'default.pc');
  it('builds without lint errors', () => {
    expect(fmt(v)).toEqual([]);
  });
  it('follows the BeamNG axis convention (+X left, −Y forward, +Z up)', () => {
    const r = lv.refNodes!;
    const p = (id: string) => lv.nodes.get(id)!.pos;
    expect(p(r.left)[0]).toBeGreaterThan(p(r.ref)[0]);
    expect(p(r.back)[1]).toBeGreaterThan(p(r.ref)[1]);
    const fl = lv.wheels.find((w) => w.name === 'FL')!;
    expect(p(fl.node1)[0]).toBeGreaterThan(0);
    expect(p(fl.node1)[1]).toBeLessThan(0);
  });
  it('gives every panel its own part with hinge and latch break groups', () => {
    for (const id of ['hood', 'trunk', 'door_FL', 'door_FR', 'bumper_F', 'bumper_R', 'fender_FL', 'roof']) expect(lv.activeParts).toContain(`cw_mock_${id}`);
    const groups = new Set(lv.beams.flatMap((b) => b.breakGroups));
    for (const g of ['cw_mock_hood_hinge_a', 'cw_mock_hood_latch', 'cw_mock_door_FL_hinge_b', 'cw_mock_door_FL_latch', 'cw_mock_bumper_F_mount']) expect(groups).toContain(g);
  });
  it('maps every mesh (incl. all engine variants) to an existing node group', () => {
    for (const m of [...input.meshes, ...input.engineMeshes.flat()]) expect(v.flexbodies[m.name], m.name).toBeTruthy();
    expect(v.flexbodies.door_FL_skin).toBe('cw_mock_door_FL');
    expect(v.flexbodies.tire_FL).toBe('wheel_FL');
    expect(v.flexbodies.eng_2_block).toBe('cw_mock_engine');
  });
  it('makes one engine part per variant in one slot, each loadable through its own config', () => {
    const engineParts = Object.entries(lv.allParts).filter(([, slot]) => slot === 'cw_mock_engine');
    expect(engineParts.length).toBe(3);
    for (const cfg of ['default.pc', 'eng_1.pc', 'eng_2.pc']) {
      const l = loadVehicle(v.files, cfg);
      expect(l.errors, cfg).toEqual([]);
      expect(l.devices.find((d) => d.type === 'combustionEngine')).toBeTruthy();
    }
    expect(loadVehicle(v.files, 'eng_1.pc').sections.turbocharger?.wastegateStart).toBeCloseTo(14.5, 0);
    expect(loadVehicle(v.files, 'eng_2.pc').sections.supercharger?.type).toBe('roots');
  });
  it('wires lights to the export module\'s _on materials through glowMap', () => {
    const main = JSON.parse(v.files['cw_mock.jbeam']).cw_mock;
    expect(main.glowMap.cw_mock_light_head.on).toBe('cw_mock_light_head_on');
    expect(main.glowMap.cw_mock_light_tail.off).toBe('cw_mock_light_tail');
  });
  it('exposes tuning variables for suspension, alignment, gears, diff, brakes, tyres and boost', () => {
    const names = Object.keys(loadVehicle(v.files, 'eng_1.pc').variables);
    for (const n of ['$spring_F', '$damp_bump_R', '$damp_rebound_F', '$arb_spring_F', '$camber_F', '$toe_R', '$caster_F', '$gear_1', '$gear_R', '$finaldrive', '$brakebias', '$tirepressure_F', '$wastegateStart', '$fuel'])
      expect(names).toContain(n);
  });
  it('settles, drives and survives a drop', () => {
    const s = settleTest(v, 2);
    expect(s.stable, JSON.stringify(s)).toBe(true);
    const d = driveTest(v, 3);
    expect(d.displacement[1]).toBeLessThan(-2);
    expect(d.upright).toBeGreaterThan(0.97);
    const p = dropTest(v);
    expect(p.brokenBeams).toBe(0);
    expect(p.maxSpeed).toBeLessThan(0.6);
  });
});

describe('beamng: openings, fuels and hybrids', () => {
  it('does not export removed panel parts, nodes or flexbodies and opens the collision shell', () => {
    const baseInput = mockInput();
    const baseline = buildVehicle(baseInput);
    const input = mockInput();
    input.design.body.removedPanels = ['hood'];
    const v = buildVehicle(input);
    const lv = loadVehicle(v.files, 'default.pc');
    expect(fmt(v)).toEqual([]);
    expect(lv.activeParts).not.toContain('cw_mock_hood');
    expect([...lv.nodes.values()].some((n) => n.part === 'cw_mock_hood')).toBe(false);
    expect(v.flexbodies.hood_skin).toBeUndefined();
    expect(lv.triangles.length).toBeLessThan(loadVehicle(baseline.files, 'default.pc').triangles.length);
    expect(settleTest(v, 1.5).stable).toBe(true);
  });

  it('omits shell collision triangles whose centroids lie in body holes', () => {
    const baseline = buildVehicle(mockInput());
    const input = mockInput();
    input.design.body.holes = [{ id: 'side_opening', shape: 'rect', center: { u: 0.5, v: 0.25 }, size: [1.4, 1.2], rotation: 0, corner: 0.2, mirror: true, rim: 0.02 }];
    const v = buildVehicle(input);
    expect(fmt(v)).toEqual([]);
    expect(loadVehicle(v.files, 'default.pc').triangles.length).toBeLessThan(loadVehicle(baseline.files, 'default.pc').triangles.length);
    expect(settleTest(v, 1.5).stable).toBe(true);
  });

  it.each([
    ['gasoline', 'gasoline', 1],
    ['diesel', 'diesel', 1],
    ['e85', 'gasoline', 0.72],
    ['methanol', 'gasoline', 0.49],
    ['lpg', 'gasoline', 0.75],
    ['cng', 'gasoline', 0.28]
  ])('maps %s to %s storage with the documented energy scale', (fuel, type, scale) => {
    const v = buildVehicle(mockInput({ engines: [mockEngine({ fuel })] }));
    const lv = loadVehicle(v.files, 'default.pc');
    expect(fmt(v)).toEqual([]);
    expect(lv.sections.mainTank.energyType).toBe(type);
    expect(Number(lv.sections.mainTank.fuelCapacity)).toBeCloseTo(55 * scale, 3);
    expect(JSON.parse(v.files['info_default.json'])['Fuel Type'].toLowerCase()).toContain(fuel === 'gasoline' ? 'gasoline' : fuel);
  });

  it('builds a front e-axle, electric battery floor nodes and regenerative motor for an RWD hybrid', () => {
    const hybrid = {
      kind: 'plugin' as const,
      placement: 'front_axle' as const,
      motorKw: 110,
      motorNm: 260,
      motorMaxRpm: 14000,
      batteryKWh: 18,
      batteryVoltage: 400,
      batteryMassKg: 145,
      regen: 0.65,
      evRangeKm: 55,
      systemPeakKw: 285,
      systemPeakNm: 560,
      motorTorqueCurve: [[0, 260], [5000, 260], [10000, 130], [14000, 0]] as [number, number][]
    };
    const v = buildVehicle(mockInput({ drivetrain: { drive: 'RWD' }, engines: [mockEngine({ hybrid })] }));
    const lv = loadVehicle(v.files, 'default.pc');
    expect(fmt(v)).toEqual([]);
    expect(lv.devices.filter((d) => d.input === 'dummy').map((d) => d.type).sort()).toEqual(['combustionEngine', 'electricMotor']);
    expect(lv.devices.filter((d) => String(d.props.connectedWheel).startsWith('F')).map((d) => d.props.connectedWheel).sort()).toEqual(['FL', 'FR']);
    expect(lv.energyStorage).toContainEqual({ type: 'electricBattery', name: 'mainBattery' });
    expect(Number(lv.sections.mainBattery.energyCapacity)).toBe(18 * 3.6e6);
    expect(Number(lv.sections.hybridMotor.regenTorque)).toBeCloseTo(169, 3);
    const batteryNodes = [...lv.nodes.values()].filter((n) => n.id.startsWith('bt'));
    expect(batteryNodes).toHaveLength(4);
    expect(batteryNodes.reduce((s, n) => s + n.mass, 0)).toBeCloseTo(145, 3);
    expect(settleTest(v, 1.5).stable).toBe(true);
  });

  it('blends a crank hybrid motor into the combustion torque table and still exports its battery', () => {
    const hybrid = {
      kind: 'mild' as const, placement: 'crank' as const, motorKw: 20, motorNm: 80, motorMaxRpm: 7000,
      batteryKWh: 1.2, batteryVoltage: 48, batteryMassKg: 24, regen: 0.4, evRangeKm: 0,
      systemPeakKw: 208, systemPeakNm: 400, motorTorqueCurve: [[0, 80], [3500, 80], [7000, 0]] as [number, number][]
    };
    const base = loadVehicle(buildVehicle(mockInput({ engines: [mockEngine()] })).files, 'default.pc');
    const v = buildVehicle(mockInput({ engines: [mockEngine({ hybrid })] }));
    const lv = loadVehicle(v.files, 'default.pc');
    const at = (x: typeof lv) => (x.sections.mainEngine.torque as number[][]).find((r) => r[0] === 3500)![1];
    expect(at(lv) - at(base)).toBeCloseTo(80, 1);
    expect(lv.devices.some((d) => d.type === 'electricMotor')).toBe(false);
    expect(lv.energyStorage).toContainEqual({ type: 'electricBattery', name: 'mainBattery' });
    expect(fmt(v)).toEqual([]);
  });
});

describe('beamng: lint catches broken files', () => {
  const v = buildVehicle(mockInput());
  const mutate = (fn: (parts: Record<string, Record<string, unknown[]>>) => void, file = 'cw_mock_body.jbeam'): BeamNGVehicle => {
    const parts = JSON.parse(v.files[file]);
    fn(parts);
    return { ...v, files: { ...v.files, [file]: JSON.stringify(parts) } };
  };
  const msgs = (x: BeamNGVehicle) => lintVehicle(x).filter((i) => i.level === 'error').map((i) => i.message).join('\n');
  it('missing node references and zero-length beams', () => {
    expect(msgs(mutate((p) => p.cw_mock_body.beams.push(['f0l', 'nope'])))).toMatch(/missing node/);
    expect(msgs(mutate((p) => p.cw_mock_body.beams.push(['f0l', 'f0l'])))).toMatch(/zero-length/);
  });
  it('beams too stiff for 2000 Hz', () => {
    expect(msgs(mutate((p) => p.cw_mock_body.beams.push({ beamSpring: 9e9 }, ['f0l', 'f1l'], { beamSpring: 1000 })))).toMatch(/unstable at 2000 Hz/);
  });
  it('duplicate node ids, unresolved slots and missing flexbody groups', () => {
    expect(msgs(mutate((p) => p.cw_mock_body.nodes.push(['f0l', 0, 0, 1])))).toMatch(/duplicate node id/);
    const main = JSON.parse(v.files['cw_mock.jbeam']);
    main.cw_mock.slots.push(['cw_mock_ghost', 'cw_mock_ghost_part', 'Ghost']);
    expect(msgs({ ...v, files: { ...v.files, 'cw_mock.jbeam': JSON.stringify(main) } })).toMatch(/does not exist/);
    expect(msgs(mutate((p) => p.cw_mock_body.flexbodies.push(['body_shell2', ['no_such_group']])))).toMatch(/no nodes/);
  });
  it('invalid powertrain chains', () => {
    const bad = mutate((p) => {
      const rows = p.cw_mock_transmission.powertrain as unknown[][];
      rows[1][2] = 'nothing_here';
    }, 'cw_mock_drivetrain.jbeam');
    expect(msgs(bad)).toMatch(/missing device|not connected/);
  });
});

describe('beamng: extreme slider values stay buildable and stable', () => {
  it.each([
    ['soft body', { 'structure.flexibility': 10, 'structure.crashStrength': 0.05 }],
    ['tank', { 'structure.flexibility': 0.1, 'structure.crashStrength': 20, 'structure.material': 'carbon', 'structure.type': 'tub' }],
    ['heavy manual mass', { 'mass.mode': 'manual', 'mass.targetKg': 2600 }],
    ['ladder frame', { 'structure.type': 'ladder', 'structure.material': 'mild_steel' }],
    ['stiff springs', { 'front.springRate': 300, 'rear.springRate': 300, 'front.antiRollBar': 150, 'rear.antiRollBar': 150 }],
    ['soft springs', { 'front.springRate': 8, 'rear.springRate': 8, 'front.antiRollBar': 0, 'rear.antiRollBar': 0 }]
  ])('%s', (_name, chassis) => {
    const v = buildVehicle(mockInput({ chassis }));
    expect(fmt(v)).toEqual([]);
    const s = settleTest(v, 2);
    expect(s.stable, JSON.stringify(s)).toBe(true);
    if ((chassis as Record<string, unknown>)['mass.mode'] === 'manual') expect(Math.abs(vehicleMass(v).totalKg - 2600)).toBeLessThan(30);
  });
});

describe('beamng: every real engine preset as a variant of one car', () => {
  it('builds one engine part and config per preset without lint errors and settles', async () => {
    const { ENGINE_PRESETS } = await import('../src/engine');
    const d = createDefaultDesign();
    d.engines = ENGINE_PRESETS.map((p, i) => ({ id: `e${i}_${p.id}`.replace(/[^a-z0-9_]/g, '_'), name: p.label, values: { ...d.engines[0].values, ...p.values } }));
    d.activeEngine = d.engines[0].id;
    const car = buildCar(d);
    const v = car.vehicle;
    expect(fmt(v)).toEqual([]);
    const lv = loadVehicle(v.files, 'default.pc');
    expect(Object.values(lv.allParts).filter((s) => s === `${d.meta.vehicleId}_engine`).length).toBe(d.engines.length);
    for (const cfg of Object.keys(v.files).filter((f) => f.endsWith('.pc'))) expect(loadVehicle(v.files, cfg).errors, cfg).toEqual([]);
    for (const m of car.engineVariants.flatMap((e) => e.meshes)) expect(v.flexbodies[m.name], m.name).toBeTruthy();
    expect(settleTest(v, 1.5).stable).toBe(true);
  });
});
