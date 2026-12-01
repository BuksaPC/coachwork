import { describe, expect, it } from 'vitest';
import { ENGINE_PRESETS, engineParamDefs, simulateEngine } from '../src/engine';
import { engineFeasibility } from '../src/engine/feasibility';
import { failureFix } from '../src/engine/failure';
import { ref, unknownRefs } from '../src/engine/fixes';
import { hybridOutput } from '../src/engine/hybrid';
import { sealPressure } from '../src/engine/limits';
import { defaultsOf } from '../src/core/params';
import { createDefaultDesign, buildCar } from '../src/core/pipeline';
import { inputFromCar, simulateDrivetrain } from '../src/analysis';
import { simulateEconomy } from '../src/stats';
import { loadVehicle } from '../src/beamng';
import type { EngineFailureMode } from '../src/core/contracts';
import type { Values } from '../src/core/design';

const D = defaultsOf(engineParamDefs) as Values;
const run = (v: Values) => { const full = { ...D, ...v }; const spec = simulateEngine(full); return { spec, items: engineFeasibility(spec, full), full }; };
const gasket = (spec: ReturnType<typeof simulateEngine>) => spec.failure!.findings.find((f) => f.mode === 'headGasket')!;
const turbo2L: Values = { 'layout.type': 'inline', 'layout.cylinders': 4, 'bottom.sizing': 'displacement', 'bottom.displacement': 2.0, 'bottom.compression': 9.5, 'ind.aspiration': 'turbo', 'ind.boost': 1.0 };

describe('head gasket / peak cylinder pressure', () => {
  it('a stock-ish 2.0 L turbo (1 bar, 9.5:1) is fine on every block and gasket', () => {
    for (const block of ['iron', 'aluminium', 'cgi']) for (const g of ['composite', 'mls', 'copper']) {
      const { spec, items } = run({ ...turbo2L, 'bottom.block': block, 'bottom.gasket': g });
      expect(gasket(spec).status, `${block}/${g}`).toBe('ok');
      expect(items.filter((i) => /Head gasket/.test(i.label)), `${block}/${g}`).toEqual([]);
    }
  });
  it('supercharged and electrically assisted boost at 1 bar is fine too', () => {
    for (const v of [{ 'ind.aspiration': 'roots' }, { 'ind.aspiration': 'twin_screw' }, { 'ind.eAssist': 5 }] as Values[])
      expect(gasket(run({ ...turbo2L, ...v }).spec).status, JSON.stringify(v)).toBe('ok');
  });
  it('only genuinely extreme boost x compression fails, and not at idle on a turbo', () => {
    const e = run({ ...turbo2L, 'ind.boost': 2.5, 'bottom.compression': 12 }).spec;
    const f = gasket(e);
    expect(['willFail', 'impossible']).toContain(f.status);
    expect(f.failureRPM!).toBeGreaterThan(1250);
    expect(f.fix).toContain('"Max boost"');
  });
  it('the gasket and the block really set the limit', () => {
    const hard = { ...turbo2L, 'ind.boost': 2.2, 'bottom.compression': 10.5 };
    const margin = (g: string, block = 'aluminium') => gasket(run({ ...hard, 'bottom.gasket': g, 'bottom.block': block }).spec).margin;
    expect(margin('composite')).toBeLessThan(margin('mls'));
    expect(margin('mls')).toBeCloseTo(margin('copper'), 9); // an aluminium block is the weaker link than either good gasket
    expect(margin('mls', 'cgi')).toBeLessThan(margin('copper', 'cgi'));
    expect(margin('copper', 'cgi')).toBeGreaterThan(margin('copper', 'aluminium'));
    expect(margin('mls', 'iron')).toBeGreaterThan(margin('mls', 'aluminium'));
    expect(sealPressure('cgi', 'composite')).toBe(sealPressure('aluminium', 'composite'));
    expect(gasket(run({ ...hard, 'bottom.gasket': 'copper', 'bottom.block': 'cgi' }).spec).status).toBe('ok');
  });
  it('is saved/loaded with a default so old designs are unchanged', () => {
    expect(D['bottom.gasket']).toBe('mls');
    expect(simulateEngine(D).torqueCurve).toEqual(simulateEngine({ ...D, 'bottom.gasket': 'mls' }).torqueCurve);
  });
});

describe('every fix text only references settings that exist', () => {
  const extremes: Values[] = [
    {}, { 'misc.redline': 12000 }, { 'misc.redline': 9000, 'bottom.crank': 'cast', 'bottom.rods': 'cast', 'bottom.pistons': 'cast', 'top.springs': 'soft' },
    { ...turbo2L, 'ind.boost': 3, 'bottom.compression': 13, 'bottom.gasket': 'composite', 'bottom.block': 'magnesium' },
    { ...turbo2L, 'ind.boost': 2, 'bottom.compression': 12, 'fuel.type': 'gas95', 'ind.intercooler': 'none' },
    { ...turbo2L, 'ind.turboSize': 0.13, 'ind.boost': 1.5 }, { ...turbo2L, 'ind.turboSize': 0.025, 'ind.boost': 3 },
    { 'ind.aspiration': 'roots', 'ind.boost': 2.5, 'ind.blowerPulley': 4 }, { 'bottom.stroke': 0.13, 'misc.redline': 7500 },
    { 'bottom.bore': 0.15, 'bottom.stroke': 0.05, 'bottom.sizing': 'boreStroke' }, { 'misc.cooling': 0, 'misc.lube': 'wet', 'misc.lateralG': 2 },
    { 'layout.type': 'inline', 'layout.cylinders': 8, 'misc.redline': 9000 }, { 'top.valvetrain': 'ohv', 'misc.redline': 9500 },
    { 'top.valvetrain': 'desmo', 'misc.redline': 14000 }, { 'layout.type': 'rotary', 'misc.redline': 14000 }, { 'fuel.injectorSize': 100, 'fuel.pump': 30, ...turbo2L },
    { 'hybrid.kind': 'full', 'hybrid.voltage': 12, 'hybrid.power': 400 }, { type: 'electric', 'electric.voltage': 100, 'electric.power': 900 }
  ];
  const texts = (v: Values): string[] => {
    const { spec, items } = run(v);
    return [...items.map((i) => i.fix), ...(spec.failure?.findings.map((f) => f.fix) ?? [])].filter((x): x is string => !!x);
  };
  it('parses every quoted setting and option against the engine parameters', () => {
    const all = new Set<string>();
    for (const v of [...extremes, ...ENGINE_PRESETS.map((p) => p.values as Values)]) for (const t of texts(v)) all.add(t);
    expect(all.size).toBeGreaterThan(8);
    for (const t of all) expect(unknownRefs(t), t).toEqual([]);
  });
  it('every failure mode text is valid for cast and race hardware, boosted or not', () => {
    const modes: EngineFailureMode[] = ['valveFloat', 'rodPiston', 'crankTorsion', 'headGasket', 'detonation', 'leanMelt', 'oilStarvation', 'overheating', 'turboOverspeed', 'turboSpool', 'beltSlip', 'bearing', 'geometry'];
    for (const v of [{}, turbo2L, { 'bottom.crank': 'cast', 'bottom.rods': 'cast', 'bottom.pistons': 'cast', 'bottom.gasket': 'composite', 'top.springs': 'soft', 'ind.aspiration': 'roots' }, { 'bottom.crank': 'billet', 'bottom.rods': 'titanium', 'bottom.pistons': 'forged', 'bottom.gasket': 'copper', 'top.springs': 'race', 'top.valvetrain': 'pneumatic' }]) {
      const c = simulateEngine({ ...D, ...v }) && (require_cfg({ ...D, ...v }));
      for (const m of modes) expect(unknownRefs(failureFix(m, c, { rotary: false })), `${m} ${JSON.stringify(v)}`).toEqual([]);
    }
  });
  it('the checker really rejects an invented setting or option', () => {
    expect(unknownRefs('Fit "Turbo intercooler" or "Block material: Unobtainium" or "Crankshaft: Billet".')).toEqual(['Turbo intercooler', 'Block material: Unobtainium']);
    expect(() => ref('no.such')).toThrow();
    expect(ref('bottom.crank', 'billet')).toBe('"Crankshaft: Billet"');
  });
  it('recommends only upgrades that are still possible', () => {
    const { spec } = run({ 'misc.redline': 12000, 'bottom.crank': 'billet', 'bottom.rods': 'titanium', 'bottom.pistons': 'forged', 'top.springs': 'race' });
    const t = spec.failure!.findings.map((f) => f.fix).join(' ');
    expect(t).not.toMatch(/Pistons: Forged|Connecting rods|Crankshaft: |Valve springs: Stiff/);
  });
});

import { resolveCfg } from '../src/engine/config';
function require_cfg(v: Values) { return resolveCfg(v) as never; }

describe('rev limit calibration against real engines', () => {
  const REAL: [string, Values, number][] = [
    ['Honda K20A 2.0 (86 x 86, forged-ish, 8000+ rpm)', { 'layout.type': 'inline', 'layout.cylinders': 4, 'bottom.sizing': 'boreStroke', 'bottom.bore': 0.086, 'bottom.stroke': 0.086, 'bottom.compression': 11, 'top.cam': 'sport', 'top.springs': 'stiff', 'top.vvt': 'intake', 'top.vvl': true, 'bottom.crank': 'forged', 'bottom.rods': 'forged', 'bottom.pistons': 'forged', 'misc.redline': 8300 }, 8300],
    ['Toyota 2JZ-GE 3.0 (86 x 86, 7000 rpm)', { 'layout.type': 'inline', 'layout.cylinders': 6, 'bottom.sizing': 'boreStroke', 'bottom.bore': 0.086, 'bottom.stroke': 0.086, 'bottom.compression': 10, 'bottom.block': 'iron', 'bottom.crank': 'forged', 'bottom.rods': 'forged', 'bottom.pistons': 'hypereutectic', 'misc.redline': 7000 }, 7000],
    ['Toyota 2JZ-GTE 3.0 twin turbo (7000 rpm)', { 'layout.type': 'inline', 'layout.cylinders': 6, 'bottom.sizing': 'boreStroke', 'bottom.bore': 0.086, 'bottom.stroke': 0.086, 'bottom.compression': 8.5, 'bottom.block': 'iron', 'ind.aspiration': 'twin_turbo', 'ind.boost': 0.9, 'misc.redline': 7000 }, 7000],
    ['GM LS3 6.2 V8 (92 mm stroke, 6600 rpm)', { 'layout.type': 'v', 'layout.cylinders': 8, 'bottom.sizing': 'boreStroke', 'bottom.bore': 0.1032, 'bottom.stroke': 0.092, 'bottom.compression': 10.7, 'top.valvetrain': 'ohv', 'top.valves': 2, 'bottom.crank': 'cast', 'bottom.rods': 'forged', 'bottom.pistons': 'hypereutectic', 'misc.redline': 6600 }, 6600],
    ['Cast-internals 2.0 production (86 mm stroke, 6500 rpm)', { 'layout.type': 'inline', 'layout.cylinders': 4, 'bottom.sizing': 'boreStroke', 'bottom.bore': 0.086, 'bottom.stroke': 0.086, 'bottom.crank': 'cast', 'bottom.rods': 'cast', 'bottom.pistons': 'cast', 'misc.redline': 6500 }, 6500]
  ];
  it.each(REAL)('%s does not warn about its rev limit', (_n, v, red) => {
    const { spec, items } = run(v);
    expect(spec.redlineRPM).toBe(red);
    expect(spec.failure!.mechanicalRPM).toBeGreaterThanOrEqual(red);
    expect(items.filter((i) => /Redline|Piston speed|mechanical limit|Over-rev|valve float|Rod \/ piston|bottom end is only/i.test(i.label + (i.detail ?? '')))).toEqual([]);
    expect(spec.warnings.filter((w) => /mechanical limit|bottom end is only good|Valvetrain floats/.test(w))).toEqual([]);
  });
  it('mean piston speed limit: ~20-21 m/s cast, ~25 m/s forged/billet', () => {
    const limit = (v: Values) => { const s = simulateEngine({ ...D, 'bottom.sizing': 'boreStroke', 'bottom.bore': 0.086, 'bottom.stroke': 0.086, ...v }); return 2 * 0.086 * s.failure!.mechanicalRPM / 60; };
    const cast = limit({ 'bottom.crank': 'cast', 'bottom.rods': 'cast', 'bottom.pistons': 'cast' });
    expect(cast).toBeGreaterThan(20); expect(cast).toBeLessThan(22);
    expect(limit({ 'bottom.crank': 'billet', 'bottom.rods': 'forged', 'bottom.pistons': 'forged' })).toBeGreaterThan(25);
  });
  it('still flags a truly over-revved engine', () => {
    const { items } = run({ 'bottom.sizing': 'boreStroke', 'bottom.stroke': 0.11, 'bottom.crank': 'cast', 'bottom.rods': 'cast', 'bottom.pistons': 'cast', 'misc.redline': 8000 });
    expect(items.some((i) => i.level === 'bad' && /Redline|Piston speed/.test(i.label))).toBe(true);
  });
});

describe('hybrid assistance is visible in output, stats and export', () => {
  const car = (kind: string, placement = 'crank', drive: 'RWD' | 'FWD' = 'FWD') => {
    const d = createDefaultDesign('coupe');
    d.drivetrain.drive = drive;
    Object.assign(d.engines.find((e) => e.id === d.activeEngine)!.values, { 'hybrid.kind': kind, 'hybrid.placement': placement });
    return buildCar(d, { quality: 'preview' });
  };
  it.each(['mild', 'full', 'plugin'])('%s hybrid: combined curves exceed the engine and match the spec summary', (kind) => {
    const c = car(kind), spec = c.engine;
    const h = hybridOutput(spec)!;
    expect(h).toBeTruthy();
    expect(h.peakPower.kw).toBeGreaterThan(spec.peakPower.kw + 5);
    expect(h.peakTorque.nm).toBeGreaterThan(spec.peakTorque.nm + 10);
    // the summary samples the motor curve exactly, the chart interpolates its 250-rpm grid: agree within 3 %
    expect(h.peakPower.kw / spec.hybrid!.systemPeakKw).toBeGreaterThan(0.97);
    expect(h.peakPower.kw / spec.hybrid!.systemPeakKw).toBeLessThan(1.03);
    expect(h.peakTorque.nm / spec.hybrid!.systemPeakNm).toBeGreaterThan(0.97);
    expect(h.peakTorque.nm / spec.hybrid!.systemPeakNm).toBeLessThan(1.03);
    expect(h.motorTorque.some(([, t]) => t > 0)).toBe(true);
    h.systemPower.forEach(([, p], i) => expect(p).toBeCloseTo(spec.powerCurve[i][1] + h.motorPower[i][1], 6));
  });
  it('stats follow: faster 0-100, lower consumption, heavier than the combustion engine alone', () => {
    const none = car('none');
    const stat = (c: ReturnType<typeof car>) => { const i = inputFromCar(c as never); return { t: simulateDrivetrain(i).t0to100!, l: simulateEconomy(i, c.engine, { tankL: 55 }).l100 }; };
    const base = stat(none);
    for (const kind of ['mild', 'full', 'plugin']) {
      const c = car(kind), s = stat(c);
      expect(s.t, kind).toBeLessThan(base.t);
      expect(s.l, kind).toBeLessThan(base.l);
      expect(c.engine.massKg + c.engine.hybrid!.batteryMassKg, kind).toBeGreaterThan(none.engine.massKg);
    }
  });
  it('the combustion-only hybrid-off engine has no motor output', () => { expect(hybridOutput(car('none').engine)).toBeUndefined(); });
  it('a full EV has its own output and no combustion consumption', () => {
    const e = simulateEngine({ ...D, ...(ENGINE_PRESETS.find((p) => p.id === 'ev_leaf')!.values as Values) });
    expect(e.electric).toBeTruthy();
    expect(e.peakPower.kw).toBeGreaterThan(50);
    expect(hybridOutput(e)).toBeUndefined();
  });
  it('export carries the motor: crank motors in the torque table, e-axle motors as electricMotor devices', () => {
    const torque = (c: ReturnType<typeof car>) => (loadVehicle(c.vehicle.files, 'default.pc').sections.mainEngine.torque as number[][]).find((r) => r[0] >= 3000)![1];
    expect(torque(car('full'))).toBeGreaterThan(torque(car('none')) + 50);
    const axle = car('plugin', 'rear_axle', 'FWD');
    expect(loadVehicle(axle.vehicle.files, 'default.pc').devices.some((d) => d.type === 'electricMotor')).toBe(true);
  });
});

import { fixActions } from '../src/engine/solutions';
import { setEngineValue } from '../src/engine';

describe('one-click fixes', () => {
  const preset = (id: string) => ({ ...D, ...(ENGINE_PRESETS.find((p) => p.id === id)!.values as Values) });
  const itemsOf = (v: Values) => engineFeasibility(simulateEngine(v), v);
  const repro: [string, Values][] = [
    ['v6_na_3_5 + turbo 2 bar', { ...preset('v6_na_3_5'), 'ind.aspiration': 'turbo', 'ind.boost': 2 }],
    ['v8_cross_5_0 + twin turbo 2 bar', { ...preset('v8_cross_5_0'), 'ind.aspiration': 'twin_turbo', 'ind.boost': 2 }],
    ['v6_na_3_5 + twin turbo 2.5 bar', { ...preset('v6_na_3_5'), 'ind.aspiration': 'twin_turbo', 'ind.boost': 2.5 }],
    ['over-revved cast engine', { ...D, 'bottom.crank': 'cast', 'bottom.rods': 'cast', 'bottom.pistons': 'cast', 'bottom.stroke': 0.1, 'bottom.sizing': 'boreStroke', 'misc.redline': 8500 }],
    ['detonation', { ...preset('i4_na_1_6'), 'ind.aspiration': 'turbo', 'ind.boost': 2, 'bottom.compression': 12, 'fuel.type': 'gas95' }]
  ];
  it.each(repro)('every offered fix clears its own finding: %s', (_n, v) => {
    const items = itemsOf(v).filter((i) => i.key);
    expect(items.length).toBeGreaterThan(0);
    let offered = 0;
    for (const item of items) {
      const acts = fixActions(item, v);
      expect(acts.length).toBeLessThanOrEqual(3);
      for (const a of acts) {
        offered++;
        const fixed = setEngineValue(v, a.paramId, a.value) as Values;
        expect(itemsOf(fixed).some((i) => i.key === item.key), `${item.label}: ${a.label}`).toBe(false);
        expect(unknownRefs(`"${a.setting}"`)).toEqual([]);
      }
    }
    expect(offered).toBeGreaterThan(0);
  });
  it('switching an NA high-compression engine to boost offers a compression ratio first', () => {
    const v = { ...preset('v6_na_3_5'), 'ind.aspiration': 'turbo', 'ind.boost': 2 };
    const gasket = itemsOf(v).find((i) => i.key === 'headGasket')!;
    const first = fixActions(gasket, v)[0];
    expect(first.paramId).toBe('bottom.compression');
    expect(first.label).toMatch(/^Set Compression ratio to \d+\.\d:1$/);
    expect(Number(first.value)).toBeLessThan(11.3);
  });
  it('an item without a key offers nothing', () => { expect(fixActions({ level: 'warn', label: 'x' }, preset('i4_na_1_6'))).toEqual([]); });
  it('a turbo spools after idle on a big engine (no full boost at 1000 rpm)', () => {
    const t = simulateEngine({ ...preset('v6_na_3_5'), 'ind.aspiration': 'turbo', 'ind.boost': 2 }).turbo!.boostCurve;
    expect(t.find(([r]) => r === 1000)![1]).toBeLessThan(0.5);
    const f = gasket(simulateEngine({ ...preset('v6_na_3_5'), 'ind.aspiration': 'turbo', 'ind.boost': 2 }));
    expect(f.failureRPM!).toBeGreaterThan(1000);
  });
});
