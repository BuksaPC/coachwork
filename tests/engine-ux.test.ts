import { describe, expect, it } from 'vitest';
import { ENGINE_PRESETS, engineParamDefs, setEngineValue, simulateEngine } from '../src/engine';
import { engineFeasibility, pistonSpeed } from '../src/engine/feasibility';
import { motorTorqueAt } from '../src/engine/hybrid';
import { defaultsOf } from '../src/core/params';
import { buildCar, createDefaultDesign } from '../src/core/pipeline';
import { withValue } from '../src/ui/state/design-ops';
import { inputFromCar, simulateDrivetrain, powerAt } from '../src/analysis';
import { simulateEconomy } from '../src/stats';
import { loadVehicle, settleTest } from '../src/beamng';
import { separateAxleMotor } from '../src/beamng/electric';
import type { CarDesign, Values } from '../src/core/design';

const preset = ENGINE_PRESETS.find((p) => p.id === 'i4_na_1_6')!;
const edit = (v: Values, id: string, value: string | number | boolean) => setEngineValue(v, id, value) as Values;

describe('engine size: displacement follows bore x stroke x cylinders', () => {
  // Presets are stored in displacement mode, which used to make bore and stroke edits do nothing.
  it('bore, stroke and cylinder edits change displacement even on a preset', () => {
    const base = simulateEngine(preset.values);
    const bore = simulateEngine(edit(preset.values, 'bottom.bore', 0.09));
    expect(bore.displacementL).toBeCloseTo(Math.PI / 4 * 0.09 ** 2 * Number(edit(preset.values, 'bottom.bore', 0.09)['bottom.stroke']) * 4 * 1000, 2);
    expect(bore.displacementL).toBeGreaterThan(base.displacementL * 1.2);
    expect(bore.massKg).toBeGreaterThan(base.massKg);
    expect(bore.peakPower.kw).toBeGreaterThan(base.peakPower.kw);
    const stroke = simulateEngine(edit(preset.values, 'bottom.stroke', 0.1));
    expect(stroke.displacementL).toBeGreaterThan(base.displacementL * 1.15);
    const six = simulateEngine(edit(preset.values, 'layout.cylinders', 6));
    expect(six.cylinders).toBe(6);
    expect(six.displacementL).toBeCloseTo(base.displacementL * 1.5, 2);
  });

  it('editing displacement or the ratio rescales bore and stroke and keeps all four numbers consistent', () => {
    const v = edit(preset.values, 'bottom.displacement', 2.4);
    const cyl = Number(v['layout.cylinders']);
    expect(Math.PI / 4 * Number(v['bottom.bore']) ** 2 * Number(v['bottom.stroke']) * cyl * 1000).toBeCloseTo(2.4, 4);
    expect(Number(v['bottom.bore']) / Number(v['bottom.stroke'])).toBeCloseTo(Number(v['bottom.ratio']), 6);
    expect(simulateEngine(v).displacementL).toBeCloseTo(2.4, 3);
    const r = edit(v, 'bottom.ratio', 1.2);
    expect(Number(r['bottom.bore']) / Number(r['bottom.stroke'])).toBeCloseTo(1.2, 5);
    expect(simulateEngine(r).displacementL).toBeCloseTo(2.4, 3);
    // a bore edit afterwards takes over again
    expect(simulateEngine(edit(r, 'bottom.bore', 0.1)).displacementL).toBeGreaterThan(2.45);
  });

  it('goes through the design store path and into the built car', () => {
    let d: CarDesign = createDefaultDesign('coupe');
    const id = d.engines[0].id;
    d = { ...d, engines: [{ ...d.engines[0], values: { ...preset.values } }] };
    const before = buildCar(d, { quality: 'preview' }).engine.displacementL;
    d = withValue(d, { kind: 'engine', id }, 'bottom.bore', 0.095);
    const car = buildCar(d, { quality: 'preview' });
    expect(car.engine.displacementL).toBeGreaterThan(before * 1.25);
    expect(car.engine.displacementL).toBeCloseTo(simulateEngine(d.engines[0].values).displacementL, 6);
  });
});

describe('hybrid placements', () => {
  const car = (kind: string, placement: string, drive: 'FWD' | 'RWD' | 'AWD', power = 150) => {
    const d = createDefaultDesign('coupe');
    d.drivetrain.drive = drive;
    Object.assign(d.engines.find((e) => e.id === d.activeEngine)!.values, { 'hybrid.kind': kind, 'hybrid.placement': placement, 'hybrid.power': power, 'hybrid.torque': 350 });
    return buildCar(d, { quality: 'preview' });
  };
  const devices = (c: ReturnType<typeof car>) => loadVehicle(c.vehicle.files, 'default.pc').devices;

  it('only an axle the combustion drive does not power gets its own e-axle', () => {
    const h = (placement: 'crank' | 'front_axle' | 'rear_axle') => ({ placement }) as never;
    expect(separateAxleMotor(h('crank'), 'RWD')).toBeUndefined();
    expect(separateAxleMotor(h('front_axle'), 'RWD')).toBe('F');
    expect(separateAxleMotor(h('rear_axle'), 'FWD')).toBe('R');
    expect(separateAxleMotor(h('rear_axle'), 'RWD')).toBeUndefined();
    expect(separateAxleMotor(h('front_axle'), 'AWD')).toBeUndefined();
  });

  it.each([
    ['full', 'crank', 'RWD'], ['mild', 'crank', 'FWD'], ['plugin', 'front_axle', 'RWD'], ['plugin', 'rear_axle', 'FWD'],
    ['full', 'rear_axle', 'RWD'], ['full', 'front_axle', 'FWD'], ['plugin', 'rear_axle', 'AWD']
  ] as const)('%s / %s on %s exports cleanly, never drives a wheel twice, and analyses', (kind, placement, drive) => {
    const c = car(kind, placement, drive);
    expect(c.vehicle.issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(settleTest(c.vehicle, 1.5).stable).toBe(true);
    const wheels = devices(c).filter((x) => x.type === 'shaft' && x.props.connectedWheel).map((x) => String(x.props.connectedWheel));
    expect(new Set(wheels).size).toBe(wheels.length);
    const separate = separateAxleMotor(c.engine.hybrid, drive);
    expect(devices(c).some((x) => x.type === 'electricMotor')).toBe(!!separate);
    const input = inputFromCar(c as never);
    expect(!!input.axleMotor).toBe(!!separate);
    expect(input.drive).toBe(separate ? 'AWD' : drive);
    const r = simulateDrivetrain(input);
    expect(r.t0to100).toBeGreaterThan(1);
    expect(r.topSpeed).toBeGreaterThan(30);
  });

  it('a motor folded into the crank torque really adds torque in export and analysis', () => {
    const plain = car('none', 'crank', 'RWD'), hyb = car('full', 'rear_axle', 'RWD', 200);
    const at = (c: ReturnType<typeof car>) => (loadVehicle(c.vehicle.files, 'default.pc').sections.mainEngine.torque as number[][]).find((r) => r[0] >= 3000)!;
    expect(at(hyb)[1]).toBeGreaterThan(at(plain)[1] + 100);
    const a = inputFromCar(plain as never), b = inputFromCar(hyb as never);
    expect(powerAt(b, b.driveline!, 1, 15).force).toBeGreaterThan(powerAt(a, a.driveline!, 1, 15).force);
    expect(hyb.vehicle.issues.some((i) => /crank assist/.test(i.message))).toBe(true);
  });

  it('a motor stops producing torque past its maximum speed', () => {
    const h = { motorMaxRpm: 6000, motorTorqueCurve: [[0, 100], [3000, 100], [6000, 50]] } as never;
    expect(motorTorqueAt(h, 4500)).toBeCloseTo(75, 6);
    expect(motorTorqueAt(h, 7000)).toBe(0);
  });

  it('a full hybrid uses less fuel than the same engine without a motor', () => {
    const use = (c: ReturnType<typeof car>) => simulateEconomy(inputFromCar(c as never), c.engine, { tankL: 55 }).l100;
    expect(use(car('full', 'crank', 'RWD', 60))).toBeLessThan(use(car('none', 'crank', 'RWD')));
  });
});

describe('feasibility readout', () => {
  const run = (v: Values) => engineFeasibility(simulateEngine(v), v);
  it('is quiet for a sane road engine', () => {
    expect(run(preset.values).filter((i) => i.level === 'bad')).toEqual([]);
  });
  it('flags piston speed, extreme bore/stroke, detonation and an oversized turbo', () => {
    const fast = edit(preset.values, 'bottom.stroke', 0.12);
    expect(pistonSpeed(0.12, 6800)).toBeGreaterThan(25);
    expect(run({ ...fast, 'misc.redline': 7500 }).some((i) => i.level === 'bad' && /Piston speed/.test(i.label))).toBe(true);
    const extreme = edit(edit(preset.values, 'bottom.bore', 0.15), 'bottom.stroke', 0.05);
    expect(run(extreme).some((i) => i.level === 'bad' && /Bore\/stroke/.test(i.label))).toBe(true);
    const boosted = { ...preset.values, 'ind.aspiration': 'turbo', 'ind.boost': 2, 'bottom.compression': 12, 'fuel.type': 'gas95' };
    expect(run(boosted).some((i) => /Detonation/.test(i.label))).toBe(true);
    const big = { ...preset.values, 'ind.aspiration': 'turbo', 'ind.turboSize': 0.13, 'ind.boost': 1.5 };
    expect(run(big).some((i) => /Turbo/.test(i.label))).toBe(true);
    expect(run({ ...preset.values, 'misc.redline': 14000 }).some((i) => i.level === 'bad')).toBe(true);
  });
  it('reports electric warnings only', () => {
    expect(run({ ...defaultsOf(engineParamDefs), type: 'electric' }).filter((i) => i.level === 'bad')).toEqual([]);
  });
});

describe('full electric powertrain', () => {
  it('exports motors and battery without ICE parts and reports range', () => {
    const d = createDefaultDesign('coupe');
    Object.assign(d.engines.find((e) => e.id === d.activeEngine)!.values, { type: 'electric', 'electric.motorCount': '2', 'electric.battery': 80, 'electric.reduction': 9.5 });
    const c = buildCar(d, { quality: 'preview' });
    expect(c.vehicle.issues.filter((i) => i.level === 'error')).toEqual([]);
    const lv = loadVehicle(c.vehicle.files, 'default.pc');
    expect(lv.devices.filter((x) => x.type === 'electricMotor')).toHaveLength(2);
    expect(lv.devices.some((x) => x.type === 'combustionEngine')).toBe(false);
    expect(lv.sections.mainTank).toBeUndefined();
    expect(lv.energyStorage).toContainEqual({ type: 'electricBattery', name: 'mainBattery' });
    const eco = simulateEconomy(inputFromCar(c as never), c.engine, { tankL: 55 });
    expect(eco.rangeKm).toBeGreaterThan(200);
    expect(simulateDrivetrain(inputFromCar(c as never)).t0to100).toBeGreaterThan(1);
  });
});

describe('pure electric switch', () => {
  it('previews motors, not combustion parts', async () => {
    const { buildEngineMeshes } = await import('../src/engine');
    const v = { ...defaultsOf(engineParamDefs), type: 'electric' } as Values;
    const names = buildEngineMeshes(v, simulateEngine(v)).map((m) => m.name).join(' ');
    expect(names).toMatch(/motor/);
    expect(names).not.toMatch(/exhaust|cylinder|block|piston|intake|header/);
    const d = createDefaultDesign('coupe');
    Object.assign(d.engines[0].values, { type: 'electric' });
    const car = buildCar(d, { quality: 'preview' });
    expect(car.meshes.filter((m) => m.part === 'engine').map((m) => m.name).join(' ')).not.toMatch(/exhaust|cylinder|block/);
  });
});
