import { describe, expect, it } from 'vitest';
import { ENGINE_PRESETS, engineDetails, engineParamDefs, resolveCfg, simulateEngine } from '../src/engine';
import { defaultsOf, resolveParams } from '../src/core/params';
import type { Values } from '../src/core/design';

const base: Values = {
  'ind.aspiration': 'turbo', 'ind.turboSize': 0.05, 'ind.boost': 1.6,
  'bottom.compression': 9, 'bottom.pistons': 'forged', 'fuel.type': 'race110',
  'fuel.system': 'direct', 'fuel.injectorSize': 1400, 'fuel.pump': 800
};
const sim = (v: Values = {}) => simulateEngine({ ...base, ...v });
const pt = (v: Values = {}, rpm = 2250) => engineDetails({ ...base, ...v }).points.find(p => p.rpm === rpm)!;
const ids = ['ind.trim', 'ind.billet', 'ind.turbineSize', 'ind.bearing', 'ind.placement', 'ind.wastegateSpring', 'ind.controller', 'ind.boostCut', 'ind.waterMeth', 'ind.eAssist', 'ind.bovType'];
const newDefaults: Values = {
  'ind.billet': false, 'ind.turbineSize': 0, 'ind.bearing': 'journal',
  'ind.placement': 'standard', 'ind.boostCut': 0, 'ind.waterMeth': false,
  'ind.eAssist': 0, 'ind.bovType': 'atmosphere'
};

describe('real turbo settings', () => {
  it('has unique controls, help, turbo-only visibility and save round trips', () => {
    expect(new Set(engineParamDefs.map(d => d.id)).size).toBe(engineParamDefs.length);
    const defaults = defaultsOf(engineParamDefs);
    for (const id of ids) {
      const d = engineParamDefs.find(d => d.id === id)!;
      expect(d.help, id).toBeTruthy();
      for (const asp of ['turbo', 'twin_turbo', 'twin_scroll', 'sequential', 'compound', 'quad_turbo', 'twincharge']) {
        expect(d.visible!({ ...defaults, 'ind.aspiration': asp }), id).toBe(true);
      }
      for (const asp of ['na', 'roots', 'twin_screw', 'centrifugal']) {
        expect(d.visible!({ ...defaults, 'ind.aspiration': asp }), id).toBe(false);
      }
      expect(d.visible!({ ...defaults, type: 'electric', 'ind.aspiration': 'turbo' }), id).toBe(false);
    }
    const saved = { ...base, 'ind.turbineSize': 0.065, 'ind.bearing': 'ball', 'ind.waterMeth': true };
    expect(resolveCfg(saved)).toEqual(resolveCfg(JSON.parse(JSON.stringify(saved))));
    expect(resolveParams(engineParamDefs, { 'ind.eAssist': Infinity })['ind.eAssist']).toBe(0);
  });

  it('keeps legacy presets on matched journal wheels and standard plumbing', () => {
    for (const preset of ENGINE_PRESETS) {
      const a = simulateEngine(preset.values), b = simulateEngine({ ...preset.values, ...newDefaults });
      expect(b, preset.id).toEqual(a);
    }
    expect(sim({ 'ind.turbineSize': 0.05 }).torqueCurve).toEqual(sim().torqueCurve);
    expect(sim({ 'ind.turboSize': 0.07, 'ind.turbineSize': 0.07 }).torqueCurve)
      .toEqual(sim({ 'ind.turboSize': 0.07 }).torqueCurve);
  });

  it('ball bearings spool earlier and reduce shaft friction/inertia', () => {
    const ball = { 'ind.bearing': 'ball' };
    expect(pt(ball).boost.spool).toBeGreaterThan(pt().boost.spool);
    expect(pt(ball).torque).toBeGreaterThan(pt().torque);
    expect(sim(ball).turbo!.frictionCoef).toBeLessThan(sim().turbo!.frictionCoef!);
    expect(sim(ball).turbo!.turboInertia).toBeLessThan(sim().turbo!.turboInertia!);
    expect(sim(ball).warnings.join(' ')).toMatch(/clean oil/);
  });

  it('a bigger turbine shifts the torque peak later, raises top end and lowers pumping loss', () => {
    const small = { 'ind.turbineSize': 0.038 }, big = { 'ind.turbineSize': 0.065 };
    expect(sim(big).peakTorque.rpm).toBeGreaterThan(sim(small).peakTorque.rpm);
    expect(pt(big).boost.spool).toBeLessThan(pt(small).boost.spool);
    expect(pt(big, 6500).torque).toBeGreaterThan(pt(small, 6500).torque);
    expect(sim(big).massKg).toBeGreaterThan(sim(small).massKg);
    // Compare losses at an identical modest regulated boost after both spool.
    const common = { 'ind.boost': 0.6, 'ind.extWastegate': true };
    expect(pt({ ...common, ...big }, 4500).backPressureBar).toBeLessThan(pt({ ...common, ...small }, 4500).backPressureBar);
  });

  it('trim trades response for flow; billet modestly improves flow and wheel mass', () => {
    expect(pt({ 'ind.trim': 62 }).boost.spool).toBeLessThan(pt({ 'ind.trim': 42 }).boost.spool);
    expect(pt({ 'ind.trim': 62 }, 6500).pr).toBeGreaterThan(pt({ 'ind.trim': 42 }, 6500).pr);
    expect(pt({ 'ind.billet': true }, 3000).boost.spool).toBeGreaterThan(pt({}, 3000).boost.spool);
    expect(sim({ 'ind.billet': true }).massKg).toBeLessThan(sim().massKg);
    expect(Math.max(...sim({ 'ind.billet': true }).turbo!.flowBoostCurve!.map(p => p[1])))
      .toBeGreaterThanOrEqual(Math.max(...sim().turbo!.flowBoostCurve!.map(p => p[1])));
  });

  it('spring-only boost ignores the electronic target and creeps only at high rpm with an internal gate', () => {
    const spring = { 'ind.controller': false, 'ind.wastegateSpring': 0.4 };
    expect(pt(spring, 4000).pr).toBeLessThan(pt({}, 4000).pr);
    expect(sim({ ...spring, 'ind.boost': 0.1 }).torqueCurve).toEqual(sim({ ...spring, 'ind.boost': 2.5 }).torqueCurve);
    expect(pt(spring, 6500).boost.turboPR).toBeGreaterThan(pt({ ...spring, 'ind.extWastegate': true }, 6500).boost.turboPR);
    expect(pt({ ...spring, 'ind.extWastegate': true }, 6500).boost.turboPR).toBeCloseTo(1 + 0.4e5 / 101325);
    expect(pt({ 'ind.boost': 0.2, 'ind.wastegateSpring': 0.7 }, 6000).boost.turboPR).toBeCloseTo(1 + 0.7e5 / 101325);
  });

  it('water-meth cools charge and permits extra timing/boost before knock', () => {
    const hot = { 'fuel.type': 'gas95', 'bottom.compression': 10, 'ind.boost': 1.2, 'fuel.timing': 0.5 };
    const wet = { ...hot, 'ind.waterMeth': true };
    expect(pt(wet, 4000).boost.t3).toBeLessThan(pt(hot, 4000).boost.t3);
    expect(pt(wet, 4000).knockRetard).toBeLessThan(pt(hot, 4000).knockRetard);
    const aggressive = { ...wet, 'ind.boost': 1.4, 'fuel.timing': 0.8 };
    expect(pt(aggressive, 4000).knockDeficit).toBeLessThan(pt(hot, 4000).knockDeficit);
    expect(sim(wet).massKg).toBeGreaterThan(sim(hot).massKg);
    expect(sim(wet).warnings.join(' ')).toMatch(/empty tank/);
  });

  it('e-assist raises torque below 2500 rpm without adding high-rpm crank power', () => {
    for (const rpm of [1250, 1750, 2250]) expect(pt({ 'ind.eAssist': 8 }, rpm).torque).toBeGreaterThan(pt({}, rpm).torque);
    expect(pt({ 'ind.eAssist': 8 }, 5000).torque).toBe(pt({}, 5000).torque);
    expect(sim({ 'ind.eAssist': 8 }).massKg).toBeGreaterThan(sim().massKg);
    expect(sim({ 'ind.eAssist': 8 }).warnings.join(' ')).toMatch(/48 V/);
  });

  it('remote mounting spools later and adds piping; close coupling retains heat', () => {
    expect(pt({ 'ind.placement': 'remote' }, 3000).boost.spool).toBeLessThan(pt({}, 3000).boost.spool);
    expect(pt({ 'ind.placement': 'close' }, 3000).boost.spool).toBeGreaterThan(pt({}, 3000).boost.spool);
    expect(sim({ 'ind.placement': 'remote' }).massKg).toBeGreaterThan(sim().massKg);
    expect(pt({ 'ind.placement': 'remote' }, 5000).boost.t3).toBeLessThan(pt({}, 5000).boost.t3);
    expect(pt({ 'ind.placement': 'close' }, 5000).boost.t3).toBeGreaterThan(pt({}, 5000).boost.t3);
  });

  it('boost cut protects by cutting fuel/torque, not by manufacturing a lower boost target', () => {
    const cut = { 'ind.boostCut': 0.8 };
    expect(pt(cut, 4000).boost.fuelCut).toBe(true);
    expect(pt(cut, 4000).torque).toBe(0);
    expect(pt(cut, 4000).fuelFlowKgS).toBe(0);
    expect(pt(cut, 4000).imepBar).toBe(0);
    expect(pt(cut, 4000).knockRetard).toBe(0);
    expect(pt(cut, 4000).pcpBar).toBeLessThan(pt({}, 4000).pcpBar);
    expect(pt(cut, 1250).boost.fuelCut).toBe(false);
    expect(sim(cut).warnings.join(' ')).toMatch(/Boost cut active/);
    expect(sim({ 'ind.boostCut': 3 }).torqueCurve).toEqual(sim().torqueCurve);
  });

  it('keeps every turbo topology finite with the new hardware fitted', () => {
    for (const aspiration of ['turbo', 'twin_turbo', 'twin_scroll', 'sequential', 'compound', 'quad_turbo', 'twincharge']) {
      const s = sim({ 'ind.aspiration': aspiration, 'ind.turbineSize': 0.065, 'ind.bearing': 'ball', 'ind.placement': 'remote', 'ind.billet': true, 'ind.waterMeth': true, 'ind.eAssist': 8 });
      expect(s.massKg, aspiration).toBeGreaterThan(0);
      for (const curve of [s.torqueCurve, s.turbo!.boostCurve, s.turbo!.flowBoostCurve!]) {
        expect(curve.every(row => row.every(Number.isFinite)), aspiration).toBe(true);
      }
    }
  });

  it('BOV routing affects sound, not steady dyno output; inactive turbo options have no effect', () => {
    expect(sim({ 'ind.bovType': 'recirculating' }).torqueCurve).toEqual(sim().torqueCurve);
    const retained = { 'ind.billet': true, 'ind.bearing': 'ball', 'ind.placement': 'remote', 'ind.turbineSize': 0.08, 'ind.eAssist': 12, 'ind.waterMeth': true, 'ind.boostCut': 0.1 };
    for (const asp of ['na', 'roots', 'twin_screw', 'centrifugal']) {
      expect(sim({ ...retained, 'ind.aspiration': asp })).toEqual(sim({ 'ind.aspiration': asp }));
    }
  });
});
