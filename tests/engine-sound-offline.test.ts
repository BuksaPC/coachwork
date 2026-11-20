import { describe, expect, it, vi } from 'vitest';
import { defaultsOf } from '../src/core/params';
import type { Values } from '../src/core/design';
import { engineParamDefs, simulateEngine } from '../src/engine';
import { createSoundModel } from '../src/engine/sound-model';
import { EngineSoundCore, renderEngineSound, syntheticImpulseResponse } from '../src/engine/sound-core';

const defaults = defaultsOf(engineParamDefs);
const make = (over: Values = {}) => { const v = { ...defaults, ...over }; return createSoundModel(simulateEngine(v), v); };
const rms = (a: Float32Array) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
const difference = (a: Float32Array, b: Float32Array) => Math.sqrt(a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0) / a.length);
const sampleRate = 48000;
// Exact FFT-bin alignment: 2048 audio samples per 720-degree cycle, 16 cycles in the FFT.
const rpm = 2812.5, n = 32768, cycleBin = 16;
function render(over: Values = {}, speed = rpm, throttle = 0.7, samples = n) {
  const core = new EngineSoundCore(make(over), sampleRate, { rpm: speed, throttle }, { noise: false, jitter: false });
  core.render(new Float32Array(sampleRate));
  const a = new Float32Array(samples); core.render(a); return a;
}

/** Radix-2 FFT magnitude, independent of the renderer and without an audio device. */
function spectrum(input: Float32Array): Float64Array {
  const real = Float64Array.from(input), imag = new Float64Array(input.length), size = input.length;
  for (let i = 1, j = 0; i < size; i++) {
    let bit = size >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) [real[i], real[j]] = [real[j], real[i]];
  }
  for (let length = 2; length <= size; length *= 2) {
    const angle = -2 * Math.PI / length;
    const wr = Math.cos(angle), wi = Math.sin(angle);
    for (let base = 0; base < size; base += length) {
      let r = 1, im = 0;
      for (let j = 0; j < length / 2; j++) {
        const a = base + j, b = a + length / 2;
        const br = real[b] * r - imag[b] * im, bi = real[b] * im + imag[b] * r;
        real[b] = real[a] - br; imag[b] = imag[a] - bi;
        real[a] += br; imag[a] += bi;
        [r, im] = [r * wr - im * wi, r * wi + im * wr];
      }
    }
  }
  return Float64Array.from(real.subarray(0, size / 2), (r, i) => Math.hypot(r, imag[i]) * 2 / size);
}

describe('offline crank-angle gas/runner synthesis', () => {
  it.each([
    ['I4', {}, 4], ['I5', { 'layout.cylinders': 5 }, 5],
    ['V10', { 'layout.type': 'v', 'layout.cylinders': 10 }, 10],
    ['V12', { 'layout.type': 'v', 'layout.cylinders': 12 }, 12],
    ['single', { 'layout.type': 'single' }, 1],
    ['rotary', { 'layout.type': 'rotary', 'rotary.rotors': 2 }, 4]
  ] as [string, Values, number][])('%s FFT peak is the actual fundamental firing frequency', (_name, values, events) => {
    const fft = spectrum(render({ ...values, 'exh.manifold': 'equal' }));
    let peak = 1;
    for (let i = 2; i < fft.length; i++) if (fft[i] > fft[peak]) peak = i;
    expect(peak * sampleRate / n).toBeCloseTo(rpm / 120 * events, 5);
    expect(fft[peak]).toBeGreaterThan(0.005);
  });

  it.each(['cast', 'equal'])('cross-plane V8 has strong half-order content absent from flat-plane (%s)', manifold => {
    const base = { 'layout.type': 'v', 'layout.cylinders': 8, 'exh.manifold': manifold };
    const cross = spectrum(render({ ...base, 'layout.crank': 'crossplane' }));
    const flat = spectrum(render({ ...base, 'layout.crank': 'flatplane' }));
    expect(cross[cycleBin]).toBeGreaterThan(cross[cycleBin * 8] * 0.04);
    expect(cross[cycleBin]).toBeGreaterThan(flat[cycleBin] * 10 + 0.001);
  });

  it('unequal boxer headers produce rumble; odd-fire V6 produces uneven orders', () => {
    const boxer = { 'layout.type': 'flat', 'layout.cylinders': 4 };
    const unequal = spectrum(render({ ...boxer, 'exh.manifold': 'long' }));
    const equal = spectrum(render({ ...boxer, 'exh.manifold': 'equal' }));
    expect(unequal[cycleBin * 2]).toBeGreaterThan(equal[cycleBin * 2] * 5 + 0.005);
    const v6 = { 'layout.type': 'v', 'layout.cylinders': 6, 'layout.bankAngle': 90, 'exh.manifold': 'equal' };
    const odd = spectrum(render({ ...v6, 'layout.fire': 'odd' }));
    const even = spectrum(render({ ...v6, 'layout.fire': 'even' }));
    expect(odd[cycleBin * 3]).toBeGreaterThan(even[cycleBin * 3] * 2);
  });

  it.each([8000, 44100, 48000, 96000])('is finite/bounded under live controls and extreme configurations at %i Hz', rate => {
    for (const values of [
      { 'layout.type': 'v', 'layout.cylinders': 16, 'ind.aspiration': 'quad_turbo', 'exh.muffler': 'none' },
      { 'layout.type': 'rotary', 'rotary.rotors': 4 },
      { 'layout.type': 'single', 'fuel.type': 'diesel', 'bottom.compression': 22 },
      { 'ind.aspiration': 'roots', 'top.customCam': true, 'top.lift': 0.02, 'top.intakeDuration': 320, 'top.exhaustDuration': 320 }
    ] as Values[]) {
      const model = make(values), core = new EngineSoundCore(model, rate);
      const out = new Float32Array(4096);
      for (let i = 0; i < 12; i++) {
        core.setControls({ rpm: i % 3 === 0 ? 0 : i % 3 === 1 ? model.idle : model.maxRpm * 1.03, throttle: i % 2 });
        core.setControls({ rpm: NaN, throttle: Infinity });
        core.render(out);
        expect(out.every(v => Number.isFinite(v) && Math.abs(v) < 1)).toBe(true);
      }
    }
  });

  it('grows louder from idle to redline, including at a fixed throttle', () => {
    const model = make();
    for (const throttle of [0.4, 1]) {
      expect(rms(render({}, model.redline, throttle))).toBeGreaterThan(rms(render({}, model.idle, throttle)) * 1.2);
    }
    expect(rms(render({}, model.redline, 1))).toBeGreaterThan(rms(render({}, model.idle, 0.1)) * 3);
  });

  it('is deterministic and independent of render block size, and settles to silence at zero rpm', () => {
    const model = make({ 'ind.aspiration': 'turbo' });
    const controls = { rpm: 3200, throttle: 0.85 };
    const whole = renderEngineSound(model, controls, 8192);
    const core = new EngineSoundCore(model, sampleRate, controls);
    const blocks = new Float32Array(8192);
    for (let i = 0; i < blocks.length; i += 128) core.render(blocks.subarray(i, i + 128));
    expect(blocks).toEqual(whole);
    core.setControls({ rpm: 0, throttle: 0 });
    core.render(new Float32Array(sampleRate * 3));
    core.render(blocks);
    expect(rms(blocks)).toBeLessThan(1e-6);
  });

  it('geometry, compression and cam settings change chamber volume/valve flow rather than oscillator harmonics', () => {
    const stock = make();
    const tuned = make({ 'bottom.sizing': 'boreStroke', 'bottom.bore': 0.1, 'bottom.stroke': 0.1, 'bottom.customRod': true, 'bottom.rodLength': 0.2, 'bottom.compression': 14,
      'top.customCam': true, 'top.intakeDuration': 300, 'top.exhaustDuration': 310, 'top.lift': 0.016, 'top.lsa': 105 });
    expect(tuned.volume[0]).toBeCloseTo(tuned.sweptVolume / 13, 9);
    expect(tuned.volume[1024] - tuned.volume[0]).toBeCloseTo(tuned.sweptVolume, 9);
    expect(tuned.volume[0]).not.toBeCloseTo(stock.volume[0], 7);
    expect(tuned.exhaustArea[700]).not.toBe(stock.exhaustArea[700]);
    expect(rms(render({ 'fuel.type': 'diesel', 'bottom.compression': 17 }))).toBeGreaterThan(0.005);
    expect(difference(render(), render({ 'top.cam': 'race' }))).toBeGreaterThan(0.005);
  });

  it('runner length, collector, pipe diameter, catalysts, muffler and intake type change rendered audio', () => {
    const stock = render();
    for (const values of [
      { 'exh.manifold': 'long', 'exh.primaryLength': 1.2 }, { 'exh.manifold': 'long', 'exh.collector': 'tri_y' },
      { 'exh.diameter': 0.1 }, { 'exh.manifold': 'long', 'exh.primaryDiameter': 0.065 },
      { 'exh.cats': 4 }, { 'exh.muffler': 'none', 'exh.cats': 0 },
      { 'intake.type': 'itb', 'intake.runner': 0.8 }
    ] as Values[]) expect(difference(stock, render(values))).toBeGreaterThan(0.0001);
    const ir = syntheticImpulseResponse(sampleRate, 0.055);
    expect(ir.filter(v => v !== 0).length).toBe(10);
    expect(ir.length).toBeLessThanOrEqual(sampleRate * 0.012);
  });

  it('adds turbo whine, lift-off BOV/surge flutter, and mechanically driven blower whine', () => {
    const turbo = make({ 'ind.aspiration': 'turbo', 'ind.boost': 1.5, 'ind.bov': true });
    const controls = { rpm: 5000, throttle: 1 };
    const core = new EngineSoundCore(turbo, sampleRate, controls);
    const dry = new EngineSoundCore({ ...turbo, turbo: null }, sampleRate, controls);
    const a = new Float32Array(12000), b = new Float32Array(12000);
    core.render(new Float32Array(sampleRate * 2)); dry.render(new Float32Array(sampleRate * 2));
    core.render(a); dry.render(b);
    expect(difference(a, b)).toBeGreaterThan(0.001);
    core.setControls({ throttle: 0 }); dry.setControls({ throttle: 0 });
    core.render(a); dry.render(b);
    expect(difference(a, b)).toBeGreaterThan(0.001);
    const surge = new EngineSoundCore({ ...turbo, turbo: { ...turbo.turbo!, bov: false } }, sampleRate, controls);
    surge.render(new Float32Array(sampleRate * 2 + 12000)); surge.setControls({ throttle: 0 }); surge.render(b);
    expect(difference(a, b)).toBeGreaterThan(0.001);
    const blower = make({ 'ind.aspiration': 'roots' });
    expect(difference(renderEngineSound(blower, controls, 12000), renderEngineSound({ ...blower, superchargerRatio: 0 }, controls, 12000))).toBeGreaterThan(0.001);
  });

  it('stays below 15% of a core for a warmed 16-cylinder 48 kHz renderer', () => {
    const model = make({ 'layout.type': 'v', 'layout.cylinders': 16, 'ind.aspiration': 'quad_turbo', 'exh.muffler': 'none' });
    const core = new EngineSoundCore(model, sampleRate, { rpm: model.redline, throttle: 1 });
    const out = new Float32Array(sampleRate);
    core.render(out); core.render(out);
    // Best of three avoids unrelated scheduler pauses in a concurrent full-suite run.
    let best = Infinity;
    for (let i = 0; i < 3; i++) { const start = performance.now(); core.render(out); best = Math.min(best, performance.now() - start); }
    expect(best).toBeLessThan(150);
  });
});

it('the registered AudioWorklet processor renders the same core and stops on its port message', async () => {
  type Message = { data: { controls?: { rpm: number; throttle: number }; stop?: boolean } };
  class ProcessorBase { port = { onmessage: null as null | ((event: Message) => void) }; }
  let Processor: (new (options: unknown) => ProcessorBase & { process(inputs: unknown[], outputs: Float32Array[][]): boolean }) | undefined;
  vi.stubGlobal('AudioWorkletProcessor', ProcessorBase);
  vi.stubGlobal('sampleRate', sampleRate);
  vi.stubGlobal('registerProcessor', (_name: string, constructor: typeof Processor) => { Processor = constructor; });
  try {
    await import('../src/engine/sound-worklet');
    const model = make(), controls = { rpm: 3000, throttle: 0.75 };
    const processor = new Processor!({ processorOptions: { model, controls } });
    const core = new EngineSoundCore(model, sampleRate, controls);
    const actual = new Float32Array(128), expected = new Float32Array(128);
    expect(processor.process([], [[actual]])).toBe(true); core.render(expected);
    expect(actual).toEqual(expected);
    const next = { rpm: 5000, throttle: 1 };
    processor.port.onmessage!({ data: { controls: next } }); core.setControls(next);
    processor.process([], [[actual]]); core.render(expected);
    expect(actual).toEqual(expected);
    processor.port.onmessage!({ data: { stop: true } });
    expect(processor.process([], [[actual]])).toBe(false);
    expect(actual.every(v => v === 0)).toBe(true);
  } finally { vi.unstubAllGlobals(); }
});
