import { describe, expect, it } from 'vitest';
import { BLIND_ENGINES } from './engine-real-fixtures';
import { simulateCycle, cylinderVolume, camAt, cycleInputKey } from '../src/engine/cycle';
import { solvePoint } from '../src/engine/cycle/solver';
import { currentDyno, detailedExportSpec } from '../src/engine/cycle/stored';
import { Gas, Pipe, valveFlow, massFlow, transfer, R, CV } from '../src/engine/cycle/gas';
import { engineParamDefs } from '../src/engine/params';
import { engineDetails, simulateEngine } from '../src/engine/sim';
import { resolveCfg } from '../src/engine/config';
import { defaultsOf, resolveParams } from '../src/core/params';
import type { Values, EngineVariant } from '../src/core/design';
import { createDefaultDesign, normalizeDesign, buildCar } from '../src/core/pipeline';
import { loadVehicle } from '../src/beamng';
import { interp } from '../src/ui/components/charts';
import { BuildHost } from '../src/ui/build/host';

const values = (extra: Values = {}) => ({ ...defaultsOf(engineParamDefs), ...extra });

describe('detailed cycle dyno', () => {
  it.each(BLIND_ENGINES)('%s within ±15% of published peak output', (_name, kw, nm, hardware) => {
    const v = values({ 'bottom.sizing': 'boreStroke', ...hardware } as Values);
    const before = structuredClone(v), s = simulateCycle(v);
    expect(v).toEqual(before);
    expect(s.peakPower.kw / kw).toBeGreaterThanOrEqual(0.85);
    expect(s.peakPower.kw / kw).toBeLessThanOrEqual(1.15);
    expect(s.peakTorque.nm / nm).toBeGreaterThanOrEqual(0.85);
    expect(s.peakTorque.nm / nm).toBeLessThanOrEqual(1.15);
    expect(s.points.length).toBeGreaterThan(10);
    for (const p of s.points) {
      expect(p.converged, `${p.rpm} rpm: ${p.convergenceError}`).toBe(true);
      expect(p.cycles).toBeGreaterThanOrEqual(3);
      expect(p.convergenceError).toBeLessThan(0.01);
      expect(p.samples[0].angleDeg).toBe(0);
      expect(p.samples.at(-1)!.angleDeg).toBe(720);
      expect(p.samples.at(-1)!.volumeM3 / p.samples[0].volumeM3).toBeCloseTo(1, 10);
      expect([p.torque, p.powerKw, p.ve, p.indicatedWorkJ, p.frictionBar].every(Number.isFinite)).toBe(true);
      expect(p.powerKw).toBeCloseTo(p.torque * p.rpm / 9549, 8);
      for (const sample of p.samples) {
        expect(Object.values(sample).every(Number.isFinite)).toBe(true);
        expect(sample.massKg).toBeGreaterThan(0);
        expect(sample.temperatureK).toBeGreaterThan(0);
        expect(sample.pressurePa).toBeCloseTo(sample.massKg * R * sample.temperatureK / sample.volumeM3, 5);
      }
    }
  });

  it('longer runners move the torque peak down; header geometry changes the integrated pressure waves', () => {
    const short = simulateCycle(values({ 'intake.runner': 0.18 }));
    const long = simulateCycle(values({ 'intake.runner': 0.65 }));
    expect(long.peakTorque.rpm).toBeLessThan(short.peakTorque.rpm);
    const a = simulateCycle(values({ 'exh.manifold': 'equal', 'exh.primaryLength': 0.3 }));
    const b = simulateCycle(values({ 'exh.manifold': 'equal', 'exh.primaryLength': 0.9, 'exh.collector': 'tri_y' }));
    expect(a.torqueCurve).not.toEqual(b.torqueCurve);
    expect(a.points[8].samples.map(s => s.exhaustPressurePa)).not.toEqual(b.points[8].samples.map(s => s.exhaustPressurePa));
  });
  it('longer measured cams move peak power up and higher compression raises torque', () => {
    const mild = simulateCycle(values({ 'misc.redline': 9500, 'top.springs': 'race', 'top.customCam': true, 'top.intakeDuration': 190, 'top.exhaustDuration': 194 }));
    const wild = simulateCycle(values({ 'misc.redline': 9500, 'top.springs': 'race', 'top.customCam': true, 'top.intakeDuration': 260, 'top.exhaustDuration': 264 }));
    expect(wild.peakPower.rpm).toBeGreaterThan(mild.peakPower.rpm);
    expect(simulateCycle(values({ 'bottom.compression': 12 })).peakTorque.nm).toBeGreaterThan(simulateCycle(values({ 'bottom.compression': 8 })).peakTorque.nm);
  });
  it('uses measured lift/phasing, switches VVL, and retains exact slider-crank displacement/compression', () => {
    const c = resolveCfg(values());
    const v0 = cylinderVolume(c, 0), v180 = cylinderVolume(c, 180);
    expect(v180 / v0).toBeCloseTo(c.cr, 10);
    expect(v180 - v0).toBeCloseTo(c.dispL / 1000 / c.cyl, 10);
    const custom = resolveCfg(values({ 'top.customCam': true, 'top.lift': 0.014, 'top.vvt': 'both' }));
    expect(camAt(custom, 2000).lift).toBe(0.014);
    expect(camAt(custom, 2000).intakeCentre).toBeLessThan(camAt(custom, 7000).intakeCentre);
    const switched = resolveCfg(values({ 'top.vvl': true }));
    expect(camAt(switched, 7000).lift).toBeGreaterThan(camAt(switched, 3000).lift);
  });
  it('is stable under step refinement and integrates the work seen in the p-V trace', () => {
    const { cfg, points } = engineDetails(values());
    const boundary = points.find(p => p.rpm === 5000)!;
    const fine = solvePoint(cfg, boundary), coarse = solvePoint(cfg, boundary, 24, 1);
    expect(fine.torque / coarse.torque).toBeGreaterThan(0.97);
    expect(fine.torque / coarse.torque).toBeLessThan(1.03);
    let work = 0;
    for (let i = 1; i < fine.samples.length; i++) {
      const a = fine.samples[i - 1], b = fine.samples[i];
      work += (a.pressurePa + b.pressurePa) / 2 * (b.volumeM3 - a.volumeM3);
    }
    expect(work / fine.indicatedWorkJ).toBeGreaterThan(0.97);
    expect(work / fine.indicatedWorkJ).toBeLessThan(1.03);
  });
  it('respects diesel fuel limits, boost cut, and supercharger boundary/parasitic load', () => {
    const diesel = values({ 'fuel.type': 'diesel', 'bottom.compression': 16, 'ind.aspiration': 'turbo', 'ind.boost': 1.5 });
    expect(simulateCycle({ ...diesel, 'fuel.pump': 10 }).peakPower.kw).toBeLessThan(simulateCycle(diesel).peakPower.kw * 0.6);
    const boosted = values({ 'ind.aspiration': 'turbo', 'ind.boost': 1.8, 'ind.boostCut': 0.4 });
    const details = engineDetails(boosted), cut = simulateCycle(boosted);
    for (const p of cut.points) if (details.points.find(b => b.rpm === p.rpm)!.boost.fuelCut) expect(p.torque).toBe(0);
    const sc = values({ 'ind.aspiration': 'roots', 'ind.blowerSize': 2.5, 'ind.blowerPulley': 1.7 });
    const b = engineDetails(sc), p = b.points.find(p => p.boost.parasiticW > 0 && p.rpm === 4000)!;
    const loaded = solvePoint(b.cfg, p), unloaded = solvePoint(b.cfg, { ...p, boost: { ...p.boost, parasiticW: 0 } });
    expect(unloaded.torque - loaded.torque).toBeCloseTo(p.boost.parasiticW / (p.rpm * Math.PI / 30), 6);
  });
  it('falls back exactly for rotary and electric engines', () => {
    for (const v of [values({ 'layout.type': 'rotary' }), values({ type: 'electric' })]) {
      expect(simulateCycle(v).torqueCurve).toEqual(simulateEngine(v).torqueCurve);
      expect(simulateCycle(v).mode).not.toBe('cycle');
    }
  });
  it('sweeps a V8 inside the 3 second budget', () => {
    const t = performance.now();
    simulateCycle(values({ 'bottom.sizing': 'boreStroke', ...BLIND_ENGINES[3][3] } as Values));
    expect(performance.now() - t).toBeLessThan(3000);
  });
});

describe('gas-system conservation and inertia', () => {
  it('conserves mass, energy and fresh tracer in enthalpy transfers', () => {
    const a = new Gas(0.002, 200000, 500), b = new Gas(0.002, 100000, 300, 0);
    const totals = () => [a.mass + b.mass, a.energy + b.energy, a.fresh + b.fresh];
    const before = totals(); transfer(a, b, a.mass * 0.01);
    totals().forEach((n, i) => expect(n).toBeCloseTo(before[i], 10));
    expect(a.temperature).toBeLessThan(500);
    expect(b.temperature).toBeGreaterThan(300);
    expect(a.energy).toBeCloseTo(a.mass * CV * a.temperature, 10);
  });
  it('chokes below critical pressure and reverses with the upstream gas', () => {
    const a = new Gas(1, 300000, 300), b = new Gas(1, 100000, 300), c = new Gas(1, 20000, 300);
    expect(massFlow(a, b, 0.001)).toBeCloseTo(massFlow(a, c, 0.001), 12);
    expect(massFlow(b, a, 0.001)).toBeCloseTo(-massFlow(a, b, 0.001), 12);
    expect(massFlow(a, a, 0.001)).toBe(0);
    valveFlow(a, b, 0.01, 1);
    expect(a.mass).toBeGreaterThan(0); expect(a.energy).toBeGreaterThan(0);
  });
  it('retains pipe flow at equal static pressures (inertial ram)', () => {
    const a = new Gas(1, 101325, 300), b = new Gas(1, 101325, 300), p = new Pipe(0.001, 0.5, 0.6);
    p.flow = 0.01; p.step(a, b, 0.00001);
    expect(p.flow).toBeGreaterThan(0); expect(a.mass).toBeLessThan(b.mass);
  });
});

describe('worker, persistence and deterministic export', () => {
  it('dispatches a worker-host sweep without requiring a car build', () => {
    const v = values(), host = new BuildHost();
    const r = host.handle({ id: 1, type: 'detailed-dyno', values: v }, true);
    expect(r.result).toEqual(simulateCycle(v));
    expect(r.transfer).toEqual([]);
  });
  it('saves and reloads the opt-in curve, ignores stale or corrupt results, and exports the selected curve', () => {
    const design = createDefaultDesign();
    const v = design.engines[0];
    v.detailedDyno = simulateCycle(v.values); v.useDetailedCurve = true;
    const again = normalizeDesign(JSON.parse(JSON.stringify(design)));
    expect(again.engines[0].detailedDyno).toEqual(v.detailedDyno);
    const fast = simulateEngine(v.values);
    expect(detailedExportSpec(v, fast).torqueCurve).toEqual(v.detailedDyno.torqueCurve);
    expect(detailedExportSpec({ ...v, useDetailedCurve: false }, fast)).toBe(fast);
    const car = buildCar(again, { quality: 'preview' });
    expect(car.engine.torqueCurve).toEqual(v.detailedDyno.torqueCurve);
    const table = loadVehicle(car.vehicle.files, 'default.pc').sections.mainEngine.torque as number[][];
    const spec = car.engine, rpm = 4000;
    const boost = (spec.turbo ? interp(spec.turbo.boostCurve, rpm) : 0) + (spec.supercharger ? interp(spec.supercharger.boostCurve, rpm) : 0);
    const gross = (interp(v.detailedDyno.torqueCurve, rpm) + spec.friction + spec.dynamicFriction * rpm * Math.PI / 30) / (1 + boost);
    expect(table.find(row => row[0] === rpm)![1]).toBeCloseTo(gross, 0);
    expect(detailedExportSpec(again.engines[0], simulateEngine(again.engines[0].values)).torqueCurve).toEqual(v.detailedDyno.torqueCurve);
    const stale = { ...v, values: { ...v.values, 'bottom.compression': 8 } };
    expect(currentDyno(stale)).toBeUndefined();
    expect(detailedExportSpec(stale, fast)).toBe(fast);
    const corrupt = structuredClone(v); corrupt.detailedDyno!.torqueCurve[1][1] = NaN;
    expect(currentDyno(corrupt)).toBeUndefined();
    expect(cycleInputKey({ ...v.values })).toBe(cycleInputKey(v.values));
    expect(cycleInputKey(Object.fromEntries(Object.entries(v.values).reverse()))).toBe(cycleInputKey(v.values));
    expect(currentDyno({ ...v, detailedDyno: {} } as EngineVariant)).toBeUndefined();
    const legacy = structuredClone(v), params = resolveParams(engineParamDefs, v.values);
    legacy.detailedDyno!.inputKey = JSON.stringify(Object.keys(params).sort().map(k => [k, params[k]]));
    expect(currentDyno(legacy)).toBeUndefined(); // Pre-rework model keys must not reuse old combustion traces.
    const staleDesign = structuredClone(design); staleDesign.engines[0] = stale;
    expect(normalizeDesign(staleDesign).engines[0].detailedDyno).toBeUndefined();
    const corruptDesign = structuredClone(design); corruptDesign.engines[0] = corrupt;
    expect(normalizeDesign(JSON.parse(JSON.stringify(corruptDesign))).engines[0].detailedDyno).toBeUndefined();
  });
});
