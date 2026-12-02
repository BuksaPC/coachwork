/**
 * Brake hardware and thermal model: disc vs drum per axle, rotor construction, surface, caliper pistons, disc size
 * limited by the rim. Pure functions shared by the handling analysis (torque, balance), the fade simulation and the
 * BeamNG export (brakeType, brakeTorque, brakeMass, venting). Defaults (vented discs, plain, 4 pistons, auto rotor)
 * reproduce the pre-existing behaviour exactly: torque factors are 1, so old designs are unchanged.
 * Exported to BeamNG: per-axle brake type, torque (drum factor), disc diameter (rim-limited), mass, rotor material,
 * venting coefficient. Analysis only: piston clamp capacity, fade curves, stop-by-stop temperatures.
 */
import type { TireSpec } from '../core/contracts';
import { analyseBraking, idealBrakeSetup } from './model';
import type { VehicleInput } from './types';

export type BrakeKind = 'disc' | 'drum';
export type Rotor = 'vented' | 'solid' | 'carbon_ceramic';
export type Surface = 'plain' | 'drilled' | 'slotted' | 'both';

export interface AxleBrake {
  kind: BrakeKind;
  rotor: Rotor;
  surface: Surface;
  /** 1, 2, 4 or 6. */
  pistons: 1 | 2 | 4 | 6;
  /** Disc (or drum) radius in m after the disc-size slider, limited by the rim. */
  discR: number;
  rimR: number;
  /** True when the slider asked for more than the rim allows. */
  clamped: boolean;
}
export interface BrakeSpec {
  front: AxleBrake;
  rear: AxleBrake;
}

type Vals = Record<string, unknown>;
const PISTONS = [1, 2, 4, 6] as const;
const nearestPistons = (n: number): AxleBrake['pistons'] => PISTONS.reduce((b, p) => (Math.abs(p - n) < Math.abs(b - n) ? p : b), 4 as 1 | 2 | 4 | 6);
export const RIM_CLEARANCE = 0.015;

/** Brake hardware of one axle from the chassis values and the tyre/wheel spec. */
export function axleBrake(ch: Vals, tire: TireSpec, axle: 'front' | 'rear'): AxleBrake {
  const want = tire.brakeDiscRadius * (typeof ch['brakes.discScale'] === 'number' ? (ch['brakes.discScale'] as number) : 1);
  const max = Math.max(0.05, tire.rimRadius - RIM_CLEARANCE);
  const rotorId = String(ch['brakes.rotor'] ?? 'auto');
  const rotor: Rotor = rotorId === 'solid' ? 'solid' : rotorId === 'carbon_ceramic' || (rotorId === 'auto' && ch['structure.material'] === 'carbon') ? 'carbon_ceramic' : 'vented';
  const kindId = ch[axle === 'front' ? 'brakes.frontType' : 'brakes.rearType'];
  const s = tire.brakeDisc;
  return {
    kind: kindId === 'drum' ? 'drum' : 'disc',
    rotor,
    surface: s === 'drilled' || s === 'slotted' || s === 'both' ? s : 'plain',
    pistons: nearestPistons(tire.brakePistons ?? 4),
    discR: Math.min(want, max),
    rimR: tire.rimRadius,
    clamped: want > max + 1e-9
  };
}
export const brakeSpecOf = (ch: Vals, tires: { front: TireSpec; rear: TireSpec }): BrakeSpec => ({ front: axleBrake(ch, tires.front, 'front'), rear: axleBrake(ch, tires.rear, 'rear') });

/** Torque multiplier of the hardware vs the requested torque: 1 for discs, a little less for drums. */
export const torqueFactor = (a: AxleBrake) => (a.kind === 'drum' ? 0.92 : 1);

const SURFACE_COOL: Record<Surface, number> = { plain: 1, drilled: 1.08, slotted: 1.05, both: 1.12 };
const SURFACE_ONSET: Record<Surface, number> = { plain: 0, drilled: 30, slotted: 20, both: 40 };
/** Exported brakeVentingCoef (1 = BeamNG default, unchanged for plain discs). */
export const ventingCoef = (a: AxleBrake) => SURFACE_COOL[a.surface];
/** Disc mass (kg) the export wrote before this feature, for a vented steel disc of radius r. */
export const baseDiscMass = (r: number) => Math.max(2, 7 * Math.pow(r / 0.16, 2));
export const massFactor = (a: AxleBrake) => (a.kind === 'drum' ? 1.25 : a.rotor === 'carbon_ceramic' ? 0.6 : a.rotor === 'solid' ? 0.9 : 1);

interface Thermal {
  mass: number; // kg per wheel
  heatCap: number; // J/K of the layer that takes a stop's heat
  cool: number; // W/K at standstill
  onset: number; // C where friction starts to fall
  span: number;
  floor: number;
  cold: number; // friction factor below 120 C
}
export function thermalOf(a: AxleBrake): Thermal {
  const mass = baseDiscMass(a.discR) * massFactor(a);
  const cc = a.rotor === 'carbon_ceramic' && a.kind === 'disc';
  const cp = cc ? 900 : 480;
  const base = 28 * Math.pow(a.discR / 0.16, 2) * SURFACE_COOL[a.surface];
  const cool = a.kind === 'drum' ? base * 0.35 : a.rotor === 'solid' ? base * 0.55 : base;
  const onset = (a.kind === 'drum' ? 220 : cc ? 650 : 320) + SURFACE_ONSET[a.surface] + (a.pistons - 4) * 8;
  return { mass, heatCap: 0.55 * mass * cp, cool, onset, span: a.kind === 'drum' ? 250 : cc ? 400 : 350, floor: a.kind === 'drum' ? 0.45 : cc ? 0.7 : 0.5, cold: cc ? 0.88 : 0.97 };
}
/** Friction left (1 = full) at pad/rotor temperature T (C). */
export function fadeAt(a: AxleBrake, T: number): number {
  const t = thermalOf(a);
  if (T <= 120) return t.cold + (1 - t.cold) * Math.max(0, T - 20) / 100;
  if (T <= t.onset) return 1;
  return Math.max(t.floor, 1 - (1 - t.floor) * Math.min(1, (T - t.onset) / t.span));
}

/** Clamp-force limit of the calipers (Nm per wheel); analysis only, shown as a warning when the requested torque exceeds it. */
export function clampCapacity(a: AxleBrake): number {
  if (a.kind === 'drum') return 900 * Math.pow(a.discR / 0.1, 2);
  const side = { 1: 1.6e-3, 2: 2.1e-3, 4: 2.8e-3, 6: 3.5e-3 }[a.pistons];
  return 2 * 0.42 * side * 9e6 * 0.8 * a.discR;
}

/** Brake spec of an input; plain vented discs sized from the tyre when the input carries none. */
export function specOf(v: VehicleInput): BrakeSpec {
  if (v.brakes) return v.brakes;
  const mk = (r: number): AxleBrake => ({ kind: 'disc', rotor: 'vented', surface: 'plain', pistons: 4, discR: Math.max(0.1, r * 0.5), rimR: r * 0.7, clamped: false });
  return { front: mk(v.front.tyreRadius), rear: mk(v.rear.tyreRadius) };
}

export interface StopResult {
  n: number;
  distance: number; // m
  tempFront: number; // C at the end of the stop
  tempRear: number;
  fadeFront: number; // friction left, 1 = none lost
  fadeRear: number;
}
export interface BrakeReport {
  /** Rated torque per axle (Nm, both wheels) after the hardware factors, and the front share. */
  torqueFront: number;
  torqueRear: number;
  frontShare: number;
  /** Front share that would lock both axles together in a hard stop, and the verdict. */
  idealFrontShare: number;
  /** Raw editor settings which produce the ideal effective torque split / enough effective torque. */
  idealControlFrontShare: number;
  torqueForGrip: number;
  controlTorqueForGrip: number;
  balance: 'front-biased' | 'rear-biased' | 'balanced';
  capacityFront: number; // Nm per wheel the calipers can clamp
  capacityRear: number;
  /** Heat (kJ) one axle (both wheels) absorbs from 20 C to the fade onset. */
  thermalFrontKJ: number;
  thermalRearKJ: number;
  stops: StopResult[];
  /** Distance of the last stop over the first, minus 1. */
  fadePct: number;
  warnings: string[];
}

const AMBIENT = 20;
/** Air cooling while driving between stops is this many times the standstill rate. */
const DRIVE_COOL = 2.2;

/** Repeated 100-0 km/h stops with `gap` seconds of driving between them. Torque fades with disc temperature. */
export function brakeFade(v: VehicleInput, stops = 10, gap = 25): BrakeReport {
  const spec = specOf(v);
  const tf = thermalOf(spec.front),
    tr = thermalOf(spec.rear);
  const total = v.brakeTorqueTotal;
  const bias = v.brakeBias;
  const E = 0.5 * v.massKg * (100 / 3.6) ** 2;
  let Tf = AMBIENT,
    Tr = AMBIENT;
  const out: StopResult[] = [];
  const stopWith = (ff: number, fr: number) => {
    const t = total * (bias * ff + (1 - bias) * fr);
    const b = (bias * ff) / (bias * ff + (1 - bias) * fr);
    return analyseBraking({ ...v, brakeTorqueTotal: t, brakeBias: b });
  };
  for (let i = 0; i < stops; i++) {
    let dF = 0,
      dR = 0,
      res = stopWith(fadeAt(spec.front, Tf), fadeAt(spec.rear, Tr));
    for (let k = 0; k < 2; k++) {
      const mf = fadeAt(spec.front, Tf + dF / 2),
        mr = fadeAt(spec.rear, Tr + dR / 2);
      res = stopWith(mf, mr);
      const ff = res.frontFraction;
      dF = (E * ff) / 2 / tf.heatCap;
      dR = (E * (1 - ff)) / 2 / tr.heatCap;
    }
    Tf += dF;
    Tr += dR;
    out.push({ n: i + 1, distance: res.stop.distance, tempFront: Tf, tempRear: Tr, fadeFront: fadeAt(spec.front, Tf - dF / 2), fadeRear: fadeAt(spec.rear, Tr - dR / 2) });
    Tf = AMBIENT + (Tf - AMBIENT) * Math.exp((-tf.cool * DRIVE_COOL * gap) / tf.heatCap / (1 / 0.55));
    Tr = AMBIENT + (Tr - AMBIENT) * Math.exp((-tr.cool * DRIVE_COOL * gap) / tr.heatCap / (1 / 0.55));
  }
  const cold = analyseBraking(v);
  const idealSetup = idealBrakeSetup(v);
  const torqueFront = total * bias,
    torqueRear = total * (1 - bias);
  const ideal = Math.min(0.95, Math.max(0.05, idealSetup.bias));
  const balance = Math.abs(bias - ideal) < 0.04 ? 'balanced' : bias > ideal ? 'front-biased' : 'rear-biased';
  const warnings: string[] = [];
  const capF = clampCapacity(spec.front),
    capR = clampCapacity(spec.rear);
  if (torqueFront / 2 > capF) warnings.push(`Front brake torque per wheel (${Math.round(torqueFront / 2)} Nm) is above what ${spec.front.kind === 'drum' ? 'the drum' : `${spec.front.pistons}-piston calipers`} can clamp (about ${Math.round(capF)} Nm): add pistons or a larger disc. Analysis only; the export keeps the torque.`);
  if (torqueRear / 2 > capR) warnings.push(`Rear brake torque per wheel (${Math.round(torqueRear / 2)} Nm) is above what ${spec.rear.kind === 'drum' ? 'the drum' : `${spec.rear.pistons}-piston calipers`} can clamp (about ${Math.round(capR)} Nm). Analysis only.`);
  if (spec.front.clamped || spec.rear.clamped) warnings.push('Disc size is limited by the rim: the disc cannot be larger than the rim allows.');
  if (spec.front.kind === 'drum') warnings.push('Front drums fade quickly and give little stopping power.');
  const ff = torqueFactor(spec.front),
    fr = torqueFactor(spec.rear);
  // Invert effectiveBrakes so a one-click UI fix can write the actual editor controls.
  const idealControl = (ideal * fr) / (ff * (1 - ideal) + ideal * fr);
  const effectiveFactor = idealControl * ff + (1 - idealControl) * fr;
  return {
    torqueFront,
    torqueRear,
    frontShare: bias,
    idealFrontShare: ideal,
    idealControlFrontShare: idealControl,
    torqueForGrip: idealSetup.torque,
    controlTorqueForGrip: idealSetup.torque / effectiveFactor,
    balance,
    capacityFront: capF,
    capacityRear: capR,
    thermalFrontKJ: (2 * tf.heatCap * (tf.onset - AMBIENT)) / 1000,
    thermalRearKJ: (2 * tr.heatCap * (tr.onset - AMBIENT)) / 1000,
    stops: out,
    fadePct: out[out.length - 1].distance / out[0].distance - 1,
    warnings
  };
}

/** Effective total torque and front bias after the per-axle hardware factors (both unchanged for discs). */
export function effectiveBrakes(total: number, bias: number, spec: BrakeSpec): { total: number; bias: number } {
  const ff = torqueFactor(spec.front),
    fr = torqueFactor(spec.rear);
  if (ff === 1 && fr === 1) return { total, bias };
  const t = total * (bias * ff + (1 - bias) * fr);
  return { total: t, bias: (bias * ff) / (bias * ff + (1 - bias) * fr) };
}
