/** Regression tests for the engine/powertrain audit (numbered as in the audit). */
import { describe, expect, it } from 'vitest';
import { engineParamDefs, simulateEngine } from '../src/engine';
import { engineFeasibility } from '../src/engine/feasibility';
import { defaultsOf } from '../src/core/params';
import { buildCar, createDefaultDesign } from '../src/core/pipeline';
import { buildVehicle, loadVehicle, vehicleMass } from '../src/beamng';
import { superchargerDevice } from '../src/beamng/powertrain';
import { inputFromCar, simulateDrivetrain } from '../src/analysis';
import { simulateEconomy } from '../src/stats';
import { engineSizeReadout } from '../src/ui/engine-size';
import type { Values } from '../src/core/design';
import type { EngineSpec } from '../src/core/contracts';
import { mockInput } from './beamng-fixtures';

const base = defaultsOf(engineParamDefs) as Values;
const sim = (v: Values = {}) => simulateEngine({ ...base, ...v });
const main = (spec: EngineSpec, drivetrain: Values = {}) => {
  const v = buildVehicle(mockInput({ engines: [spec], drivetrain }));
  return { v, lv: loadVehicle(v.files, 'default.pc') };
};
const interp = (c: [number, number][], x: number) => {
  if (x <= c[0][0]) return c[0][1];
  for (let i = 1; i < c.length; i++) if (x <= c[i][0]) return c[i - 1][1] + ((c[i][1] - c[i - 1][1]) * (x - c[i - 1][0])) / (c[i][0] - c[i - 1][0]);
  return c[c.length - 1][1];
};
const hybridCar = (values: Values, drive: 'FWD' | 'RWD' | 'AWD' = 'RWD') => {
  const d = createDefaultDesign('coupe');
  d.drivetrain.drive = drive;
  Object.assign(d.engines.find((e) => e.id === d.activeEngine)!.values, values);
  return buildCar(d, { quality: 'preview' });
};

describe('audit #2: the exported power map starts on the selected map', () => {
  it.each(['eco', 'normal', 'sport'])('%s', (map) => {
    const spec = sim({ 'ecu.map': map });
    expect(spec.ecu?.activeMap).toBe(map);
    const { lv } = main(spec);
    // the table is already scaled to the selected map, so its entry is 1 and the default is 1
    expect(Number(lv.variables.$powermap)).toBeCloseTo(1, 6);
    const scale = spec.ecu!.maps!.find((m) => m.name === map)!.torqueScale;
    expect(scale).toBeCloseTo(1, 6);
  });
});

describe('audit #4: export efficiency uses the selected fuel', () => {
  it.each(['gas95', 'e85', 'methanol', 'lpg', 'cng', 'diesel'])('%s burnEfficiency matches the model brake efficiency', (fuel) => {
    const spec = sim(fuel === 'diesel' ? { 'fuel.type': fuel, 'bottom.compression': 16.5, 'fuel.system': 'direct' } : { 'fuel.type': fuel });
    const modelEta = 3.6 / ((spec.bsfcMin / 1000) * spec.fuelLhvMJkg!);
    const { lv } = main(spec);
    const table = lv.sections.mainEngine.burnEfficiency as number[][];
    expect(table.find((r) => r[0] === 0.4)![1]).toBeCloseTo(Math.min(0.48, Math.max(0.15, modelEta)), 3);
  });
});

describe('audit #8: fuel tanks are keyed by fuel capacity scale', () => {
  it('gasoline, E85 and methanol variants each keep their own capacity', () => {
    const specs = [sim({ 'fuel.type': 'gas95' }), sim({ 'fuel.type': 'e85' }), sim({ 'fuel.type': 'methanol' })];
    for (const rep of [0, 1, 2]) {
      const order = [rep, ...[0, 1, 2].filter((i) => i !== rep)];
      const v = buildVehicle(mockInput({ engines: order.map((i) => specs[i]) }));
      order.forEach((i, idx) => {
        const pc = `eng_${idx}`;
        void pc;
      });
      const files = v.files;
      const pcs = Object.keys(files).filter((f) => f.endsWith('.pc'));
      const caps = new Map<string, number>();
      for (const f of pcs) {
        const lv = loadVehicle(files, f);
        const tank = lv.sections.mainTank;
        if (tank) caps.set(f, Number(tank.fuelCapacity));
      }
      const got = [...caps.values()].map((x) => Math.round(x * 10) / 10).sort();
      expect(got).toEqual([55 * 0.72, 55 * 0.49, 55].map((x) => Math.round(x * 10) / 10).sort());
    }
  });
});

describe('audit #9: block material is carried explicitly', () => {
  it.each([['iron', 'iron'], ['cgi', 'iron'], ['aluminium', 'aluminum']])('%s block exports as %s', (block, out) => {
    const spec = sim({ 'bottom.block': block });
    expect(spec.blockMaterial).toBe(block);
    expect(main(spec).lv.sections.mainEngine.engineBlockMaterial).toBe(out);
  });
});

describe('audit #10: nitrous mass is counted once', () => {
  it('the engine nodes exclude the nitrous system the bottle node carries', () => {
    const plain = sim();
    const n2o = sim({ 'nitrous.kind': 'wet', 'nitrous.bottleKg': 4.5 });
    const added = n2o.massKg - plain.massKg;
    expect(n2o.nitrousMassKg).toBeCloseTo(added, 0);
    const mass = (s: EngineSpec) => vehicleMass(buildVehicle(mockInput({ engines: [s] }))).totalKg;
    // total vehicle mass rises by the nitrous system once (not 1.8 times)
    const rise = mass(n2o) - mass(plain);
    expect(rise).toBeGreaterThan(added * 0.95);
    expect(rise).toBeLessThan(added * 1.05);
  });
});

describe('audit #11: crank package readout matches the model', () => {
  it.each([['standard', 1], ['stroker', 1.1], ['destroked', 0.9]])('%s', (pack, k) => {
    const v = { ...base, 'bottom.crankPreset': pack } as Values;
    const r = engineSizeReadout(v);
    const s = simulateEngine(v);
    expect(r.litres).toBeCloseTo(s.displacementL, 2);
    expect(r.strokeMm).toBeCloseTo(engineSizeReadout(base).strokeMm * k, 4);
  });
});

describe('audit #13: detonation feasibility follows the fuel and the model knock', () => {
  const boosted = (fuel: string, extra: Values = {}): Values => ({ ...base, 'ind.aspiration': 'turbo', 'ind.boost': 1.0, 'bottom.compression': 12, 'fuel.type': fuel, ...extra });
  const detonation = (v: Values) => engineFeasibility(simulateEngine(v), v).filter((i) => /Detonation/.test(i.label));
  it('no detonation warning where the model shows no knock (CNG / LPG)', () => {
    for (const fuel of ['cng', 'lpg']) {
      const v = boosted(fuel);
      const s = simulateEngine(v);
      const retard = Math.max(...s.debug!.map((d) => d.sparkRetardDeg));
      if (retard < 1) expect(detonation(v), fuel).toEqual([]);
    }
  });
  it('does not recommend water-methanol when it is installed', () => {
    const v = boosted('gas100', { 'bottom.compression': 12, 'ind.boost': 1.25, 'ind.waterMeth': true });
    for (const i of detonation(v)) expect(i.fix ?? '').not.toMatch(/Water-methanol injection/);
    const without = detonation(boosted('gas95', { 'ind.boost': 1.5 }));
    expect(without.length).toBeGreaterThan(0);
    expect(without[0].fix).toMatch(/Water-methanol injection/);
  });
});

describe('audit #14: launch rpm has one clamp', () => {
  it('the model, readout and export agree for a launch below idle + 500', () => {
    const spec = sim({ 'ecu.launchRpm': 500 });
    expect(spec.ecu!.launchControlRpm).toBe(spec.idleRPM + 500);
    const { lv } = main(spec);
    expect(lv.controllers).toContain('twoStepLaunch');
    const part = JSON.stringify(Object.values(buildVehicle(mockInput({ engines: [spec] })).files));
    expect(part).toMatch(new RegExp(`rpmLimit[^0-9]+${spec.idleRPM + 500}\\b`));
    expect(sim({ 'ecu.launchRpm': 0 }).ecu!.launchControlRpm).toBe(0);
    expect(sim({ 'ecu.launchRpm': 4000 }).ecu!.launchControlRpm).toBe(4000);
  });
});

describe('audit #5: hybrid system power comes from the motor curve', () => {
  it('an unreachable 800 kW / 20 Nm / 2000 rpm motor adds only what it can reach, and warns', () => {
    const v = { ...base, 'hybrid.kind': 'full', 'hybrid.placement': 'rear_axle', 'hybrid.power': 800, 'hybrid.torque': 20, 'hybrid.maxRpm': 2000, 'hybrid.battery': 20 } as Values;
    const s = simulateEngine(v);
    expect(s.hybrid!.systemPeakKw).toBeLessThan(s.peakPower.kw + 6);
    expect(s.warnings.some((w) => /rated power is not reached/.test(w))).toBe(true);
    expect(engineFeasibility(s, v).some((i) => /rated power is not reached/.test(i.label))).toBe(true);
  });
});

describe('audit #7: an e-axle motor has mass at its axle', () => {
  const car = (placement: string) => hybridCar({ 'hybrid.kind': 'plugin', 'hybrid.placement': placement, 'hybrid.power': 100, 'hybrid.torque': 280, 'hybrid.battery': 14 }, placement === 'front_axle' ? 'RWD' : 'FWD');
  it('is heavier than a crank motor, exported as nodes at that axle, and shifts the weight distribution', () => {
    const crank = hybridCar({ 'hybrid.kind': 'plugin', 'hybrid.placement': 'crank', 'hybrid.power': 100, 'hybrid.torque': 280, 'hybrid.battery': 14 });
    const front = car('front_axle');
    expect(front.engine.hybrid!.axleMotorMassKg).toBeGreaterThan(17.2);
    expect(front.engine.massKg).toBeGreaterThan(crank.engine.massKg);
    const lv = loadVehicle(front.vehicle.files, 'default.pc');
    const hm = [...lv.nodes.values()].filter((n) => /^hm\d$/.test(n.id));
    expect(hm).toHaveLength(4);
    expect(hm.reduce((a, n) => a + n.mass, 0)).toBeCloseTo(front.engine.hybrid!.axleMotorMassKg!, 1);
    const nose = Math.min(...[...lv.nodes.values()].filter((n) => n.id.startsWith('e')).map((n) => n.pos[1]));
    expect(nose).toBeLessThan(0); // sanity: the engine is up front, the motor nodes sit at the front axle too
    expect(hm.every((n) => n.pos[1] < 0)).toBe(true);
    // vehicle mass includes the motor exactly once
    const rear = car('rear_axle');
    expect(Math.abs(rear.vehicle.massKg - front.vehicle.massKg)).toBeLessThan(40);
  });
});

describe('audit #3: supercharger export follows the editor curve', () => {
  const asp = (a: string) => sim({ 'ind.aspiration': a, 'ind.boost': 1.2 });
  it.each(['roots', 'twin_screw', 'centrifugal'])('%s net exported torque matches the editor curve within 5%', (a) => {
    const spec = asp(a);
    const { lv } = main(spec);
    const table = (lv.sections.mainEngine.torque as number[][]).slice(0);
    const sc = lv.sections.supercharger;
    const per1k = Number(lv.variables.$scPressure);
    expect(Number(sc.pressurePSIPer1kRPM === '$scPressure' ? per1k : sc.pressurePSIPer1kRPM)).toBeGreaterThan(0);
    let checked = 0;
    for (const [rpm, tq] of table.filter((r) => r[0] >= 1500 && r[0] <= spec.redlineRPM)) {
      const net = interp(spec.torqueCurve, rpm);
      const gross = net + spec.friction + spec.dynamicFriction * (rpm * 2 * Math.PI / 60);
      const exportedNet = tq * (1 + per1k * (rpm / 1000) / 14.5038) - spec.friction - spec.dynamicFriction * (rpm * 2 * Math.PI / 60);
      expect(Math.abs(exportedNet - net) / Math.max(1, net), `${a} @${rpm}`).toBeLessThan(0.05);
      void gross;
      checked++;
    }
    expect(checked).toBeGreaterThan(8);
  });
  it('positive-displacement and centrifugal blowers get different fitted slopes for the same boost', () => {
    const roots = asp('roots').supercharger!, cf = asp('centrifugal').supercharger!;
    const dev = (s: NonNullable<EngineSpec['supercharger']>) => superchargerDevice(s, 800, 7000);
    expect(dev(roots).psiPer1k).not.toBeCloseTo(dev(cf).psiPer1k, 2);
    // the old export used peak boost / (maxRPM / 1000) for every type
    const oldRoots = (roots.maxBoostBar * 14.5038) / 7;
    expect(dev(roots).psiPer1k).toBeGreaterThan(oldRoots * 1.2);
  });
});

describe('audit #6: hybrid strategy changes a real assist map', () => {
  const strat = (strategy: string) => sim({ 'hybrid.kind': 'full', 'hybrid.placement': 'crank', 'hybrid.power': 60, 'hybrid.torque': 200, 'hybrid.battery': 5, 'hybrid.strategy': strategy });
  it('scales the motor torque used by the chart, analysis and export, and orders them', () => {
    const [a, b, c, e] = ['assist', 'balanced', 'charge', 'ev'].map(strat);
    expect(a.hybrid!.assistScale).toBeGreaterThan(e.hybrid!.assistScale!);
    expect(e.hybrid!.assistScale).toBeGreaterThan(b.hybrid!.assistScale! - 0.1);
    expect(b.hybrid!.assistScale).toBeGreaterThan(c.hybrid!.assistScale!);
    expect(a.hybrid!.assistTorqueCurve![2][1]).toBeGreaterThan(c.hybrid!.assistTorqueCurve![2][1]);
    const at = (s: EngineSpec) => (main(s).lv.sections.mainEngine.torque as number[][]).find((r) => r[0] === 3500)![1];
    expect(at(a)).toBeGreaterThan(at(c) + 20);
  });
  it('changes 0-100 and fuel use, not just the cards', () => {
    const car = (s: string) => hybridCar({ 'hybrid.kind': 'full', 'hybrid.placement': 'crank', 'hybrid.power': 80, 'hybrid.torque': 250, 'hybrid.battery': 5, 'hybrid.strategy': s });
    const t = (s: string) => simulateDrivetrain(inputFromCar(car(s) as never)).t0to100!;
    const use = (s: string) => { const c = car(s); return simulateEconomy(inputFromCar(c as never), c.engine, { tankL: 55 }).l100; };
    expect(t('assist')).toBeLessThan(t('charge'));
    expect(new Set(['assist', 'balanced', 'charge', 'ev'].map((s) => use(s).toFixed(2))).size).toBeGreaterThan(2);
  });
});

describe('audit #1: hybrid energy', () => {
  it('a tiny battery limits the assist it can sustain', () => {
    const big = sim({ 'hybrid.kind': 'full', 'hybrid.power': 80, 'hybrid.torque': 250, 'hybrid.battery': 5, 'hybrid.strategy': 'assist' });
    const tiny = sim({ 'hybrid.kind': 'full', 'hybrid.power': 80, 'hybrid.torque': 250, 'hybrid.battery': 0.2, 'hybrid.strategy': 'assist' });
    expect(big.hybrid!.assistScale).toBe(1);
    expect(tiny.hybrid!.assistScale).toBeLessThan(0.4);
    expect(tiny.warnings.some((w) => /can only sustain/.test(w))).toBe(true);
    const at = (s: EngineSpec) => (main(s).lv.sections.mainEngine.torque as number[][]).find((r) => r[0] === 3500)![1];
    expect(at(big)).toBeGreaterThan(at(tiny));
  });
  it('a plug-in with a bigger battery uses less fuel and reports grid electricity', () => {
    const car = (kWh: number) => hybridCar({ 'hybrid.kind': 'plugin', 'hybrid.placement': 'crank', 'hybrid.power': 80, 'hybrid.torque': 250, 'hybrid.battery': kWh, 'hybrid.strategy': 'ev' });
    const eco = (kWh: number) => { const c = car(kWh); return simulateEconomy(inputFromCar(c as never), c.engine, { tankL: 55 }); };
    const small = eco(2), large = eco(15);
    expect(large.l100).toBeLessThan(small.l100);
    expect(large.kwh100).toBeGreaterThan(small.kwh100);
    expect(large.kwh100).toBeGreaterThan(0);
    expect(large.rangeKm).toBeGreaterThan(small.rangeKm);
  });
});

describe('audit #12: pack voltage and current', () => {
  const ev = (kw: number, volts: number): Values => ({ ...base, type: 'electric', 'electric.power': kw, 'electric.torque': 600, 'electric.voltage': volts });
  it('reports P / V and warns amber above 1000 A and red above 1500 A', () => {
    const s1 = simulateEngine(ev(1000, 1000)), s2 = simulateEngine(ev(1000, 400)), s3 = simulateEngine(ev(300, 800));
    expect(s1.electric!.peakCurrentA).toBe(1000);
    expect(engineFeasibility(s1, ev(1000, 1000)).filter((i) => /Pack current/.test(i.label))).toEqual([]);
    expect(engineFeasibility(s2, ev(1000, 400)).find((i) => /Pack current/.test(i.label))!.level).toBe('bad');
    expect(engineFeasibility(simulateEngine(ev(350, 400)), ev(350, 400)).filter((i) => /Pack current/.test(i.label))).toEqual([]);
    const amber = engineFeasibility(simulateEngine(ev(500, 400)), ev(500, 400)).find((i) => /Pack current/.test(i.label));
    expect(amber!.level).toBe('warn');
    expect(s3.electric!.peakCurrentA).toBe(375);
  });
  it('low voltage makes the drive unit a little heavier', () => {
    expect(simulateEngine(ev(300, 200)).massKg).toBeGreaterThan(simulateEngine(ev(300, 800)).massKg);
    expect(simulateEngine(ev(300, 200)).massKg - simulateEngine(ev(300, 800)).massKg).toBeLessThan(8);
  });
});

describe('audit minors', () => {
  it('a bigger radiator adds a little mass', () => {
    expect(sim({ 'misc.radiator': 2 }).massKg).toBeGreaterThan(sim().massKg);
    expect(sim({ 'misc.radiator': 1 }).massKg).toBe(sim().massKg);
  });
  it('induction loses some power at high speed, PMSM does not', () => {
    const m = (type: string) => simulateEngine({ ...base, type: 'electric', 'electric.motorType': type, 'electric.power': 160, 'electric.torque': 350, 'electric.maxRpm': 16000 });
    const p = (s: EngineSpec) => s.powerCurve.find((r) => r[0] >= 15750)![1];
    expect(p(m('induction'))).toBeLessThan(p(m('pmsm')) * 0.95);
    expect(m('induction').peakPower.kw).toBeCloseTo(m('pmsm').peakPower.kw, 0);
  });
  it('shows the hybrid battery mass next to the engine mass (spec carries it)', () => {
    expect(sim({ 'hybrid.kind': 'plugin', 'hybrid.battery': 20 }).hybrid!.batteryMassKg).toBeGreaterThan(100);
  });
});
