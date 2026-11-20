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
/** Device-free, deterministic gas-flow and audio renderer. No DOM, clocks, allocations in render(), or WebAudio nodes. */
import type { SoundModel } from './sound-model';
export interface SoundControls { rpm: number; throttle: number }
export interface SoundOptions { seed?: number; noise?: boolean; jitter?: boolean; smoothControls?: boolean }
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
const GAMMA = 1.34;
const CV = 287 / (GAMMA - 1);
const ATM = 101325;
const lookup = (table: Float32Array, index: number): number => {
  const i = index | 0;
  return table[i] + (table[i + 1] - table[i]) * (index - i);
};

/** Fixed, fractional transport delay; lengths are converted using hot-exhaust sound speed, not rpm offsets. */
class Delay {
  private readonly data: Float32Array;
  private offset = 0;
  private readonly fraction: number;
  constructor(samples: number) {
    samples = Math.max(1, samples);
    this.data = new Float32Array(Math.floor(samples) + 2);
    this.fraction = samples - Math.floor(samples);
  }
  tick(value: number): number {
    const b = this.data;
    b[this.offset] = value;
    const next = (this.offset + 1) % b.length;
    const later = (next + 1) % b.length;
    const out = b[later] * (1 - this.fraction) + b[next] * this.fraction;
    this.offset = next;
    return out;
  }
}

/** Short sparse FIR: direct arrival plus procedurally generated damped pipe/room reflections. No wav assets. */
export function syntheticImpulseResponse(sampleRate: number, diameter: number): Float32Array {
  const ir = new Float32Array(Math.ceil(sampleRate * 0.012));
  ir[0] = 0.78;
  for (let i = 1; i <= 9; i++) {
    const time = 0.00045 * i + 0.000075 * i * i * diameter / 0.055;
    const index = Math.min(ir.length - 1, Math.round(time * sampleRate));
    ir[index] += 0.15 * Math.exp(-i * 0.27) * Math.cos(i * 1.7);
  }
  return ir;
}

export class EngineSoundCore {
  private readonly rate: number;
  private readonly dt: number;
  private readonly mass: Float64Array;
  private readonly energy: Float64Array;
  private readonly oldVolume: Float64Array;
  private readonly delays: Delay[];
  private readonly collectors: Delay[];
  private readonly bankFlow: Float64Array;
  private readonly bankPressure: Float64Array;
  private readonly bankPrevious: Float64Array;
  private readonly bankNext: Float64Array;
  private readonly intakeDelay: Delay;
  private readonly irHistory: Float32Array;
  private readonly taps: { offset: number; gain: number }[];
  private irOffset = 0;
  private readonly jitterHistory = new Float32Array(16);
  private jitterOffset = 0;
  private jitterNoise = 0;
  private phase = 0;
  private subPhase = 1;
  private rpm: number;
  private throttle: number;
  private targetRpm: number;
  private targetThrottle: number;
  private boost = 0;
  private bov = 0;
  private bovPhase = 0;
  private whinePhase = 0;
  private blowerPhase = 0;
  private intakePrevious = 0;
  private intakeNext = 0;
  private dc = 0;
  private lp = 0;
  private cat = 0;
  private air = 0;
  private peak = 0.4;
  private attenuation = 1;
  private seed: number;
  private readonly noise: boolean;
  private readonly jitter: boolean;
  private readonly smooth: boolean;
  private cutoff = 0.2;
  private readonly catCoefficient: number;
  private readonly dcCoefficient: number;
  private readonly peakDecay: number;
  private outputGain = 0;
  private spoolTarget = 0;

  constructor(readonly model: SoundModel, readonly sampleRate = 48000,
    controls: SoundControls = { rpm: model.idle, throttle: 0 }, options: SoundOptions = {}) {
    if (!Number.isFinite(sampleRate) || sampleRate < 8000 || sampleRate > 192000) throw new RangeError('Unsupported sound sample rate');
    this.rate = Math.min(sampleRate, 12000);
    this.dt = 1 / this.rate;
    this.rpm = this.targetRpm = clamp(Number.isFinite(controls.rpm) ? controls.rpm : model.idle, 0, model.maxRpm * 1.05);
    this.throttle = this.targetThrottle = clamp(Number.isFinite(controls.throttle) ? controls.throttle : 0, 0, 1);
    this.seed = options.seed ?? 0x12345678;
    this.noise = options.noise !== false;
    this.jitter = options.jitter !== false;
    this.smooth = options.smoothControls !== false;
    const count = model.voices.length;
    this.mass = new Float64Array(count);
    this.energy = new Float64Array(count);
    this.oldVolume = new Float64Array(count);
    this.delays = model.voices.map(v => new Delay(v.length / 520 * this.rate));
    this.collectors = Array.from({ length: model.banks }, () => new Delay(model.collectorLength / 480 * this.rate));
    this.bankFlow = new Float64Array(model.banks);
    this.bankPressure = new Float64Array(model.banks);
    this.bankPrevious = new Float64Array(model.banks);
    this.bankNext = new Float64Array(model.banks);
    this.intakeDelay = new Delay(model.intakeLength / 343 * this.rate);
    for (let i = 0; i < count; i++) {
      const a = ((720 - model.voices[i].phase) % 720) * (model.volume.length - 1) / 720;
      const v = lookup(model.volume, a);
      this.oldVolume[i] = v;
      this.mass[i] = ATM * v / (287 * 450);
      this.energy[i] = ATM * v / (GAMMA - 1);
    }
    const ir = syntheticImpulseResponse(sampleRate, model.exhaustDiameter);
    this.irHistory = new Float32Array(ir.length);
    this.taps = Array.from(ir, (gain, offset) => ({ gain, offset })).filter(t => t.gain !== 0);
    this.catCoefficient = 1 - Math.exp(-2 * Math.PI * Math.min(model.catCutoff, sampleRate * 0.4) / sampleRate);
    this.dcCoefficient = 1 - Math.exp(-2 * Math.PI * 12 / sampleRate);
    this.peakDecay = Math.exp(-1 / (sampleRate * 0.12));
    this.updateParameters();
  }

  setControls(controls: Partial<SoundControls>): void {
    if (controls.rpm !== undefined && Number.isFinite(controls.rpm)) this.targetRpm = clamp(controls.rpm, 0, this.model.maxRpm * 1.05);
    if (controls.throttle !== undefined && Number.isFinite(controls.throttle)) {
      const next = clamp(controls.throttle, 0, 1);
      if (this.targetThrottle > 0.6 && next < 0.25 && this.boost > 0.12) this.bov = Math.min(1, this.boost);
      this.targetThrottle = next;
    }
    this.updateParameters();
  }

  private updateParameters(): void {
    const m = this.model;
    const rn = this.targetRpm / Math.max(1000, m.redline);
    this.cutoff = 1 - Math.exp(-2 * Math.PI * Math.min(this.sampleRate * 0.4, m.mufflerCutoff * (0.6 + 0.5 * rn + 0.5 * this.targetThrottle), this.rate * 0.4) / this.sampleRate);
    this.outputGain = (0.32 + 0.5 * Math.min(1.2, rn)) * (0.5 + 0.5 * this.targetThrottle);
    this.spoolTarget = 0;
    if (m.turbo) {
      const curve = m.turbo.curve;
      this.spoolTarget = curve[curve.length - 1]?.[1] ?? 0;
      for (let i = 0; i < curve.length; i++) {
        if (this.targetRpm <= curve[i][0]) {
          const prev = curve[Math.max(0, i - 1)];
          const f = clamp((this.targetRpm - prev[0]) / (curve[i][0] - prev[0] || 1), 0, 1);
          this.spoolTarget = prev[1] + (curve[i][1] - prev[1]) * f;
          break;
        }
      }
      this.spoolTarget *= this.targetThrottle * this.targetThrottle;
    }
  }

  private random(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) | 0;
    return (this.seed >>> 0) / 2147483648 - 1;
  }

  /** Gas solve at <=12 kHz. Work/heat -> pressure -> valve mass flow -> primary -> bank collector. */
  private physics(): void {
    const m = this.model;
    const follow = this.smooth ? this.dt / (0.025 + this.dt) : 1;
    this.rpm += (this.targetRpm - this.rpm) * follow;
    this.throttle += (this.targetThrottle - this.throttle) * follow;
    this.boost += (this.spoolTarget - this.boost) * this.dt / (0.06 + (1 - (m.turbo?.spool ?? 1)) * 0.7);
    const step = this.rpm * 6 * this.dt;
    this.phase = (this.phase + step) % 720;
    const load = (m.diesel ? 1 : 0.3 + 0.7 * this.throttle) * (1 + this.boost);
    const inletPressure = ATM * load;
    const heat = m.heatJoules * (0.22 + 0.78 * this.throttle) * (1 + this.boost);
    let intake = 0;
    this.bankFlow.fill(0);
    const scale = (m.volume.length - 1) / 720;
    const limiter = this.rpm >= m.maxRpm && this.throttle > 0.5
      ? m.limiter === 'soft' ? 0.5 : (this.phase < (m.limiter === 'time' ? 650 : 360) ? 0 : 1) : 1;
    for (let i = 0; i < m.voices.length; i++) {
      const voice = m.voices[i];
      const deg = (this.phase - voice.phase + 720) % 720;
      const index = deg * scale;
      const volume = lookup(m.volume, index);
      let mass = this.mass[i];
      let energy = this.energy[i];
      // Adiabatic work, second-order expansion of (V_old / V_new)^(gamma - 1).
      const dv = clamp(this.oldVolume[i] / volume - 1, -0.5, 1);
      energy *= 1 + (GAMMA - 1) * dv + (GAMMA - 1) * (GAMMA - 2) * 0.5 * dv * dv;
      energy += heat * lookup(m.heat, index) * step * limiter;
      const temperature = clamp(energy / (mass * CV), 250, 3200);
      const pressure = clamp((GAMMA - 1) * energy / volume, 10000, 18000000);
      const density = mass / volume;
      const sonic = Math.sqrt(GAMMA * 287 * temperature) * 0.58;
      const exhaustPressure = ATM + this.bankPressure[voice.bank] * 1800;
      const dpE = pressure - exhaustPressure;
      const areaE = lookup(m.exhaustArea, index);
      // Pressure-driven orifice flow with sonic choking. Reverse flow carries cooler collector gas.
      const out = areaE * 0.68 * (dpE >= 0
        ? Math.min(Math.sqrt(2 * density * dpE), density * sonic)
        : -Math.sqrt(2 * 0.65 * -dpE));
      const dmE = clamp(out * this.dt, -mass * 0.15, mass * 0.2);
      energy -= dmE > 0 ? dmE * GAMMA * CV * temperature : dmE * CV * 650;
      mass -= dmE;
      const dpI = inletPressure - pressure;
      const areaI = lookup(m.intakeArea, index);
      const inFlow = areaI * 0.68 * (dpI >= 0
        ? Math.min(Math.sqrt(2 * 1.18 * load * dpI), 1.18 * load * 200)
        : -Math.min(Math.sqrt(2 * density * -dpI), density * sonic));
      const dmI = clamp(inFlow * this.dt, -mass * 0.2, mass * 0.3);
      energy += dmI > 0 ? dmI * CV * 310 : dmI * GAMMA * CV * temperature;
      mass += dmI;
      // Slow wall heat exchange, bounded thermodynamic state (also prevents denormals).
      mass = Math.max(1e-7, mass);
      energy += (mass * CV * 450 - energy) * this.dt * 5;
      this.mass[i] = mass;
      this.energy[i] = clamp(energy, mass * CV * 250, mass * CV * 3200);
      this.oldVolume[i] = volume;
      this.bankFlow[voice.bank] += this.delays[i].tick(out * 0.04 ** 2 / m.primaryDiameter ** 2);
      intake += inFlow;
    }
    let total = 0;
    const normalizer = 18 / Math.sqrt(Math.max(1, m.voices.length));
    for (let b = 0; b < m.banks; b++) total += this.bankFlow[b];
    for (let b = 0; b < m.banks; b++) {
      this.bankPrevious[b] = this.bankNext[b];
      const flow = this.bankFlow[b] * (1 - m.crossover) + total / m.banks * m.crossover;
      const pressureWave = this.collectors[b].tick(flow) * normalizer * 0.055 ** 2 / m.exhaustDiameter ** 2;
      this.bankPressure[b] += (pressureWave - this.bankPressure[b]) * 0.08;
      // Each bank loads its own collector before microphone mixing. Adjacent same-bank firings interact.
      this.bankNext[b] = pressureWave / (1 + Math.abs(pressureWave) * 0.35);
    }
    this.intakePrevious = this.intakeNext;
    this.intakeNext = this.intakeDelay.tick(intake) * normalizer;
  }

  /** Render into caller-owned mono storage. State is continuous across arbitrary block sizes. */
  render(output: Float32Array): void {
    const m = this.model;
    const increment = this.rate / this.sampleRate;
    for (let n = 0; n < output.length; n++) {
      if (this.subPhase >= 1) { this.subPhase -= 1; this.physics(); }
      let exhaust = 0;
      for (let b = 0; b < m.banks; b++) exhaust += (this.bankPrevious[b] + (this.bankNext[b] - this.bankPrevious[b]) * this.subPhase) * m.bankGain[b];
      const intake = this.intakePrevious + (this.intakeNext - this.intakePrevious) * this.subPhase;
      this.subPhase += increment;
      const noise = this.noise ? this.random() : 0;
      this.air += (noise - this.air) * 0.16;
      let signal = exhaust * m.exhaustGain * (1 + this.air * (m.diesel ? 0.2 : 0.04));
      signal += intake * m.intakeGain * this.throttle * (1 + this.air * 0.3);
      if (m.turbo) {
        const spool = clamp(this.boost / Math.max(0.05, m.turbo.maxBoost), 0, 1);
        const frequency = Math.min(this.sampleRate * 0.4, 2400 + 9000 * Math.sqrt(spool) * 0.05 / m.turbo.size);
        this.whinePhase = (this.whinePhase + frequency / this.sampleRate) % 1;
        signal += Math.sin(this.whinePhase * 2 * Math.PI) * spool * spool * 0.025;
        this.bovPhase = (this.bovPhase + 24 / this.sampleRate) % 1;
        const flutter = m.turbo.bov ? 1 : (1 + Math.sin(this.bovPhase * Math.PI * 2)) ** 4 / 8;
        signal += (noise - this.air) * this.bov * flutter * 0.18;
        this.bov *= 1 - 1 / (this.sampleRate * (m.turbo.bov ? 0.18 : 0.3));
      }
      if (m.superchargerRatio) {
        this.blowerPhase = (this.blowerPhase + Math.min(this.sampleRate * 0.4, this.rpm / 60 * m.superchargerRatio) / this.sampleRate) % 1;
        signal += (Math.sin(this.blowerPhase * 2 * Math.PI) + 0.2 * Math.sin(this.blowerPhase * 4 * Math.PI)) * (0.008 + 0.03 * this.throttle);
      }
      if (this.jitter) {
        this.jitterHistory[this.jitterOffset] = signal;
        this.jitterNoise += (noise - this.jitterNoise) * 0.005;
        const delay = 2 + this.jitterNoise * 1.5;
        const whole = Math.floor(delay), f = delay - whole;
        signal = this.jitterHistory[(this.jitterOffset - whole + 16) & 15] * (1 - f)
          + this.jitterHistory[(this.jitterOffset - whole - 1 + 16) & 15] * f;
        this.jitterOffset = (this.jitterOffset + 1) & 15;
      }
      this.dc += (signal - this.dc) * this.dcCoefficient;
      signal -= this.dc;
      this.irHistory[this.irOffset] = signal;
      let wet = 0;
      for (let t = 0; t < this.taps.length; t++) {
        const tap = this.taps[t];
        let at = this.irOffset - tap.offset;
        if (at < 0) at += this.irHistory.length;
        wet += this.irHistory[at] * tap.gain;
      }
      this.irOffset = (this.irOffset + 1) % this.irHistory.length;
      this.cat += (wet - this.cat) * this.catCoefficient;
      this.lp += (this.cat - this.lp) * this.cutoff;
      this.peak = Math.max(Math.abs(this.lp), this.peak * this.peakDecay);
      // Bounded leveler gain preserves load/rpm loudness; it is not full AGC normalization.
      this.attenuation += (clamp(0.55 / Math.max(0.001, this.peak), 0.25, 1.2) - this.attenuation) * 0.002;
      const v = this.lp * this.attenuation * this.outputGain * Math.min(1, this.rpm / 250);
      output[n] = v / (1 + Math.abs(v));
    }
  }
}

/** Convenience offline entry point; use EngineSoundCore.render for repeated/allocation-free blocks. */
export function renderEngineSound(model: SoundModel, controls: SoundControls, samples: number, sampleRate = 48000, options: SoundOptions = {}): Float32Array {
  const output = new Float32Array(samples);
  new EngineSoundCore(model, sampleRate, controls, options).render(output);
  return output;
}
