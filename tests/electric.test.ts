import { describe, expect, it } from 'vitest';
import { ENGINE_PRESETS, buildEngineMeshes, engineParamDefs, simulateEngine } from '../src/engine';
import { defaultsOf, resolveParams } from '../src/core/params';
import { assertValidMesh, meshBounds } from '../src/core/mesh';
import { buildCar, createDefaultDesign, normalizeDesign, placeEngine } from '../src/core/pipeline';
import { buildVehicle, chassisParamDefs, drivetrainParamDefs, dropTest, lintVehicle, loadVehicle, settleTest, vehicleMass } from '../src/beamng';
import type { BeamNGVehicle } from '../src/core/contracts';
import type { Values } from '../src/core/design';
import { mockEngine, mockInput } from './beamng-fixtures';

const presets = ENGINE_PRESETS.filter(p => p.values.type === 'electric');
const sim = (v: Values = {}) => simulateEngine({ type: 'electric', ...v });
const errors = (v: BeamNGVehicle) => v.issues.filter(i => i.level === 'error');
const visible = (defs: typeof engineParamDefs, values: Values) => defs.filter(d => !d.visible || d.visible(values)).map(d => d.id);
function evInput(values: Values = {}) {
  const spec = sim(values);
  const input = mockInput({ engines: [spec] });
  input.design.engines[0].values = { ...defaultsOf(engineParamDefs), type: 'electric', ...values };
  const meshes = placeEngine(buildEngineMeshes(input.design.engines[0].values, spec), input.body.surface.layout, spec, false, 'ev_', input.body.surface).meshes;
  input.meshes = [...input.meshes.filter(m => m.part !== 'engine'), ...meshes];
  input.engineMeshes = [meshes];
  return input;
}

// EVs have no idle, firing cycle, BSFC or displacement. ICE-only expectations belong in engine.test.ts.
describe('pure electric engine model', () => {
  it('preserves combustion defaults and exposes mutually exclusive controls', () => {
    expect(simulateEngine({}).electric).toBeUndefined();
    const base = defaultsOf(engineParamDefs);
    expect(base.type).toBe('combustion');
    const ev = visible(engineParamDefs, { ...base, type: 'electric', 'ind.aspiration': 'twin_turbo', 'nitrous.kind': 'wet', 'hybrid.kind': 'plugin' });
    expect(ev).toContain('type');
    expect(ev).toContain('electric.power');
    expect(ev.filter(id => id !== 'type' && !id.startsWith('electric.'))).toEqual([]);
    expect(visible(engineParamDefs, base).some(id => id.startsWith('electric.'))).toBe(false);
    expect(visible(engineParamDefs, { ...base, type: 'electric', 'electric.motorCount': '2' })).not.toContain('electric.placement');
    const dv = { ...defaultsOf(drivetrainParamDefs), 'engine.type': 'electric' };
    expect(visible(drivetrainParamDefs, dv).some(id => id.startsWith('gearbox.'))).toBe(false);
    expect(visible(drivetrainParamDefs, dv)).not.toContain('drive');
    expect(visible(chassisParamDefs, { ...defaultsOf(chassisParamDefs), 'engine.type': 'electric' })).not.toContain('fuel.tankLitres');
  });

  it('has five real-world calibrated presets and round-trips their references', () => {
    expect(presets).toHaveLength(5);
    for (const p of presets) {
      const s = simulateEngine(p.values);
      expect(s.reference, p.id).toEqual(p.reference);
      expect(Math.abs(s.peakPower.kw / p.reference.kw - 1), p.id).toBeLessThanOrEqual(0.1);
      expect(Math.abs(s.peakTorque.nm / p.reference.nm - 1), p.id).toBeLessThanOrEqual(0.1);
      expect(s.warnings).toEqual([]);
      const design = createDefaultDesign();
      design.engines[0].values = p.values;
      const normalized = normalizeDesign(JSON.parse(JSON.stringify(design)));
      expect(simulateEngine(normalized.engines[0].values).reference).toEqual(p.reference);
    }
  });

  it('uses per-motor ratings, a constant torque/power envelope, and zero combustion artefacts', () => {
    const s = sim({ 'electric.motorCount': '2', 'electric.power': 150, 'electric.torque': 300 });
    expect(s.peakPower.kw).toBeCloseTo(300, 8);
    expect(s.peakTorque.nm).toBe(600);
    expect(s.torqueCurve[0]).toEqual([0, 600]);
    expect(s.electric!.motorTorqueCurve[0]).toEqual([0, 300]);
    expect(s.torqueCurve.at(-1)![0]).toBeGreaterThan(s.maxRPM);
    expect(s.torqueCurve.at(-1)![1]).toBe(0);
    for (const [i, [rpm, torque]] of s.torqueCurve.entries()) {
      expect(s.powerCurve[i][1]).toBeCloseTo(torque * rpm * Math.PI / 30000, 8);
      if (i) expect(rpm).toBeGreaterThan(s.torqueCurve[i - 1][0]);
    }
    expect(s.displacementL).toBe(0);
    expect(s.firingOrder).toEqual([]);
    expect(s.fuelUse).toBeUndefined();
    expect(s.hybrid).toBeUndefined();
    expect(s.ecu).toBeUndefined();
    expect(s.nitrous).toBeUndefined();
    expect(sim({ 'electric.maxRpm': 2000, 'electric.power': 1000 }).warnings.join(' ')).toMatch(/rated power/);
    expect(sim({ 'hybrid.kind': 'plugin', 'ind.aspiration': 'twin_turbo', 'nitrous.kind': 'wet', 'bottom.bore': 0.2 })).toEqual(sim());
  });

  it('scales pack mass with kWh and chemistry, not engine fit dimensions', () => {
    const nmc = sim({ 'electric.battery': 70, 'electric.chemistry': 'nmc' });
    const lfp = sim({ 'electric.battery': 70, 'electric.chemistry': 'lfp' });
    expect(lfp.electric!.batteryMassKg).toBeGreaterThan(nmc.electric!.batteryMassKg);
    expect(lfp.size).toEqual(nmc.size);
    expect(sim({ 'electric.battery': 140 }).electric!.batteryMassKg).toBeCloseTo(nmc.electric!.batteryMassKg * 2);
    expect(nmc.massKg).toBeCloseTo(nmc.electric!.batteryMassKg + nmc.electric!.motorMassKg);
    expect(sim({ 'electric.motorType': 'induction' }).electric!.electricalEfficiency).toBeLessThan(sim().electric!.electricalEfficiency);
    expect(sim({ 'electric.motorType': 'induction' }).electric!.motorMassKg).toBeGreaterThan(sim().electric!.motorMassKg);
  });

  it('builds a compact motor, reducer and inverter, with mesh bounds matching the fit spec', () => {
    for (const p of presets) {
      const s = simulateEngine(p.values), meshes = buildEngineMeshes(p.values, s);
      for (const mesh of meshes) assertValidMesh(mesh);
      const b = meshBounds(meshes);
      for (let axis = 0; axis < 3; axis++) expect(b.max[axis] - b.min[axis]).toBeCloseTo(s.size[axis], 5);
      expect(b.min[2]).toBeCloseTo(0, 5);
      expect(meshes.some(m => m.name.startsWith('motor_'))).toBe(true);
      expect(meshes.some(m => m.name.startsWith('inverter_'))).toBe(true);
      expect(meshes.some(m => /exhaust|block|cylinder/.test(m.name))).toBe(false);
    }
  });
});

describe('pure electric BeamNG export', () => {
  for (const preset of presets) it(`exports the ${preset.id} preset lint-clean`, () => {
    const vehicle = buildVehicle(evInput(preset.values));
    expect(errors(vehicle)).toEqual([]);
    expect(vehicleMass(vehicle).totalKg).toBeCloseTo(vehicle.massKg, 0);
  });
  for (const [placement, count, driven] of [['front', '1', ['FL', 'FR']], ['rear', '1', ['RL', 'RR']], ['rear', '2', ['FL', 'FR', 'RL', 'RR']]] as const) {
    it(`exports lint-clean ${count}-motor ${placement} drive with vanilla EV controls`, () => {
      const input = evInput({ 'electric.placement': placement, 'electric.motorCount': count });
      const vehicle = buildVehicle(input);
      expect(errors(vehicle)).toEqual([]);
      const lv = loadVehicle(vehicle.files, 'default.pc');
      expect(lv.devices.filter(d => d.type === 'electricMotor')).toHaveLength(Number(count));
      expect(lv.devices.some(d => d.type === 'combustionEngine')).toBe(false);
      expect(lv.devices.some(d => /Gearbox|Clutch|Converter/.test(d.type))).toBe(false);
      expect(lv.devices.filter(d => d.type === 'shaft').map(d => d.props.connectedWheel).sort()).toEqual([...driven].sort());
      expect(lv.energyStorage).toEqual([{ type: 'electricBattery', name: 'mainBattery' }]);
      expect(lv.sections.mainBattery.batteryCapacity).toBe(72.6);
      expect(lv.sections.mainBattery.startingCapacity).toBe(72.6);
      expect(lv.sections.mainTank).toBeUndefined();
      expect(lv.sections.soundConfigExhaust).toBeUndefined();
      expect(lv.sections.soundConfigMotor.sampleName).toBe('ElectricMotor_02');
      expect(lv.sections.vehicleController.shiftLogicName).toBe('electricMotor');
      expect(lv.sections.vehicleController.motorNames).toHaveLength(Number(count));
      for (const d of lv.devices.filter(d => d.type === 'differential')) expect(d.props.gearRatio).toBe(9);
      for (const d of lv.devices.filter(d => d.type === 'electricMotor')) {
        expect(lv.sections[d.name].electricsThrottleFactorName).toBe('throttleFactor');
        expect(lv.sections[d.name].maximumWantedRegenTorque).toBe(350);
        expect(lv.sections[d.name].regenTorque).toBe(350 * 0.6);
      }
      for (const axle of (count === '2' ? ['F', 'R'] : [placement === 'front' ? 'F' : 'R'])) {
        const meshes = input.engineMeshes[0].filter(m => m.name.includes(`motor_${axle}_`));
        const bounds = meshBounds(meshes);
        const nodes = [...lv.nodes.values()].filter(n => n.id.startsWith(`em${axle}`));
        for (const n of nodes) for (let axis = 0; axis < 3; axis++) {
          expect(n.pos[axis]).toBeGreaterThanOrEqual(bounds.min[axis] - 0.001);
          expect(n.pos[axis]).toBeLessThanOrEqual(bounds.max[axis] + 0.001);
        }
      }
      const battery = [...lv.nodes.values()].filter(n => n.engineGroups.includes('battery'));
      expect(battery).toHaveLength(8);
      const spec = input.engines[0];
      expect(battery.reduce((s, n) => s + n.mass, 0)).toBeCloseTo(spec.electric!.batteryMassKg, 2);
      for (const node of battery) {
        expect(node.pos[1]).toBeGreaterThanOrEqual(input.body.surface.layout.cabin.min[1]);
        expect(node.pos[1]).toBeLessThanOrEqual(input.body.surface.layout.cabin.max[1]);
        expect(node.pos[2]).toBeLessThanOrEqual(input.body.surface.layout.floorZ + 0.101);
      }
      expect([...lv.nodes.values()].filter(n => n.engineGroups.includes('motor_block')).reduce((s, n) => s + n.mass, 0)).toBeCloseTo(spec.electric!.motorMassKg * Number(count), 2);
      expect(lv.variables).toMatchObject({ $ev_reduction: 9, $ev_regen: 0.6, $battery_charge: 72.6 });
      expect(Object.keys(lv.variables).some(k => /^\$gear_|^\$fuel$/.test(k))).toBe(false);
      const info = JSON.parse(vehicle.files['info_default.json']);
      expect(info.Drivetrain).toBe(count === '2' ? 'AWD' : placement === 'front' ? 'FWD' : 'RWD');
      expect(info.Propulsion).toBe('Electric');
      expect(info['Fuel Type']).toBe('Electricity');
      expect(info.Transmission).toBe('Automatic');
    });
  }

  it('ignores every ICE gearbox choice and honours EV regen/charge/reduction tuning', () => {
    const input = evInput({ 'electric.regen': 0 });
    const a = buildVehicle(input);
    input.design.drivetrain = { ...input.design.drivetrain, drive: 'AWD', 'gearbox.type': 'cvt', 'gearbox.finalDrive': 8, 'gearbox.cvtHigh': 2 };
    const b = buildVehicle(input);
    expect(b.files).toEqual(a.files);
    const pc = JSON.parse(b.files['default.pc']);
    pc.vars = { $ev_regen: 0.75, $ev_reduction: 11, $battery_charge: 20 };
    b.files['default.pc'] = JSON.stringify(pc);
    const lv = loadVehicle(b.files, 'default.pc');
    expect(lv.sections.motor_R.maximumWantedRegenTorque).toBe(350);
    expect(lv.sections.motor_R.regenTorque).toBe(350 * 0.75);
    expect(lv.sections.vehicleController.defaultRegen).toBe(0.75);
    expect(lv.sections.mainBattery.startingCapacity).toBe(20);
    expect(lv.devices.find(d => d.type === 'differential')!.props.gearRatio).toBe(11);
    expect(lintVehicle(b).filter(i => i.level === 'error')).toEqual([]);
  });

  it.each(['torsen', 'ediff', 'tvec'] as const)('maps EV %s differentials to a native BeamNG LSD', (kind) => {
    const input = evInput({ 'electric.placement': 'rear' });
    input.design.drivetrain['diff.rear.type'] = kind;
    input.design.drivetrain['diff.rear.bias'] = 3;
    input.design.drivetrain['diff.rear.activeTorque'] = 800;
    const lv = loadVehicle(buildVehicle(input).files, 'default.pc');
    const diff = lv.devices.find((d) => d.type === 'differential')!;
    expect(diff.props.diffType).toBe('lsd');
    expect(Number(diff.props.lsdLockCoef)).toBeGreaterThan(0);
  });

  it('supports mixed combustion/diesel/EV variants regardless of active engine, and engine-part-only swaps', () => {
    for (const active of ['eng_0', 'eng_1', 'eng_2']) {
      const input = mockInput({ engines: [mockEngine(), sim({ 'electric.motorCount': '2' }), mockEngine({ fuel: 'diesel' })] });
      input.design.activeEngine = active;
      const vehicle = buildVehicle(input);
      expect(errors(vehicle), active).toEqual([]);
      for (const [name, text] of Object.entries(vehicle.files).filter(([name]) => name.endsWith('.pc'))) {
        const pc = JSON.parse(text);
        const ev = pc.parts.cw_mock_engine.endsWith('eng_1');
        const lv = loadVehicle(vehicle.files, name);
        expect(lv.devices.some(d => d.type === 'combustionEngine')).toBe(!ev);
        expect(lv.energyStorage.some(s => s.type === 'fuelTank')).toBe(!ev);
        if (!ev) expect(lv.sections.mainEngine.requiredEnergyType).toBe(lv.sections.mainTank.energyType);
      }
      // With no .pc overrides, changing the engine's slot default also changes its child accessories.
      const files = { ...vehicle.files };
      const main = JSON.parse(files['cw_mock.jbeam']);
      main.cw_mock.slots.find((r: unknown[]) => r[0] === 'cw_mock_engine')[1] = 'cw_mock_engine_eng_1';
      files['cw_mock.jbeam'] = JSON.stringify(main);
      expect(loadVehicle(files).energyStorage.some(s => s.type === 'fuelTank')).toBe(false);
    }
  });

  it('settles and survives the existing drop test with a floor pack', () => {
    const vehicle = buildVehicle(evInput({ 'electric.motorCount': '2', 'electric.battery': 79.2 }));
    expect(errors(vehicle)).toEqual([]);
    const settled = settleTest(vehicle, 3);
    expect(settled.stable, JSON.stringify(settled)).toBe(true);
    const drop = dropTest(vehicle, 0.5, 3);
    expect(drop.ok).toBe(true);
    expect(drop.brokenBeams).toBe(0);
    expect(drop.maxSpeed).toBeLessThan(1);
  });

  it('exports and settles a real-body EV design through the whole pipeline', () => {
    const design = createDefaultDesign('sedan');
    design.engines[0].values = presets.find(p => p.id === 'ev_leaf')!.values;
    const car = buildCar(design);
    expect(errors(car.vehicle)).toEqual([]);
    expect(car.warnings.filter(w => /doesn't fit/.test(w))).toEqual([]);
    expect(settleTest(car.vehicle, 3).stable).toBe(true);
    const lv = loadVehicle(car.vehicle.files, 'default.pc');
    expect(car.engine.electric).toBeTruthy();
    expect(vehicleMass(car.vehicle).totalKg).toBeCloseTo(car.vehicle.massKg, 0);
    for (const mesh of car.engineVariants[0].meshes) expect(car.vehicle.flexbodies[mesh.name]).toBeTruthy();
    expect(lv.devices.some(d => d.type === 'combustionEngine')).toBe(false);
  });

  it('lints broken motor curves and missing batteries, not just combustion roots', () => {
    const vehicle = buildVehicle(evInput());
    const jbeam = JSON.parse(vehicle.files['cw_mock_engine.jbeam']);
    jbeam.cw_mock_engine_eng_0.motor_R.energyStorage = ['missingBattery'];
    jbeam.cw_mock_engine_eng_0.motor_R.torque = [['rpm', 'torque'], [0, 200], [100, 100]];
    vehicle.files['cw_mock_engine.jbeam'] = JSON.stringify(jbeam);
    const issues = lintVehicle(vehicle).filter(i => i.level === 'error').map(i => i.message).join(' ');
    expect(issues).toMatch(/electricBattery missingBattery/);
    expect(issues).toMatch(/maxRPM/);
  });
});

