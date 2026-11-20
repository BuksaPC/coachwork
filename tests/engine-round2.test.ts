import { describe, expect, it } from 'vitest';
import { resolveCfg } from '../src/engine/config';
import { statics } from '../src/engine/model/state';
import { valveProfile } from '../src/engine/model/breathing';
import { boostAt } from '../src/engine/model/induction';
import { dieselBurnCompletion } from '../src/engine/model/combustion';
import { evaluate } from '../src/engine/model/point';
import { P0, RGAS, CP } from '../src/engine/model/math';
import type { Values } from '../src/core/design';

describe('round 2 flow and loss regressions (generic hardware)', () => {
  it('large two-valve heads retain realistic valve diameter and supported sport duration', () => {
    const hw: Values = { 'top.valves': 2, 'top.valvetrain': 'ohv', 'top.cam': 'sport' };
    const stock = statics(resolveCfg(hw));
    const sport = statics(resolveCfg({ ...hw, 'top.springs': 'stiff' }));
    const p = valveProfile(sport, 6500);
    expect(p.diameter / sport.c.bore).toBeCloseTo(.52, 10);
    expect(p.duration).toBeGreaterThan(valveProfile(stock, 6500).duration);
    expect(p.ivc).toBeGreaterThan(valveProfile(stock, 6500).ivc);
    expect(valveProfile(sport, 5000)).toEqual(p); // No limiter/rpm-derived cam package.
  });

  it('flow, not an absolute rpm, determines compressor taper', () => {
    const s = statics(resolveCfg({
      'ind.aspiration': 'turbo', 'ind.turboSize': .042, 'ind.boost': 1.3,
      'bottom.compression': 9, 'fuel.type': 'gas98'
    }));
    const low = boostAt(s, 6500, .10), high = boostAt(s, 6500, .22);
    expect(high.turboPR).toBeLessThan(low.turboPR);
    expect(high.turbinePR).toBeGreaterThan(low.turbinePR);
    expect(high.turbineW).toBeCloseTo(high.compressorW, 0);
  });

  it('PD boost closes on actual engine demand while conserving inlet mass', () => {
    const s = statics(resolveCfg({
      'ind.aspiration': 'twin_screw', 'ind.blowerSize': 2.4, 'ind.blowerPulley': 2.4,
      'ind.boost': 2, 'ind.intercooler': 'water_air',
      'bottom.sizing': 'displacement', 'bottom.displacement': 6.2, 'layout.type': 'v', 'layout.cylinders': 8
    }));
    const ambient = 273 + s.c.x.temperature, rho = P0 / (RGAS * ambient), rpm = 6000;
    const base = rho * s.vdM3 * rpm / 120;
    const normal = boostAt(s, rpm, base), restricted = boostAt(s, rpm, base * .7);
    expect(restricted.scPR).toBeGreaterThan(normal.scPR);
    const supplied = rho * s.c.blowerL / 1000 * s.c.blowerRatio * rpm / 60;
    for (const [q, demand] of [[normal, base], [restricted, base * .7]] as const) {
      const delivered = demand * q.pr * ambient / q.t3;
      expect(delivered).toBeLessThan(supplied);
      expect(delivered).toBeGreaterThan(supplied * .8);
      expect(q.parasiticW).toBeCloseTo(delivered * CP * ambient * (q.scPR ** .286 - 1) / .78, 3);
    }
  });

  it('an efficient internal-compression blower rejects less heat and needs less drive work', () => {
    const hw: Values = { 'ind.boost': .6, 'ind.blowerSize': 2.4, 'ind.blowerPulley': 3 };
    const screw = statics(resolveCfg({ ...hw, 'ind.aspiration': 'twin_screw' }));
    const roots = statics(resolveCfg({ ...hw, 'ind.aspiration': 'roots' }));
    const a = boostAt(screw, 6000, .10), b = boostAt(roots, 6000, .10);
    expect(a.scPR).toBeCloseTo(b.scPR, 5);
    expect(a.t3).toBeLessThan(b.t3);
    expect(a.parasiticW).toBeLessThan(b.parasiticW);
  });

  it('low-compression VGT diesel fuelling accounts for bowl mixing length, not displacement alone', () => {
    const hw: Values = {
      'fuel.type': 'diesel', 'fuel.system': 'direct', 'bottom.compression': 16,
      'ind.aspiration': 'turbo', 'ind.vgt': true, 'ind.boost': 1.6, 'ind.turboSize': .045
    };
    const small = evaluate(statics(resolveCfg({ ...hw, 'bottom.bore': .085 })), 2500);
    const large = evaluate(statics(resolveCfg({ ...hw, 'bottom.bore': .099 })), 2500);
    expect(small.phi).toBeGreaterThan(large.phi);
    for (const p of [small, large]) {
      expect(p.phi).toBeLessThanOrEqual(.85);
      expect(p.pcpBar).toBeLessThanOrEqual(220.00001);
      expect(p.knockRetard).toBe(0);
    }
  });

  it('does not double-count bore and stroke as a severe truck diesel burn-time penalty', () => {
    const c = resolveCfg({ 'fuel.type': 'diesel', 'bottom.bore': .131, 'bottom.stroke': .158 });
    expect(dieselBurnCompletion(c, 1700)).toBeGreaterThan(.9);
    expect(dieselBurnCompletion(c, 2400)).toBeLessThan(dieselBurnCompletion(c, 1700));
  });
});
