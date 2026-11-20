import { describe, expect, it } from 'vitest';
import { engineDetails, engineParamDefs, simulateEngine } from '../src/engine';
import { defaultsOf } from '../src/core/params';
import type { Values } from '../src/core/design';

const defaults = defaultsOf(engineParamDefs);
const point = (v: Values, rpm: number) => engineDetails({ ...defaults, ...v }).points.find(p => p.rpm === rpm)!;
const diesel: Values = {
  'fuel.type': 'diesel', 'fuel.system': 'direct', 'bottom.compression': 16,
  'ind.aspiration': 'turbo', 'ind.turboSize': 0.042, 'ind.boost': 1.5, 'misc.redline': 4500
};
const turbo: Values = {
  'fuel.type': 'race110', 'fuel.system': 'direct', 'bottom.compression': 9,
  'top.vvt': 'both', 'ind.aspiration': 'turbo', 'ind.turboSize': 0.048, 'ind.boost': 1.4
};

describe('induction and switched-lobe hardware calibration', () => {
  it('exposes one VGT hardware control for every turbo layout, defaulting off', () => {
    const def = engineParamDefs.find(d => d.id === 'ind.vgt')!;
    expect(def.kind).toBe('boolean');
    expect(def.default).toBe(false);
    expect(def.label).toBe('Variable geometry turbine');
    for (const aspiration of ['turbo', 'twin_turbo', 'twin_scroll', 'sequential', 'compound', 'quad_turbo', 'twincharge']) {
      expect(def.visible!({ ...defaults, 'ind.aspiration': aspiration })).toBe(true);
    }
    for (const aspiration of ['na', 'roots', 'twin_screw', 'centrifugal']) {
      expect(def.visible!({ ...defaults, 'ind.aspiration': aspiration })).toBe(false);
    }
    expect(def.visible!({ ...defaults, type: 'electric', 'ind.aspiration': 'turbo' })).toBe(false);
  });

  it('VGT raises low-speed boost and torque without increasing high-speed compressor capacity', () => {
    for (const base of [diesel, turbo]) {
      const vgt = { ...base, 'ind.vgt': true };
      expect(point(vgt, 1750).pr).toBeGreaterThan(point(base, 1750).pr);
      expect(point(vgt, 1750).torque).toBeGreaterThan(point(base, 1750).torque);
      expect(point(vgt, 4500).pr).toBe(point(base, 4500).pr);
    }
  });

  it('preserves legacy diesel VGT designs and saved induction VGT values', () => {
    const current = { ...diesel, 'ind.vgt': true };
    expect(simulateEngine(current)).toEqual(simulateEngine(JSON.parse(JSON.stringify(current))));
    expect(point(current, 1750)).toEqual(point({ ...diesel, 'diesel.vgt': true }, 1750));
    expect(point({ ...turbo, 'diesel.vgt': true }, 1750)).toEqual(point(turbo, 1750));
    expect(point({ 'ind.vgt': true }, 1750)).toEqual(point({}, 1750));
  });

  it('large wheels and large A/R retain a low-speed energy penalty', () => {
    const small = point(turbo, 2500);
    expect(point({ ...turbo, 'ind.turboSize': 0.07 }, 2500).boost.spool).toBeLessThan(small.boost.spool);
    expect(point({ ...turbo, 'ind.turboAR': 1.2 }, 2500).boost.spool).toBeLessThan(small.boost.spool);
    expect(point({ ...turbo, 'fuel.system': 'port' }, 2500).boost.spool).toBeLessThan(small.boost.spool);
    expect(point({ ...turbo, 'top.vvtRange': 0 }, 2500).boost.spool).toBeLessThan(small.boost.spool);
  });

  it('early spool still respects the electronic target and mechanical wastegate spring', () => {
    const low = point({ ...turbo, 'ind.lowBoost': 0.5 }, 3000);
    const normal = point(turbo, 3000);
    const spring = point({ ...turbo, 'ind.controller': false }, 3000);
    expect(low.pr).toBeLessThan(normal.pr);
    expect(spring.pr).toBeLessThan(low.pr);
    expect(spring.boost.turboPR).toBeLessThanOrEqual(1 + 0.5e5 / 101325);
    expect(normal.boost.turboPR).toBeLessThanOrEqual(1 + 1.4e5 / 101325);
  });

  it('phased DI purges low-speed residual knock demand, but not compression octane demand', () => {
    const small: Values = { ...turbo, 'fuel.type': 'gas98', 'bottom.compression': 10, 'ind.turboSize': 0.032 };
    const phased = point(small, 2250), fixed = point({ ...small, 'top.vvtRange': 0 }, 2250);
    expect(phased.pr).toBe(fixed.pr); // Both already reach the same wastegate target.
    expect(phased.knockDeficit).toBeLessThan(fixed.knockDeficit);
    expect(point({ ...small, 'bottom.compression': 12 }, 2250).knockDeficit).toBeGreaterThan(phased.knockDeficit);
  });

  const vvl: Values = {
    'top.vvl': true, 'top.cam': 'sport', 'top.springs': 'stiff',
    'bottom.pistons': 'forged', 'fuel.type': 'race110', 'misc.redline': 9000
  };
  it('the sport high lobe needs spring reserve, and neither springs nor switch speed retune the low lobe', () => {
    expect(point(vvl, 8250).ve).toBeGreaterThan(point({ ...vvl, 'top.springs': 'stock' }, 8250).ve * 1.1);
    expect(point(vvl, 3500).ve).toBe(point({ ...vvl, 'top.springs': 'stock' }, 3500).ve);
    expect(point(vvl, 3500).ve).toBe(point({ ...vvl, 'top.vvlRpm': 6500 }, 3500).ve);
    expect(point({ ...vvl, 'top.vvlRpm': 9000 }, 8250).ve).toBeLessThan(point(vvl, 8250).ve);
  });

  it('high-lobe filling is independent of the limiter and does not override explicit lobes', () => {
    expect(point({ ...vvl, 'misc.redline': 7000 }, 7000).ve).toBe(point(vvl, 7000).ve);
    const measured = { ...vvl, 'top.customCam': true, 'top.intakeDuration': 250, 'top.exhaustDuration': 254, 'top.lift': 0.012 };
    expect(point(measured, 8250).ve).toBe(point({ ...measured, 'top.springs': 'stock' }, 8250).ve);
  });

  it('intake phasing recovers low-speed charge on sport cams only with real travel', () => {
    const sport: Values = { ...turbo, 'fuel.system': 'port', 'top.cam': 'sport', 'top.vvt': 'intake' };
    expect(point(sport, 3250).ve).toBeGreaterThan(point({ ...sport, 'top.vvtRange': 0 }, 3250).ve);
    expect(point({ ...sport, 'top.vvtRange': 0 }, 3250).ve).toBe(point({ ...sport, 'top.vvt': 'none' }, 3250).ve);
  });
});
