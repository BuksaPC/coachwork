import { describe, expect, it } from 'vitest';
import { ENGINE_PRESETS, buildEngineMeshes, convertFuel, engineParamDefs, simulateEngine, syncBoreStroke } from '../src/engine';
import { defaultsOf, resolveParams, type ParamValue } from '../src/core/params';
import { assertValidMesh, meshBounds, type MaterialId } from '../src/core/mesh';
import type { Values } from '../src/core/design';

// Combustion-cycle invariants (idle, firing order and BSFC) do not apply to EVs; electric.test.ts covers those.
const combustionPresets = ENGINE_PRESETS.filter(p => p.values.type !== 'electric');
const defaults = defaultsOf(engineParamDefs);
const sim = (over: Values = {}) => simulateEngine({ ...defaults, ...over });
const preset = (id: string) => ENGINE_PRESETS.find((p) => p.id === id)!.values;

const ALLOWED: MaterialId[] = ['engine_block', 'engine_head', 'engine_cover', 'metal_bare', 'exhaust', 'trim_black', 'rubber', 'carbon', 'trim_chrome', 'light_indicator'];

describe('engine params', () => {
  it('has unique ids, valid defaults and sensible metadata', () => {
    const ids = engineParamDefs.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThan(50);
    for (const d of engineParamDefs) {
      if (d.kind === 'number') {
        expect(d.default).toBeGreaterThanOrEqual(d.min);
        expect(d.default).toBeLessThanOrEqual(d.max);
        if (d.softMin !== undefined) expect(d.softMin).toBeGreaterThanOrEqual(d.min);
        if (d.softMax !== undefined) expect(d.softMax).toBeLessThanOrEqual(d.max);
      }
      if (d.kind === 'choice') expect(d.options.some((o) => o.value === d.default)).toBe(true);
    }
  });

  it('shows only relevant options', () => {
    const vis = (v: Values) => engineParamDefs.filter((d) => !d.visible || d.visible({ ...defaults, ...v })).map((d) => d.id);
    expect(vis({})).not.toContain('ind.turboSize');
    expect(vis({ 'ind.aspiration': 'turbo' })).toContain('ind.turboSize');
    expect(vis({ 'ind.aspiration': 'roots' })).toContain('ind.blowerSize');
    expect(vis({ 'ind.aspiration': 'roots' })).not.toContain('ind.turboAR');
    expect(vis({ 'layout.type': 'rotary' })).toContain('rotary.rotors');
    expect(vis({ 'layout.type': 'rotary' })).not.toContain('bottom.bore');
    expect(vis({ 'layout.type': 'v' })).toContain('layout.bankAngle');
    expect(vis({})).not.toContain('layout.bankAngle');
    expect(vis({ 'layout.type': 'v', 'layout.cylinders': 8 })).toContain('layout.crank');
    expect(vis({ 'layout.type': 'v', 'layout.cylinders': 6 })).toContain('layout.fire');
    expect(vis({ 'intake.type': 'carbs' })).toContain('intake.carbCount');
  });
});

describe('presets', () => {
  it('has at least 12 generic presets with unique ids', () => {
    expect(ENGINE_PRESETS.length).toBeGreaterThanOrEqual(23);
    expect(new Set(ENGINE_PRESETS.map((p) => p.id)).size).toBe(ENGINE_PRESETS.length);
  });

  for (const p of combustionPresets) {
    it(`${p.id} matches its production reference`, () => {
      const s = simulateEngine(p.values);
      expect(s.reference).toEqual(p.reference);
      expect(Math.abs(s.peakPower.kw - p.reference.kw) / p.reference.kw).toBeLessThanOrEqual(0.1);
      expect(Math.abs(s.peakTorque.nm - p.reference.nm) / p.reference.nm).toBeLessThanOrEqual(0.1);
      expect(s.massKg).toBeGreaterThan(70);
      expect(s.massKg).toBeLessThan(450);
      expect(s.reliability).toBeGreaterThan(55);
      expect(s.bsfcMin).toBeGreaterThan(170);
      expect(s.bsfcMin).toBeLessThan(340);
    });
  }

  it('produces well-formed specs', () => {
    for (const p of combustionPresets) {
      const s = simulateEngine(p.values);
      expect(s.torqueCurve[0]).toEqual([0, 0]);
      for (let i = 1; i < s.torqueCurve.length; i++) {
        expect(s.torqueCurve[i][0] - s.torqueCurve[i - 1][0]).toBeLessThanOrEqual(250);
        expect(Number.isFinite(s.torqueCurve[i][1])).toBe(true);
      }
      expect(s.torqueCurve[s.torqueCurve.length - 1][0]).toBeGreaterThanOrEqual(s.maxRPM);
      expect(s.maxRPM).toBeGreaterThan(s.redlineRPM);
      expect(s.powerCurve).toHaveLength(s.torqueCurve.length);
      expect(s.idleRPM).toBeLessThan(s.redlineRPM / 3);
      expect(s.inertia).toBeGreaterThan(0.02);
      expect(s.friction).toBeGreaterThan(2);
      expect(s.engineBrakeTorque).toBeGreaterThan(5);
      expect(s.firingOrder).toHaveLength(s.firingIntervalsDeg.length);
      expect(s.firingIntervalsDeg.reduce((a, b) => a + b, 0)).toBeCloseTo(720, 6);
      expect([...s.firingOrder].sort((a, b) => a - b).filter((x, i, a) => a.indexOf(x) === i)).toEqual(Array.from({ length: s.cylinders }, (_, i) => i + 1));
      if (p.values['ind.aspiration'] !== 'na') expect(s.turbo || s.supercharger).toBeTruthy();
    }
  });

  it('matches real-world expectations for plain naturally aspirated engines', () => {
    const i4 = sim();
    expect(i4.peakPower.kw).toBeGreaterThan(100);
    expect(i4.peakPower.kw).toBeLessThan(130);
    expect(i4.displacementL).toBeCloseTo(2.0, 1);
    const v8 = simulateEngine(preset('v8_cross_5_0'));
    expect(v8.peakPower.kw).toBeGreaterThan(280);
    expect(v8.peakPower.kw).toBeLessThan(340);
  });

  it('diesel: high torque at low rpm, low rev ceiling', () => {
    const d = simulateEngine(preset('i6_diesel_3_0'));
    const g = simulateEngine(preset('i6_twinturbo_3_0'));
    expect(d.peakTorque.rpm).toBeLessThanOrEqual(3500);
    expect(d.peakPower.rpm).toBeLessThanOrEqual(5000);
    expect(d.redlineRPM).toBeLessThanOrEqual(5500);
    expect(d.bsfcMin).toBeLessThan(g.bsfcMin);
    expect(d.fuel).toBe('diesel');
    expect(d.peakTorque.nm / d.peakPower.kw).toBeGreaterThan(g.peakTorque.nm / g.peakPower.kw);
  });

  it('firing orders are right for common engines', () => {
    expect(sim().firingOrder).toEqual([1, 3, 4, 2]);
    expect(sim({ 'layout.cylinders': 6 }).firingOrder).toEqual([1, 5, 3, 6, 2, 4]);
    expect(sim({ 'layout.type': 'flat', 'layout.cylinders': 4 }).firingOrder).toEqual([1, 3, 2, 4]);
    const odd = sim({ 'layout.type': 'v', 'layout.cylinders': 6, 'layout.fire': 'odd', 'layout.bankAngle': 90 });
    expect(odd.firingIntervalsDeg).toEqual([150, 90, 150, 90, 150, 90]);
    const evn = sim({ 'layout.type': 'v', 'layout.cylinders': 6, 'layout.fire': 'even' });
    expect(new Set(evn.firingIntervalsDeg)).toEqual(new Set([120]));
    const v2 = sim({ 'layout.type': 'v', 'layout.cylinders': 2, 'layout.bankAngle': 90 });
    expect(v2.firingIntervalsDeg).toEqual([270, 450]);
    const rot = sim({ 'layout.type': 'rotary', 'rotary.rotors': 3 });
    expect(rot.firingOrder).toHaveLength(6);
    expect(sim({ 'layout.type': 'single' }).cylinders).toBe(1);
  });

  it('retains unusual cylinder counts without snapping', () => {
    expect(sim({ 'layout.type': 'v', 'layout.cylinders': 7 }).cylinders).toBe(7);
    expect(sim({ 'layout.type': 'w', 'layout.cylinders': 10 }).cylinders).toBe(10);
    expect(sim({ 'layout.type': 'w', 'layout.cylinders': 15 }).cylinders).toBe(15);
    expect(sim({ 'layout.type': 'flat', 'layout.cylinders': 16 }).cylinders).toBe(16);
    expect(sim({ 'layout.type': 'vr', 'layout.cylinders': 3 }).cylinders).toBe(3);
    expect(sim({ 'layout.type': 'v', 'layout.cylinders': 16 }).cylinders).toBe(16);
  });
});

describe('displacement, fuels and hybrid systems', () => {
  it('derives bore and stroke from displacement and ratio, and synchronises the advanced mode', () => {
    const direct = syncBoreStroke({ ...defaults, 'bottom.sizing': 'displacement', 'bottom.displacement': 3, 'bottom.ratio': 1.2 });
    const s = simulateEngine(direct);
    expect(s.displacementL).toBeCloseTo(3, 2);
    const advanced = syncBoreStroke({ ...direct, 'bottom.bore': 0.09, 'bottom.stroke': 0.1 }, 'boreStroke');
    expect(advanced['bottom.displacement'] as number).toBeCloseTo(Math.PI / 4 * 0.09 ** 2 * 0.1 * 4 * 1000, 6);
    expect(advanced['bottom.ratio']).toBeCloseTo(0.9, 6);
  });

  it('converts configurations among spark fuels and diesel sensibly', () => {
    const diesel = convertFuel(defaults, 'diesel');
    expect(diesel['fuel.type']).toBe('diesel');
    expect(diesel['bottom.compression'] as number).toBeGreaterThan(14);
    expect(diesel['misc.redline'] as number).toBeLessThan(5500);
    expect(simulateEngine(diesel).fuel).toBe('diesel');
    const petrol = convertFuel(diesel, 'gasoline');
    expect(petrol['fuel.type']).toBe('gas95');
    expect(petrol['bottom.compression'] as number).toBeLessThan(13);
    for (const fuel of ['lpg', 'cng', 'e85', 'methanol'] as const) expect(simulateEngine(convertFuel(defaults, fuel)).fuel).toBe(fuel);
  });

  for (const id of ['i4_mild_hybrid_1_5', 'i4_full_hybrid_2_0', 'i4_plugin_hybrid_2_0']) {
    it(`${id} produces a complete hybrid spec`, () => {
      const s = simulateEngine(preset(id));
      expect(s.hybrid).toBeTruthy();
      expect(s.hybrid!.motorTorqueCurve.length).toBeGreaterThan(5);
      expect(s.hybrid!.batteryMassKg).toBeGreaterThan(5);
      expect(s.hybrid!.systemPeakKw).toBeGreaterThan(s.peakPower.kw);
      expect(s.hybrid!.systemPeakNm).toBeGreaterThan(s.peakTorque.nm);
      if (s.hybrid!.kind === 'mild') expect(s.hybrid!.evRangeKm).toBe(0);
      else expect(s.hybrid!.evRangeKm).toBeGreaterThan(0);
    });
  }

  it('adds identifiable P2 motor, inverter and high-voltage cable meshes', () => {
    const meshes = buildEngineMeshes(preset('i4_full_hybrid_2_0'));
    expect(meshes.some((m) => m.name.includes('hybrid_motor'))).toBe(true);
    expect(meshes.some((m) => m.name.includes('hybrid_inverter'))).toBe(true);
    expect(meshes.some((m) => m.name.includes('hybrid_cable') && m.material === 'light_indicator')).toBe(true);
  });
});

describe('physics trends', () => {
  const turboBase: Values = { 'ind.aspiration': 'turbo', 'ind.turboSize': 0.05, 'ind.boost': 0.8, 'fuel.type': 'gas98', 'bottom.compression': 9.5 };

  it('boost raises torque and power', () => {
    const na = sim({ 'fuel.type': 'gas98', 'bottom.compression': 9.5 });
    const t1 = sim({ ...turboBase, 'ind.boost': 0.5 });
    const t2 = sim({ ...turboBase, 'ind.boost': 1.0 });
    expect(t1.peakTorque.nm).toBeGreaterThan(na.peakTorque.nm * 1.2);
    expect(t2.peakTorque.nm).toBeGreaterThan(t1.peakTorque.nm);
    expect(t2.peakPower.kw).toBeGreaterThan(t1.peakPower.kw);
  });

  it('a bigger turbo makes more peak power but spools later', () => {
    const fuel = { 'bottom.bore': 0.095, 'bottom.stroke': 0.095, 'layout.cylinders': 6, 'fuel.type': 'race110', 'bottom.compression': 8.5, 'bottom.pistons': 'forged', 'misc.cooling': 2, 'misc.redline': 7000, 'ind.boost': 1.2 };
    const small = sim({ ...turboBase, ...fuel, 'ind.turboSize': 0.05 });
    const big = sim({ ...turboBase, ...fuel, 'ind.turboSize': 0.07 });
    expect(big.peakPower.kw).toBeGreaterThan(small.peakPower.kw);
    const at = (s: ReturnType<typeof sim>, rpm: number) => s.turbo!.boostCurve.find((p) => p[0] === rpm)![1];
    expect(at(small, 3000)).toBeGreaterThan(at(big, 3000));
    expect(small.turbo!.spoolFactor).toBeGreaterThan(big.turbo!.spoolFactor);
  });

  it('higher octane allows more compression', () => {
    const best = (fuel: string) => {
      let bestCr = 0, bestT = 0;
      for (let cr = 8; cr <= 16; cr += 0.5) {
        const t = sim({ 'fuel.type': fuel, 'bottom.compression': cr }).peakTorque.nm;
        if (t > bestT) { bestT = t; bestCr = cr; }
      }
      return bestCr;
    };
    expect(best('gas98')).toBeGreaterThan(best('gas91'));
    const lo = sim({ 'fuel.type': 'gas91', 'bottom.compression': 13 });
    const hi = sim({ 'fuel.type': 'gas100', 'bottom.compression': 13 });
    expect(hi.peakTorque.nm).toBeGreaterThan(lo.peakTorque.nm);
    expect(lo.warnings.join(' ')).toMatch(/knock/i);
  });

  it('an intercooler helps a boosted engine on marginal fuel', () => {
    const none = sim({ ...turboBase, 'fuel.type': 'gas91', 'ind.boost': 1.0, 'ind.intercooler': 'none' });
    const ic = sim({ ...turboBase, 'fuel.type': 'gas91', 'ind.boost': 1.0, 'ind.intercooler': 'air_air' });
    expect(ic.peakPower.kw).toBeGreaterThan(none.peakPower.kw);
  });

  it('displacement scales torque', () => {
    const small = sim({ 'bottom.bore': 0.075, 'bottom.stroke': 0.075 });
    const big = sim({ 'bottom.bore': 0.095, 'bottom.stroke': 0.095 });
    expect(big.displacementL).toBeGreaterThan(small.displacementL);
    expect(big.peakTorque.nm).toBeGreaterThan(small.peakTorque.nm * 1.5);
  });

  it('valvetrain and cams move the power peak', () => {
    const mild = sim({ 'top.cam': 'economy' });
    const wild = sim({ 'top.cam': 'race', 'misc.redline': 9000 });
    expect(wild.peakPower.rpm).toBeGreaterThan(mild.peakPower.rpm);
    const ohv = sim({ 'top.valvetrain': 'ohv', 'top.valves': 2, 'misc.redline': 9000 });
    expect(ohv.warnings.join(' ')).toMatch(/redline|float/i);
    expect(ohv.reliability).toBeLessThan(sim({ 'misc.redline': 6800 }).reliability);
  });

  it('runner length trades low-end for high-end', () => {
    const shortR = sim({ 'intake.runner': 0.15 });
    const longR = sim({ 'intake.runner': 0.5 });
    expect(shortR.peakPower.rpm).toBeGreaterThanOrEqual(longR.peakPower.rpm);
    const tq = (s: ReturnType<typeof sim>, rpm: number) => s.torqueCurve.find((p) => p[0] === rpm)![1];
    expect(tq(longR, 3000)).toBeGreaterThan(tq(shortR, 3000) * 0.97);
  });

  it('weak internals and over-revving cost reliability', () => {
    const strong = sim({ 'bottom.crank': 'forged', 'bottom.rods': 'forged', 'bottom.pistons': 'forged', 'misc.redline': 7500, 'bottom.stroke': 0.09 });
    const weak = sim({ 'bottom.crank': 'cast', 'bottom.rods': 'cast', 'bottom.pistons': 'cast', 'misc.redline': 7500, 'bottom.stroke': 0.09 });
    expect(weak.reliability).toBeLessThan(strong.reliability);
    expect(weak.warnings.join(' ')).toMatch(/piston speed|mechanical/i);
  });

  it('materials change mass', () => {
    const iron = sim({ 'bottom.block': 'iron', 'top.head': 'iron' });
    const alu = sim({});
    const mag = sim({ 'bottom.block': 'magnesium', 'top.head': 'magnesium' });
    expect(iron.massKg).toBeGreaterThan(alu.massKg + 20);
    expect(mag.massKg).toBeLessThan(alu.massKg);
    expect(sim({ 'bottom.rods': 'titanium' }).massKg).toBeLessThan(alu.massKg);
    expect(sim({ 'ind.aspiration': 'twin_turbo' }).massKg).toBeGreaterThan(alu.massKg + 8);
  });

  it('flywheel mass sets rotating inertia', () => {
    expect(sim({ 'misc.flywheel': 15 }).inertia).toBeGreaterThan(sim({ 'misc.flywheel': 4 }).inertia * 1.8);
  });

  it('superchargers add boost without lag and cost power to drive', () => {
    const sc = sim({ 'ind.aspiration': 'roots', 'ind.blowerSize': 1.2, 'ind.blowerPulley': 2, 'ind.boost': 0.8, 'fuel.type': 'gas98' });
    expect(sc.supercharger).toBeTruthy();
    const at = (rpm: number) => sc.supercharger!.boostCurve.find((p) => p[0] === rpm)![1];
    expect(at(2000)).toBeGreaterThan(0.2);
    expect(sc.peakTorque.nm).toBeGreaterThan(sim({ 'fuel.type': 'gas98' }).peakTorque.nm * 1.25);
    const cf = sim({ 'ind.aspiration': 'centrifugal', 'ind.boost': 0.8 });
    expect(cf.supercharger!.type).toBe('centrifugal');
    const cb = cf.supercharger!.boostCurve;
    expect(cb[cb.length - 1][1]).toBeGreaterThan(cb[2][1]);
  });

  it('warns about unrealistic settings', () => {
    expect(sim({ 'misc.redline': 12000 }).warnings.length).toBeGreaterThan(0);
    expect(sim({ 'misc.cooling': 0.4, 'ind.aspiration': 'twin_turbo', 'ind.boost': 2 }).warnings.join(' ')).toMatch(/cooling/i);
    expect(sim({ 'fuel.type': 'diesel', 'bottom.compression': 10 }).warnings.join(' ')).toMatch(/diesel/i);
  });

  it('simulateEngine is fast', () => {
    for (const p of combustionPresets) simulateEngine(p.values);
    // Median per preset over a few runs, so a busy machine (the suite runs files in parallel) doesn't fail it.
    const times: number[] = [];
    for (const p of combustionPresets) {
      const runs: number[] = [];
      for (let k = 0; k < 5; k++) {
        const vals = { ...p.values, 'misc.tune': 0.8 + Math.random() * 0.01 }; // avoid the geometry cache
        const t0 = performance.now();
        simulateEngine(vals);
        runs.push(performance.now() - t0);
      }
      times.push(runs.sort((a, b) => a - b)[2]);
    }
    expect(Math.max(...times)).toBeLessThan(20);
  });
});

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function randomValues(r: () => number): Values {
  const v: Record<string, ParamValue> = {};
  for (const d of engineParamDefs) {
    if (d.kind === 'number') v[d.id] = d.min + (d.max - d.min) * r() ** 2 * (r() > 0.5 ? 1 : 0.5) ;
    else if (d.kind === 'choice') v[d.id] = d.options[Math.floor(r() * d.options.length)].value;
    else if (d.kind === 'boolean') v[d.id] = r() > 0.5;
  }
  return v;
}

describe('engine meshes', () => {
  const check = (values: Values, label: string) => {
    const spec = simulateEngine(values);
    const meshes = buildEngineMeshes(values, spec);
    expect(meshes.length, label).toBeGreaterThan(spec.electric ? 2 : 5);
    const names = meshes.map((m) => m.name);
    expect(new Set(names).size, label).toBe(names.length);
    let tris = 0;
    for (const m of meshes) {
      assertValidMesh(m);
      expect(m.part).toBe('engine');
      expect(ALLOWED).toContain(m.material);
      tris += m.indices.length / 3;
    }
    expect(tris, label).toBeLessThan(60000);
    const b = meshBounds(meshes);
    expect(b.min[2], label).toBeCloseTo(0, 4);
    expect((b.min[0] + b.max[0]) / 2, label).toBeCloseTo(0, 3);
    expect((b.min[1] + b.max[1]) / 2, label).toBeCloseTo(0, 3);
    for (let i = 0; i < 3; i++) expect(Math.abs(b.max[i] - b.min[i] - spec.size[i]), `${label} size axis ${i}`).toBeLessThan(0.002);
    return { spec, meshes, tris };
  };

  for (const p of combustionPresets) {
    it(`builds valid meshes for ${p.label}`, () => {
      const { spec } = check(p.values, p.id);
      expect(spec.size[0]).toBeGreaterThan(0.3);
      expect(spec.size[0]).toBeLessThan(1.3);
      expect(spec.size[1]).toBeGreaterThan(0.4);
      expect(spec.size[1]).toBeLessThan(1.8);
      expect(spec.size[2]).toBeGreaterThan(0.3);
      expect(spec.size[2]).toBeLessThan(1.1);
    });
  }

  it('looks different for different layouts and parts', () => {
    const sig = (v: Values) => buildEngineMeshes({ ...defaults, ...v }).map((m) => `${m.name}:${m.positions.length}`).join('|');
    const a = sig({});
    expect(sig({ 'layout.type': 'v', 'layout.cylinders': 8 })).not.toBe(a);
    expect(sig({ 'top.valvetrain': 'ohv' })).not.toBe(a);
    expect(sig({ 'ind.aspiration': 'turbo' })).not.toBe(a);
    expect(sig({ 'ind.aspiration': 'roots' })).not.toBe(a);
    expect(sig({ 'intake.type': 'itb' })).not.toBe(a);
    expect(sig({ 'exh.manifold': 'equal' })).not.toBe(a);
    expect(sig({ 'layout.type': 'rotary' })).not.toBe(a);
  });

  it('size follows the parameters', () => {
    const base = simulateEngine(defaults).size;
    expect(sim({ 'layout.cylinders': 6 }).size[1]).toBeGreaterThan(base[1] + 0.12);
    expect(sim({ 'layout.type': 'flat', 'layout.cylinders': 4 }).size[0]).toBeGreaterThan(base[0]);
    expect(sim({ 'layout.type': 'flat', 'layout.cylinders': 4 }).size[2]).toBeLessThan(base[2]);
    expect(sim({ 'ind.aspiration': 'roots' }).size[2]).toBeGreaterThan(base[2] - 0.05);
    expect(sim({ 'bottom.deck': 0.3 }).size[2]).toBeGreaterThan(base[2] + 0.05);
  });

  it('survives random parameter combinations (fuzz)', () => {
    const r = rng(12345);
    for (let i = 0; i < 80; i++) {
      const values = resolveParams(engineParamDefs, randomValues(r));
      const spec = simulateEngine(values);
      expect(Number.isFinite(spec.peakPower.kw)).toBe(true);
      expect(Number.isFinite(spec.massKg)).toBe(true);
      expect(spec.torqueCurve.every(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b >= 0)).toBe(true);
      check(values, `fuzz ${i}`);
    }
  });
});
