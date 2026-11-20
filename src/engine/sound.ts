/**
 * Portions derived from engine-sim by AngeTheGreat (Ange Yaghi), MIT
 *
 * Copyright 2022 AngeTheGreat (Ange Yaghi)
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */
/** WebAudio lifetime/transport only; the exact same device-free gas renderer is used offline and in both backends. */
import type { EngineSpec } from '../core/contracts';
import type { Values } from '../core/design';
import { createElectricSound } from './electric-sound';
import { createSoundModel } from './sound-model';
import { EngineSoundCore, type SoundControls } from './sound-core';
import workletUrl from './sound-worklet.ts?worker&url';

export interface EngineSoundController {
  setRpm(rpm: number): void;
  setThrottle(throttle: number): void;
  stop(): void;
}
export interface FiringWaveform {
  /** Fourier series of one 720-degree cycle: real[k] cos(k w t) + imag[k] sin(k w t), w = 2 pi rpm / 120. */
  real: Float32Array;
  imag: Float32Array;
  pulses: { deg: number; cyl: number; amp: number }[];
}

/** Compatibility timing diagnostic at 3000 rpm; transport is a time delay in the live renderer. */
export function firingPulses(spec: EngineSpec, values: Values): FiringWaveform['pulses'] {
  return createSoundModel(spec, values).voices.map(v => ({ deg: (v.phase + v.length / 520 * 18000) % 720, cyl: v.cylinder, amp: 1 }));
}

/** Compatibility Fourier view, now sampled from settled chamber/runner flow rather than artificial pressure pulses. */
export function buildFiringWaveform(spec: EngineSpec, values: Values, kind: 'exhaust' | 'intake' = 'exhaust', harmonics = 192): FiringWaveform {
  const model = createSoundModel(spec, values);
  if (kind === 'intake') { model.exhaustGain = 0; model.intakeGain = 1; }
  else model.intakeGain = 0;
  model.turbo = null;
  model.superchargerRatio = 0;
  const sampleRate = 48000, rpm = 3000, length = sampleRate * 120 / rpm;
  const core = new EngineSoundCore(model, sampleRate, { rpm, throttle: 0.7 }, { noise: false, jitter: false, smoothControls: false });
  core.render(new Float32Array(length * 30));
  const data = new Float32Array(length);
  core.render(data);
  let peak = 0;
  for (const value of data) peak = Math.max(peak, Math.abs(value));
  // PeriodicWave historically normalizes the preview; retain a unit-peak Fourier diagnostic.
  const normalization = peak > 0 ? 1 / peak : 1;
  const h = Math.max(0, Math.min(Number.isFinite(harmonics) ? Math.floor(harmonics) : 192, length / 2 - 1));
  const real = new Float32Array(h + 1), imag = new Float32Array(h + 1);
  for (let k = 1; k <= h; k++) {
    let a = 0, b = 0;
    for (let n = 0; n < length; n++) {
      const angle = 2 * Math.PI * k * n / length;
      a += data[n] * Math.cos(angle);
      b += data[n] * Math.sin(angle);
    }
    real[k] = normalization * 2 * a / length;
    imag[k] = normalization * 2 * b / length;
  }
  return { real, imag, pulses: firingPulses(spec, values) };
}

const modules = new WeakMap<AudioContext, Promise<void>>();
export function createEngineSound(ctx: AudioContext, spec: EngineSpec, values: Values): EngineSoundController {
  if (spec.electric) return createElectricSound(ctx, spec);
  const model = createSoundModel(spec, values);
  const controls: SoundControls = { rpm: spec.idleRPM, throttle: 0 };
  const master = ctx.createGain();
  master.gain.value = 0;
  master.connect(ctx.destination);
  let worklet: AudioWorkletNode | null = null;
  let script: ScriptProcessorNode | null = null;
  let core: EngineSoundCore | null = null;
  let stopped = false;
  const fadeIn = () => master.gain.setTargetAtTime(0.8, ctx.currentTime, 0.025);
  const releaseWorklet = () => {
    if (!worklet) return;
    worklet.onprocessorerror = null;
    worklet.port.postMessage({ stop: true });
    worklet.port.close();
    worklet.disconnect();
    worklet = null;
  };
  const fallback = () => {
    if (stopped || script || ctx.state === 'closed') return;
    releaseWorklet();
    core = new EngineSoundCore(model, ctx.sampleRate, controls);
    script = ctx.createScriptProcessor(1024, 0, 1);
    script.onaudioprocess = event => {
      const output = event.outputBuffer.getChannelData(0);
      core?.render(output);
    };
    script.connect(master);
    fadeIn();
  };
  if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
    let loading = modules.get(ctx);
    if (!loading) {
      loading = ctx.audioWorklet.addModule(workletUrl);
      modules.set(ctx, loading);
      void loading.catch(() => modules.delete(ctx));
    }
    void loading.then(() => {
      // Stop/unmount while addModule is pending must never create a late sound source.
      if (stopped || ctx.state === 'closed') return;
      worklet = new AudioWorkletNode(ctx, 'coachwork-engine', {
        numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1],
        processorOptions: { model, controls: { ...controls } }
      });
      worklet.onprocessorerror = fallback;
      worklet.connect(master);
      fadeIn();
    }).catch(fallback);
  } else fallback();
  const update = () => {
    core?.setControls(controls);
    worklet?.port.postMessage({ controls: { ...controls } });
  };
  return {
    setRpm(rpm): void {
      if (stopped || !Number.isFinite(rpm)) return;
      controls.rpm = Math.max(0, Math.min(rpm, spec.maxRPM * 1.05));
      update();
    },
    setThrottle(throttle): void {
      if (stopped || !Number.isFinite(throttle)) return;
      controls.throttle = Math.max(0, Math.min(1, throttle));
      update();
    },
    stop(): void {
      if (stopped) return;
      stopped = true;
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setTargetAtTime(0, ctx.currentTime, 0.012);
      setTimeout(() => {
        releaseWorklet();
        if (script) { script.onaudioprocess = null; script.disconnect(); script = null; }
        core = null;
        master.disconnect();
      }, 80);
    }
  };
}
