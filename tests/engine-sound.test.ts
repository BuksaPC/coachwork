import { afterEach, describe, expect, it, vi } from 'vitest';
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

  it('odd-fire V6 has extra orders (3, 9) that even-fire lacks', () => {
    const base = { 'layout.type': 'v', 'layout.cylinders': 6, 'layout.bankAngle': 90, 'exh.manifold': 'equal' };
    const odd = wave({ ...base, 'layout.fire': 'odd' });
    const even = wave({ ...base, 'layout.fire': 'even' });
    const low = (w: ReturnType<typeof wave>) => mag(w, 3) + mag(w, 9);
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

type FakeNode = { connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn>; gain: { value: number; setTargetAtTime: ReturnType<typeof vi.fn>; cancelScheduledValues: ReturnType<typeof vi.fn> }; onaudioprocess: ((e: { outputBuffer: { getChannelData: () => Float32Array } }) => void) | null };
function audioContext() {
  const node = (): FakeNode => ({ connect: vi.fn(), disconnect: vi.fn(), gain: { value: 0, setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn() }, onaudioprocess: null });
  const gain = node(), script = node();
  const ctx = { currentTime: 0, sampleRate: 48000, state: 'running', destination: {}, createGain: vi.fn(() => gain), createScriptProcessor: vi.fn(() => script) };
  return { ctx, gain, script, context: ctx as unknown as AudioContext };
}
const spec = () => simulateEngine(defaults);
const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };

describe('createEngineSound', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('renders the gas core through ScriptProcessor and fades/disconnects exactly once', () => {
    vi.useFakeTimers();
    const a = audioContext();
    const ctl = createEngineSound(a.context, spec(), defaults);
    expect(a.ctx.createScriptProcessor).toHaveBeenCalledWith(1024, 0, 1);
    expect(a.script.connect).toHaveBeenCalledWith(a.gain);
    ctl.setRpm(3000); ctl.setThrottle(1); ctl.setThrottle(0); ctl.setRpm(7500);
    ctl.setRpm(NaN); ctl.setThrottle(Infinity);
    const output = new Float32Array(4096);
    a.script.onaudioprocess!({ outputBuffer: { getChannelData: () => output } });
    expect(output.some(v => v !== 0)).toBe(true);
    expect(output.every(v => Number.isFinite(v) && Math.abs(v) < 1)).toBe(true);
    ctl.stop(); ctl.stop(); ctl.setRpm(1000);
    expect(a.gain.gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 0, 0.012);
    vi.runAllTimers();
    expect(a.script.onaudioprocess).toBeNull();
    expect(a.script.disconnect).toHaveBeenCalledTimes(1);
    expect(a.gain.disconnect).toHaveBeenCalledTimes(1);
  });

  function workletFixture(loading: Promise<void>) {
    const a = audioContext();
    const port = { postMessage: vi.fn(), close: vi.fn() };
    const node = { port, connect: vi.fn(), disconnect: vi.fn(), onprocessorerror: null as null | (() => void) };
    const constructor = vi.fn(function () { return node; });
    vi.stubGlobal('AudioWorkletNode', constructor);
    const addModule = vi.fn(() => loading);
    Object.assign(a.ctx, { audioWorklet: { addModule } });
    return { ...a, node, constructor, addModule };
  }

  it('uses the worklet, sends current controls during loading, and closes its port on stop', async () => {
    vi.useFakeTimers();
    const a = workletFixture(Promise.resolve());
    const ctl = createEngineSound(a.context, spec(), defaults);
    ctl.setRpm(3300); ctl.setThrottle(0.8);
    await flush();
    expect(a.addModule).toHaveBeenCalledTimes(1);
    expect(a.constructor).toHaveBeenCalledWith(a.context, 'coachwork-engine', expect.objectContaining({
      processorOptions: expect.objectContaining({ controls: { rpm: 3300, throttle: 0.8 } })
    }));
    expect(a.ctx.createScriptProcessor).not.toHaveBeenCalled();
    ctl.setThrottle(0.2);
    expect(a.node.port.postMessage).toHaveBeenLastCalledWith({ controls: { rpm: 3300, throttle: 0.2 } });
    ctl.stop(); vi.runAllTimers();
    expect(a.node.port.postMessage).toHaveBeenLastCalledWith({ stop: true });
    expect(a.node.port.close).toHaveBeenCalledTimes(1);
    expect(a.node.disconnect).toHaveBeenCalledTimes(1);
    expect(a.node.onprocessorerror).toBeNull();
  });

  it('does not start late after a stop while addModule is pending', async () => {
    vi.useFakeTimers();
    let resolve!: () => void;
    const a = workletFixture(new Promise<void>(r => { resolve = r; }));
    const ctl = createEngineSound(a.context, spec(), defaults);
    ctl.stop(); resolve(); await flush(); vi.runAllTimers();
    expect(a.constructor).not.toHaveBeenCalled();
    expect(a.ctx.createScriptProcessor).not.toHaveBeenCalled();
    expect(a.gain.disconnect).toHaveBeenCalledTimes(1);
  });

  it('falls back when module loading fails', async () => {
    vi.useFakeTimers();
    const a = workletFixture(Promise.reject(new Error('worklets unavailable')));
    const ctl = createEngineSound(a.context, spec(), defaults);
    await flush();
    expect(a.ctx.createScriptProcessor).toHaveBeenCalledTimes(1);
    ctl.stop(); vi.runAllTimers();
  });

  it('falls back once after a processor error and reuses the module on the same context', async () => {
    vi.useFakeTimers();
    const a = workletFixture(Promise.resolve());
    const ctl = createEngineSound(a.context, spec(), defaults);
    await flush();
    a.node.onprocessorerror!();
    expect(a.ctx.createScriptProcessor).toHaveBeenCalledTimes(1);
    expect(a.node.port.close).toHaveBeenCalledTimes(1);
    ctl.stop(); vi.runAllTimers();
    const next = createEngineSound(a.context, spec(), defaults);
    await flush();
    expect(a.addModule).toHaveBeenCalledTimes(1);
    next.stop(); vi.runAllTimers();
  });
});
