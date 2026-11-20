/**
 * Live engine sound preview (Web Audio only).
 *
 * The exhaust note is one oscillator whose PeriodicWave is the DFT of one 720-degree cycle of pressure pulses built from the
 * engine's firing order and intervals, so odd-fire engines, uneven headers (boxer rumble), crossplane V8s and so on really do
 * sound different. Intake roar, combustion noise, turbo whistle / blow-off, supercharger whine and pops are layered on top.
 */
import type { EngineSpec } from '../core/contracts';
import type { Values } from '../core/design';
import { resolveCfg } from './config';
import { createElectricSound } from './electric-sound';

export interface EngineSoundController {
  setRpm(rpm: number): void;
  setThrottle(throttle: number): void;
  stop(): void;
}

export interface FiringWaveform {
  /** Fourier series (index 0 unused) of one engine cycle: x(t) = sum real[k] cos(k w t) + imag[k] sin(k w t), w = 2 pi rpm / 120. */
  real: Float32Array;
  imag: Float32Array;
  pulses: { deg: number; cyl: number; amp: number }[];
}

/** Pressure pulse timing (crank degrees in 0..720) with per-cylinder amplitude and header-length offsets. */
export function firingPulses(spec: EngineSpec, values: Values): { deg: number; cyl: number; amp: number }[] {
  const c = resolveCfg(values);
  const out: { deg: number; cyl: number; amp: number }[] = [];
  let t = 0;
  const avg = 720 / spec.firingOrder.length;
  const multiBank = c.rows.length > 1;
  const half = Math.max(1, Math.floor(c.cyl / 2));
  const unequal = multiBank && (c.manifold === 'cast' || c.manifold === 'short' || c.manifold === 'long');
  for (let i = 0; i < spec.firingOrder.length; i++) {
    const cyl = spec.firingOrder[i];
    const bank = multiBank && c.layout !== 'rotary' ? (cyl > half ? 1 : 0) : 0;
    // unequal-length headers: the pulse of one bank/side arrives late (the boxer / cross-bank rumble)
    const crossBlend = c.x.crossover === 'x_pipe' ? 0.35 : c.x.crossover === 'h_pipe' ? 0.7 : 1;
    const delay = unequal ? (bank === 1 ? 0.0 : 0.22 * avg * crossBlend * (c.manifold === 'cast' ? 1 : c.x.primaryL / 0.55)) : c.manifold === 'cast' && c.layout === 'flat' ? 0 : 0;
    const amp = 1 + (multiBank ? (bank === 0 ? 0.06 : -0.06) * crossBlend : 0);
    out.push({ deg: (t + delay) % 720, cyl, amp });
    t += spec.firingIntervalsDeg[i];
  }
  return out;
}

export function buildFiringWaveform(spec: EngineSpec, values: Values, kind: 'exhaust' | 'intake' = 'exhaust', harmonics = 192): FiringWaveform {
  const pulses = firingPulses(spec, values);
  const c = resolveCfg(values);
  const N = 4096;
  const s = new Float32Array(N);
  const headerDecay = c.manifold === 'cast' ? 1 : (c.x.collector === 'tri_y' ? 1.15 : c.x.collector === '4_2_1' ? 1.08 : 1) * Math.sqrt(c.x.primaryD / 0.04) * Math.pow(c.x.primaryL / 0.55, 0.2);
  const tau = kind === 'exhaust' ? (c.fuel.diesel ? 14 : c.layout === 'rotary' ? 18 : 22) * headerDecay : 60;
  const attack = kind === 'exhaust' ? 2.5 : 14;
  const degPer = 720 / N;
  for (const p of pulses) {
    for (let n = 0; n < N; n++) {
      let d = n * degPer - p.deg;
      if (d < 0) d += 720;
      if (d > 8 * tau) continue;
      s[n] += p.amp * (1 - Math.exp(-d / attack)) * Math.exp(-d / tau);
    }
  }
  // remove the DC term
  let mean = 0;
  for (let n = 0; n < N; n++) mean += s[n];
  mean /= N;
  const H = Math.min(harmonics, N / 2 - 1);
  const real = new Float32Array(H + 1);
  const imag = new Float32Array(H + 1);
  for (let k = 1; k <= H; k++) {
    let a = 0, b = 0;
    for (let n = 0; n < N; n++) {
      const v = s[n] - mean;
      const ang = (2 * Math.PI * k * n) / N;
      a += v * Math.cos(ang);
      b += v * Math.sin(ang);
    }
    real[k] = (2 * a) / N;
    imag[k] = (2 * b) / N;
  }
  return { real, imag, pulses };
}

const interp = (curve: [number, number][], x: number): number => {
  if (curve.length === 0) return 0;
  if (x <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    if (x <= curve[i][0]) {
      const [x0, y0] = curve[i - 1], [x1, y1] = curve[i];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0 || 1);
    }
  }
  return curve[curve.length - 1][1];
};

export function createEngineSound(ctx: AudioContext, spec: EngineSpec, values: Values): EngineSoundController {
  if (spec.electric) return createElectricSound(ctx, spec);
  const c = resolveCfg(values);
  const nodes: AudioNode[] = [];
  const track = <T extends AudioNode>(n: T): T => {
    nodes.push(n);
    return n;
  };
  const master = track(ctx.createGain());
  master.gain.value = 0;
  const comp = track(ctx.createDynamicsCompressor());
  comp.threshold.value = -18;
  comp.ratio.value = 5;
  master.connect(comp);
  comp.connect(ctx.destination);
  const limiter = track(ctx.createGain());
  limiter.connect(master);

  // ---- exhaust note
  const exW = buildFiringWaveform(spec, values, 'exhaust');
  const exOsc = track(ctx.createOscillator());
  exOsc.setPeriodicWave(ctx.createPeriodicWave(exW.real, exW.imag));
  const exGain = track(ctx.createGain());
  const exLP = track(ctx.createBiquadFilter());
  exLP.type = 'lowpass';
  const exRes = track(ctx.createBiquadFilter());
  exRes.type = 'peaking';
  const mufflerTable: Record<string, { lp: number; q: number; res: number; gain: number; shape: number }> = {
    stock: { lp: 1500, q: 0.8, res: 180, gain: 0.7, shape: 0 },
    sport: { lp: 3200, q: 1, res: 260, gain: 0.95, shape: 0 },
    straight: { lp: 7000, q: 1.2, res: 420, gain: 1.15, shape: 0.15 },
    none: { lp: 10000, q: 1.5, res: 520, gain: 1.3, shape: 0.35 }
  };
  const m = mufflerTable[c.muffler] ?? mufflerTable.stock;
  exLP.Q.value = m.q;
  exRes.frequency.value = m.res;
  exRes.gain.value = 6;
  exRes.Q.value = 1.4;
  exOsc.connect(exLP);
  exLP.connect(exRes);
  let shaper: WaveShaperNode | null = null;
  if (m.shape > 0 || c.layout === 'rotary') {
    shaper = track(ctx.createWaveShaper());
    const curve = new Float32Array(256);
    const k = (m.shape + (c.layout === 'rotary' ? 0.25 : 0)) * 20 + 0.01;
    for (let i = 0; i < 256; i++) {
      const x = (i / 255) * 2 - 1;
      curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
    }
    shaper.curve = curve;
    exRes.connect(shaper);
    shaper.connect(exGain);
  } else exRes.connect(exGain);
  exGain.connect(limiter);

  // ---- intake roar
  const inW = buildFiringWaveform(spec, values, 'intake', 96);
  const inOsc = track(ctx.createOscillator());
  inOsc.setPeriodicWave(ctx.createPeriodicWave(inW.real, inW.imag));
  const inLP = track(ctx.createBiquadFilter());
  inLP.type = 'lowpass';
  inLP.frequency.value = c.intake === 'itb' ? 1800 : c.intake === 'carbs' ? 1400 : 900;
  const inGain = track(ctx.createGain());
  inOsc.connect(inLP);
  inLP.connect(inGain);
  inGain.connect(limiter);

  // ---- noise: combustion / induction hiss / pops
  const noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const nd = noiseBuf.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
  const mkNoise = (): AudioBufferSourceNode => {
    const n = track(ctx.createBufferSource());
    n.buffer = noiseBuf;
    n.loop = true;
    return n;
  };
  const combN = mkNoise();
  const combBP = track(ctx.createBiquadFilter());
  combBP.type = 'bandpass';
  combBP.frequency.value = c.fuel.diesel ? 1800 : 900;
  combBP.Q.value = 0.7;
  const combGain = track(ctx.createGain());
  combN.connect(combBP);
  combBP.connect(combGain);
  combGain.connect(limiter);
  const hissN = mkNoise();
  const hissHP = track(ctx.createBiquadFilter());
  hissHP.type = 'bandpass';
  hissHP.frequency.value = c.intake === 'itb' ? 2600 : 1800;
  hissHP.Q.value = 0.9;
  const hissGain = track(ctx.createGain());
  hissN.connect(hissHP);
  hissHP.connect(hissGain);
  hissGain.connect(limiter);

  // ---- boosted extras
  const hasTurbo = !!spec.turbo;
  const hasSC = !!spec.supercharger;
  const whistle = track(ctx.createOscillator());
  whistle.type = 'sine';
  const whistleGain = track(ctx.createGain());
  whistleGain.gain.value = 0;
  whistle.connect(whistleGain);
  whistleGain.connect(limiter);
  const whistle2 = track(ctx.createOscillator());
  whistle2.type = 'triangle';
  const whistle2Gain = track(ctx.createGain());
  whistle2Gain.gain.value = 0;
  whistle2.connect(whistle2Gain);
  whistle2Gain.connect(limiter);
  const whine = track(ctx.createOscillator());
  whine.type = 'sawtooth';
  const whineLP = track(ctx.createBiquadFilter());
  whineLP.type = 'lowpass';
  whineLP.frequency.value = 5000;
  const whineGain = track(ctx.createGain());
  whineGain.gain.value = 0;
  whine.connect(whineLP);
  whineLP.connect(whineGain);
  whineGain.connect(limiter);
  const bovN = mkNoise();
  const bovBP = track(ctx.createBiquadFilter());
  bovBP.type = 'bandpass';
  bovBP.frequency.value = 2400;
  bovBP.Q.value = 0.8;
  const bovGain = track(ctx.createGain());
  bovGain.gain.value = 0;
  bovN.connect(bovBP);
  bovBP.connect(bovGain);
  bovGain.connect(limiter);
  const popN = mkNoise();
  const popBP = track(ctx.createBiquadFilter());
  popBP.type = 'bandpass';
  popBP.frequency.value = 700;
  popBP.Q.value = 0.6;
  const popGain = track(ctx.createGain());
  popGain.gain.value = 0;
  popN.connect(popBP);
  popBP.connect(popGain);
  popGain.connect(limiter);

  // cam-lope idle wobble
  const lfo = track(ctx.createOscillator());
  lfo.frequency.value = 2.3;
  const lfoGain = track(ctx.createGain());
  lfoGain.gain.value = 4 + (c.cam >= 3 ? 12 : c.cam * 2) + (c.layout !== 'rotary' && c.x.customCam ? Math.max(0, (c.x.intakeDuration + c.x.exhaustDuration) / 2 - 2 * c.x.lsa) * 0.15 : 0); // cents
  lfo.connect(lfoGain);
  lfoGain.connect(exOsc.detune);
  lfoGain.connect(inOsc.detune);

  const sources = [exOsc, inOsc, combN, hissN, whistle, whistle2, whine, bovN, popN, lfo];
  for (const s of sources) s.start();
  master.gain.setTargetAtTime(0.32, ctx.currentTime, 0.08);

  let rpm = spec.idleRPM;
  let throttle = 0;
  let prevThrottle = 0;
  let stopped = false;
  let boostNow = 0;
  let lastLimiter = 0;
  let popTimer: ReturnType<typeof setTimeout> | null = null;

  const popBurst = (): void => {
    if (stopped) return;
    const now = ctx.currentTime;
    popGain.gain.cancelScheduledValues(now);
    popGain.gain.setValueAtTime(0.0, now);
    popGain.gain.linearRampToValueAtTime(0.7 + Math.random() * 0.5, now + 0.003);
    popGain.gain.exponentialRampToValueAtTime(0.001, now + 0.05 + Math.random() * 0.06);
    popBP.frequency.setValueAtTime(400 + Math.random() * 900, now);
  };
  const startPops = (): void => {
    if (popTimer) return;
    let left = 6 + Math.floor(Math.random() * 6);
    const tick = (): void => {
      popTimer = null;
      if (stopped || left-- <= 0) return;
      popBurst();
      popTimer = setTimeout(tick, 40 + Math.random() * 110);
    };
    popTimer = setTimeout(tick, 30);
  };

  const apply = (): void => {
    const now = ctx.currentTime;
    const f0 = Math.max(1, rpm) / 120;
    const tc = 0.04;
    exOsc.frequency.setTargetAtTime(f0, now, tc);
    inOsc.frequency.setTargetAtTime(f0, now, tc);
    const load = 0.25 + 0.75 * throttle;
    const rn = Math.min(1.2, rpm / Math.max(1000, spec.redlineRPM));
    exGain.gain.setTargetAtTime(m.gain * (0.35 + 0.65 * load) * (0.7 + 0.5 * rn), now, tc);
    exLP.frequency.setTargetAtTime(Math.min(ctx.sampleRate / 2.2, m.lp * (0.55 + 0.6 * throttle + 0.5 * rn)), now, tc);
    exRes.frequency.setTargetAtTime(m.res * (0.6 + 1.2 * rn), now, tc);
    inGain.gain.setTargetAtTime((c.intake === 'itb' ? 0.55 : c.intake === 'carbs' ? 0.45 : 0.25) * throttle * (0.4 + rn), now, tc);
    inLP.frequency.setTargetAtTime((c.intake === 'itb' ? 1500 : 800) * (0.6 + rn), now, tc);
    combGain.gain.setTargetAtTime((c.fuel.diesel ? 0.18 : 0.07) * (0.4 + 0.6 * throttle) * (0.5 + rn) * (c.fuel.diesel ? 1.3 - rn : 1), now, tc);
    combBP.frequency.setTargetAtTime((c.fuel.diesel ? 1500 : 700) * (0.7 + rn), now, tc);
    hissGain.gain.setTargetAtTime((c.intake === 'itb' ? 0.1 : 0.035) * throttle * rn, now, tc);
    lfoGain.gain.setTargetAtTime((4 + (c.cam >= 3 ? 12 : c.cam * 2) + (c.layout !== 'rotary' && c.x.customCam ? Math.max(0, (c.x.intakeDuration + c.x.exhaustDuration) / 2 - 2 * c.x.lsa) * 0.15 : 0)) * Math.max(0, 1 - rn * 1.6), now, 0.1);

    // forced induction
    if (hasTurbo && spec.turbo) {
      const full = interp(spec.turbo.boostCurve, rpm);
      const target = full * Math.pow(throttle, 1.5);
      // spool lag: first-order follow
      boostNow += (target - boostNow) * (0.08 + 0.3 * spec.turbo.spoolFactor);
      const spoolFrac = spec.turbo.maxBoostBar > 0 ? Math.min(1, boostNow / spec.turbo.maxBoostBar) : 0;
      const wf = 2500 + 9500 * Math.sqrt(spoolFrac) * (1 - 0.25 * (c.turboD / 0.05 - 1));
      whistle.frequency.setTargetAtTime(Math.max(1200, wf), now, 0.05);
      whistle2.frequency.setTargetAtTime(Math.max(1200, wf) * 1.5, now, 0.05);
      whistleGain.gain.setTargetAtTime(0.045 * spoolFrac * spoolFrac * (spec.turbo.count > 1 ? 1.2 : 1), now, 0.05);
      whistle2Gain.gain.setTargetAtTime(0.018 * spoolFrac, now, 0.05);
      // blow-off on lift when boosted
      if (prevThrottle > 0.6 && throttle < 0.25 && boostNow > 0.25) {
        if (spec.turbo.bovEnabled) {
          bovGain.gain.cancelScheduledValues(now);
          bovGain.gain.setValueAtTime(Math.min(0.8, 0.2 + boostNow * 0.5), now);
          bovGain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
          bovBP.frequency.setValueAtTime(3200, now);
          bovBP.frequency.exponentialRampToValueAtTime(1500, now + 0.5);
        } else {
          // compressor surge flutter
          bovGain.gain.cancelScheduledValues(now);
          bovGain.gain.setValueAtTime(0.0, now);
          for (let i = 0; i < 6; i++) {
            bovGain.gain.linearRampToValueAtTime(0.25, now + 0.05 * i + 0.02);
            bovGain.gain.linearRampToValueAtTime(0.02, now + 0.05 * i + 0.05);
          }
        }
        boostNow *= 0.5;
      }
    }
    if (hasSC && spec.supercharger && !hasTurbo) {
      const ratio = c.scType === 'centrifugal' ? c.blowerRatio * 1.2 : c.blowerRatio * (c.scType === 'twinscrew' ? 4 : 3);
      const wf = Math.min(9000, (rpm / 60) * ratio * (c.scType === 'centrifugal' ? 10 : 1));
      whine.frequency.setTargetAtTime(Math.max(80, wf), now, 0.04);
      whineGain.gain.setTargetAtTime((c.scType === 'centrifugal' ? 0.03 : 0.045) * (0.3 + 0.7 * throttle) * Math.min(1, rpm / 3000), now, 0.05);
    }
    // off-throttle pops for race exhausts and anti-lag
    if (prevThrottle > 0.5 && throttle < 0.15 && rpm > 3000 && (c.antiLag || c.muffler === 'straight' || c.muffler === 'none' || c.cam >= 3)) startPops();
    prevThrottle = throttle;

    // rev limiter cut
    if (rpm >= spec.maxRPM * 0.995 && throttle > 0.5 && now - lastLimiter > 0.1) {
      lastLimiter = now;
      limiter.gain.cancelScheduledValues(now);
      limiter.gain.setValueAtTime(1, now);
      limiter.gain.linearRampToValueAtTime(spec.ecu?.revLimiter === 'soft' ? 0.5 : 0.12, now + 0.01);
      limiter.gain.setValueAtTime(spec.ecu?.revLimiter === 'soft' ? 0.5 : 0.12, now + (spec.ecu?.revLimiter === 'time' ? 0.09 : 0.045));
      limiter.gain.linearRampToValueAtTime(1, now + (spec.ecu?.revLimiter === 'time' ? 0.11 : 0.06));
    }
  };

  apply();
  return {
    setRpm(v: number): void {
      if (stopped) return;
      rpm = Math.max(0, Math.min(v, spec.maxRPM * 1.05));
      apply();
    },
    setThrottle(v: number): void {
      if (stopped) return;
      throttle = Math.max(0, Math.min(1, v));
      apply();
    },
    stop(): void {
      if (stopped) return;
      stopped = true;
      if (popTimer) clearTimeout(popTimer);
      const now = ctx.currentTime;
      master.gain.cancelScheduledValues(now);
      master.gain.setTargetAtTime(0, now, 0.04);
      setTimeout(() => {
        for (const s of sources) {
          try { s.stop(); } catch { /* already stopped */ }
        }
        for (const n of nodes) {
          try { n.disconnect(); } catch { /* ignore */ }
        }
      }, 250);
    }
  };
}
