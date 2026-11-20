/** Real-world trend tests: each option group is varied one parameter at a time on production-like presets. */
import { describe, expect, it } from 'vitest';
import { ENGINE_PRESETS, engineDetails, simulateEngine } from '../src/engine';
import type { Values } from '../src/core/design';

const preset = (id: string): Values => ENGINE_PRESETS.find((p) => p.id === id)!.values;
const NA = preset('i4_na_1_6');
const TURBO = preset('i4_turbo_2_0');
const V8 = preset('v8_cross_5_0');
const DIESEL = preset('i4_diesel_2_0');
const sim = (b: Values, o: Values = {}) => simulateEngine({ ...b, ...o });
const det = (b: Values, o: Values = {}) => engineDetails({ ...b, ...o });
const tq = (b: Values, o: Values, rpm: number) => {
  const c = sim(b, o).torqueCurve;
  return c.reduce((best, p) => (Math.abs(p[0] - rpm) < Math.abs(best[0] - rpm) ? p : best))[1];
};
const pt = (b: Values, o: Values, rpm: number) =>
  det(b, o).points.reduce((best, p) => (Math.abs(p.rpm - rpm) < Math.abs(best.rpm - rpm) ? p : best));
const warn = (b: Values, o: Values = {}) => sim(b, o).warnings.join(' | ');
const na = [['NA I4', NA], ['V8', V8]] as const;

describe('engine option trends match real-world direction', () => {
  it('intake runner length: long lowers the torque-peak rpm, short raises it', () => {
    for (const [n, b] of [...na, ['turbo I4', TURBO] as const]) {
      const long = sim(b, { 'intake.runner': 0.55 }).peakTorque.rpm, short = sim(b, { 'intake.runner': 0.15 }).peakTorque.rpm;
      expect(long, n).toBeLessThan(short);
    }
  });

  it('header primary diameter: bigger moves the tune up (peak power rpm up or low-rpm torque down)', () => {
    for (const [n, b] of na) {
      const h = { 'exh.manifold': 'long' };
      const small = { ...h, 'exh.primaryDiameter': 0.032 }, big = { ...h, 'exh.primaryDiameter': 0.055 };
      const shifted = sim(b, big).peakPower.rpm > sim(b, small).peakPower.rpm || tq(b, big, 2000) < tq(b, small, 2000);
      expect(shifted, n).toBe(true);
      expect(sim(b, big).peakTorque.rpm, n).toBeGreaterThanOrEqual(sim(b, small).peakTorque.rpm);
    }
  });

  it('cam duration and lobe separation', () => {
    for (const [n, b] of na) {
      const cam = { 'top.customCam': true, 'top.springs': 'race', 'misc.redline': 9500 };
      const mild = { ...cam, 'top.intakeDuration': 200, 'top.exhaustDuration': 204 };
      const wild = { ...cam, 'top.intakeDuration': 270, 'top.exhaustDuration': 274 };
      expect(sim(b, wild).peakPower.rpm, n).toBeGreaterThan(sim(b, mild).peakPower.rpm);
      expect(tq(b, wild, 2000), n).toBeLessThan(tq(b, mild, 2000));
      const narrow = { ...wild, 'top.lsa': 100 }, wide = { ...wild, 'top.lsa': 120 };
      expect(det(b, wide).idleVacuumKpa, n).toBeGreaterThan(det(b, narrow).idleVacuumKpa);
      expect(tq(b, wide, 2000), n).toBeGreaterThan(tq(b, narrow, 2000));
      expect(sim(b, wide).peakPower.kw, n).toBeLessThanOrEqual(sim(b, narrow).peakPower.kw * 1.02);
    }
  });

  it('undersized injectors or pump cap power with a lean warning; adequate ones do not', () => {
    for (const [n, b] of [['NA I4', NA], ['turbo I4', TURBO], ['V8', V8]] as const) {
      const p0 = sim(b).peakPower.kw;
      for (const o of [{ 'fuel.injectorSize': 60 }, { 'fuel.pump': 8 }] as Values[]) {
        const s = sim(b, o);
        expect(s.peakPower.kw, n).toBeLessThan(p0 * 0.7);
        expect(warn(b, o), n).toMatch(/lean/i);
      }
      const ok = { 'fuel.injectorSize': 1200, 'fuel.pump': 800 };
      expect(sim(b, ok).peakPower.kw, n).toBeGreaterThanOrEqual(p0 * 0.99);
      expect(warn(b, ok), n).not.toMatch(/lean|undersized/i);
    }
  });

  it('richer WOT lambda: less knock retard, more fuel; leaner: more knock', () => {
    const hot = { 'fuel.type': 'gas91', 'ind.boost': 1.4 };
    for (const [n, b] of [['turbo I4', TURBO]] as const) {
      const base = { ...b, ...hot };
      expect(pt(base, { 'fuel.lambda': 0.85 }, 5000).knockRetard, n).toBeLessThan(pt(base, { 'fuel.lambda': 1.05 }, 5000).knockRetard);
      expect(sim(base, { 'fuel.lambda': 0.85 }).fuelUse!.mixed, n).toBeGreaterThan(sim(base, { 'fuel.lambda': 1.05 }).fuelUse!.mixed);
    }
    const r = { 'fuel.lambda': 0.85 }, l = { 'fuel.lambda': 1.05 };
    expect(sim(NA, r).fuelUse!.mixed).toBeGreaterThan(sim(NA, l).fuelUse!.mixed);
    expect(sim(V8, r).fuelUse!.mixed).toBeGreaterThan(sim(V8, l).fuelUse!.mixed);
  });

  it('flywheel mass changes inertia but not peak power', () => {
    for (const [n, b] of [...na, ['turbo I4', TURBO] as const]) {
      const light = sim(b, { 'misc.flywheel': 3 }), heavy = sim(b, { 'misc.flywheel': 20 });
      expect(heavy.inertia, n).toBeGreaterThan(light.inertia);
      expect(Math.abs(heavy.peakPower.kw / light.peakPower.kw - 1), n).toBeLessThan(0.01);
    }
  });

  it('nitrous adds about the shot size to peak power and is reported', () => {
    for (const [n, b] of na) {
      for (const x of [40, 100]) {
        const s = sim(b, { 'nitrous.kind': 'wet', 'nitrous.shotKw': x, 'nitrous.minRpm': 3000 });
        const gain = s.peakPower.kw - sim(b).peakPower.kw;
        expect(gain, `${n} ${x}`).toBeGreaterThan(x * 0.75);
        expect(gain, `${n} ${x}`).toBeLessThan(x * 1.25);
        expect(s.nitrous, n).toMatchObject({ kind: 'wet', shotKw: x });
      }
      expect(sim(b).nitrous, n).toBeUndefined();
    }
  });

  it('thicker oil adds friction and costs power', () => {
    for (const [n, b] of [...na, ['turbo I4', TURBO] as const]) {
      const thin = sim(b, { 'misc.oilViscosity': 15 }), thick = sim(b, { 'misc.oilViscosity': 55 });
      expect(thick.friction, n).toBeGreaterThan(thin.friction);
      expect(thick.peakPower.kw, n).toBeLessThan(thin.peakPower.kw);
    }
  });

  it('bigger turbo inducer: more peak power, later spool', () => {
    const b = TURBO;
    const small = { 'ind.turboSize': 0.04 }, big = { 'ind.turboSize': 0.07 };
    expect(sim(b, big).peakPower.kw).toBeGreaterThan(sim(b, small).peakPower.kw);
    expect(pt(b, big, 2500).boost.pr).toBeLessThan(pt(b, small, 2500).boost.pr);
    expect(sim(b, big).turbo!.spoolFactor).toBeLessThan(sim(b, small).turbo!.spoolFactor);
  });

  it('bigger intercooler: more power and cooler charge, less knock', () => {
    const b = { ...TURBO, 'fuel.type': 'gas91', 'ind.boost': 1.5 };
    const small = { 'ind.intercoolerSize': 0.5 }, big = { 'ind.intercoolerSize': 1.8 };
    expect(sim(b, big).peakPower.kw).toBeGreaterThan(sim(b, small).peakPower.kw);
    expect(pt(b, big, 5000).boost.t3).toBeLessThan(pt(b, small, 5000).boost.t3);
    expect(pt(b, big, 5000).knockRetard).toBeLessThanOrEqual(pt(b, small, 5000).knockRetard);
    expect(sim(b, { 'ind.intercooler': 'none' }).peakPower.kw).toBeLessThan(sim(b, big).peakPower.kw);
  });

  it('ignition aggression adds power until knock; disabling the knock sensor hurts reliability', () => {
    const hot = { ...TURBO, 'fuel.type': 'gas91', 'ind.boost': 1.5, 'bottom.compression': 11 };
    expect(sim(NA, { 'fuel.timing': 0.25 }).peakPower.kw).toBeGreaterThan(sim(NA, { 'fuel.timing': -0.5 }).peakPower.kw);
    expect(sim(V8, { 'fuel.timing': 0.25 }).peakPower.kw).toBeGreaterThan(sim(V8, { 'fuel.timing': -0.5 }).peakPower.kw);
    const gain = sim(hot, { 'fuel.timing': 0.8 }).peakPower.kw / sim(hot, { 'fuel.timing': 0.25 }).peakPower.kw;
    expect(gain).toBeLessThan(1.03); // knock-limited: little to gain
    const off = { 'ignition.knockSensor': false, 'fuel.timing': 0.8 };
    expect(sim(hot, off).reliability).toBeLessThan(sim(hot, { 'fuel.timing': 0.8 }).reliability);
    expect(warn(hot, off)).toMatch(/knock/i);
  });

  it('rev limiter, limiter type and launch control are reflected in spec.ecu', () => {
    for (const [n, b] of [['NA I4', NA], ['turbo I4', TURBO]] as const) {
      const s = sim(b, { 'misc.redline': 6200, 'ecu.limiter': 'soft', 'ecu.launchRpm': 4200 });
      expect(s.ecu, n).toMatchObject({ revLimiter: 'soft', launchControlRpm: 4200 });
      expect(s.redlineRPM, n).toBe(6200);
      expect(s.maxRPM, n).toBeGreaterThanOrEqual(6200);
      expect(sim(b, { 'misc.redline': 6200, 'ecu.limiter': 'hard' }).ecu!.revLimiter, n).toBe('hard');
      expect(sim(b, { 'ecu.launchRpm': 0 }).ecu!.launchControlRpm, n).toBeFalsy();
    }
  });

  it('diesel: rail pressure raises output, DPF/EGR cost a little, VGT lifts low-rpm boost', () => {
    const d = DIESEL, p0 = sim(d).peakPower.kw;
    expect(sim(d, { 'diesel.railPressure': 2400 }).peakPower.kw).toBeGreaterThan(sim(d, { 'diesel.railPressure': 800 }).peakPower.kw);
    expect(tq(d, { 'diesel.railPressure': 2400 }, 3000)).toBeGreaterThan(tq(d, { 'diesel.railPressure': 800 }, 3000));
    expect(sim(d, { 'diesel.railPressure': 2400 }).fuelUse!.mixed).toBeLessThan(sim(d, { 'diesel.railPressure': 800 }).fuelUse!.mixed);
    for (const o of [{ 'diesel.dpf': true }, { 'diesel.egr': 0.3 }] as Values[]) {
      const p = sim(d, o).peakPower.kw;
      expect(p).toBeLessThanOrEqual(p0);
      expect(p).toBeGreaterThan(p0 * 0.9);
    }
    expect(pt(d, { 'diesel.vgt': true }, 1800).boost.pr).toBeGreaterThan(pt(d, {}, 1800).boost.pr);
    expect(tq(d, { 'diesel.vgt': true }, 1800)).toBeGreaterThan(tq(d, {}, 1800));
  });

  it('smaller radiator or no oil cooling raises overheating warnings; bigger does not', () => {
    for (const [n, b] of [['turbo I4', TURBO], ['V8', V8], ['diesel', DIESEL]] as const) {
      expect(warn(b, { 'misc.radiator': 0.3, 'misc.cooling': 0.5 }), n).toMatch(/overheat/i);
      expect(warn(b, { 'misc.radiator': 2 }), n).not.toMatch(/overheat/i);
      expect(sim(b, { 'misc.radiator': 2 }).thermal.radiatorArea, n).toBeGreaterThan(sim(b, { 'misc.radiator': 0.5 }).thermal.radiatorArea);
    }
  });
});
