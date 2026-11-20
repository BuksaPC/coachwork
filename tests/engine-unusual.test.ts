import { describe, expect, it } from 'vitest';
import type { Values } from '../src/core/design';
import { buildCar, createDefaultDesign } from '../src/core/pipeline';
import { engineParamDefs } from '../src/engine/params';
import { resolveCfg, snapCylinders, type LayoutType } from '../src/engine/config';
import { simulateEngine, engineDetails, engineMass } from '../src/engine/sim';
import { buildEngineMeshes } from '../src/engine/build';
import { createSoundModel } from '../src/engine/sound-model';
import { buildVehicle, lintVehicle } from '../src/beamng';
import { mockInput } from './beamng-fixtures';
import { cycleInputKey } from '../src/engine/cycle';

const values = (layout: LayoutType, n: number, extra: Values = {}): Values => ({
  'layout.type': layout, 'layout.cylinders': n, 'rotary.rotors': Math.min(4, n), ...extra
});
const layouts: LayoutType[] = ['inline', 'v', 'flat', 'w', 'vr', 'single', 'rotary'];
const finite = (v: unknown): boolean => typeof v === 'number' ? Number.isFinite(v)
  : Array.isArray(v) ? v.every(finite) : v && typeof v === 'object' ? Object.values(v).every(finite) : true;

describe('unrestricted engine counts', () => {
  it.each(layouts)('%s: every count 1..24 simulates, draws and compiles sound', layout => {
    for (let n = 1; n <= 24; n++) {
      const v = values(layout, n), c = resolveCfg(v), spec = simulateEngine(v);
      const expected = layout === 'rotary' ? Math.min(4, n) : snapCylinders(layout, n);
      expect(spec.cylinders, `${layout}${n}`).toBe(expected);
      expect(c.rows.flatMap(r => r.cyls).map(q => q.n).sort((a,b) => a-b)).toEqual(Array.from({ length: expected }, (_, i) => i + 1));
      expect(finite(spec), `${layout}${n}: finite spec`).toBe(true);
      expect(spec.firingOrder.length).toBe(expected * (layout === 'rotary' ? 2 : 1));
      expect(new Set(spec.firingOrder).size).toBe(expected);
      expect(spec.firingIntervalsDeg.reduce((a,b) => a+b, 0)).toBeCloseTo(720, 9);
      expect(spec.firingIntervalsDeg.every(d => d >= 0)).toBe(true);
      const meshes = buildEngineMeshes(v, spec);
      expect(meshes.length).toBeGreaterThan(0);
      for (const mesh of meshes) {
        expect(mesh.positions.every(Number.isFinite)).toBe(true);
        expect(mesh.normals!.every(Number.isFinite)).toBe(true);
        expect(mesh.indices.every(i => i < mesh.positions.length / 3)).toBe(true);
      }
      expect(spec.size.every(d => d > 0 && Number.isFinite(d))).toBe(true);
      const sound = createSoundModel(spec, v);
      expect(sound.voices.map(q => q.cylinder)).toEqual(spec.firingOrder);
      expect(sound.voices.every(q => Number.isFinite(q.phase + q.length) && q.bank < c.rows.length)).toBe(true);
      expect(sound.voices.map(q => q.phase)).toEqual(spec.firingIntervalsDeg.map((_, i, a) => a.slice(0, i).reduce((s,d) => s+d, 0)));
    }
  });
  it('odd-bank tubular collectors and boosted manifolds draw every cylinder without invalid geometry', () => {
    for (const layout of ['v', 'flat', 'w', 'vr'] as const) for (const n of [3, 7, 23]) {
      for (const collector of ['tri_y', '4_2_1']) {
        const v = values(layout, n, { 'exh.manifold': 'long', 'exh.collector': collector, 'ind.aspiration': 'quad_turbo' });
        const meshes = buildEngineMeshes(v);
        expect(meshes.every(m => m.positions.every(Number.isFinite))).toBe(true);
      }
    }
  });
  it('raises the hard slider maximum and only clamps degenerate multi-bank singletons', () => {
    expect(engineParamDefs.find(d => d.id === 'layout.cylinders')).toMatchObject({ max: 24, step: 1 });
    const crank = engineParamDefs.find(d => d.id === 'layout.crank')!;
    expect(crank.visible!(values('v', 8))).toBe(true);
    expect(crank.visible!(values('v', 7))).toBe(false);
    expect(crank.visible!(values('flat', 9))).toBe(false);
    expect(simulateEngine(values('flat', 1)).warnings.join(' ')).toMatch(/built 2.*requested 1.*two banks/);
    expect(simulateEngine(values('inline', 1)).cylinders).toBe(1);
  });
  it('V7 means 4+3 cylinders, shared journals, seven uneven events and seven audio voices', () => {
    const v = values('v', 7), c = resolveCfg(v), spec = simulateEngine(v);
    expect(c.rows.map(r => r.cyls.length)).toEqual([4, 3]);
    c.rows[1].cyls.forEach((q, i) => expect(q.y - c.rows[0].cyls[i].y).toBeCloseTo(.034, 12));
    expect(spec.firingOrder).toHaveLength(7);
    expect(new Set(spec.firingIntervalsDeg).size).toBeGreaterThan(1);
    expect(spec.firingIntervalsDeg.reduce((a,b) => a+b, 0)).toBe(720);
    expect(spec.nvh!.firingUnevenness).toBeGreaterThan(.1);
    expect(spec.warnings.join(' ')).toMatch(/Uneven firing/);
    const changed = simulateEngine(values('v', 7, { 'layout.bankAngle': 65 }));
    expect(changed.firingIntervalsDeg).not.toEqual(spec.firingIntervalsDeg);
    expect(changed.nvh!.primaryForceN).not.toBe(spec.nvh!.primaryForceN);
  });
  it('non-90-degree V8 and odd-fire V6/V10 timing follow bank geometry, including coincident events', () => {
    expect(new Set(simulateEngine(values('v', 8, { 'layout.bankAngle': 73 })).firingIntervalsDeg).size).toBeGreaterThan(1);
    for (const n of [6, 10]) for (const angle of [15, 60, 90, 120, 144, 180]) {
      const s = simulateEngine(values('v', n, { 'layout.bankAngle': angle, 'layout.fire': 'odd' }));
      expect(s.firingIntervalsDeg.reduce((a,b) => a+b, 0)).toBeCloseTo(720);
      expect(s.firingIntervalsDeg.every(d => d >= 0)).toBe(true);
      expect(finite(s)).toBe(true);
    }
  });
});

describe('layout-derived mechanical costs', () => {
  const nvh = (l: LayoutType, n: number) => simulateEngine(values(l, n, { 'bottom.balance': false })).nvh!;
  it('resolves free forces and rocking couples with plausible NVH ordering', () => {
    const smooth = [nvh('inline', 6), nvh('v', 12), nvh('flat', 6)];
    const rough = [nvh('inline', 3), nvh('inline', 5), nvh('v', 5), nvh('v', 7)];
    for (const s of smooth) expect(s.score).toBeLessThan(1);
    for (const r of rough) expect(r.score).toBeGreaterThan(Math.max(...smooth.map(s => s.score)) + 10);
    for (const r of rough) expect(nvh('inline', 1).score).toBeGreaterThan(r.score);
    expect(nvh('inline', 4).secondaryForceN).toBeGreaterThan(1000);
    expect(nvh('inline', 4).primaryForceN).toBeLessThan(1e-8);
    expect(nvh('flat', 4).primaryForceN).toBeLessThan(1e-8);
    expect(nvh('flat', 4).secondaryForceN).toBeLessThan(1e-8);
    expect(nvh('flat', 4).secondaryCoupleNm).toBeGreaterThan(1);
    expect(nvh('inline', 3).primaryCoupleNm).toBeGreaterThan(10);
    expect(nvh('inline', 5).primaryCoupleNm).toBeGreaterThan(10);
    const one = resolveCfg(values('inline', 1));
    const recip = .43 * (one.bore / .086) ** 3 * .97
      + .58 * one.rodLength / .15 * (one.bore / .086) ** 2.5 / 3;
    const expectedPrimary = recip * one.stroke / 2 * (3000 * Math.PI / 30) ** 2 / Math.sqrt(2);
    expect(nvh('inline', 1).primaryForceN).toBeCloseTo(expectedPrimary, 8);
    expect(nvh('inline', 1).secondaryForceN / expectedPrimary).toBeCloseTo(one.stroke / 2 / one.rodLength, 10);
  });
  it('balance shafts trade lower vibration/reliability penalty for friction and mass', () => {
    const v = values('v', 5, { 'misc.redline': 3500 });
    const off = simulateEngine({ ...v, 'bottom.balance': false }), on = simulateEngine({ ...v, 'bottom.balance': true });
    expect(on.nvh!.score).toBeLessThan(off.nvh!.score);
    expect(on.reliability).toBeGreaterThan(off.reliability);
    expect(on.massKg).toBeGreaterThan(off.massKg);
    expect(on.friction).toBeGreaterThan(off.friction);
    expect(off.warnings.join(' ')).toMatch(/No balance shafts/);
  });
  it('a lighter flywheel increases uneven-pulse reliability costs without changing the firing pattern', () => {
    const v = values('v', 7, { 'misc.redline': 3000 });
    const light = simulateEngine({ ...v, 'misc.flywheel': 2 }), heavy = simulateEngine({ ...v, 'misc.flywheel': 20 });
    expect(light.reliability).toBeLessThan(heavy.reliability);
    expect(light.firingIntervalsDeg).toEqual(heavy.firingIntervalsDeg);
  });
  it('I12 has a longer, less stiff crank, a damper and torsional rpm advice', () => {
    const i6 = values('inline', 6), i12 = values('inline', 12);
    const short = simulateEngine(i6), long = simulateEngine(i12);
    expect(long.size[1]).toBeGreaterThan(short.size[1] * 1.4);
    expect(long.nvh!.torsionalCriticalRPM).toBeLessThan(short.nvh!.torsionalCriticalRPM);
    expect(long.warnings.join(' ')).toMatch(/torsional critical speed.*keep sustained revs below/);
    expect(engineDetails(i12).mechLimit).toBeLessThan(engineDetails(i6).mechLimit);
    expect(engineMass(resolveCfg(i12)).parts.torsionalDamper).toBeGreaterThan(0);
    expect(buildEngineMeshes(i12).some(m => m.name.startsWith('engine_torsional_damper'))).toBe(true);
    expect(simulateEngine({ ...i12, 'bottom.crank': 'cast' }).nvh!.torsionalCriticalRPM).toBeLessThan(long.nvh!.torsionalCriticalRPM);
  });
  it('V24 1 L has more friction share, wall heat loss and parts than V6 1 L; I1 2 L is knock/burn limited', () => {
    const size: Values = { 'bottom.sizing': 'displacement', 'bottom.displacement': 1, 'bottom.ratio': 1, 'misc.redline': 6000 };
    const six = simulateEngine(values('v', 6, size)), many = simulateEngine(values('v', 24, size));
    expect(six.displacementL).toBe(1);
    expect(many.displacementL).toBe(1);
    const fmepShare = (s: typeof six) => s.debug!.find(p => p.rpm === 4000)!.fmepBar / Math.max(1, s.torqueCurve.find(p => p[0] === 4000)![1]);
    expect(fmepShare(many)).toBeGreaterThan(fmepShare(six));
    expect(many.bsfcMin).toBeGreaterThan(six.bsfcMin);
    expect(many.massKg).toBeGreaterThan(six.massKg);
    expect(many.nvh!.hardwareCostIndex).toBeGreaterThan(six.nvh!.hardwareCostIndex);
    const one = simulateEngine(values('inline', 1, { ...size, 'bottom.displacement': 2 }));
    expect(one.warnings.join(' ')).toMatch(/Large individual cylinders/);
    expect(one.nvh!.score).toBeGreaterThan(50);
    expect(engineDetails(values('inline', 1, { ...size, 'bottom.displacement': 2 })).mechLimit).toBeLessThan(6000);
  });
  it('exotic detailed dyno keys invalidate pre-change snapped sweeps', () => {
    expect(cycleInputKey(values('v', 7))).toContain('physical-model-3-layout');
    expect(cycleInputKey(values('v', 8))).toContain('physical-model-2');
  });
});

describe('BeamNG unusual engine export', () => {
  it('full car pipeline places real V7 meshes and attaches every mesh to an exported flexbody', () => {
    const design = createDefaultDesign();
    design.engines = [{ ...design.engines[0], values: values('v', 7) }];
    design.activeEngine = design.engines[0].id;
    const car = buildCar(design, { quality: 'preview' });
    expect(car.engine.cylinders).toBe(7);
    expect(car.vehicle.issues.filter(i => i.level === 'error')).toEqual([]);
    expect(lintVehicle(car.vehicle).filter(i => i.level === 'error')).toEqual([]);
    for (const mesh of car.engineVariants[0].meshes) expect(car.vehicle.flexbodies[mesh.name]).toBeTruthy();
  });
  it.each([['inline', 1], ['inline', 12], ['inline', 24], ['v', 7], ['v', 24], ['flat', 7], ['w', 3], ['w', 23], ['vr', 10]] as const)('%s%s exports lint-clean', (layout, n) => {
    const spec = simulateEngine(values(layout, n));
    const vehicle = buildVehicle({ ...mockInput({ engines: [spec] }), trimRideHeight: false });
    expect(Object.keys(vehicle.files).length).toBeGreaterThan(0);
    expect(vehicle.issues.filter(i => i.level === 'error')).toEqual([]);
    expect(lintVehicle(vehicle).filter(i => i.level === 'error')).toEqual([]);
    const json = Object.values(vehicle.files).map(s => JSON.parse(s));
    const sound = json.flatMap(file => Object.values(file)).find((p: any) => p?.soundConfig) as any;
    expect(sound.soundConfig.fundamentalFrequencyCylinderCount).toBe(n);
  });
});
