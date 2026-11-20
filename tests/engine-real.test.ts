import { simulateEngine, engineParamDefs } from '../src/engine';
import { defaultsOf } from '../src/core/params';
const I4 = { 'layout.type': 'inline', 'layout.cylinders': 4 }, I6 = { 'layout.type': 'inline', 'layout.cylinders': 6 };
export const BLIND_ENGINES: [string, number, number, Record<string, unknown>][] = [
  ['Toyota 2JZ-GTE 3.0 I6 (US Supra)', 239, 427, { ...I6, 'bottom.bore': .086, 'bottom.stroke': .086, 'bottom.compression': 8.5, 'ind.aspiration': 'sequential', 'ind.turboSize': .046, 'ind.boost': .9, 'top.vvt': 'intake', 'fuel.system': 'port', 'misc.redline': 6800 }],
  ['Honda K20C1 2.0T (Civic Type R FK8)', 228, 400, { ...I4, 'bottom.bore': .086, 'bottom.stroke': .0859, 'bottom.compression': 9.8, 'ind.aspiration': 'turbo', 'ind.turboSize': .048, 'ind.boost': 1.6, 'top.vvt': 'both', 'top.vvl': true, 'fuel.system': 'direct', 'fuel.type': 'gas98', 'misc.redline': 7000 }],
  ['Mazda SkyActiv-G 2.0 (MX-5 ND2)', 135, 205, { ...I4, 'bottom.bore': .0835, 'bottom.stroke': .0912, 'bottom.compression': 13.0, 'top.vvt': 'both', 'fuel.system': 'direct', 'exh.manifold': 'long', 'misc.redline': 7500 }],
  ['Ford 5.0 Coyote Gen 3 (Mustang GT 2018)', 343, 569, { 'top.springs': 'stiff', 'top.cam': 'sport', 'exh.manifold': 'short', 'exh.diameter': .064, 'misc.tune': .92, 'layout.type': 'v', 'layout.cylinders': 8, 'layout.bankAngle': 90, 'bottom.bore': .0922, 'bottom.stroke': .0927, 'bottom.compression': 12.0, 'top.vvt': 'both', 'fuel.system': 'port_direct', 'misc.redline': 7500 }],
  ['BMW S58 3.0 twin-turbo I6 (M3 Competition)', 375, 650, { 'top.springs': 'stiff', 'top.cam': 'sport', 'exh.diameter': .07, 'misc.tune': .95, 'ind.intercooler': 'water_air', ...I6, 'bottom.bore': .084, 'bottom.stroke': .090, 'bottom.compression': 9.3, 'ind.aspiration': 'twin_turbo', 'ind.turboSize': .046, 'ind.boost': 1.7, 'top.vvt': 'both', 'top.vvl': true, 'fuel.system': 'direct', 'fuel.type': 'gas98', 'misc.redline': 7200 }],
  ['Porsche 4.0 flat-6 (992 GT3)', 375, 470, { 'top.springs': 'race', 'exh.diameter': .07, 'misc.tune': .97, 'bottom.rods': 'titanium', 'layout.type': 'flat', 'layout.cylinders': 6, 'bottom.bore': .102, 'bottom.stroke': .0815, 'bottom.compression': 13.3, 'top.vvt': 'both', 'top.cam': 'race', 'intake.type': 'itb', 'fuel.system': 'direct', 'fuel.type': 'gas98', 'exh.manifold': 'equal', 'misc.lube': 'dry', 'misc.redline': 9000 }],
  ['VW 2.0 TDI EA288 150 PS', 110, 340, { 'ind.vgt': true, ...I4, 'bottom.bore': .081, 'bottom.stroke': .0955, 'bottom.compression': 16.2, 'ind.aspiration': 'turbo', 'ind.turboSize': .040, 'ind.boost': 1.5, 'fuel.system': 'direct', 'fuel.type': 'diesel', 'misc.redline': 4800 }],
  ['Mercedes-AMG M139 2.0T (A45 S)', 310, 500, { 'bottom.pistons': 'forged', 'top.springs': 'stiff', 'top.cam': 'sport', 'exh.diameter': .07, 'misc.tune': .95, 'ind.intercooler': 'water_air', ...I4, 'bottom.bore': .083, 'bottom.stroke': .092, 'bottom.compression': 9.0, 'ind.aspiration': 'twin_scroll', 'ind.turboSize': .052, 'ind.boost': 2.1, 'top.vvt': 'both', 'top.vvl': true, 'fuel.system': 'port_direct', 'fuel.type': 'gas98', 'misc.redline': 7200 }],
  ['Lamborghini 5.2 V10 (Huracán EVO)', 470, 600, { 'top.springs': 'race', 'exh.diameter': .07, 'misc.tune': .95, 'bottom.rods': 'titanium', 'layout.type': 'v', 'layout.cylinders': 10, 'layout.bankAngle': 90, 'bottom.bore': .0845, 'bottom.stroke': .0928, 'bottom.compression': 12.7, 'top.vvt': 'both', 'top.cam': 'sport', 'fuel.system': 'port_direct', 'fuel.type': 'gas98', 'exh.manifold': 'equal', 'misc.lube': 'dry', 'misc.redline': 8500 }],
  ['Nissan VR38DETT 3.8 V6 (GT-R 2017)', 419, 632, { 'top.springs': 'stiff', 'top.cam': 'sport', 'exh.diameter': .07, 'misc.tune': .93, 'layout.type': 'v', 'layout.cylinders': 6, 'layout.bankAngle': 60, 'bottom.bore': .0955, 'bottom.stroke': .0884, 'bottom.compression': 9.0, 'ind.aspiration': 'twin_turbo', 'ind.turboSize': .050, 'ind.boost': 1.0, 'top.vvt': 'intake', 'fuel.system': 'port', 'fuel.type': 'gas98', 'misc.redline': 7100 }],
  ['Honda F20C 2.0 (S2000 AP1)', 177, 208, { 'layout.type': 'inline', 'layout.cylinders': 4, 'bottom.bore': .087, 'bottom.stroke': .084, 'bottom.compression': 11.7, 'bottom.pistons': 'forged', 'top.vvl': true, 'top.cam': 'sport', 'top.springs': 'stiff', 'fuel.system': 'port', 'fuel.type': 'gas98', 'exh.manifold': 'equal', 'misc.redline': 9000 }],
  ['Toyota 1GD-FTV 2.8 diesel (Hilux)', 150, 500, { 'ind.vgt': true, 'layout.type': 'inline', 'layout.cylinders': 4, 'bottom.bore': .092, 'bottom.stroke': .1036, 'bottom.compression': 15.6, 'ind.aspiration': 'turbo', 'ind.turboSize': .042, 'ind.boost': 1.6, 'fuel.system': 'direct', 'fuel.type': 'diesel', 'misc.redline': 4400 }],
];
/** Torque plateau of modern turbo engines: [name in BLIND_ENGINES, rpm where the published plateau starts]. */
export const PLATEAUS: [string, number][] = [
  ['BMW S58 3.0 twin-turbo I6 (M3 Competition)', 2750],
  ['Honda K20C1 2.0T (Civic Type R FK8)', 2500],
  ['VW 2.0 TDI EA288 150 PS', 1750],
  ['Nissan VR38DETT 3.8 V6 (GT-R 2017)', 3300],
  ['Toyota 1GD-FTV 2.8 diesel (Hilux)', 1600],
];
import { describe, expect, it } from 'vitest';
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
