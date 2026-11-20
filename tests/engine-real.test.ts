import { simulateEngine, engineParamDefs } from '../src/engine';
import { defaultsOf } from '../src/core/params';
import { BLIND_ENGINES, BLIND_POWER_RPM, PLATEAUS } from './engine-real-fixtures';
export { BLIND_ENGINES, BLIND_POWER_RPM, PLATEAUS } from './engine-real-fixtures';
import { describe, expect, it } from 'vitest';
import { MORE_ENGINES, type RealEngine } from './engine-real-more';
// Real engines described only by their published hardware (bore, stroke, compression, aspiration, boost, injection, redline,
// cams/springs/exhaust as fitted). Inputs must NOT be tuned to hit the figures: fix the model instead.
describe('real engines from published hardware land within ±10 %', () => {
  it.each(BLIND_ENGINES.map((e) => [e[0], e] as const))('%s', (_n, [, kw, nm, v]) => {
    const s = simulateEngine({ ...defaultsOf(engineParamDefs), 'bottom.sizing': 'boreStroke', ...v } as never);
    expect(s.peakPower.kw / kw).toBeGreaterThan(0.9);
    expect(s.peakPower.kw / kw).toBeLessThan(1.1);
    expect(s.peakTorque.nm / nm).toBeGreaterThan(0.9);
    expect(s.peakTorque.nm / nm).toBeLessThan(1.1);
    expect(s.warnings.filter((w) => /mechanical limit|bottom end is only good|exceeds what this block/.test(w))).toEqual([]);
  });
});

const torqueAt = (c: [number, number][], r: number) => {
  for (let i = 1; i < c.length; i++) if (c[i][0] >= r) { const [r0, t0] = c[i - 1], [r1, t1] = c[i]; return t0 + ((t1 - t0) * (r - r0)) / (r1 - r0); }
  return 0;
};
describe('modern turbo engines reach their torque plateau at the published rpm', () => {
  it.each(PLATEAUS)('%s from %i rpm', (name, rpm) => {
    const [, , nm, v] = BLIND_ENGINES.find((e) => e[0] === name)!;
    const s = simulateEngine({ ...defaultsOf(engineParamDefs), 'bottom.sizing': 'boreStroke', ...v } as never);
    expect(torqueAt(s.torqueCurve, rpm + 250) / nm).toBeGreaterThan(0.85);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// A second, wider set of real production engines (tests/engine-real-more.ts): every induction class, diesels from
// 2.0 L passenger cars to a 12.8 L truck, mainstream and high-rev NA, motorcycle-derived, a carburetted air-cooled
// engine and positive-displacement superchargers. Inputs are published hardware only and are never adjusted to hit a figure.
//
// KNOWN_GAPS lists, per engine, the checks the model does NOT yet meet. Each is asserted with it.fails, so a gap that
// gets closed fails the suite until it is removed from the list. Tolerances are never widened to hide a gap.
//   kW / Nm : peak output outside +-10 %      band : torque below 85 % of rated peak somewhere in the published
//   peak-torque band      rpm : peak-power rpm more than 12 % from published      mech : mechanical-limit warning
const KNOWN_GAPS: Record<string, string[]> = {
  "Toyota 2JZ-GTE 3.0 I6 (US Supra)": [
    "rpm"
  ],
  "Honda K20C1 2.0T (Civic Type R FK8)": [
    "rpm"
  ],
  "BMW S58 3.0 twin-turbo I6 (M3 Competition)": [
    "rpm"
  ],
  "VW 2.0 TDI EA288 150 PS": [
    "rpm"
  ],
  "VW 1.4 TSI EA211 150 PS I4": [
    "rpm"
  ],
  "Ford 1.5 EcoBoost 182 PS I4": [
    "Nm",
    "rpm"
  ],
  "Peugeot EB2DT 1.2 PureTech 110 I3": [
    "kW"
  ],
  "GM LNF 2.0T (Cobalt SS)": [
    "rpm"
  ],
  "Mazda SkyActiv 2.5T (CX-9)": [
    "kW",
    "rpm"
  ],
  "Porsche 996 Turbo M96/70 flat-6": [
    "rpm"
  ],
  "Toyota 3S-GTE 2.0T (ST205 Celica GT-Four)": [
    "rpm"
  ],
  "Suzuki K6A 660 turbo I3 (Jimny JB23)": [
    "kW",
    "Nm",
    "band",
    "rpm"
  ],
  "Honda S07A 660 turbo I3 (S660)": [
    "kW",
    "Nm",
    "band",
    "rpm"
  ],
  "PSA DW10 2.0 HDi 136 hp": [
    "kW"
  ],
  "Ford 6.7 Power Stroke V8 diesel (2011)": [
    "Nm"
  ],
  "Volvo D13K500 12.8 diesel I6 (truck)": [
    "kW",
    "Nm",
    "band"
  ],
  "GM LS1 5.7 V8 (Corvette C5 1997)": [
    "Nm"
  ],
  "Audi 3.0 TFSI supercharged V6 (S4 B8)": [
    "rpm"
  ],
  "Mercedes M271 1.8 Kompressor I4 (C200K)": [
    "Nm"
  ],
  "Subaru FA24 2.4T flat-4 (WRX 2022)": [
    "Nm"
  ],
  "GM LS7 7.0 V8 (Corvette Z06 C6)": [
    "kW",
    "rpm"
  ],
  "Ford 3.5 EcoBoost V6 (F-150 2017)": [
    "kW",
    "Nm",
    "rpm"
  ]
};

const gap = (e: RealEngine, check: string) => (KNOWN_GAPS[e.name] ?? []).includes(check);
const runEngine = (e: RealEngine) => simulateEngine({ ...defaultsOf(engineParamDefs), 'bottom.sizing': 'boreStroke', ...e.hw } as never);
const shaped = (e: RealEngine) => e.band !== undefined && (e.hw['fuel.type'] === 'diesel' || e.hw['ind.aspiration'] !== undefined && !/roots|screw|centrifugal/.test(String(e.hw['ind.aspiration'])));

describe('wider real-engine set: peak kW and Nm within +-10 %', () => {
  for (const e of MORE_ENGINES) {
    const kw = gap(e, 'kW') ? it.fails : it, nm = gap(e, 'Nm') ? it.fails : it, mech = gap(e, 'mech') ? it.fails : it;
    kw(`${e.name}: power`, () => {
      const r = runEngine(e).peakPower.kw / e.kw;
      expect(r).toBeGreaterThan(0.9);
      expect(r).toBeLessThan(1.1);
    });
    nm(`${e.name}: torque`, () => {
      const r = runEngine(e).peakTorque.nm / e.nm;
      expect(r).toBeGreaterThan(0.9);
      expect(r).toBeLessThan(1.1);
    });
    mech(`${e.name}: no mechanical-limit warnings`, () => {
      expect(runEngine(e).warnings.filter((w) => /mechanical limit|bottom end is only good|exceeds what this block/.test(w))).toEqual([]);
    });
  }
});

describe('wider real-engine set: turbo and diesel curve shape', () => {
  for (const e of MORE_ENGINES.filter(shaped)) {
    const band = gap(e, 'band') ? it.fails : it, rpm = gap(e, 'rpm') ? it.fails : it;
    band(`${e.name}: torque >= 85 % of rated peak across ${e.band![0]}-${e.band![1]} rpm`, () => {
      const s = runEngine(e);
      for (let r = e.band![0]; r <= e.band![1]; r += 100) expect(torqueAt(s.torqueCurve, r) / e.nm, `${r} rpm`).toBeGreaterThan(0.85);
    });
    rpm(`${e.name}: peak power rpm within 12 % of ${e.pkRpm}`, () => {
      expect(Math.abs(runEngine(e).peakPower.rpm / e.pkRpm - 1)).toBeLessThanOrEqual(0.12);
    });
  }
});

// The older suite only checked peak-power speed on turbos/diesels in the second
// set. Keep the same 12% tolerance for every engine with a published speed.
describe('all remaining real engines: peak power rpm within 12 %', () => {
  for (const [i, e] of BLIND_ENGINES.entries()) {
    const test = (KNOWN_GAPS[e[0]] ?? []).includes('rpm') ? it.fails : it;
    test(`${e[0]}: power peak speed`, () => {
      const s=simulateEngine({ ...defaultsOf(engineParamDefs), 'bottom.sizing':'boreStroke', ...e[3] } as never);
      expect(Math.abs(s.peakPower.rpm/BLIND_POWER_RPM[i]-1)).toBeLessThanOrEqual(.12);
    });
  }
  for (const e of MORE_ENGINES.filter(e=>!shaped(e))) {
    const test=gap(e,'rpm')?it.fails:it;
    test(`${e.name}: power peak speed`, () => {
      expect(Math.abs(runEngine(e).peakPower.rpm/e.pkRpm-1)).toBeLessThanOrEqual(.12);
    });
  }
});
