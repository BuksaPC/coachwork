import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { simulateEngine } from '../src/engine/sim';
import { ENGINE_PRESETS } from '../src/engine/presets';
import { engineParamDefs, engineGroupPresets } from '../src/engine/params';
import { MORE_ENGINES } from './engine-real-more';
import { defaultsOf, resolveParams, type ParamValue } from '../src/core/params';
import { resolveCfg } from '../src/engine/config';
import { statics } from '../src/engine/model/state';
import { evaluate } from '../src/engine/model/point';
import { valveProfile } from '../src/engine/model/breathing';
import { optionalHardware } from '../src/engine/detailed';
import baseline from './engine-auto-baseline.json';
const cases = [
  ...ENGINE_PRESETS.map(p => ({ name: p.id, values: p.values })),
  ...MORE_ENGINES.map(e => ({ name: e.name, values: { 'bottom.sizing': 'boreStroke', ...e.hw } }))
];
// Additive diagnostics have no pre-change hash; all historical fields stay in the capture.
// Engine audit re-baseline: the hybrid and electric preset hashes in engine-auto-baseline.json changed on purpose (assist map,
// pack-current inverter/cable mass, e-axle motor mass, induction high-speed derate; the new fields are in the spec). Combustion
// presets are unchanged.
describe('detailed inputs retain exact pre-change auto output', () => {
  it.each(cases)('$name', c => {
    expect(hash(c.values as never)).toBe(baseline.find(b => b.name === c.name)!.sha256);
  });
});

type V = Record<string, ParamValue>;
const autoDefs = engineParamDefs.filter(d => d.kind === 'number' && d.auto);
const base: V = { 'bottom.sizing': 'boreStroke', 'top.cam': 'sport', 'top.springs': 'stiff', 'fuel.type': 'race110', 'exh.manifold': 'long', 'misc.redline': 8500 };
const forced: V = { ...base, 'ind.aspiration': 'turbo', 'ind.boost': 2, 'ind.turboSize': .05, 'ind.wastegateSpring': .1 };
const point = (v: V, rpm = 6000) => evaluate(statics(resolveCfg(v)), rpm);
const profile = (v: V, rpm = 6000) => valveProfile(statics(resolveCfg(v)), rpm);
const hash = (values: V) => {
  const { derived: _, nvh: _layoutDiagnostics, failure: _failureDiagnostics, fuelLhvMJkg: _lhv, blockMaterial: _block, nitrousMassKg: _n2oKg, ...spec } = simulateEngine(values);
  // Additive export metadata (engine audit): carried for the BeamNG exporter, no effect on the model numbers hashed here.
  if (spec.ecu) delete (spec.ecu as { activeMap?: string }).activeMap;
  if (spec.nitrous) delete (spec.nitrous as { massKg?: number }).massKg;
  return createHash('sha256').update(JSON.stringify(spec)).digest('hex');
};

describe('detailed control contract', () => {
  it('defaults every optional control to auto and supplies labelled in-range marks and help', () => {
    const defaults = defaultsOf(engineParamDefs);
    expect(new Set(engineParamDefs.map(d => d.id)).size).toBe(engineParamDefs.length);
    for (const d of autoDefs) {
      if (d.kind !== 'number') continue;
      expect(defaults[d.id], d.id).toBe('auto');
      expect(d.help, d.id).toBeTruthy();
      expect(d.advanced, d.id).toBe(true);
      expect(d.marks!.length, d.id).toBeGreaterThanOrEqual(2);
      expect(d.marks!.length, d.id).toBeLessThanOrEqual(4);
      expect(d.softMin!, d.id).toBeGreaterThanOrEqual(d.min);
      expect(d.softMax!, d.id).toBeLessThanOrEqual(d.max);
      for (const m of d.marks!) {
        expect(m.value, d.id).toBeGreaterThanOrEqual(d.min);
        expect(m.value, d.id).toBeLessThanOrEqual(d.max);
        expect(m.label).toBeTruthy();
      }
    }
  });
  it.each(cases)('reports finite in-range auto values: $name', c => {
    const spec = simulateEngine(c.values as V);
    const resolved = resolveParams(engineParamDefs, c.values as V);
    for (const d of autoDefs) {
      if (d.kind !== 'number') continue;
      if (resolved[d.id] !== 'auto') { expect(spec.derived).not.toHaveProperty(d.id); continue; }
      const value = spec.derived![d.id];
      expect(Number.isFinite(value), `${c.name}: ${d.id} = ${value}`).toBe(true);
      expect(value, `${c.name}: ${d.id}`).toBeGreaterThanOrEqual(d.min);
      expect(value, `${c.name}: ${d.id}`).toBeLessThanOrEqual(d.max);
    }
  });
  it.each(cases)('old saved numeric hardware defaults retain the pre-change output: $name', c => {
    // Old saved designs contained these numbers, including inactive legacy custom-cam seeds.
    const oldDefaults = Object.fromEntries(engineParamDefs.filter(d => d.id in optionalHardware).map(d => [d.id, d.default]));
    const values = { ...oldDefaults, ...c.values } as V;
    for (const id of Object.keys(oldDefaults)) if (values[id] === 'auto') values[id] = oldDefaults[id];
    expect(hash(values)).toBe(baseline.find(b => b.name === c.name)!.sha256);
  });
  it('group presets only reference actual ids and valid values, and cover every optional group', () => {
    for (const d of autoDefs) expect(engineGroupPresets.some(p => p.group === d.group), d.group).toBe(true);
    for (const preset of engineGroupPresets) {
      expect(preset.label).toBeTruthy();
      for (const [id,value] of Object.entries(preset.values)) {
        const d = engineParamDefs.find(d => d.id === id)!;
        expect(d, id).toBeDefined();
        if (d.kind === 'choice') expect(d.options.map(o => o.value), id).toContain(value);
        if (d.kind === 'number') {
          if (value === 'auto') expect(d.auto, id).toBe(true);
          else { expect(value, id).toBeGreaterThanOrEqual(d.min); expect(value, id).toBeLessThanOrEqual(d.max); }
        }
        if (d.kind === 'boolean') expect(typeof value, id).toBe('boolean');
      }
      const spec = simulateEngine({ ...base, ...preset.values });
      expect(spec.torqueCurve.every(([r,t]) => Number.isFinite(r+t)), preset.label).toBe(true);
    }
  });
  it('resetting a measured input to auto restores the original curve', () => {
    for (const d of autoDefs) {
      expect(hash({ ...base, [d.id]: 'auto' }), d.id).toBe(hash(base));
    }
  });
});

// Directional checks use raw physical points, not rounded headline peaks. Cam changes
// move the useful rpm band; no assertion claims that a larger race lobe always adds torque.
const sensitivity: [string, number, number, V, number, 'up' | 'down'][] = [
  ['top.intakeValveDiameter', .025, .04, base, 6000, 'up'],
  ['top.exhaustValveDiameter', .02, .04, base, 6000, 'up'],
  ['top.maxIntakeLift', .004, .015, base, 6000, 'up'],
  ['top.exhaustLift', .004, .015, base, 6000, 'up'],
  ['top.highCamLift', .006, .016, { ...base, 'top.vvl': true }, 7000, 'up'],
  ['intake.runnerDiameter', .025, .05, base, 6000, 'up'],
  ['intake.throttleDiameter', .035, .09, base, 6000, 'up'],
  ['intake.filterLoss', 0, 10, base, 6000, 'down'],
  ['exh.backPressure', 0, 1, base, 6000, 'down'],
  ['ind.boost2000', .1, .5, { ...forced, 'ind.eAssist': 15 }, 2000, 'up'],
  ['ind.boost4000', .2, .8, forced, 4000, 'up'],
  ['ind.boostRedline', .2, .8, forced, 8500, 'up'],
  ['ind.compressorFlow', .1, .6, forced, 6000, 'up'],
  ['ind.compressorEfficiency', 55, 80, forced, 6000, 'up'],
  ['ind.exducerDiameter', .06, .08, forced, 6000, 'down'],
  ['ind.intercoolerEffectiveness', 20, 90, forced, 6000, 'up'],
  ['ind.intercoolerDrop', 1, 15, forced, 6000, 'down'],
  ['ind.driveEfficiency', 60, 100, { ...base, 'ind.aspiration': 'roots' }, 5000, 'up'],
  ['ignition.octaneRequirement', 95, 130, { ...forced, 'fuel.type': 'gas95' }, 4000, 'down'],
  ['diesel.maxFuelling', 20, 100, { ...forced, 'fuel.type': 'diesel', 'fuel.system': 'direct', 'bottom.compression': 16 }, 3000, 'up'],
  ['fuel.peakPressureLimit', 50, 200, forced, 4000, 'up'],
  ['ecu.torqueLimit', 100, 300, forced, 4000, 'up'],
  ['ecu.powerLimit', 50, 200, forced, 6000, 'up'],
  ['misc.frictionMultiplier', .8, 1.3, base, 6000, 'down'],
  ['misc.accessoryLoad', 0, 3, base, 6000, 'down'],
  ['fuel.injectorSize', 100, 700, forced, 6000, 'up'],
  ['fuel.injectorCount', 1, 8, { ...forced, 'fuel.injectorSize': 200 }, 6000, 'up'],
  ['fuel.lambda', .8, 1.2, base, 5000, 'down'],
  ['diesel.railPressure', 800, 2500, { ...forced, 'fuel.type': 'diesel', 'fuel.system': 'direct', 'bottom.compression': 16 }, 3000, 'up'],
  ['misc.oilViscosity', 20, 50, base, 6000, 'down'],
  ['top.lift', .006, .014, { ...base, 'top.customCam': true }, 6000, 'up']
];
it.each(sensitivity)('%s changes torque in the expected direction', (id, a, b, context, rpm, dir) => {
  const lo = point({ ...context, [id]: a }, rpm);
  const hi = point({ ...context, [id]: b }, rpm);
  expect((hi.torque-lo.torque) * (dir === 'up' ? 1 : -1), `${id}: ${lo.torque} -> ${hi.torque}`).toBeGreaterThan(0);
});

it('measured intake duration delays closing and trades low-speed torque for higher-speed filling', () => {
  const short = { ...base, 'top.intakeDuration1mm': 194 };
  const long = { ...base, 'top.intakeDuration1mm': 286 };
  expect(profile(long).ivc).toBeGreaterThan(profile(short).ivc);
  expect(point(long,2000).torque).toBeLessThan(point(short,2000).torque);
  expect(point(long,7000).torque / point(long,2000).torque).toBeGreaterThan(point(short,7000).torque / point(short,2000).torque);
});
it('exhaust duration increases overlap; wide LSA reduces overlap; centreline retard delays inlet closing', () => {
  const check = (id: string, a: number, b: number, field: 'ivc' | 'overlap', sign: number) => {
    const context = id === 'top.lsa' ? { ...base, 'top.customCam': true } : base;
    const x = { ...context, [id]: a }, y = { ...context, [id]: b };
    expect((profile(y)[field]-profile(x)[field])*sign, id).toBeGreaterThan(0);
    expect(simulateEngine(y).torqueCurve, id).not.toEqual(simulateEngine(x).torqueCurve);
  };
  check('top.exhaustDuration1mm',194,290,'overlap',1);
  check('top.lobeSeparation',100,120,'overlap',-1);
  check('top.intakeCentreline',100,125,'ivc',1);
  check('top.lsa',100,120,'overlap',-1);
});
it('VVT authority advances closing at low speed and VVL overrides only affect the correct lobe', () => {
  const vvt = { ...base, 'top.vvt': 'both' };
  expect(profile({ ...vvt, 'top.vvtRange': 60 },1500).ivc).toBeLessThan(profile({ ...vvt, 'top.vvtRange': 0 },1500).ivc);
  expect(point({ ...vvt, 'top.vvtRange': 60 },1500).torque).toBeGreaterThan(point({ ...vvt, 'top.vvtRange': 0 },1500).torque);
  const vvl = { ...base, 'top.vvl': true };
  const a = { ...vvl, 'top.highCamDuration': 230 }, b = { ...vvl, 'top.highCamDuration': 290 };
  expect(point(a,2500).torque).toBe(point(b,2500).torque);
  expect(point(a,7000).torque).not.toBe(point(b,7000).torque);
  expect(profile(b,7000).ivc).toBeGreaterThan(profile(a,7000).ivc);
  const early = { ...vvl, 'top.vvlRpm': 3500 }, late = { ...vvl, 'top.vvlRpm': 6500 };
  expect(point(early,4500).torque).not.toBe(point(late,4500).torque);
  expect(point(early,7000).torque).toBe(point(late,7000).torque);
  // A measured low lobe leaves the auto high lobe alone.
  expect(point({ ...vvl, 'top.intakeDuration1mm': 200 },7000).torque).toBe(point(vvl,7000).torque);
});
it('header dimensions move the tuned band, with longer/smaller primaries favouring lower rpm', () => {
  const bandRatio = (v: V) => point(v,7000).torque / point(v,3000).torque;
  expect(bandRatio({ ...base, 'exh.primaryLength': .3 })).toBeGreaterThan(bandRatio({ ...base, 'exh.primaryLength': .9 }));
  expect(bandRatio({ ...base, 'exh.primaryDiameter': .055 })).toBeGreaterThan(bandRatio({ ...base, 'exh.primaryDiameter': .03 }));
});
it('ECU caps apply in crank units and zero adds no cap', () => {
  const limited = simulateEngine({ ...forced, 'ecu.torqueLimit': 180, 'ecu.powerLimit': 90 });
  expect(limited.peakTorque.nm).toBeLessThanOrEqual(180);
  expect(limited.peakPower.kw).toBeLessThanOrEqual(90);
  expect(hash({ ...forced, 'ecu.torqueLimit': 0, 'ecu.powerLimit': 0, 'fuel.peakPressureLimit': 0, 'diesel.maxFuelling': 0 })).toBe(hash(forced));
});

import { MEASURED_INLET_VALVES } from './engine-detailed-fixtures';
const measuredCases = MEASURED_INLET_VALVES.map(f => {
  const e = MORE_ENGINES.find(e => e.name.startsWith(f.prefix))!;
  const auto = simulateEngine(e.hw as V);
  const detail = simulateEngine({ ...e.hw, 'top.intakeValveDiameter': f.mm / 1000 } as V);
  // Same worst-peak-relative-error notion as the real-engine ±10% acceptance envelope.
  const error = (s: typeof auto) => 100 * Math.max(Math.abs(s.peakPower.kw / e.kw - 1), Math.abs(s.peakTorque.nm / e.nm - 1));
  return { name: e.name, auto, detail, autoError: error(auto), detailError: error(detail) };
});
it.each(measuredCases)('published inlet geometry does not worsen worst peak error: $name', c => {
  expect(c.detailError).toBeLessThanOrEqual(c.autoError);
  expect(c.detail.torqueCurve).not.toEqual(c.auto.torqueCurve);
});
it('published inlet geometry improves the six-engine mean worst-peak error (numbers in docs/engine.md)', () => {
  const mean = (key: 'autoError' | 'detailError') => measuredCases.reduce((sum,c) => sum+c[key],0) / measuredCases.length;
  expect(mean('detailError')).toBeLessThan(mean('autoError'));
});
it('pressure policy reduces firing pressure and delivered fuel, not motoring compression', () => {
  const a = point(forced,4000), b = point({ ...forced, 'fuel.peakPressureLimit': 90 },4000);
  expect(b.pcpBar).toBeLessThanOrEqual(90);
  expect(b.pcpBar).toBeLessThan(a.pcpBar);
  expect(b.fuelFlowKgS).toBeLessThan(a.fuelFlowKgS);
  expect(b.torque).toBeLessThan(a.torque);
});

it('displayed static auto values reproduce the actual solver geometry and loss coefficients', () => {
  const contexts = [base, forced, { ...forced, 'ind.trim': 62, 'ind.billet': true }];
  const staticIds = autoDefs.map(d => d.id).filter(id => !['ignition.octaneRequirement','top.intakeDuration1mm','top.exhaustDuration1mm','top.maxIntakeLift','top.highCamDuration','top.highCamLift','top.intakeCentreline','top.lobeSeparation'].includes(id));
  for (const context of contexts) {
    const derived = simulateEngine(context).derived!;
    for (const id of staticIds) {
      const def = engineParamDefs.find(d => d.id === id)!;
      if (def.visible && !def.visible(resolveParams(engineParamDefs,context))) continue;
      const auto = point(context), manual = point({ ...context, [id]: derived[id] });
      expect(manual.torque, id).toBeCloseTo(auto.torque, 9);
    }
  }
});
it('boost protection still provides a meaningful auto octane estimate', () => {
  const spec = simulateEngine({ ...forced, 'ind.boostCut': .1 });
  expect(spec.derived!['ignition.octaneRequirement']).toBeGreaterThan(40);
});
it('nitrous pressure policy respects the firing limit, while an impossible compression limit warns', () => {
  const context = { ...forced, 'nitrous.kind': 'wet', 'nitrous.shotKw': 40, 'fuel.peakPressureLimit': 110 };
  expect(point(context,4000).pcpBar).toBeLessThanOrEqual(110 + 1e-8);
  const impossible = simulateEngine({ ...forced, 'fuel.peakPressureLimit': 5 });
  expect(impossible.warnings.some(w => w.includes('below motoring compression'))).toBe(true);
});
