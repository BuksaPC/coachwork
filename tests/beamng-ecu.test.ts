import { describe, expect, it } from 'vitest';
import { buildVehicle, driveTest, loadVehicle, settleTest } from '../src/beamng';
import type { BeamNGVehicle, EngineSpec } from '../src/core/contracts';
import { mockEngine, mockInput } from './beamng-fixtures';

const errs = (v: BeamNGVehicle) => v.issues.filter((i) => i.level === 'error').map((i) => `${i.where}: ${i.message}`);
const nitrous: EngineSpec['nitrous'] = { kind: 'wet', shotKw: 75, bottleKg: 4.5, minRpm: 3500 };

describe('beamng ECU, nitrous and inertia', () => {
  it('writes each rev limiter type', () => {
    for (const [t, type] of [['soft', 'soft'], ['time', 'timeBased'], ['hard', 'timeBased']] as const) {
      const v = buildVehicle(mockInput({ engines: [mockEngine({ ecu: { revLimiter: t, launchControlRpm: 0, antiLag: false } })] }));
      expect(errs(v), t).toEqual([]);
      const me = loadVehicle(v.files, 'default.pc').sections.mainEngine;
      expect(me.revLimiterType).toBe(type);
      if (t !== 'soft') expect(me.revLimiterCutTime).toBe(t === 'hard' ? 0.03 : 0.15);
    }
  });
  it('adds launch control and a power map, reports unsupported anti-lag, and still settles and drives', () => {
    const v = buildVehicle(mockInput({ engines: [mockEngine({ ecu: { revLimiter: 'time', launchControlRpm: 4000, antiLag: true, maps: [{ name: 'sport', torqueScale: 1 }, { name: 'eco', torqueScale: 0.8 }] } })] }));
    expect(errs(v)).toEqual([]);
    const lv = loadVehicle(v.files, 'default.pc');
    expect(lv.controllers).toContain('twoStepLaunch');
    expect(lv.sections.mainEngine.antiLag).toBeUndefined();
    expect(v.issues.some(i => /no confirmed native anti-lag/.test(i.message))).toBe(true);
    expect(Object.keys(lv.variables)).toContain('$powermap');
    expect(settleTest(v, 2).stable).toBe(true);
    expect(driveTest(v, 3).displacement[1]).toBeLessThan(-2);
  });
  it('fits nitrous as a removable part with a bottle, and a .pc without it still loads', () => {
    const v = buildVehicle(mockInput({ engines: [mockEngine({ nitrous })] }));
    expect(errs(v)).toEqual([]);
    const lv = loadVehicle(v.files, 'default.pc');
    expect(lv.errors).toEqual([]);
    expect(lv.sections.mainEngine.nitrousOxideInjection).toBe('n2o');
    expect(lv.sections.n2o.addedPower).toBe(75);
    expect(lv.energyStorage.some((e) => e.type === 'n2oTank')).toBe(true);
    expect(settleTest(v, 2).stable).toBe(true);
    expect(driveTest(v, 3).displacement[1]).toBeLessThan(-2);
    const pc = JSON.parse(v.files['default.pc']);
    const slot = Object.keys(pc.parts).find((k) => k.endsWith('_n2o'))!;
    expect(pc.parts[slot]).toBeTruthy();
    pc.parts[slot] = '';
    const files = { ...v.files, 'noN2o.pc': JSON.stringify(pc) };
    const bare = loadVehicle(files, 'noN2o.pc');
    expect(bare.errors).toEqual([]);
    expect(bare.sections.n2o).toBeUndefined();
    expect(bare.sections.mainEngine.nitrousOxideInjection).toBeUndefined();
  });
  it('passes flywheel inertia and converts net to gross torque', () => {
    const e = mockEngine({ inertia: 0.31, friction: 20, dynamicFriction: 0.03 });
    const me = loadVehicle(buildVehicle(mockInput({ engines: [e] })).files, 'default.pc').sections.mainEngine;
    expect(me.inertia).toBe(0.31);
    expect(me.friction).toBe(20);
    expect(me.dynamicFriction).toBe(0.03);
    const row = (me.torque as number[][]).find((r) => r[0] === 3500)!;
    const net = e.torqueCurve.find((r) => r[0] === 3500)![1];
    expect(row[1]).toBeCloseTo(net + 20 + 0.03 * ((3500 * 2 * Math.PI) / 60), 0);
  });
});
