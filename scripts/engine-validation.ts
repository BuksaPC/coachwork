/** Reproducible report. See docs/engine.md for the Node command; --gaps emits only JSON. */
import { BLIND_ENGINES, BLIND_POWER_RPM } from '../tests/engine-real-fixtures';
import { simulateEngine } from '../src/engine/sim';
import { engineParamDefs } from '../src/engine/params';
import { ENGINE_PRESETS } from '../src/engine/presets';
import { defaultsOf } from '../src/core/params';
import { MORE_ENGINES } from '../tests/engine-real-more';
import type { Values } from '../src/core/design';
const blind = BLIND_ENGINES;
const gapOnly = process.argv.includes('--gaps');
const log = (...v: unknown[]) => { if (!gapOnly) console.log(...v); };
const allGaps: Record<string, string[]> = {};
const defaults = defaultsOf(engineParamDefs);
const engines = [...blind.map(([name, kw, nm, hw], i) => ({ name, kw, nm, hw, pkRpm: BLIND_POWER_RPM[i], band: undefined as [number, number] | undefined })), ...MORE_ENGINES];
export const torqueAt = (curve: [number, number][], rpm: number) => {
  const i = curve.findIndex(p => p[0] >= rpm);
  if (i < 1) return 0;
  const [r, t] = curve[i - 1], [r1, t1] = curve[i];
  return t + (t1 - t) * (rpm - r) / (r1 - r);
};
let passed = 0, checks = 0;
log('| Engine | Real kW/Nm | Model kW/Nm | Error % kW/Nm | Peak rpm real/model | Band minimum | Gaps |');
log('|---|---:|---:|---:|---:|---:|---|');
for (const e of engines) {
  const s = simulateEngine({ ...defaults, 'bottom.sizing': 'boreStroke', ...e.hw } as Values);
  const kw = s.peakPower.kw / e.kw, nm = s.peakTorque.nm / e.nm;
  const gaps = [];
  for (const [key, ok] of [['kW', kw > 0.9 && kw < 1.1], ['Nm', nm > 0.9 && nm < 1.1], ['mech', !s.warnings.some(w => /mechanical limit|bottom end is only good|exceeds what this block/.test(w))]] as const) { checks++; if (ok) passed++; else gaps.push(key); }
  let band = 1;
  const shaped = e.band && (e.hw['fuel.type'] === 'diesel' || e.hw['ind.aspiration'] && !/roots|screw|centrifugal/.test(String(e.hw['ind.aspiration'])));
  if (shaped) {
    for (let r = e.band![0];r <= e.band![1];r += 100) band = Math.min(band, torqueAt(s.torqueCurve, r) / e.nm);
    checks++; if (band > .85) passed++; else gaps.push('band');
  }
  checks++; if (Math.abs(s.peakPower.rpm / e.pkRpm - 1) <= .12) passed++; else gaps.push('rpm');
  if (gaps.length) allGaps[e.name] = gaps;
  log(`| ${e.name} | ${e.kw}/${e.nm} | ${s.peakPower.kw}/${s.peakTorque.nm} | ${((kw - 1) * 100).toFixed(1)}/${((nm - 1) * 100).toFixed(1)} | ${e.pkRpm || '—'}/${s.peakPower.rpm} | ${shaped ? (band * 100).toFixed(1) + '%' : '—'} | ${gaps.join(', ')} |`);
}
if (gapOnly) { console.log(JSON.stringify(allGaps, null, 2)); }
log(`Hardware checks: ${passed}/${checks} (${(passed / checks * 100).toFixed(1)}%)`);
log('\nPresets:');
for (const p of ENGINE_PRESETS.filter(p => p.values.type !== 'electric')) {
  const s = simulateEngine(p.values); const k = s.peakPower.kw / p.reference.kw, n = s.peakTorque.nm / p.reference.nm;
  log(`${Math.abs(k - 1) <= .1 + 1e-10 && Math.abs(n - 1) <= .1 + 1e-10 ? 'OK' : 'FAIL'} ${p.id} ${s.peakPower.kw}/${s.peakTorque.nm} ${(100 * (k - 1)).toFixed(1)}/${(100 * (n - 1)).toFixed(1)}% ${s.warnings.length ? 'WARN ' + s.warnings.join('; ') : ''}`);
}
const v = { ...defaults, 'ind.aspiration': 'turbo' };
for (let i = 0;i < 50;i++) simulateEngine(v);
const start = performance.now(); for (let i = 0;i < 500;i++) simulateEngine(v);
log(`Mean turbo simulateEngine: ${((performance.now() - start) / 500).toFixed(3)} ms`);
