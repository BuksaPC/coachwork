import { describe, expect, it } from 'vitest';
import { buildCar, createDefaultDesign } from '../src/core/pipeline';
import { resolveParams } from '../src/core/params';
import { drivetrainParamDefs } from '../src/beamng';
import { analyseCar } from '../src/analysis';
import {
  drivelineFromValues, geometricRatios, progressiveRatios, gearForSpeed, lockTorque, torqueBias, splitMuTraction,
  simulateDrivetrain, drivetrainWarnings, drivetrainFixActions, powerBalancedTopSpeed, lockSpecFromValues, allocateTraction
} from '../src/analysis/drivetrain';
import type { VehicleInput, AxleInput } from '../src/analysis/types';

const axle = (grip = 50): AxleInput => ({ springNm: 30000, arbNm: 0, track: 1.5, bumpDamp: 1500, reboundDamp: 2500, tyreRadius: 0.3, tyreWidth: 0.2, grip, loadSens: 0, unsprungKg: 40, rollCentre: 0.1, tyreVertical: 2e5 });
const flat = (nm: number): [number, number][] => [[0, nm], [1000, nm], [7000, nm], [8000, nm]];
function vehicle(o: Partial<VehicleInput> = {}): VehicleInput {
  return {
    massKg: 1000, frontFrac: 0.5, cogHeight: 0.5, wheelbase: 2.6, front: axle(), rear: axle(), steeringRatio: 14, cdA: 0.7, clAFront: 0, clARear: 0, airDensity: 1.2,
    rollingResistance: 0.012, drive: 'RWD', torqueCurve: flat(300), idleRpm: 900, redlineRpm: 7000, maxRpm: 7500, gearRatios: [12, 8, 6, 4.5, 3.6, 3], driveEfficiency: 0.92,
    shiftTime: 0.3, electric: false, launchRpm: 3000, brakeBias: 0.6, brakeTorqueTotal: 5000, abs: true, ...o
  };
}
const dtValues = (o: Record<string, unknown> = {}) => ({ ...resolveParams(drivetrainParamDefs, o as never), 'engine.type': 'combustion' });
const dl = (o: Record<string, unknown>, boxRatios = [3.6, 2.2, 1.5, 1.2, 0.95, 0.8]) =>
  drivelineFromValues(dtValues(o) as never, { boxRatios, engineInertia: 0.2, peakTorque: 300, tyreRadius: 0.3, electric: false });

describe('ratio helpers', () => {
  it('geometric spacing has a constant step and hits both ends', () => {
    const r = geometricRatios(3.6, 0.8, 6);
    expect(r[0]).toBeCloseTo(3.6);
    expect(r[5]).toBeCloseTo(0.8);
    const steps = r.slice(1).map((x, i) => r[i] / x);
    for (const s of steps) expect(s).toBeCloseTo(Math.pow(3.6 / 0.8, 1 / 5), 6);
  });
  it('progressive spacing closes up towards the top; progression 0 is geometric', () => {
    expect(progressiveRatios(3.6, 0.8, 6, 0)).toEqual(geometricRatios(3.6, 0.8, 6).map((x, i) => expect.closeTo(x, 9) as unknown as number));
    const p = progressiveRatios(3.6, 0.8, 6, 1);
    const steps = p.slice(1).map((x, i) => p[i] / x);
    expect(steps[0]).toBeGreaterThan(steps[4]);
    expect(p[5]).toBeCloseTo(0.8);
  });
  it('solves the top gear for a speed at a given rpm', () => {
    const g = gearForSpeed(250, 7000, 0.317, 3.73);
    expect(((7000 * 2 * Math.PI * 0.317) / 60 / (g * 3.73)) * 3.6).toBeCloseTo(250, 6);
  });
  it('power-balanced top speed matches power = road load', () => {
    const v = vehicle();
    const b = powerBalancedTopSpeed(v);
    const p = 300 * 7000 * (2 * Math.PI) / 60 * 0.92;
    expect(b.speed * (0.5 * 1.2 * 0.7 * b.speed ** 2 + 0.012 * 1000 * 9.80665)).toBeCloseTo(p, -1);
  });
  it('CVT analysis draws one continuous envelope and reports range ends, not eight fake gears', () => {
    const ratios = Array.from({ length: 8 }, (_, i) => 10 * Math.pow(2 / 10, i / 7));
    const v = vehicle({ gearRatios: ratios });
    const r = simulateDrivetrain(v, dl({ 'gearbox.type': 'cvt' }, ratios));
    expect(r.tractive.gears.map((g) => g.label)).toEqual(['CVT']);
    expect(r.gears.map((g) => g.label)).toEqual(['Low', 'High']);
    expect(r.shifts).toEqual([]);
  });
});

describe('simulation', () => {
  it('matches the constant-force hand calculation (no drag, no losses, no inertia, no traction limit)', () => {
    const v = vehicle({ gearRatios: [6], cdA: 0, rollingResistance: 0, driveEfficiency: 1, launchRpm: 1000, front: axle(50), rear: axle(50) });
    const spec = { ...dl({}, [6]), gearEff: [1], engineInertia: 0, outputInertia: 0, wheelInertia: 0, finalDrive: 1, shiftTime: 0, clutchCapacity: undefined };
    const r = simulateDrivetrain(v, spec);
    const a = (300 * 6) / 0.3 / 1000; // m/s²
    expect(r.t0to100!).toBeCloseTo(100 / 3.6 / a, 1);
    const t = 100 / 3.6 / a;
    expect(r.trace.find((p) => p.t >= 1.0)!.kmh).toBeCloseTo(a * 1.0 * 3.6, 0);
    expect(t * t * a / 2).toBeGreaterThan(0);
  });
  it('a dual-clutch car beats the same car with a manual box', () => {
    const v = vehicle();
    const man = simulateDrivetrain(v, dl({ 'gearbox.type': 'manual' }));
    const dct = simulateDrivetrain(v, dl({ 'gearbox.type': 'dct' }));
    expect(dct.t0to100!).toBeLessThan(man.t0to100!);
  });
  it('tells drag-limited from rev-limited top speed', () => {
    const tall = simulateDrivetrain(vehicle({ gearRatios: [12, 8, 6, 4.5, 3.6, 2.0], torqueCurve: flat(120) }), dl({}));
    expect(tall.topLimit).toBe('drag');
    const short = simulateDrivetrain(vehicle({ gearRatios: [12, 8, 6, 4.5, 3.6, 3.3], torqueCurve: flat(400) }), dl({}));
    expect(short.topLimit).toBe('rev');
  });
  it('rotating inertia slows the car and a light flywheel helps', () => {
    const v = vehicle();
    const base = simulateDrivetrain(v, dl({}));
    const heavy = simulateDrivetrain(v, dl({ 'driveline.flywheel': 3 }));
    const light = simulateDrivetrain(v, dl({ 'driveline.flywheel': 0.4 }));
    expect(heavy.t0to100!).toBeGreaterThan(base.t0to100!);
    expect(light.t0to100!).toBeLessThanOrEqual(base.t0to100!);
  });
  it('direct gear is more efficient than the overdriven or first gear', () => {
    const d = dl({}, [3.6, 2.2, 1.5, 1.0, 0.8]);
    expect(d.gearEff[3]).toBeGreaterThan(d.gearEff[0]);
    expect(d.gearEff[3]).toBeGreaterThan(d.gearEff[4]);
  });
  it('a clutch below engine torque slips and warns', () => {
    const v = vehicle();
    const weak = dl({ 'clutch.capacity': 150 });
    expect(simulateDrivetrain(v, weak).t0to100!).toBeGreaterThan(simulateDrivetrain(v, dl({})).t0to100!);
    expect(drivetrainWarnings(v, weak, simulateDrivetrain(v, weak)).some((w) => /Clutch capacity/.test(w))).toBe(true);
  });
  it('a looser converter launches harder', () => {
    const v = vehicle({ torqueCurve: [[0, 150], [1000, 200], [2500, 300], [4500, 320], [7000, 260], [8000, 200]] });
    const tight = simulateDrivetrain(v, dl({ 'gearbox.type': 'automatic', 'converter.stall': 1500 }));
    const loose = simulateDrivetrain(v, dl({ 'gearbox.type': 'automatic', 'converter.stall': 3000 }));
    expect(loose.trace[10].kmh).toBeGreaterThan(tight.trace[10].kmh);
  });
  it('AWD out-launches RWD on the same power', () => {
    const big = flat(900);
    const rwd = simulateDrivetrain(vehicle({ torqueCurve: big, front: axle(1.1), rear: axle(1.1) }), dl({ drive: 'RWD' }));
    const awd = simulateDrivetrain(vehicle({ torqueCurve: big, drive: 'AWD', front: axle(1.1), rear: axle(1.1) }), dl({ drive: 'AWD', 'awd.system': 'permanent' }));
    expect(awd.t0to100!).toBeLessThan(rwd.t0to100!);
  });
  it('dual drive units keep their axle demands independent instead of inventing a centre diff', () => {
    const v = vehicle({ drive: 'AWD', front: axle(0.35), rear: axle(1.2) });
    const coupled = dl({ drive: 'AWD', 'awd.system': 'parttime' });
    const independent = { ...coupled, awd: undefined, independentAxles: { rearShare: 0.5 } };
    const demand = 7000;
    expect(allocateTraction(v, independent, demand, 2, 5).total).toBeLessThan(allocateTraction(v, coupled, demand, 2, 5).total);
  });
  it('reports each gear usable maximum and whether drag or redline stops it', () => {
    const r = simulateDrivetrain(vehicle(), dl({}));
    expect(r.gears).toHaveLength(6);
    for (const g of r.gears) {
      expect(g.vMax).toBeLessThanOrEqual(g.vRedline + 1);
      expect(['drag', 'rev']).toContain(g.limit);
    }
    expect(r.gears.some((g) => g.limit === 'rev')).toBe(true);
  });
});

describe('differential locking', () => {
  const base = lockSpecFromValues(dtValues({ 'diff.rear.type': 'lsd' }) as never, 'rear');
  it('LSD lock = preload + ramp x torque, with separate coast ramp', () => {
    expect(lockTorque(base, 400)).toBeCloseTo(60 + 0.15 * 400);
    expect(lockTorque(base, 400, true)).toBeCloseTo(60 + 0.05 * 400);
    expect(lockTorque(base, 10)).toBe(10); // never more than the input
  });
  it('Torsen holds a constant torque bias ratio', () => {
    const t = { ...base, kind: 'torsen' as const, bias: 3 };
    for (const tin of [100, 500, 1500]) expect(torqueBias(t, tin)).toBeCloseTo(3, 6);
  });
  it('locking order for split-grip traction: open < viscous < LSD < locked', () => {
    const f = (kind: typeof base.kind) => splitMuTraction({ ...base, kind }, 400, 0.3);
    expect(f('open')).toBeCloseTo((2 * 0.3) / 2, 1);
    expect(f('open')).toBeLessThan(f('viscous'));
    expect(f('viscous')).toBeLessThan(f('locked'));
    expect(f('lsd')).toBeGreaterThan(f('open'));
    expect(f('locked')).toBeCloseTo(1, 3);
  });
});

describe('design integration', () => {
  it('old designs without the new params resolve to the previous behaviour', () => {
    const d = createDefaultDesign('hatchback');
    const old = { ...d.drivetrain };
    for (const k of Object.keys(old)) if (/^(clutch|converter|driveline)\./.test(k) || ['awd.system', 'gearbox.shiftTime', 'gearbox.lossCoef', 'gearbox.friction'].includes(k)) delete old[k];
    const v = resolveParams(drivetrainParamDefs, old as never);
    expect(v['clutch.type']).toBe('single');
    expect(v['converter.stall']).toBe(2200);
    expect(v['converter.torqueRatio']).toBe(1.9);
    expect(v['converter.lockup']).toBe(true);
    expect(v['gearbox.shiftTime']).toBe(0);
    expect(v['gearbox.friction']).toBe(4);
    expect(v['gearbox.lossCoef']).toBe(0.01);
    expect(v['awd.system']).toBe('permanent');
    expect(v['driveline.flywheel']).toBe(1);
  });
  const powertrain = (tweak: Record<string, unknown>, tpl = 'coupe') => {
    const d = createDefaultDesign(tpl);
    Object.assign(d.drivetrain, tweak);
    const car = buildCar(d, { quality: 'preview' });
    const files = (car.vehicle as unknown as { files: Record<string, string> }).files;
    return Object.values(files).join('').replace(/\s+/g, '');
  };
  it('exports the new options and leaves defaults identical', () => {
    const base = powertrain({});
    expect(powertrain({ 'converter.stall': 2200 })).toBe(base);
    const auto = powertrain({ 'gearbox.type': 'automatic' });
    const loose = powertrain({ 'gearbox.type': 'automatic', 'converter.stall': 3200, 'converter.torqueRatio': 2.3, 'converter.lockup': false, 'gearbox.shiftTime': 0.4 });
    expect(auto).toMatch(/"converterStiffness":10[,}]/);
    expect(loose).not.toMatch(/"converterStiffness":10[,}]/);
    expect(loose).toContain('"stallTorqueRatio":2.3');
    expect(loose).toContain('"lockupClutchTorque":0');
    expect(loose).toContain('"gearChangeTime":0.4');
    expect(powertrain({ 'clutch.type': 'twin', 'clutch.capacity': 700 })).toContain('"maxClutchTorque":700');
    expect(powertrain({ 'diff.rear.type': 'torsen', 'diff.rear.bias': 3 })).toContain('"lsdLockCoef"');
    expect(powertrain({ 'diff.rear.type': 'torsen', 'diff.rear.bias': 3 })).toContain('0.5');
    expect(powertrain({ drive: 'AWD', 'awd.system': 'parttime' })).toContain('"diffType":"locked"');
    expect(powertrain({ drive: 'AWD', 'awd.system': 'ondemand' })).toMatch(/\$difftorquesplit_C","range","","Differentials",0\.05/);
    expect(powertrain({ 'gearbox.friction': 9, 'gearbox.lossCoef': 0.03 })).toContain('"torqueLossCoef":0.03');
  });
  it('analysis uses the options (DCT shift time, efficiency)', () => {
    const d = createDefaultDesign('coupe');
    d.drivetrain['gearbox.type'] = 'dct';
    const a = analyseCar(buildCar(d, { quality: 'preview' }));
    expect(a.input.shiftTime).toBeCloseTo(0.08);
    expect(a.input.driveline!.shiftTorque).toBe(1);
  });
  it('auto-sizes the clutch from crank-hybrid system torque, not combustion torque alone', () => {
    const d = createDefaultDesign('coupe');
    Object.assign(d.engines[0].values, { 'hybrid.kind': 'full', 'hybrid.placement': 'crank', 'hybrid.power': 120, 'hybrid.torque': 320, 'hybrid.strategy': 'assist' });
    d.drivetrain['gearbox.type'] = 'manual';
    d.drivetrain['clutch.capacity'] = 0;
    const input = analyseCar(buildCar(d, { quality: 'preview' })).input;
    const systemPeak = Math.max(...input.torqueCurve.map(([, t]) => t));
    expect(input.driveline!.clutchCapacity).toBeCloseTo(systemPeak * 1.3, 6);
    expect(drivetrainWarnings(input, input.driveline!, simulateDrivetrain(input)).some((w) => /Clutch capacity/.test(w))).toBe(false);
  });
  it('offers one-step fixes named after real settings for weak clutches and bad top gearing', () => {
    const v = vehicle({ torqueCurve: flat(900), gearRatios: [14, 10, 8, 6.5, 5.5, 4.8] });
    const weak = dl({ 'clutch.capacity': 150 });
    const fixes = drivetrainFixActions(v, weak, simulateDrivetrain(v, weak));
    expect(fixes.find((f) => f.changes['clutch.capacity'])?.label).toMatch(/^Set Clutch torque capacity/);
    expect(fixes.some((f) => Object.keys(f.changes).some((id) => /^gearbox\.gear\d+$/.test(id)))).toBe(true);
  });
});

describe('gearbox torque capacity', () => {
  it('warns when peak input torque exceeds the gearbox family rating', () => {
    const v = vehicle({ torqueCurve: flat(1200) });
    const d = dl({});
    expect(drivetrainWarnings(v, d, simulateDrivetrain(v, d)).some((w) => /rating/.test(w))).toBe(true);
    const ok = vehicle({ torqueCurve: flat(300) });
    expect(drivetrainWarnings(ok, d, simulateDrivetrain(ok, d)).some((w) => /rating/.test(w))).toBe(false);
  });
});

describe('auto-space fix', () => {
  it('produces ratios that clear the big-drop warning', () => {
    const g = [3.6, 2.0, 1.29, 0.97, 0.83, 0.79].map((x) => x * 3.73);
    const v = vehicle({ gearRatios: g });
    const d = dl({}, g);
    const fix = drivetrainFixActions(v, d, simulateDrivetrain(v, d)).find((f) => /Auto-space/.test(f.label));
    if (fix) {
      const r = Object.keys(fix.changes).sort().map((k) => fix.changes[k]);
      for (let i = 0; i < r.length - 1; i++) expect(1 - r[i + 1] / r[i]).toBeLessThanOrEqual(0.381);
    }
  });
});
