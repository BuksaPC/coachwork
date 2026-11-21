import { describe, expect, it } from 'vitest';
import type { Values } from '../src/core/design';
import type { EngineFailureMode } from '../src/core/contracts';
import { simulateEngine, engineDetails, ENGINE_PRESETS, destructionSweep, dynoToDestruction } from '../src/engine';
import { BLIND_ENGINES } from './engine-real-fixtures';
import { MORE_ENGINES } from './engine-real-more';
import { buildVehicle, loadVehicle } from '../src/beamng';
import { mockInput } from './beamng-fixtures';
import { simulateCycle, cycleInputKey } from '../src/engine/cycle';
import { detailedExportSpec } from '../src/engine/cycle/stored';

const finding = (v: Values, mode: EngineFailureMode) => simulateEngine(v).failure!.findings.find(f => f.mode === mode)!;
const forged: Values = { 'bottom.pistons': 'forged', 'bottom.rods': 'titanium', 'bottom.crank': 'billet', 'fuel.type': 'race110' };

describe('deterministic engine failure envelopes', () => {
  const healthy = [...ENGINE_PRESETS.filter(p => p.values.type !== 'electric').map(p => [p.label, p.values] as const),
    ...BLIND_ENGINES.map(e => [e[0], e[3]] as const), ...MORE_ENGINES.map(e => [e.name, e.hw] as const)];
  it.each(healthy)('%s survives its configured redline', (_name, values) => {
    const s = simulateEngine(values as Values);
    expect(['ok', 'marginal']).toContain(s.failure!.status);
    expect(s.failure!.firstFailure).toBeUndefined();
    expect(s.failure!.mechanicalRPM).toBeGreaterThan(s.redlineRPM);
    // Analysis does not silently derate healthy calibrated engines.
    for (const [rpm, nm] of s.torqueCurve) expect(nm).toBeCloseTo(s.failure!.undamagedTorqueCurve!.find(p => p[0] === rpm)![1], 0);
  });

  it('stock springs float first on an oversquare, forged high-rev engine; stiffer springs move the boundary', () => {
    const v: Values = { ...forged, 'bottom.bore': .07, 'bottom.stroke': .04, 'misc.redline': 16000,
      'top.valvetrain': 'ohv', 'top.springs': 'stock' };
    const s = simulateEngine(v), f = s.failure!;
    expect(f.firstFailure?.mode).toBe('valveFloat');
    expect(finding({ ...v, 'top.springs': 'race' }, 'valveFloat').failureRPM!).toBeGreaterThan(f.firstFailure!.failureRPM!);
    expect(f.points.every(p => p.throttle === 1 && Number.isFinite(p.boostBar))).toBe(true);
    for (const [rpm, nm] of s.torqueCurve) if (rpm >= f.firstFailure!.failureRPM!) expect(nm).toBe(0);
    expect(s.warnings.join(' ')).toMatch(/float/); // retain existing warning stream
  });

  const bad: [string, Values, EngineFailureMode][] = [
    ['18:1 on 91 octane with boost', { 'bottom.compression': 18, 'fuel.type': 'gas91', 'ind.aspiration': 'turbo', 'ind.boost': 2 }, 'detonation'],
    ['tiny injectors on a big turbo', { 'ind.aspiration': 'turbo', 'ind.turboSize': .08, 'ind.boost': 2, 'fuel.injectorSize': 30 }, 'leanMelt'],
    ['tiny fuel pump', { 'ind.aspiration': 'turbo', 'ind.turboSize': .07, 'ind.boost': 2, 'fuel.pump': 10 }, 'leanMelt'],
    ['3 bar with cast pistons', { 'ind.aspiration': 'turbo', 'ind.turboSize': .08, 'ind.boost': 3, 'bottom.pistons': 'cast' }, 'rodPiston'],
    ['12-cylinder inline at 9000 rpm', { 'layout.type': 'inline', 'layout.cylinders': 12, 'misc.redline': 9000 }, 'crankTorsion'],
    ['no cooling', { 'misc.cooling': 0 }, 'overheating'],
    ['wet flat engine in sustained high-g cornering', { 'layout.type': 'flat', 'misc.lateralG': 1.5 }, 'oilStarvation'],
    ['excessive blower drive load', { ...forged, 'ind.aspiration': 'roots', 'ind.boost': 5, 'ind.blowerSize': 7, 'ind.blowerPulley': 4, 'misc.cooling': 4 }, 'beltSlip'],
    ['turbo beyond its speed-line envelope', { ...forged, 'fuel.type': 'methanol', 'bottom.compression': 6,
      'ind.aspiration': 'turbo', 'ind.boost': 5, 'misc.cooling': 4 }, 'turboOverspeed'],
    ['extreme single-cylinder vibration', { 'layout.type': 'single', 'bottom.bore': .2, 'bottom.stroke': .25, 'misc.redline': 20000,
      'fuel.type': 'methanol' }, 'bearing']
  ];
  it.each(bad)('%s has the right failure mode', (_label, values, mode) => {
    const s = simulateEngine(values), f = s.failure!.findings.find(f => f.mode === mode)!;
    expect(['willFail', 'impossible']).toContain(f.status);
    expect(f.margin).toBeLessThanOrEqual(0);
    expect(f.failureRPM).toBeLessThanOrEqual(s.redlineRPM);
    expect(Number.isFinite(f.boostBar)).toBe(true);
    expect(dynoToDestruction(s.failure!)).toEqual(s.failure!.firstFailure);
    expect(s.failure!.firstFailure!.failureRPM).toBe(Math.min(...s.failure!.findings.map(f => f.failureRPM ?? Infinity)));
    expect(f.fix.length).toBeGreaterThan(20);
  });
  it('a dry sump restores oil headroom; no lateral g is invented for a stationary dyno', () => {
    const v: Values = { 'layout.type': 'flat', 'misc.lateralG': 1.5 };
    expect(finding(v, 'oilStarvation').status).toBe('willFail');
    expect(finding({ ...v, 'misc.lube': 'dry' }, 'oilStarvation').status).toBe('ok');
    expect(finding({ 'layout.type': 'flat' }, 'oilStarvation').status).toBe('ok');
  });
  it('measured valve lift lowers the float speed, and larger pistons consume more inertial reserve', () => {
    const v: Values = { ...forged, 'bottom.bore': .07, 'bottom.stroke': .04, 'misc.redline': 16000, 'top.valvetrain': 'ohv' };
    expect(finding({ ...v, 'top.maxIntakeLift': .02 }, 'valveFloat').failureRPM!)
      .toBeLessThan(finding(v, 'valveFloat').failureRPM!);
    const small = finding({ ...v, 'top.valvetrain': 'pneumatic', 'bottom.bore': .07 }, 'rodPiston');
    const big = finding({ ...v, 'top.valvetrain': 'pneumatic', 'bottom.bore': .14 }, 'rodPiston');
    expect(big.margin).toBeLessThan(small.margin);
  });
  it('marks impossible zero displacement before normalisation, high CR knock and physical valve contact', () => {
    const impossible: Values[] = [{ 'bottom.sizing': 'displacement', 'bottom.displacement': 0 }, { 'bottom.bore': 0 },
      { 'rotary.size': 0, 'layout.type': 'rotary' },
      { 'top.customCam': true, 'top.lift': .02, 'top.intakeDuration': 310, 'top.exhaustDuration': 310, 'top.lsa': 95,
        'bottom.compression': 30, 'top.valvePocket': 0, 'fuel.type': 'methanol' }];
    for (const v of impossible) {
      const s = simulateEngine(v);
      expect(s.failure!.status).toBe('impossible');
      expect(s.failure!.findings.find(f => f.mode === 'geometry')!.status).toBe('impossible');
      expect(s.torqueCurve.every(p => p[1] === 0)).toBe(true);
    }
    expect(simulateEngine(bad[0][1]).failure!.status).toBe('impossible');
  });
  it('flags a turbo that never makes boost as an infeasible boosted configuration', () => {
    const v: Values = { 'layout.type': 'single', 'bottom.bore': .03, 'bottom.stroke': .03, 'misc.redline': 3000,
      'ind.aspiration': 'turbo', 'ind.turboSize': .14, 'ind.boost': 2 };
    expect(finding(v, 'turboSpool').status).toBe('impossible');
    expect(simulateEngine({ ...v, 'ind.aspiration': 'na' }).failure!.status).not.toBe('impossible');
  });
  it('every reserve is finite and deterministic, including no cooling and extreme hardware', () => {
    for (const [, v] of bad) {
      const s = simulateEngine(v);
      expect(simulateEngine(v)).toEqual(s);
      expect(Number.isFinite(s.reliability)).toBe(true);
      for (const p of s.failure!.points) expect(Object.values(p.margins).every(Number.isFinite)).toBe(true);
    }
    expect(simulateEngine({ type: 'electric' }).failure).toBeUndefined();
  });
  it('boost cut removes combustion knock / lean-out, not mechanical over-rev', () => {
    const v: Values = { ...forged, 'ind.aspiration': 'turbo', 'ind.boost': 3, 'ind.boostCut': .3, 'misc.redline': 14000 };
    const s = simulateEngine(v), details = engineDetails(v);
    for (const p of s.failure!.points.filter(p => details.points.find(x => x.rpm === p.rpm)?.boost.fuelCut)) {
      expect(p.margins.detonation).toBe(1);
      expect(p.margins.leanMelt).toBe(1);
    }
    expect(finding(v, 'valveFloat').status).toBe('willFail');
  });
  it('destruction ramps rpm and boost with the same solver, without modifying the saved tune', () => {
    const values: Values = { ...forged, 'ind.aspiration': 'turbo', 'ind.boost': 1, 'ind.turboSize': .06 };
    const original = structuredClone(values), pull = destructionSweep(values)!;
    expect(values).toEqual(original);
    expect(pull).toEqual(destructionSweep(values));
    expect(pull.points.at(-1)!.rpm).toBe(8500);
    expect(pull.points.at(-1)!.boostBar).toBeGreaterThan(pull.points[0].boostBar);
    expect(destructionSweep({ type: 'electric' })).toBeUndefined();
  });
  it('a saved detailed dyno cannot restore post-failure torque or revive an impossible setup', () => {
    const values: Values = { 'misc.cooling': 0 };
    const dyno = simulateCycle(values);
    const variant = { id: 'test', name: 'Test', values, detailedDyno: dyno, useDetailedCurve: true };
    const fast = simulateEngine(values), selected = detailedExportSpec(variant, fast);
    expect(selected.failure!.undamagedTorqueCurve).toEqual(dyno.torqueCurve);
    expect(dyno.torqueCurve.some(p => p[1] > 0)).toBe(true);
    for (const [rpm, nm] of selected.torqueCurve) if (rpm >= fast.failure!.firstFailure!.failureRPM!) expect(nm).toBe(0);
    const impossibleValues: Values = { 'bottom.bore': 0 };
    const impossible = simulateEngine(impossibleValues);
    expect(detailedExportSpec({ ...variant, values: impossibleValues,
      detailedDyno: { ...dyno, inputKey: cycleInputKey(impossibleValues) } }, impossible)).toBe(impossible);
  });
});

describe('native BeamNG damage field mapping', () => {
  const exportSpec = (values: Values, strip = false) => {
    const spec = simulateEngine(values);
    const vehicle = buildVehicle(mockInput({ engines: [strip ? { ...spec, failure: undefined } : spec] }));
    const loaded = loadVehicle(vehicle.files, 'default.pc');
    expect(vehicle.issues.filter(i => i.level === 'error')).toEqual([]);
    expect(loaded.errors).toEqual([]);
    return { spec, vehicle, main: loaded.sections.mainEngine, turbo: loaded.sections.turbocharger };
  };
  it('healthy engines retain every previous strength/thermal threshold and gain a separate physical rpm limit', () => {
    const { main, spec } = exportSpec({}), previous = exportSpec({}, true).main;
    for (const key of ['maxTorqueRating', 'maxOverTorqueDamage', 'cylinderWallTemperatureDamageThreshold',
      'headGasketDamageThreshold', 'pistonRingDamageThreshold', 'connectingRodDamageThreshold']) expect(main[key]).toEqual(previous[key]);
    expect(main.maxRPM as number).toBeGreaterThanOrEqual(previous.maxRPM as number);
    expect(main.revLimiterRPM).toBe(spec.maxRPM);
    expect(main.maxOverRevDamage).toBe(previous.maxOverRevDamage);
  });
  it('stock springs can reach native mechanical damage before their ECU limit', () => {
    const { main, spec } = exportSpec({ ...forged, 'bottom.stroke': .04, 'bottom.bore': .07, 'top.valvetrain': 'ohv', 'misc.redline': 16000 });
    expect(main.maxRPM as number).toBeLessThan(main.revLimiterRPM as number);
    expect(main.maxOverRevDamage).toBe(1500);
    const torque = main.torque as number[][];
    const first = spec.failure!.firstFailure!.failureRPM!;
    expect(spec.torqueCurve.find(p => p[0] === first)![1]).toBe(0);
    expect(torque.find(p => p[0] === first)![1]).toBeGreaterThan(0); // native damage, not a baked fuel cut
  });
  it('weak pistons and lean-out lower real load/thermal damage thresholds, without emitting runtime counters', () => {
    const { main, vehicle } = exportSpec({ 'ind.aspiration': 'turbo', 'ind.turboSize': .08, 'ind.boost': 3, 'bottom.pistons': 'cast' });
    const lean = exportSpec({ 'fuel.injectorSize': 30 }).main;
    expect(lean.pistonRingDamageThreshold as number).toBeLessThan(800000);
    expect(main.maxTorqueRating as number).toBeGreaterThan(0);
    expect(main.headGasketDamageThreshold as number).toBeLessThan(exportSpec({ 'ind.aspiration': 'turbo',
      'ind.turboSize': .08, 'ind.boost': 3, 'bottom.pistons': 'cast' }, true).main.headGasketDamageThreshold as number);
    expect(main.maxOverTorqueDamage).toBe(200);
    for (const key of ['overRevDamage', 'headGasketDamage', 'rodBearingDamage', 'pistonRingDamage', 'connectingRodDamage', 'knockDamage', 'detonationDamage']) expect(main[key]).toBeUndefined();
    expect(vehicle.issues.some(i => /Verify in game/.test(i.message) && /failure envelope/.test(i.message))).toBe(true);
  });
  it('zero cooling and impossible engines stay lint-clean with finite fields', () => {
    const noCooling = exportSpec({ 'misc.cooling': 0 });
    expect(noCooling.main.radiatorArea).toBe(0);
    expect(noCooling.main.cylinderWallTemperatureDamageThreshold as number).toBeLessThanOrEqual(140);
    const impossible = exportSpec({ 'bottom.compression': 18, 'fuel.type': 'gas91', 'ind.aspiration': 'turbo', 'ind.boost': 2 });
    expect(impossible.spec.peakPower.kw).toBe(0);
    expect((impossible.main.torque as number[][]).filter(row => typeof row[0] === 'number').every(row => row[1] === 0)).toBe(true);
  });
  it('turbo damage uses the researched thermal field, not a speculative overspeed key', () => {
    const { turbo } = exportSpec({ ...forged, 'fuel.type': 'methanol', 'bottom.compression': 6,
      'ind.aspiration': 'turbo', 'ind.boost': 5, 'misc.cooling': 4 });
    expect(turbo.damageThresholdTemperature as number).toBeLessThan(1400);
    expect(turbo.damageThresholdTemperature as number).toBeGreaterThanOrEqual(650);
    expect(turbo.turboOverspeedDamage).toBeUndefined();
  });
});
