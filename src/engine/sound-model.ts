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
/** Main-thread configuration compiler. Only serializable numbers/tables cross into the worklet. */
import type { EngineSpec } from '../core/contracts';
import type { Values } from '../core/design';
import { resolveCfg } from './config';

export interface SoundModel {
  volume: Float32Array;
  intakeArea: Float32Array;
  exhaustArea: Float32Array;
  heat: Float32Array; // fraction of the cycle's chemical energy released per crank degree
  voices: { phase: number; cylinder: number; bank: number; length: number }[];
  banks: number;
  bankGain: number[];
  sweptVolume: number;
  heatJoules: number;
  idle: number;
  redline: number;
  maxRpm: number;
  diesel: boolean;
  rotary: boolean;
  exhaustDiameter: number;
  primaryDiameter: number;
  collectorLength: number;
  crossover: number;
  mufflerCutoff: number;
  exhaustGain: number;
  catCutoff: number;
  intakeLength: number;
  intakeGain: number;
  turbo: { maxBoost: number; curve: [number, number][]; spool: number; bov: boolean; size: number } | null;
  superchargerRatio: number;
  limiter: 'hard' | 'soft' | 'time';
}

const TAU = 2 * Math.PI;
const lobe = (angle: number, centre: number, duration: number): number => {
  const d = ((angle - centre + 1080) % 720) - 360;
  return Math.abs(d) < duration / 2 ? (1 + Math.cos(TAU * d / duration)) / 2 : 0;
};

export function createSoundModel(spec: EngineSpec, values: Values): SoundModel {
  const c = resolveCfg(values);
  const rotary = c.layout === 'rotary';
  const size = 4096;
  const volume = new Float32Array(size + 1);
  const intakeArea = new Float32Array(size + 1);
  const exhaustArea = new Float32Array(size + 1);
  const heat = new Float32Array(size + 1);
  const bore = rotary ? 0.09 : c.bore;
  const stroke = rotary ? c.chamberL / 1000 / (Math.PI * bore * bore / 4) : c.stroke;
  const sweptVolume = Math.PI * bore * bore * stroke / 4;
  const clearance = sweptVolume / Math.max(2, c.cr - 1);
  const radius = stroke / 2;
  const rod = Math.max(radius * 1.1, rotary ? stroke * 2 : c.rodRatio * stroke);
  const durationI = rotary ? 260 : c.x.customCam ? c.x.intakeDuration : 208 + c.cam * 20;
  const durationE = rotary ? 250 : c.x.customCam ? c.x.exhaustDuration : 212 + c.cam * 20;
  const lsa = c.x.customCam ? c.x.lsa : 114 - c.cam * 1.5;
  const lift = c.x.customCam ? c.x.lift : 0.007 + c.cam * 0.0015;
  const valves = Math.max(1, c.valves / 2);
  const primaryDiameter = c.manifold === 'cast' ? bore * 0.4 : c.x.primaryD;
  const areaI = Math.min(Math.PI * (bore * 0.33) * lift * valves, Math.PI * c.x.runnerD ** 2 / 4);
  const areaE = Math.min(Math.PI * (bore * 0.29) * lift * valves, Math.PI * primaryDiameter ** 2 / 4);
  const advance = c.fuel.diesel ? 3 + c.x.dieselTiming : 8 + 16 * c.timing;
  const burnDuration = rotary ? 78 : c.fuel.diesel ? 32 : 52 / c.fuel.flame;
  let integral = 0;
  for (let i = 0; i < size; i++) {
    const deg = 720 * i / size;
    const a = deg * Math.PI / 180;
    // Slider-crank swept volume. Rotary uses a smooth chamber-volume/port surrogate (no connecting rod).
    const displacement = rotary ? radius * (1 - Math.cos(a))
      : radius * (1 - Math.cos(a)) + rod - Math.sqrt(rod * rod - radius * radius * Math.sin(a) ** 2);
    volume[i] = clearance + sweptVolume * displacement / stroke;
    intakeArea[i] = areaI * lobe(deg, 360 + lsa, durationI);
    exhaustArea[i] = areaE * lobe(deg, 360 - lsa, durationE);
    const u = ((deg + advance) % 720) / burnDuration;
    // Derivative of a Wiebe burn fraction: finite pressure rise, not an oscillator pulse.
    heat[i] = u < 1 ? 18 * u * u * Math.exp(-6 * u * u * u) / burnDuration : 0;
    integral += heat[i] * 720 / size;
  }
  for (let i = 0; i < size; i++) heat[i] /= integral;
  for (const table of [volume, intakeArea, exhaustArea, heat]) table[size] = table[0];

  const bankOf = new Map<number, number>();
  c.rows.forEach((row, b) => row.cyls.forEach(cyl => bankOf.set(cyl.n, b)));
  let phase = 0;
  const voices = spec.firingOrder.map((cylinder, i) => {
    const bank = bankOf.get(cylinder) ?? 0;
    const row = c.rows[bank];
    const position = row?.cyls.findIndex(cyl => cyl.n === cylinder) ?? 0;
    const equal = c.manifold === 'equal';
    const base = c.manifold === 'cast' ? 0.18 : c.x.primaryL * (c.manifold === 'short' ? 0.6 : c.manifold === 'long' ? 1.5 : 1);
    // Opposed-bank routing around the sump gives the familiar unequal-header flat-four note.
    const routing = equal ? 0 : c.layout === 'flat' ? (bank === 0 ? 1.1 : 0)
      // Boxer-four near/far primaries have an additional under-sump return span.
      // Its odd/even bank numbering places consecutive firings in the same bank;
      // a bank-only delay would miss this within-bank unequal-header beat.
      + (c.cyl === 4 && position % 2 ? 2 * c.deck + c.stroke + .1 : 0)
      : Math.abs(row?.phi ?? 0) * 0.12 * bank;
    const length = base + routing + (equal || c.layout !== 'flat' ? 0 : position * c.spacing * 0.55);
    const voice = { phase, cylinder, bank, length };
    phase += spec.firingIntervalsDeg[i];
    return voice;
  });
  const catStrength = c.cats * (c.x.catType === 'none' ? 0 : c.x.catType === 'high_flow' ? 0.35 : 1);
  return {
    volume, intakeArea, exhaustArea, heat, voices, banks: c.rows.length,
    // A slightly off-axis virtual microphone: opposed banks radiate symmetrically; V banks do not.
    bankGain: c.rows.map((row, b) => c.layout === 'flat' ? 1 : 1 - Math.min(0.14, Math.abs(Math.sin(row.phi)) * 0.2) * b), sweptVolume,
    heatJoules: sweptVolume * 1.18 * c.fuel.lhv * 1e6 / c.fuel.afr * 0.82,
    idle: spec.idleRPM, redline: spec.redlineRPM, maxRpm: spec.maxRPM,
    diesel: c.fuel.diesel, rotary, exhaustDiameter: c.exhD,
    primaryDiameter,
    collectorLength: c.manifold === 'cast' ? 0.18 : c.x.collector === 'tri_y' ? 0.65 : c.x.collector === '4_2_1' ? 0.48 : 0.25,
    crossover: c.x.crossover === 'x_pipe' ? 0.45 : c.x.crossover === 'h_pipe' ? 0.2 : 0,
    mufflerCutoff: ({ stock: 1500, sport: 3200, straight: 6500, none: 9000 }[c.muffler] ?? 1500),
    exhaustGain: ({ stock: 0.7, sport: 0.95, straight: 1.12, none: 1.25 }[c.muffler] ?? 0.7),
    catCutoff: 11000 / (1 + catStrength * 1.4 + (c.fuel.diesel && c.x.dpf ? 1 : 0)),
    intakeLength: c.runner, intakeGain: c.intake === 'itb' ? 0.32 : c.intake === 'carbs' ? 0.24 : 0.12,
    turbo: spec.turbo ? { maxBoost: spec.turbo.maxBoostBar, curve: spec.turbo.boostCurve,
      spool: spec.turbo.spoolFactor, bov: spec.turbo.bovEnabled, size: c.turboD } : null,
    superchargerRatio: spec.supercharger ? c.blowerRatio * (c.scType === 'centrifugal' ? 12 : c.scType === 'twinscrew' ? 4 : 3) : 0,
    limiter: spec.ecu?.revLimiter ?? 'hard'
  };
}
