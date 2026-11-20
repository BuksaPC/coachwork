import { describe, expect, it } from 'vitest';
import { buildVehicle, chassisParamDefs, loadVehicle } from '../src/beamng';
import { defaultsOf } from '../src/core/params';
import { mockInput } from './beamng-fixtures';
import type { Values } from '../src/core/design';

function build(values: Values = {}) {
  const vehicle = buildVehicle(mockInput({ chassis: values }));
  expect(vehicle.issues.filter(i => i.level === 'error')).toEqual([]);
  return { vehicle, lv: loadVehicle(vehicle.files, 'default.pc') };
}

describe('vanilla combined ESC and TCS controller', () => {
  it('defaults road cars to both aids on, with strength and threshold controls', () => {
    const defaults = defaultsOf(chassisParamDefs);
    expect(defaults['esc.enabled']).toBe(true);
    expect(defaults['tcs.enabled']).toBe(true);
    const { lv } = build();
    expect(lv.controllers).toContain('esc'); // vanilla esc implements TCS as well as yaw control
    expect(lv.controllers.filter(c => c === 'esc')).toHaveLength(1);
    expect(lv.sections.esc.actionedWheels).toEqual(['FL', 'FR', 'RR', 'RL']);
    const modes = lv.sections.esc.configurations as Record<string, Record<string, unknown>>;
    expect(modes['ESC and TCS']).toMatchObject({ escEnabled: true, escThreshold: 0.2, escThrottleReduceCoef: 0.3, slipThreshold: 0.1, maxBrakingFactor: 0.85 });
    expect(modes['ESC and TCS off']).toMatchObject({ escEnabled: false, minThrottleFactor: 1, maxBrakingFactor: 0 });
  });

  for (const esc of [false, true]) for (const tcs of [false, true]) {
    it(`independently gates ESC=${esc}, TCS=${tcs} with in-game tuning overrides`, () => {
      const { vehicle, lv } = build({ 'esc.enabled': esc, 'tcs.enabled': tcs, 'esc.strength': 0.8, 'esc.threshold': 0.35, 'tcs.strength': 0.7, 'tcs.slipThreshold': 0.25 });
      const config = Object.values(lv.sections.esc.configurations as Record<string, Record<string, number>>)[Number(lv.sections.esc.defaultConfig) - 1];
      expect(config.escEnabled).toBe(esc);
      expect(config.brakeForceMultiplier).toBeCloseTo(esc ? 0.8 : 0);
      expect(config.escThrottleReduceCoef).toBeCloseTo(esc ? 0.24 : 0);
      expect(config.escThreshold).toBe(0.35);
      expect(config.slipThreshold).toBe(0.25);
      expect(config.minThrottleFactor).toBeCloseTo(tcs ? 1 - 0.95 * 0.7 : 1);
      expect(config.maxBrakingFactor).toBeCloseTo(tcs ? 0.85 * 0.7 : 0);
      expect(config.throttleIntegralFactor).toBeGreaterThan(0);
      const pc = JSON.parse(vehicle.files['default.pc']);
      pc.vars = { $esc_enabled: esc ? 0 : 1, $tcs_enabled: tcs ? 0 : 1 };
      vehicle.files['default.pc'] = JSON.stringify(pc);
      const tuned = loadVehicle(vehicle.files, 'default.pc');
      expect(tuned.errors).toEqual([]);
      const changed = Object.values(tuned.sections.esc.configurations as Record<string, Record<string, number>>)[Number(tuned.sections.esc.defaultConfig) - 1];
      expect(changed.escEnabled).toBe(!esc);
      expect(changed.brakeForceMultiplier).toBeCloseTo(esc ? 0 : 0.8);
      expect(changed.maxBrakingFactor).toBeCloseTo(tcs ? 0 : 0.85 * 0.7);
    });
  }
});
