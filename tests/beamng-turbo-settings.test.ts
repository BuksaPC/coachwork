import { describe, expect, it } from 'vitest';
import { simulateEngine } from '../src/engine';
import { buildVehicle, loadVehicle } from '../src/beamng';
import { mockInput } from './beamng-fixtures';
import type { Values } from '../src/core/design';

const base: Values = {
  'ind.aspiration': 'turbo', 'ind.turboSize': 0.05, 'ind.boost': 1.2,
  'bottom.compression': 9, 'fuel.type': 'race110', 'fuel.system': 'direct'
};
const exported = (extra: Values = {}) => {
  const spec = simulateEngine({ ...base, ...extra });
  const vehicle = buildVehicle(mockInput({ engines: [spec] }));
  const loaded = loadVehicle(vehicle.files, 'default.pc');
  return { spec, vehicle, loaded, turbo: loaded.sections.turbocharger };
};

describe('BeamNG real turbo mapping', () => {
  it('maps physical inertia, bearing friction and turbine exhaust power to native fields', () => {
    const journal = exported(), ball = exported({ 'ind.bearing': 'ball' });
    const big = exported({ 'ind.turbineSize': 0.07 });
    expect(journal.vehicle.issues.filter(i => i.level === 'error')).toEqual([]);
    expect(journal.loaded.errors).toEqual([]);
    expect(journal.turbo.inertia).toBeCloseTo(journal.spec.turbo!.turboInertia!, 3);
    expect(journal.turbo.turboInertia).toBeUndefined(); // native field is inertia
    expect(ball.turbo.inertia).toBeLessThan(journal.turbo.inertia as number);
    expect(ball.turbo.frictionCoef).toBeLessThan(journal.turbo.frictionCoef as number);
    expect(big.turbo.inertia).toBeGreaterThan(journal.turbo.inertia as number);
    expect(big.turbo.maxExhaustPower).toBeGreaterThan(journal.turbo.maxExhaustPower as number);
  });

  it('tunes spring and electronic target independently with the spring as a floor', () => {
    const { loaded, turbo, vehicle } = exported({ 'ind.wastegateSpring': 0.4 });
    expect(loaded.variables.$wastegateStart).toBeCloseTo(0.4 * 14.5038, 3);
    expect(loaded.variables.$boostTarget).toBeCloseTo(1.2 * 14.5038, 3);
    expect(turbo.wastegateStart).toBeCloseTo(1.2 * 14.5038, 3);
    expect(turbo.wastegateLimit).toBeCloseTo((turbo.wastegateStart as number) + 2, 3);
    const pc = JSON.parse(vehicle.files['default.pc']);
    for (const [target, expected] of [[3, 0.4 * 14.5038], [25, 25]]) {
      pc.vars = { ...pc.vars, $boostTarget: target };
      const changed = loadVehicle({ ...vehicle.files, 'tuned.pc': JSON.stringify(pc) }, 'tuned.pc');
      expect(changed.sections.turbocharger.wastegateStart).toBeCloseTo(expected, 3);
    }
    const mechanical = exported({ 'ind.controller': false, 'ind.wastegateSpring': 0.4 });
    expect(mechanical.loaded.variables.$boostTarget).toBeUndefined();
    expect(mechanical.turbo.wastegateStart).toBeCloseTo(0.4 * 14.5038, 3);
  });

  it('derives the pressure map from model flow headroom, using shaft rpm rather than engine rpm', () => {
    const { spec, turbo } = exported();
    const curve = spec.turbo!.flowBoostCurve!;
    const maxBar = Math.max(...curve.map(p => p[1]));
    expect(maxBar).toBeGreaterThan(spec.turbo!.maxBoostBar);
    const map = turbo.pressurePSI as number[][];
    expect(map[0]).toEqual([0, 0]);
    expect(map.at(-1)![0]).toBe(200000);
    expect(map.at(-1)![1]).toBeCloseTo(maxBar * 14.5038, 3);
    for (let i = 1; i < map.length; i++) {
      expect(map[i][0]).toBeGreaterThan(map[i - 1][0]);
      expect(map[i][1]).toBeGreaterThanOrEqual(map[i - 1][1]);
    }
    for (const [, bar] of curve) expect(map.some(row => Math.abs(row[1] - bar * 14.5038) < 0.001)).toBe(true);
    expect(turbo.engineDef).toBeDefined();
  });

  it('uses a quieter existing BOV event for recirculation, and no sound fields with BOV off', () => {
    const vent = exported().turbo, recirc = exported({ 'ind.bovType': 'recirculating' }).turbo;
    expect(recirc.bovSoundFileName).toBe(vent.bovSoundFileName);
    expect(recirc.bovSoundVolumeCoef).toBeLessThan(vent.bovSoundVolumeCoef as number);
    expect(exported({ 'ind.bov': false }).turbo.bovSoundFileName).toBeUndefined();
  });

  it('omits unsupported protection/overboost/anti-lag keys and toggles, with explicit export diagnostics', () => {
    const { vehicle, loaded, turbo } = exported({ 'ind.antiLag': true, 'ind.boostCut': 0.8 });
    expect(loaded.sections.mainEngine.antiLag).toBeUndefined();
    expect(loaded.variables.$antiLag).toBeUndefined();
    expect(turbo.boostCut).toBeUndefined();
    expect(turbo.overboost).toBeUndefined();
    expect(vehicle.issues.some(i => /anti-lag/.test(i.message))).toBe(true);
    expect(vehicle.issues.some(i => /runtime overboost protection/.test(i.message))).toBe(true);
  });
});
