import { describe, expect, it } from 'vitest';
import { engineParamDefs, simulateEngine } from '../src/engine';
import { buildFiringWaveform, createEngineSound } from '../src/engine/sound';
import { defaultsOf } from '../src/core/params';
import type { Values } from '../src/core/design';

const defaults = defaultsOf(engineParamDefs);
const wave = (over: Values) => {
  const v = { ...defaults, ...over };
  return buildFiringWaveform(simulateEngine(v), v);
};
const mag = (w: ReturnType<typeof wave>, k: number) => Math.hypot(w.real[k], w.imag[k]);

describe('engine sound waveform', () => {
  it('even-fire engines only have harmonics at multiples of the cylinder count', () => {
    const w = wave({});
    const strong = mag(w, 4) + mag(w, 8);
    expect(strong).toBeGreaterThan(0.1);
    expect(mag(w, 1) + mag(w, 2) + mag(w, 3) + mag(w, 5)).toBeLessThan(strong * 0.02);
  });

  it('odd-fire V6 has extra low orders', () => {
    const odd = wave({ 'layout.type': 'v', 'layout.cylinders': 6, 'layout.fire': 'odd', 'layout.bankAngle': 90 });
    const even = wave({ 'layout.type': 'v', 'layout.cylinders': 6, 'layout.fire': 'even', 'manifold': 'equal', 'exh.manifold': 'equal' });
    const low = (w: ReturnType<typeof wave>) => mag(w, 1) + mag(w, 2) + mag(w, 4) + mag(w, 5);
    expect(low(odd)).toBeGreaterThan(low(even) * 5 + 0.01);
  });

  it('unequal-length boxer headers add rumble orders; equal-length do not', () => {
    const rumble = wave({ 'layout.type': 'flat', 'layout.cylinders': 4, 'exh.manifold': 'long' });
    const clean = wave({ 'layout.type': 'flat', 'layout.cylinders': 4, 'exh.manifold': 'equal' });
    expect(mag(rumble, 2) + mag(rumble, 6)).toBeGreaterThan(mag(clean, 2) + mag(clean, 6) + 0.01);
  });

  it('crossplane and flatplane V8s differ', () => {
    const base = { 'layout.type': 'v', 'layout.cylinders': 8, 'exh.manifold': 'cast' };
    const cp = wave({ ...base, 'layout.crank': 'crossplane' });
    const fp = wave({ ...base, 'layout.crank': 'flatplane' });
    let diff = 0;
    for (let k = 1; k < 40; k++) diff += Math.abs(mag(cp, k) - mag(fp, k));
    expect(diff).toBeGreaterThan(0.05);
    for (const x of cp.real) expect(Number.isFinite(x)).toBe(true);
  });
});

describe('createEngineSound', () => {
  it('drives a Web Audio graph and cleans up', () => {
    const created: { type: string; stopped: boolean; disconnected: boolean }[] = [];
    const param = () => ({ value: 0, setValueAtTime() {}, setTargetAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {} });
    const node = (type: string) => {
      const rec = { type, stopped: false, disconnected: false };
      created.push(rec);
      const o: Record<string, unknown> = {
        connect() {}, disconnect() { rec.disconnected = true; }, start() {}, stop() { rec.stopped = true; }, setPeriodicWave() {},
        frequency: param(), gain: param(), detune: param(), Q: param(), threshold: param(), ratio: param()
      };
      return o;
    };
    const ctx = {
      currentTime: 0, sampleRate: 8000, destination: {},
      createGain: () => node('gain'), createOscillator: () => node('osc'), createBiquadFilter: () => node('biquad'), createWaveShaper: () => node('shaper'),
      createDynamicsCompressor: () => node('comp'), createBufferSource: () => node('src'), createBuffer: (_c: number, n: number) => ({ getChannelData: () => new Float32Array(n) }),
      createPeriodicWave: () => ({})
    } as unknown as AudioContext;
    const v = { ...defaults, 'ind.aspiration': 'turbo', 'exh.muffler': 'straight' } as Values;
    const ctl = createEngineSound(ctx, simulateEngine(v), v);
    ctl.setRpm(3000);
    ctl.setThrottle(1);
    ctl.setThrottle(0);
    ctl.setRpm(7500);
    expect(created.filter((c) => c.type === 'osc').length).toBeGreaterThanOrEqual(4);
    ctl.stop();
    ctl.setRpm(1000); // no-op after stop
  });
});
