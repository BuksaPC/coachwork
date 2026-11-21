import { describe, expect, it } from 'vitest';
import { buildVehicle, lintVehicle, loadVehicle, settleTest } from '../src/beamng';
import type { BeamNGVehicle } from '../src/core/contracts';
import { mockInput } from './beamng-fixtures';

const errors = (v: BeamNGVehicle) => [...v.issues, ...lintVehicle(v)].filter((i) => i.level === 'error').map((i) => `${i.where}: ${i.message}`);
const build = (chassis: Record<string, unknown> = {}) => buildVehicle(mockInput({ chassis: chassis as never }));
const all = (v: BeamNGVehicle) => Object.entries(v.files).filter(([k]) => k.endsWith('.jbeam')).map(([, t]) => t).join('\n');
const count = (text: string, s: string) => text.split(s).length - 1;

describe('extra suspension settings', () => {
  const base = build();
  it('defaults add nothing to the generated jbeam', () => {
    expect(errors(base)).toEqual([]);
    const t = all(base);
    expect(t).not.toContain('"beamDampFast"');
    expect(t).not.toContain('beamDampVelocitySplit');
  });

  it('fast/slow damper split writes beamDampFast/beamDampReboundFast with a split speed', () => {
    const v = build({ 'front.damperFastBump': 0.5, 'front.damperFastRebound': 0.6, 'dampers.splitSpeed': 0.15 });
    expect(errors(v)).toEqual([]);
    const t = all(v);
    expect(count(t, '"beamDampFast"')).toBe(2); // two front corners
    expect(count(t, '"beamDampReboundFast"')).toBe(2);
    expect(t).toMatch(/"beamDampFast": "\$=\$damp_bump_F\*0\.5"/);
    expect(t).toMatch(/"beamDampVelocitySplit": 0\.15/);
    expect(settleTest(v, 2).stable).toBe(true);
  });

  it('fast damping composes with adaptive dampers', () => {
    const v = build({ 'rear.damperFastBump': 1.4, 'dampers.adaptive': true });
    expect(errors(v)).toEqual([]);
    expect(all(v)).toMatch(/beamDampFast": "\$=\$damp_bump_R\*1\.4\*\(1\+\$damp_mode_R/);
  });

  it('a rising rate adds one soft bound per corner and stays stable', () => {
    const plain = all(base);
    const v = build({ 'front.progressive': 1, 'rear.progressive': 0.5 });
    expect(errors(v)).toEqual([]);
    expect(count(all(v), '"beamLimitSpring"')).toBe(count(plain, '"beamLimitSpring"') + 4);
    expect(settleTest(v, 2).stable).toBe(true);
  });

  it('bump stop engagement shortens shortBoundRange', () => {
    const range = (v: BeamNGVehicle) => [...all(v).matchAll(/"shortBoundRange": ([0-9.e-]+)/g)].map((m) => +m[1]);
    const a = range(base);
    const b = range(build({ 'front.bumpStopStart': 0.5 }));
    expect(b.length).toBe(a.length);
    expect(b.filter((x, i) => x < a[i] - 1e-9).length).toBe(2);
  });

  it('anti-roll bar switch removes the bar and its variable but keeps the rate', () => {
    expect(Object.keys(loadVehicle(base.files, 'eng_1.pc').variables)).toContain('$arb_spring_R');
    const v = build({ 'rear.antiRollBarOn': false, 'rear.antiRollBar': 40 });
    expect(errors(v)).toEqual([]);
    expect(Object.keys(loadVehicle(v.files, 'eng_1.pc').variables)).not.toContain('$arb_spring_R');
    expect(Object.keys(loadVehicle(v.files, 'eng_1.pc').variables)).toContain('$arb_spring_F');
  });

  it('per-axle tyre pressure offset changes the pressure variable', () => {
    const a = loadVehicle(base.files, 'eng_1.pc').variables;
    const b = loadVehicle(build({ 'front.tirePressureDelta': 4, 'rear.tirePressureDelta': -3 }).files, 'eng_1.pc').variables;
    expect(b.$tirepressure_F).toBeCloseTo(a.$tirepressure_F + 4, 3);
    expect(b.$tirepressure_R).toBeCloseTo(a.$tirepressure_R - 3, 3);
  });
});
