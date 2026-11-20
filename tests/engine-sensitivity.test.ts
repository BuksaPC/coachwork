import { describe, expect, it } from 'vitest';
import { simulateEngine, engineDetails } from '../src/engine/sim';
import { resolveCfg } from '../src/engine/config';
import { statics } from '../src/engine/model/state';
import type { Values } from '../src/core/design';

const na: Values = {
  'top.cam': 'sport', 'top.springs': 'stiff', 'top.vvt': 'none',
  'fuel.type': 'race110', 'bottom.pistons': 'forged', 'misc.redline': 9000
};
const turbo: Values = {
  ...na, 'ind.aspiration': 'turbo', 'ind.turboSize': .05,
  'ind.boost': 1.6, 'bottom.compression': 9, 'fuel.system': 'direct'
};
const at = (v: Values, rpm: number) => engineDetails(v).points.find(p => p.rpm === rpm)!;

describe('interacting physical engine sensitivities', () => {
  it('compression raises cycle efficiency away from knock', () => {
    expect(at({ ...na, 'bottom.compression': 12 }, 5000).torque)
      .toBeGreaterThan(at({ ...na, 'bottom.compression': 9 }, 5000).torque);
  });
  it('more valves retain high-speed filling with a lower Mach index', () => {
    const two = at({ ...na, 'top.valves': 2 }, 8000), four = at({ ...na, 'top.valves': 4 }, 8000);
    expect(four.machIndex).toBeLessThan(two.machIndex);
    expect(four.torque).toBeGreaterThan(two.torque);
  });
  it('a bigger cam trades low-speed trapped charge for top end', () => {
    const mild = { ...na, 'top.cam': 'road' }, wild = { ...na, 'top.cam': 'race' };
    expect(at(wild, 2000).torque).toBeLessThan(at(mild, 2000).torque);
    expect(at(wild, 8000).torque).toBeGreaterThan(at(mild, 8000).torque);
    expect(at(wild, 5000).intakeClosingDeg).toBeGreaterThan(at(mild, 5000).intakeClosingDeg);
  });
  it('a longer runner moves its acoustic resonance down, not the redline', () => {
    const long = { ...na, 'intake.runner': .46 }, short = { ...na, 'intake.runner': .18 };
    expect(statics(resolveCfg(long)).rpmRes).toBeLessThan(statics(resolveCfg(short)).rpmRes);
    expect(at(long, 4000).ve).toBeGreaterThan(at(short, 4000).ve);
    expect(at(short, 8000).ve).toBeGreaterThan(at(long, 8000).ve);
  });
  it('a bigger turbo sacrifices early boost but retains top end', () => {
    const small = { ...turbo, 'ind.turboSize': .038 }, big = { ...turbo, 'ind.turboSize': .065 };
    expect(at(big, 1750).pr).toBeLessThan(at(small, 1750).pr);
    expect(at(big, 7500).torque).toBeGreaterThan(at(small, 7500).torque);
  });
  it('the same turbo spools later on less displacement and chokes later', () => {
    const small = { ...turbo, 'ind.turboSize': .038, 'bottom.sizing': 'displacement', 'bottom.displacement': 1.4 },
      big = { ...small, 'bottom.displacement': 2.0 };
    expect(at(small, 1750).boost.spool).toBeLessThan(at(big, 1750).boost.spool);
    expect(at(small, 7500).pr).toBeGreaterThan(at(big, 7500).pr);
  });
  it('octane and intercooling enter knock and air density rather than an output multiplier', () => {
    const hot = { ...turbo, 'bottom.compression': 10.5, 'fuel.type': 'gas98' };
    expect(at({ ...hot, 'fuel.type': 'gas91' }, 4000).torque).toBeLessThan(at(hot, 4000).torque);
    expect(at({ ...hot, 'ind.intercooler': 'none' }, 4000).torque).toBeLessThan(at(hot, 4000).torque);
  });
  it('exhaust restriction costs high-speed brake power and increases pumping pressure', () => {
    const narrow = { ...turbo, 'exh.diameter': .035 }, open = { ...turbo, 'exh.diameter': .075 };
    expect(at(narrow, 6500).torque).toBeLessThan(at(open, 6500).torque);
    expect(at(narrow, 6500).backPressureBar).toBeGreaterThan(at(open, 6500).backPressureBar);
  });
  it('exposes finite physical state and balances shaft work at governed points', () => {
    const spec = simulateEngine(turbo);
    expect(spec.debug).toHaveLength(spec.torqueCurve.length);
    for (const p of spec.debug!) {
      expect(Object.values(p).every(Number.isFinite)).toBe(true);
      expect(p.fmepBar).toBeGreaterThan(0);
      expect(p.machIndex).toBeGreaterThan(0);
      if (p.rpm >= 2000) expect(p.turbinePowerW).toBeCloseTo(p.compressorPowerW, 0);
    }
  });
  it('caps diesel fuelling at smoke and combustion pressure limits with no spark retard', () => {
    const diesel: Values = {
      ...turbo, 'fuel.type': 'diesel', 'bottom.compression': 16,
      'fuel.mixture': 1.5, 'ind.turboSize': .07, 'ind.boost': 3, 'misc.redline': 4500
    };
    for (const p of engineDetails(diesel).points) {
      expect(p.phi).toBeLessThanOrEqual(.85);
      expect(p.pcpBar).toBeLessThanOrEqual(220.00001);
      expect(p.knockRetard).toBe(0);
    }
  });
  it('retains an interactive simulation budget', () => {
    for (let i = 0;i < 10;i++) simulateEngine(turbo);
    const start = performance.now();
    for (let i = 0;i < 100;i++) simulateEngine(turbo);
    expect((performance.now() - start) / 100).toBeLessThan(5);
  });
});
