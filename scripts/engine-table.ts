import { ENGINE_PRESETS, simulateEngine } from '../src/engine/index';
for (const p of ENGINE_PRESETS) {
  const t0 = performance.now();
  const s = simulateEngine(p.values);
  const dt = performance.now() - t0;
  console.log(p.label.padEnd(30), `${s.peakPower.kw.toFixed(0)}kW@${s.peakPower.rpm}`.padEnd(14), `${s.peakTorque.nm.toFixed(0)}Nm@${s.peakTorque.rpm}`.padEnd(14), `${s.massKg}kg`.padEnd(9), `rel${s.reliability}`.padEnd(7), `bsfc${s.bsfcMin}`.padEnd(8), `${dt.toFixed(1)}ms`, `idle${s.idleRPM}`);
  if ((globalThis as any).process.argv[2]) console.log('   ', s.warnings.join(' | '));
}
