/**
 * Drivetrain model: gearbox/clutch/converter options, differential locking, ratio helpers and a time-stepped
 * straight-line simulation. Pure functions; the formulas and their limits are documented in docs/drivetrain.md.
 * Everything here is an estimate: BeamNG simulates the real beams, tyres and diffs.
 */
import type { Values } from '../core/design';
import type { AwdSystem, GearboxType } from '../beamng/params';
import { G, axleLimits, interp, resistance } from './model';
import type { DrivelineSpec, LockSpec, Point, VehicleInput } from './types';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const RPM2RAD = (2 * Math.PI) / 60;

// ---------------------------------------------------------------------------------------------------------------
// Option tables

export interface GearboxInfo {
  /** Mass of the box itself (kg), what the BeamNG export uses for the gearbox node. */
  massKg: number;
  /** Mesh efficiency of a typical (non-direct) gear. */
  efficiency: number;
  shiftTime: number;
  /** Share of engine torque that still reaches the wheels while shifting. */
  shiftTorque: number;
  /** Rotating inertia at the input side (kg·m²), without clutch or converter. */
  inputInertia: number;
}
export const GEARBOX_INFO: Record<GearboxType, GearboxInfo> = {
  manual: { massKg: 42, efficiency: 0.955, shiftTime: 0.3, shiftTorque: 0, inputInertia: 0.015 },
  sequential: { massKg: 38, efficiency: 0.95, shiftTime: 0.08, shiftTorque: 0, inputInertia: 0.01 },
  dct: { massKg: 75, efficiency: 0.95, shiftTime: 0.08, shiftTorque: 1, inputInertia: 0.07 },
  automatic: { massKg: 80, efficiency: 0.93, shiftTime: 0.25, shiftTorque: 0.35, inputInertia: 0.02 },
  cvt: { massKg: 70, efficiency: 0.88, shiftTime: 0.02, shiftTorque: 1, inputInertia: 0.04 }
};
export const CLUTCH_INFO = {
  single: { massKg: 5, inertia: 0.06, capacityFactor: 1.3 },
  twin: { massKg: 8, inertia: 0.045, capacityFactor: 1.7 }
} as const;
const CONVERTER_INERTIA = 0.15;
/** Final drive and differential efficiency per layout (hypoid RWD loses most, helical transaxle FWD the least). */
export const AXLE_EFFICIENCY = { FWD: 0.975, RWD: 0.965, AWD: 0.945 } as const;
const DIFF_DRAG: Record<LockSpec['kind'], number> = { open: 0, lsd: 0.002, torsen: 0.004, viscous: 0.002, locked: 0.003, ediff: 0, tvec: 0.001 };

export function gearboxMassKg(type: GearboxType, drive: string, clutch: 'single' | 'twin' = 'single'): number {
  return GEARBOX_INFO[type].massKg + (drive === 'AWD' ? 28 : 0) + (type === 'manual' || type === 'sequential' ? CLUTCH_INFO[clutch].massKg - CLUTCH_INFO.single.massKg : 0);
}

/** Efficiency of one forward gear: higher in the direct (about 1:1) gear, lower with a large torque multiplication. */
export function gearMeshEfficiency(type: GearboxType, boxRatio: number, lossCoef = 0.01): number {
  const base = GEARBOX_INFO[type].efficiency - (lossCoef - 0.01);
  if (type === 'cvt') return base;
  const direct = 0.025 * Math.exp(-(((boxRatio - 1) / 0.12) ** 2));
  return clamp(base + direct - 0.004 * Math.max(0, boxRatio - 2), 0.7, 0.995);
}

// ---------------------------------------------------------------------------------------------------------------
// Ratio helpers

/** n ratios from `first` to `top` with a constant step ratio (each gear is the same percentage shorter than the last). */
export function geometricRatios(first: number, top: number, n: number): number[] {
  const count = Math.max(1, Math.round(n));
  if (count === 1) return [first];
  return Array.from({ length: count }, (_, i) => first * Math.pow(top / first, i / (count - 1)));
}

/**
 * Like geometric, but `progression` (0-1) makes the steps shrink towards the top: wide gaps down low where you
 * launch, close ratios up high where power is needed to keep accelerating. 0 = geometric.
 */
export function progressiveRatios(first: number, top: number, n: number, progression: number): number[] {
  const count = Math.max(1, Math.round(n));
  if (count === 1) return [first];
  const p = 1 + 3 * clamp(progression, 0, 1);
  return Array.from({ length: count }, (_, i) => {
    const x = i / (count - 1);
    return first * Math.pow(top / first, 1 - Math.pow(1 - x, p));
  });
}

/** Gearbox ratio (not including the final drive) that puts `rpm` on the engine at road speed `speedKmh`. */
export function gearForSpeed(speedKmh: number, rpm: number, tyreRadius: number, finalDrive: number): number {
  return (rpm * RPM2RAD * tyreRadius) / ((speedKmh / 3.6) * finalDrive);
}

/** Highest steady speed (m/s) the engine can hold in a gear that suits it: where power at the wheels equals road load. */
export function powerBalancedTopSpeed(v: VehicleInput, efficiency = v.driveEfficiency): { speed: number; rpm: number } {
  let best = { speed: 0, rpm: 0, power: 0 };
  for (const [rpm, nm] of v.torqueCurve) {
    if (rpm > v.redlineRpm) continue;
    const p = nm * rpm * RPM2RAD * efficiency;
    if (p > best.power) best = { speed: 0, rpm, power: p };
  }
  // road load power = speed · (0.5 ρ CdA speed² + Crr m g); bisect on speed
  let lo = 1,
    hi = 200;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (mid * resistance(v, mid) < best.power) lo = mid;
    else hi = mid;
  }
  return { speed: lo, rpm: best.rpm };
}

// ---------------------------------------------------------------------------------------------------------------
// Differential locking

/** Cross-torque (Nm) a differential holds between its two outputs for an input torque (Nm); never more than the input. */
export function lockTorque(s: LockSpec, input: number, coast = false): number {
  const t = Math.abs(input);
  let lock = 0;
  switch (s.kind) {
    case 'open':
      lock = 0;
      break;
    case 'lsd':
      lock = s.preload + (coast ? s.coast : s.power) * t;
      break;
    case 'torsen':
      lock = ((s.bias - 1) / (s.bias + 1)) * t;
      break;
    case 'viscous':
      lock = 0.7 * s.viscousTorque; // at a developed speed difference; the coupling saturates
      break;
    case 'locked':
      lock = t;
      break;
    case 'ediff':
      lock = s.activeTorque;
      break;
    case 'tvec':
      lock = 1.25 * s.activeTorque;
      break;
  }
  return Math.min(lock, t);
}

/** Torque bias ratio strong/weak wheel = (T + lock)/(T - lock); capped at 99 for a locked diff. */
export function torqueBias(s: LockSpec, input: number, coast = false): number {
  const t = Math.abs(input);
  if (t < 1e-6) return 1;
  const l = lockTorque(s, t, coast);
  return l >= t ? 99 : Math.min(99, (t + l) / (t - l));
}

/** Lock torque against input torque, the curve drawn in the diff chart. */
export function lockCurve(s: LockSpec, maxInput: number, coast = false, n = 40): Point[] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const x = (maxInput * i) / n;
    return { x, y: lockTorque(s, x, coast) };
  });
}

/**
 * Share (0-1) of the two-wheel traction an axle keeps with one wheel on a surface offering `mu` of the other's grip,
 * when each good wheel can carry `strongTorque` Nm at the diff. Open diff: about 2mu/(1+mu).
 */
export function splitMuTraction(s: LockSpec, strongTorque: number, mu = 0.3): number {
  const weak = mu * strongTorque;
  let tin = 2 * weak;
  for (let i = 0; i < 30; i++) tin = Math.min(2 * strongTorque, 2 * weak + lockTorque(s, tin));
  return tin / (2 * strongTorque);
}

export function lockSpecFromValues(d: Values, where: 'front' | 'rear' | 'centre'): LockSpec {
  const t = String(d[`diff.${where}.type`] ?? 'open') as LockSpec['kind'];
  const viscous = num(d[`diff.${where}.viscous`], 10);
  return {
    kind: t,
    preload: num(d[`diff.${where}.preload`], 60),
    power: num(d[`diff.${where}.powerLock`], 0.15),
    coast: num(d[`diff.${where}.coastLock`], 0.05),
    bias: num(d[`diff.${where}.bias`], 3),
    viscousTorque: viscous * 40,
    activeTorque: num(d[`diff.${where}.activeTorque`], 600)
  };
}

/** The coupling that joins the axles in an on-demand system (slip-controlled clutch, no locking without slip). */
export const couplingSpec = (capacityNm: number): LockSpec => ({ kind: 'ediff', preload: 0, power: 0, coast: 0, bias: 1, viscousTorque: 0, activeTorque: capacityNm });

// ---------------------------------------------------------------------------------------------------------------
// Building the driveline description from the design values

export interface DrivelineInputs {
  /** Gearbox ratios only (no final drive), highest first. A CVT passes its low and high ratio. */
  boxRatios: number[];
  engineInertia: number;
  peakTorque: number;
  tyreRadius: number;
  electric: boolean;
  /** Efficiency of the electric reduction gear (default 0.9 overall). */
  electricEfficiency?: number;
  /** Dual-motor EV demand sent to the rear motor; undefined for a single drive unit. */
  electricRearShare?: number;
}

export const wheelInertia = (tyreRadius: number) => 0.6 * (5 + 48 * tyreRadius) * tyreRadius * tyreRadius;

export function drivelineFromValues(d: Values, o: DrivelineInputs): DrivelineSpec {
  const drive = (String(d.drive ?? 'RWD') as 'FWD' | 'RWD' | 'AWD');
  const fd = num(d['gearbox.finalDrive'], 3.73);
  const wi = wheelInertia(o.tyreRadius);
  if (o.electric) {
    return {
      type: 'ev',
      gearEff: o.boxRatios.map(() => o.electricEfficiency ?? 0.9),
      shiftTime: 0,
      shiftTorque: 1,
      finalDrive: 1,
      engineInertia: o.engineInertia,
      outputInertia: 0.01,
      wheelInertia: wi,
      ...(o.electricRearShare !== undefined ? { independentAxles: { rearShare: clamp(o.electricRearShare, 0, 1) } } : {})
    };
  }
  const type = String(d['gearbox.type'] ?? 'manual') as GearboxType;
  const info = GEARBOX_INFO[type];
  const lossCoef = num(d['gearbox.lossCoef'], 0.01);
  const diffKinds = (drive === 'AWD' ? ['front', 'rear', 'centre'] : drive === 'FWD' ? ['front'] : ['rear']).map((w) => lockSpecFromValues(d, w as 'front')).map((s) => DIFF_DRAG[s.kind]);
  const axleEff = AXLE_EFFICIENCY[drive] - diffKinds.reduce((a, b) => a + b, 0);
  const gearEff = o.boxRatios.map((r) => gearMeshEfficiency(type, r, lossCoef) * axleEff);
  const clutchType = (String(d['clutch.type'] ?? 'single') === 'twin' ? 'twin' : 'single') as 'single' | 'twin';
  const usesClutch = type === 'manual' || type === 'sequential';
  const usesConverter = type === 'automatic' || type === 'cvt';
  const capSet = num(d['clutch.capacity'], 0);
  const spec: DrivelineSpec = {
    type,
    gearEff,
    shiftTime: num(d['gearbox.shiftTime'], 0) > 0 ? num(d['gearbox.shiftTime'], 0) : info.shiftTime,
    shiftTorque: info.shiftTorque,
    finalDrive: fd,
    engineInertia:
      o.engineInertia * num(d['driveline.flywheel'], 1) + info.inputInertia + (usesClutch ? CLUTCH_INFO[clutchType].inertia : 0) + (usesConverter ? CONVERTER_INERTIA : 0),
    outputInertia: 0.03 + (drive === 'AWD' ? 0.02 : 0),
    wheelInertia: wi
  };
  if (usesClutch) spec.clutchCapacity = capSet > 0 ? capSet : CLUTCH_INFO[clutchType].capacityFactor * o.peakTorque;
  if (usesConverter) spec.converter = { stall: num(d['converter.stall'], 2200), torqueRatio: num(d['converter.torqueRatio'], 1.9), lockup: d['converter.lockup'] !== false };
  if (drive === 'AWD') {
    const system = String(d['awd.system'] ?? 'permanent') as AwdSystem;
    const centre = lockSpecFromValues(d, 'centre');
    const coupling = num(d['awd.coupling'], 700);
    spec.awd = {
      system,
      rearSplit: num(d['awd.rearSplit'], 0.6),
      primary: String(d['awd.primary'] ?? 'front') === 'rear' ? 'rear' : 'front',
      coupling,
      centre: system === 'ondemand' ? couplingSpec(coupling) : system === 'parttime' ? { ...centre, kind: 'locked' } : centre
    };
  }
  return spec;
}

/** A plain driveline for a VehicleInput built without one: locked clutch, constant efficiency. */
export function plainDriveline(v: VehicleInput): DrivelineSpec {
  return {
    type: v.electric ? 'ev' : 'manual',
    gearEff: v.gearRatios.map(() => v.driveEfficiency),
    shiftTime: v.shiftTime,
    shiftTorque: 0,
    finalDrive: 1,
    engineInertia: v.electric ? 0.05 : 0.2,
    outputInertia: 0.03,
    wheelInertia: wheelInertia(v.primaryDrive === 'FWD' || (!v.primaryDrive && v.drive === 'FWD') ? v.front.tyreRadius : v.rear.tyreRadius)
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Power delivery

/** Radius turned by the main engine/gearbox branch (not necessarily the overall driven layout on an e-AWD hybrid). */
const drivenRadius = (v: VehicleInput) => (v.primaryDrive === 'FWD' || (!v.primaryDrive && v.drive === 'FWD') ? v.front.tyreRadius : v.rear.tyreRadius);
const peakPowerRpm = (v: VehicleInput) => v.torqueCurve.reduce((b, [r, t]) => (t * r > b.p ? { r, p: t * r } : b), { r: v.idleRpm * 2, p: 0 }).r;
const COUPLING_POINT = 0.85;

/** Torque ratio of the converter at speed ratio nu (turbine/pump): torqueRatio at stall, 1 at the coupling point. */
export const converterTorqueRatio = (torqueRatio: number, nu: number) => (nu >= COUPLING_POINT ? 1 : 1 + (torqueRatio - 1) * (1 - nu / COUPLING_POINT));

/**
 * Pump (engine) speed in rad/s for a converter whose stopped-turbine capacity matches the engine at `stall` rpm:
 * the engine torque curve meets the converter's absorbed torque c(nu)·w².
 */
export function converterPumpSpeed(v: VehicleInput, conv: { stall: number }, turbineRad: number, throttle = 1): number {
  const wStall = conv.stall * RPM2RAD;
  const c0 = (interp(v.torqueCurve, conv.stall) * throttle) / (wStall * wStall);
  const cap = (w: number) => c0 * (1 - 0.25 * Math.min(1, turbineRad / w) ** 2) * w * w;
  const lo = Math.max(v.idleRpm * RPM2RAD, turbineRad / 0.98);
  const hi = v.redlineRpm * 1.05 * RPM2RAD;
  const g = (w: number) => interp(v.torqueCurve, w / RPM2RAD) * throttle - cap(w);
  if (g(lo) <= 0 || lo >= hi) return lo;
  let a = lo,
    b = hi;
  for (let i = 0; i < 40; i++) {
    const m = (a + b) / 2;
    if (g(m) > 0) a = m;
    else b = m;
  }
  return (a + b) / 2;
}

export interface PowerState {
  /** Engine speed (rpm). */
  rpm: number;
  /** Driving force (N) at the tyres from the engine, before any traction limit. */
  force: number;
  /** Total ratio (gearbox x final drive) in use. */
  ratio: number;
  /** 0-1: how much of the engine inertia is dragged along with the car (0 while the clutch slips). */
  coupled: number;
  /** Separate force paths are retained so a through-the-road hybrid is traction-limited at the correct axle. */
  engineForce?: number;
  motorForce?: number;
}

const cut = (rpm: number, ratio: number): PowerState => ({ rpm, force: 0, ratio, coupled: 1 });

/** Total ratio in use: the fixed gear, or for a CVT the ratio that holds peak-power rpm within its range. */
function ratioFor(v: VehicleInput, dl: DrivelineSpec, gear: number, speed: number): number {
  if (dl.type !== 'cvt') return v.gearRatios[gear];
  const lo = Math.min(...v.gearRatios),
    hi = Math.max(...v.gearRatios);
  return clamp((peakPowerRpm(v) * RPM2RAD * drivenRadius(v)) / Math.max(0.1, speed), lo, hi);
}

/** Engine speed and wheel force in a gear at a road speed with full throttle (plus any axle-mounted hybrid motor). */
export function powerAt(v: VehicleInput, dl: DrivelineSpec, gear: number, speed: number): PowerState {
  const p = engineAt(v, dl, gear, speed);
  const m = v.axleMotor;
  if (!m) return p;
  const mrpm = (speed / m.tyreRadius) * m.ratio / RPM2RAD;
  if (mrpm > m.maxRpm) return { ...p, engineForce: p.force, motorForce: 0 };
  const motorForce = (interp(m.curve, mrpm) * m.ratio * m.efficiency) / m.tyreRadius;
  return { ...p, force: p.force + motorForce, engineForce: p.force, motorForce };
}

function engineAt(v: VehicleInput, dl: DrivelineSpec, gear: number, speed: number): PowerState {
  const r = drivenRadius(v);
  const ratio = ratioFor(v, dl, gear, speed);
  const eff = dl.type === 'cvt' ? dl.gearEff[0] : dl.gearEff[gear] ?? v.driveEfficiency;
  const turbine = (speed / r) * ratio; // rad/s at the gearbox input
  const locked = turbine / RPM2RAD;
  if (dl.type === 'ev') {
    if (locked > v.maxRpm) return cut(locked, ratio);
    return { rpm: locked, force: (interp(v.torqueCurve, locked) * ratio * eff) / r, ratio, coupled: 1 };
  }
  if (dl.converter) {
    const open = converterPumpSpeed(v, dl.converter, turbine);
    // the lock-up clutch closes once the turbine is within 10 % of pump speed (never in first gear of a stepped box)
    const lockedUp = dl.converter.lockup && (dl.type === 'cvt' || gear >= 1) && turbine / open > 0.9 && turbine > v.idleRpm * RPM2RAD;
    const w = lockedUp ? turbine : open;
    const rpm = w / RPM2RAD;
    if (rpm > v.redlineRpm * 1.02) return cut(rpm, ratio);
    const nu = clamp(turbine / w, 0, 1);
    const tr = lockedUp ? 1 : converterTorqueRatio(dl.converter.torqueRatio, nu);
    return { rpm, force: (interp(v.torqueCurve, rpm) * tr * ratio * eff) / r, ratio, coupled: lockedUp ? 1 : nu * nu };
  }
  // clutch: slips below the launch / idle floor, locked above it
  const floor = gear === 0 || dl.type === 'cvt' ? v.launchRpm : v.idleRpm * 1.05;
  const rpm = Math.max(locked, floor);
  if (rpm > v.redlineRpm) return cut(rpm, ratio);
  let t = interp(v.torqueCurve, rpm);
  if (dl.clutchCapacity !== undefined) t = Math.min(t, dl.clutchCapacity);
  return { rpm, force: (t * ratio * eff) / r, ratio, coupled: rpm > locked + 1 ? 0 : 1 };
}

/** Effective mass (kg) at a ratio: vehicle mass plus every rotating part reflected to the wheels. */
export function effectiveMass(v: VehicleInput, dl: DrivelineSpec, ratio: number, coupled = 1): number {
  const r = drivenRadius(v);
  const wheels = (4 * dl.wheelInertia) / (r * r);
  const out = (dl.outputInertia * dl.finalDrive * dl.finalDrive) / (r * r);
  const engine = (coupled * dl.engineInertia * ratio * ratio) / (r * r);
  return v.massKg + wheels + out + engine;
}

// ---------------------------------------------------------------------------------------------------------------
// Axle torque split under traction limits

/**
 * Drive force (N) the two axles can pass to the road when `demand` is asked of them, and the rear share. The
 * differential/coupling decides how much a gripping axle can take beyond the base split once the other one slips.
 */
export function allocateTraction(v: VehicleInput, dl: DrivelineSpec, demand: number, ax: number, speed: number): { total: number; rear: number } {
  const lim = axleLimits(v, ax, speed);
  if (v.drive === 'FWD') return { total: Math.min(demand, lim.front), rear: 0 };
  if (v.drive === 'RWD') return { total: Math.min(demand, lim.rear), rear: 1 };
  if (dl.independentAxles) {
    const sr = dl.independentAxles.rearShare;
    const rear = Math.min(demand * sr, lim.rear), front = Math.min(demand * (1 - sr), lim.front);
    return { total: rear + front, rear: rear / Math.max(1e-9, rear + front) };
  }
  const awd = dl.awd ?? { system: 'permanent', rearSplit: 0.6, primary: 'front', coupling: 700, centre: { kind: 'open', preload: 0, power: 0, coast: 0, bias: 1, viscousTorque: 0, activeTorque: 0 } as LockSpec };
  const r = drivenRadius(v);
  const cross = (f: number) => (lockTorque(awd.centre, (f * r) / Math.max(1, dl.finalDrive)) * Math.max(1, dl.finalDrive)) / r;
  const pack = (rear: number, front: number) => ({ total: rear + front, rear: rear / Math.max(1e-9, rear + front) });
  if (awd.system === 'ondemand') {
    const primFront = awd.primary === 'front';
    const Lp = primFront ? lim.front : lim.rear,
      Ls = primFront ? lim.rear : lim.front;
    const take = Math.min(demand, Lp);
    const extra = Math.min(demand - take, Ls, cross(demand));
    const p = take,
      s = Math.max(0, extra);
    return primFront ? pack(s, p) : pack(p, s);
  }
  const sr = awd.system === 'parttime' ? lim.rear / Math.max(1, lim.rear + lim.front) : clamp(awd.rearSplit, 0.02, 0.98);
  const fr = demand * sr,
    ff = demand * (1 - sr);
  if (awd.system === 'parttime') return pack(Math.min(fr, lim.rear), Math.min(ff, lim.front)).total < demand ? pack(lim.rear, lim.front) : pack(fr, ff);
  if (fr <= lim.rear && ff <= lim.front) return pack(fr, ff);
  // the axle that runs out of grip first limits the open split; a locking centre lets the other take extra
  const weakIsRear = lim.rear / sr < lim.front / (1 - sr);
  const Lw = weakIsRear ? lim.rear : lim.front,
    Ls = weakIsRear ? lim.front : lim.rear;
  const ratio = weakIsRear ? (1 - sr) / sr : sr / (1 - sr);
  const strong = Math.min(Ls, ratio * Lw + cross(demand));
  const rear = weakIsRear ? Lw : strong,
    front = weakIsRear ? strong : Lw;
  const out = pack(rear, front);
  return out.total > demand ? pack((rear * demand) / out.total, (front * demand) / out.total) : out;
}

/** Independent engine and e-axle branches cannot trade torque through an imaginary centre differential. */
function allocatePowerState(v: VehicleInput, dl: DrivelineSpec, st: PowerState, ax: number, speed: number): { total: number; rear: number } {
  if (!v.axleMotor || !v.primaryDrive || st.engineForce === undefined || st.motorForce === undefined) return allocateTraction(v, dl, st.force, ax, speed);
  const lim = axleLimits(v, ax, speed);
  const engineRear = v.primaryDrive === 'RWD';
  const motorRear = v.axleMotor.axle === 'rear';
  const scale = st.force / Math.max(1e-9, st.engineForce + st.motorForce);
  const rearDemand = ((engineRear ? st.engineForce : 0) + (motorRear ? st.motorForce : 0)) * scale;
  const frontDemand = ((!engineRear ? st.engineForce : 0) + (!motorRear ? st.motorForce : 0)) * scale;
  const rear = Math.min(rearDemand, lim.rear);
  const front = Math.min(frontDemand, lim.front);
  return { total: rear + front, rear: rear / Math.max(1e-9, rear + front) };
}

// ---------------------------------------------------------------------------------------------------------------
// Simulation

export interface ShiftEvent {
  from: number; // 1-based gear
  to: number;
  speed: number; // km/h at the start of the shift
  rpmBefore: number;
  rpmAfter: number;
  drop: number;
}

export interface TracePoint {
  t: number;
  kmh: number;
  rpm: number;
  gear: number; // 1-based
  accelG: number;
  /** Share of drive force at the rear axle (0-1). */
  rear: number;
  distance: number;
  /** True while the tyres, not the engine, set the acceleration. */
  tractionLimited: boolean;
}

export interface DrivetrainResult {
  t0to60mph?: number;
  t0to100?: number;
  t0to200?: number;
  quarterMile?: { time: number; trapSpeed: number };
  /** Steady top speed in m/s, the gear it is reached in (1-based) and what stops it. */
  topSpeed: number;
  topGear: number;
  topRpm: number;
  topLimit: 'drag' | 'rev';
  /** Rpm of the top gear at the top speed as a fraction of redline, and the ratio that would use the redline exactly. */
  topRpmFraction: number;
  peakAccelG: number;
  shifts: ShiftEvent[];
  trace: TracePoint[];
  /** Tractive force (N) per gear against speed (km/h), road load, the traction limit and the best-gear envelope. */
  tractive: { gears: { label: string; points: Point[] }[]; resistance: Point[]; tractionLimit: Point[]; envelope: Point[] };
  /** Wheel torque (Nm, both driven wheels together) of the envelope and the traction limit. */
  wheelTorque: { envelope: Point[]; tractionLimit: Point[] };
  /** Per gear/range end: redline speed and maximum usable speed (km/h), plus what limits that gear. */
  gears: { label: string; ratio: number; vRedline: number; vMax: number; limit: 'drag' | 'rev'; massFactor: number; efficiency: number }[];
}

const GEAR_LABEL = (v: VehicleInput, g: number) => (v.electric ? 'D' : String(g + 1));

/** Steady top speed by scanning speed for the best gear; also which limit stops the car. */
export function topSpeedOf(v: VehicleInput, dl: DrivelineSpec): { speed: number; gear: number; rpm: number; limit: 'drag' | 'rev' } {
  const n = v.gearRatios.length;
  let top = 0,
    topGear = n - 1;
  const step = 0.25;
  for (let s = 2; s < 160; s += step) {
    let best = 0,
      bg = n - 1;
    for (let g = 0; g < n; g++) {
      const f = powerAt(v, dl, g, s).force;
      if (f > best) (best = f), (bg = g);
    }
    if (best < resistance(v, s)) break;
    top = s;
    topGear = bg;
  }
  const last = n - 1;
  const rpmNext = ((top + step) / drivenRadius(v)) * ratioFor(v, dl, topGear, top + step) / RPM2RAD;
  const atTallest = dl.type === 'cvt' ? ratioFor(v, dl, topGear, top + step) <= Math.min(...v.gearRatios) * 1.0001 : topGear === last;
  const limit: 'drag' | 'rev' = atTallest && rpmNext > v.redlineRpm ? 'rev' : 'drag';
  const rpm = powerAt(v, dl, topGear, top).rpm;
  return { speed: top, gear: topGear + 1, rpm, limit };
}

/** Share of peak traction lost to wheelspin / clutch judder at a standing start (fades to zero by LAUNCH_SPIN_SPEED, m/s). */
const LAUNCH_SPIN: Record<DrivelineSpec['type'], number> = { manual: 0.07, sequential: 0.05, dct: 0.04, automatic: 0.04, cvt: 0.03, ev: 0.02 };
const LAUNCH_SPIN_SPEED = 12;

export function simulateDrivetrain(v: VehicleInput, driveline?: DrivelineSpec, opts: { dt?: number; maxTime?: number } = {}): DrivetrainResult {
  const dl = driveline ?? v.driveline ?? plainDriveline(v);
  const n = v.gearRatios.length;
  const r = drivenRadius(v);
  const dt = opts.dt ?? 0.01;
  const maxT = opts.maxTime ?? 120;
  const cvt = dl.type === 'cvt';

  let t = 0,
    sp = 0,
    dist = 0,
    gear = 0,
    shiftLeft = 0;
  let shiftRpmBefore = 0,
    shiftFromSpeed = 0,
    shiftFrom = 0;
  let limited = false;
  let t60: number | undefined, t100: number | undefined, t200: number | undefined;
  let quarter: DrivetrainResult['quarterMile'];
  const trace: TracePoint[] = [];
  const shifts: ShiftEvent[] = [];
  let peakAccel = 0;
  let nextSample = 0;
  let lastRpm = v.idleRpm;
  let rearShare = v.drive === 'RWD' ? 1 : v.drive === 'AWD' ? dl.awd?.rearSplit ?? 0.6 : 0;
  const crossing = (target: number, from: number, to: number, tNow: number) => tNow + (dt * (target - from)) / Math.max(1e-9, to - from);

  while (t < maxT && sp * 3.6 < 300) {
    const res = resistance(v, sp);
    let st: PowerState;
    let force = 0;
    let shifting = false;
    if (shiftLeft > 0) {
      shifting = true;
      shiftLeft -= dt;
      st = powerAt(v, dl, gear, sp);
      force = st.force * dl.shiftTorque;
      if (shiftLeft <= 0) {
        const drop = Math.max(0, shiftRpmBefore - st.rpm);
        shifts.push({ from: shiftFrom + 1, to: gear + 1, speed: shiftFromSpeed * 3.6, rpmBefore: shiftRpmBefore, rpmAfter: st.rpm, drop });
      }
    } else {
      st = powerAt(v, dl, gear, sp);
      force = st.force;
      if (!cvt && gear < n - 1) {
        const next = powerAt(v, dl, gear + 1, sp);
        const holdForTraction = limited && st.rpm < 0.97 * v.redlineRpm;
        const lowRpm = next.rpm < v.idleRpm * 1.1 && !v.electric;
        if (!lowRpm && (st.rpm >= 0.985 * v.redlineRpm || (!holdForTraction && (next.force > st.force || st.force === 0)))) {
          shiftFrom = gear;
          shiftFromSpeed = sp;
          shiftRpmBefore = st.rpm;
          gear++;
          if (dl.shiftTime > dt) {
            shiftLeft = dl.shiftTime;
            shifting = true;
            force = 0;
            st = next;
          } else {
            st = next;
            force = next.force;
            shifts.push({ from: gear, to: gear + 1, speed: sp * 3.6, rpmBefore: shiftRpmBefore, rpmAfter: next.rpm, drop: Math.max(0, shiftRpmBefore - next.rpm) });
          }
          if (shifting) force = next.force * dl.shiftTorque;
        }
      }
    }
    const meff = effectiveMass(v, dl, st.ratio, st.coupled);
    const mTrac = v.massKg + (4 * dl.wheelInertia) / (r * r);
    const axEng = (force - res) / meff;
    let ax = axEng;
    limited = false;
    if (force > 0) {
      let a = Math.max(0, axEng);
      for (let i = 0; i < 5; i++) {
        const alloc = allocatePowerState(v, dl, { ...st, force }, a, sp);
        rearShare = alloc.rear;
        // wheelspin overshoot at a standing start: grip delivered sits a little under the peak until the car is rolling
        const spin = LAUNCH_SPIN[dl.type] * Math.max(0, 1 - sp / LAUNCH_SPIN_SPEED);
        const delivered = alloc.total < force - 1e-6 ? alloc.total * (1 - spin) : alloc.total;
        if (delivered < force - 1e-6) {
          ax = Math.min(axEng, (delivered - res) / mTrac);
          limited = true;
        } else {
          ax = axEng;
          limited = false;
        }
        a = Math.max(0, ax);
      }
    } else ax = -res / meff;
    if (!shifting && ax <= 0.002 && sp > 5) break;
    peakAccel = Math.max(peakAccel, ax);

    const sp2 = Math.max(0, sp + ax * dt);
    if (t60 === undefined && sp2 >= 26.8224) t60 = crossing(26.8224, sp, sp2, t);
    if (t100 === undefined && sp2 >= 100 / 3.6) t100 = crossing(100 / 3.6, sp, sp2, t);
    if (t200 === undefined && sp2 >= 200 / 3.6) t200 = crossing(200 / 3.6, sp, sp2, t);
    const d2 = dist + 0.5 * (sp + sp2) * dt;
    if (!quarter && d2 >= 402.336) quarter = { time: crossing(402.336, dist, d2, t), trapSpeed: sp2 * 3.6 };
    if (t >= nextSample) {
      // while shifting the engine falls from its pre-shift speed to the new gear's
      const rpm = shifting ? st.rpm + (shiftRpmBefore - st.rpm) * clamp(shiftLeft / Math.max(dl.shiftTime, dt), 0, 1) : st.rpm;
      lastRpm = rpm;
      trace.push({ t, kmh: sp * 3.6, rpm, gear: gear + 1, accelG: ax / G, rear: rearShare, distance: dist, tractionLimited: limited });
      nextSample += 0.1;
    }
    sp = sp2;
    dist = d2;
    t += dt;
  }
  trace.push({ t, kmh: sp * 3.6, rpm: lastRpm, gear: gear + 1, accelG: 0, rear: rearShare, distance: dist, tractionLimited: false });

  // ---- steady top speed and gearing
  const top = topSpeedOf(v, dl);

  // ---- tractive force charts
  const vMax = Math.max(30, top.speed * 1.08);
  const gears: DrivetrainResult['tractive']['gears'] = [];
  const table: DrivetrainResult['gears'] = [];
  const gearLimit = (g: number, ratio: number) => {
    const red = (v.redlineRpm * RPM2RAD * r) / ratio;
    let usable = 0;
    for (let s = 0.5; s <= red + 1e-9; s += 0.25) {
      if (powerAt(v, dl, g, s).force >= resistance(v, s)) usable = Math.min(s, red);
      else if (usable > 0) break;
    }
    return { red, usable, limit: usable >= red - 0.26 ? 'rev' as const : 'drag' as const };
  };
  for (let g = 0; g < n; g++) {
    const ratio = v.gearRatios[g];
    const gl = gearLimit(g, ratio);
    const vRed = gl.red;
    const vHi = Math.min(vMax, vRed);
    const vLo = g === 0 ? 0.5 : Math.min(vHi * 0.9, (v.idleRpm * 1.05 * RPM2RAD * r) / ratio);
    const pts: Point[] = [];
    for (let i = 0; i <= 24; i++) {
      const s = vLo + ((vHi - vLo) * i) / 24;
      pts.push({ x: s * 3.6, y: powerAt(v, dl, g, s).force });
    }
    if (!cvt) gears.push({ label: GEAR_LABEL(v, g), points: pts });
    if (!cvt) table.push({ label: GEAR_LABEL(v, g), ratio, vRedline: vRed * 3.6, vMax: gl.usable * 3.6, limit: gl.limit, massFactor: effectiveMass(v, dl, ratio, 1) / v.massKg, efficiency: dl.gearEff[g] ?? v.driveEfficiency });
  }
  if (cvt) {
    const pts: Point[] = [];
    for (let i = 0; i <= 40; i++) {
      const s = 0.5 + ((vMax - 0.5) * i) / 40;
      pts.push({ x: s * 3.6, y: powerAt(v, dl, 0, s).force });
    }
    gears.push({ label: 'CVT', points: pts });
    const ends = [Math.max(...v.gearRatios), Math.min(...v.gearRatios)];
    for (const [i, ratio] of ends.entries()) {
      const red = (v.redlineRpm * RPM2RAD * r) / ratio;
      table.push({ label: i === 0 ? 'Low' : 'High', ratio, vRedline: red * 3.6, vMax: top.speed * 3.6, limit: top.limit, massFactor: effectiveMass(v, dl, ratio, 1) / v.massKg, efficiency: dl.gearEff[0] ?? v.driveEfficiency });
    }
  }
  const res: Point[] = [],
    lim: Point[] = [],
    env: Point[] = [],
    envT: Point[] = [],
    limT: Point[] = [];
  for (let i = 0; i <= 60; i++) {
    const s = (vMax * i) / 60;
    const rl = resistance(v, s);
    let best = 0;
    for (let g = 0; g < n; g++) best = Math.max(best, powerAt(v, dl, g, s).force);
    let a = 4,
      tl = 0;
    for (let k = 0; k < 6; k++) {
      tl = allocateTraction(v, dl, 1e9, Math.max(0, a), s).total;
      a = (tl - rl) / v.massKg;
    }
    res.push({ x: s * 3.6, y: rl });
    lim.push({ x: s * 3.6, y: tl });
    env.push({ x: s * 3.6, y: best });
    envT.push({ x: s * 3.6, y: best * r });
    limT.push({ x: s * 3.6, y: tl * r });
  }

  return {
    t0to60mph: t60,
    t0to100: t100,
    t0to200: t200,
    quarterMile: quarter,
    topSpeed: top.speed,
    topGear: top.gear,
    topRpm: top.rpm,
    topLimit: top.limit,
    topRpmFraction: top.rpm / v.redlineRpm,
    peakAccelG: peakAccel / G,
    shifts,
    trace,
    tractive: { gears, resistance: res, tractionLimit: lim, envelope: env },
    wheelTorque: { envelope: envT, tractionLimit: limT },
    gears: table
  };
}

/** Static rpm drop when upshifting at `rpm` from gear i to i+1 (ratios highest first). */
export function upshiftDrops(ratios: number[], rpm: number): number[] {
  return ratios.slice(0, -1).map((r, i) => rpm * (1 - ratios[i + 1] / r));
}

// ---------------------------------------------------------------------------------------------------------------
// Warnings

/** Typical rated input torque (Nm) of each gearbox family; a heuristic for the capacity warning, not a part spec. */
export const GEARBOX_RATED_TORQUE: Record<GearboxType, number> = { manual: 700, sequential: 900, dct: 800, automatic: 900, cvt: 400 };

export function drivetrainWarnings(v: VehicleInput, dl: DrivelineSpec, res: DrivetrainResult): string[] {
  const out: string[] = [];
  const peak = Math.max(...v.torqueCurve.map((p) => p[1]));
  const peakTorqueRpm = v.torqueCurve.reduce((b, p) => (p[1] > b[1] ? p : b), v.torqueCurve[0])[0];
  if (dl.clutchCapacity !== undefined && dl.clutchCapacity < peak * 1.05) out.push(`Clutch capacity ${dl.clutchCapacity.toFixed(0)} Nm is below ${(peak * 1.05).toFixed(0)} Nm (1.05 x peak torque): it will slip under full power and the car loses acceleration.`);
  const rated = (GEARBOX_RATED_TORQUE as Record<string, number>)[dl.type];
  if (!v.electric && rated && peak > rated) out.push(`Peak input torque ${peak.toFixed(0)} Nm (engine plus crank-mounted hybrid assist) exceeds the typical ${rated} Nm rating of a ${dl.type === 'dct' ? 'DCT' : dl.type} gearbox: expect it to be the weak link; pick a stronger gearbox type.`);
  if (dl.converter && dl.converter.stall < v.idleRpm * 1.5) out.push(`Converter stall speed ${dl.converter.stall} rpm is barely above idle: weak launch.`);
  if (dl.converter && dl.converter.stall > peakTorqueRpm * 1.4) out.push(`Converter stall speed ${dl.converter.stall} rpm is far above the torque peak (${peakTorqueRpm.toFixed(0)} rpm): the engine flares and wastes fuel at launch.`);
  if (!v.electric && res.topLimit === 'rev' && powerBalancedTopSpeed(v).speed > res.topSpeed * 1.03) out.push(`Top speed (${(res.topSpeed * 3.6).toFixed(0)} km/h) is rev-limited in the last gear: the engine still has power in hand, so a taller top gear would go faster.`);
  if (!v.electric && res.topLimit === 'drag' && res.topRpmFraction < 0.8 && dl.type !== 'cvt') out.push(`Top speed is drag-limited at only ${(res.topRpmFraction * 100).toFixed(0)} % of redline: the top gear is too tall to pull; a shorter one would reach a higher speed.`);
  const big = res.shifts.find((s) => s.drop > maxShiftDrop(s.from) * s.rpmBefore && s.rpmBefore > 0);
  if (big) out.push(`Gear ${big.from} to ${big.to} drops ${big.drop.toFixed(0)} rpm (${((big.drop / big.rpmBefore) * 100).toFixed(0)} %): the engine falls out of its power band.`);
  const low = res.shifts.find((s) => s.rpmAfter < peakTorqueRpm * 0.7);
  if (low && !big) out.push(`After the ${low.from} to ${low.to} shift the engine is at ${low.rpmAfter.toFixed(0)} rpm, well below the torque peak (${peakTorqueRpm.toFixed(0)} rpm).`);
  const sorted = [...v.gearRatios].sort((a, b) => b - a);
  if (!v.electric && dl.type !== 'cvt' && sorted.some((x, i) => x !== v.gearRatios[i])) out.push('Gear ratios are not in descending order.');
  if (!v.electric && dl.type !== 'cvt') {
    const nearDuplicate = v.gearRatios.findIndex((x, i) => i < v.gearRatios.length - 1 && x / v.gearRatios[i + 1] < 1.04);
    if (nearDuplicate >= 0) out.push(`Gear ${nearDuplicate + 1} and Gear ${nearDuplicate + 2} overlap (less than a 4 % ratio step): the extra shift adds almost no speed range.`);
    const firstTrace = res.trace.filter((p) => p.gear === 1 && p.kmh > 2);
    const limitedShare = firstTrace.filter((p) => p.tractionLimited).length / Math.max(1, firstTrace.length);
    if (res.gears[0]?.vRedline < 30 && limitedShare > 0.6) out.push(`Gear 1 reaches redline at only ${res.gears[0].vRedline.toFixed(0)} km/h and is traction-limited for most of the run: a taller first gear can avoid an early shift without hurting launch.`);
  }
  return out;
}

/** Largest acceptable rpm drop per shift: 1st to 2nd is normally the biggest step (40-50 % in production gearboxes). */
const maxShiftDrop = (fromGear: number) => (fromGear === 1 ? 0.5 : 0.38);

export interface DrivetrainFixAction {
  /** Settings changed together in one undoable edit. */
  changes: Record<string, number>;
  label: string;
}

/** Verified, conservative one-click remedies for warnings that have an unambiguous drivetrain-setting fix. */
export function drivetrainFixActions(v: VehicleInput, dl: DrivelineSpec, res: DrivetrainResult): DrivetrainFixAction[] {
  const out: DrivetrainFixAction[] = [];
  const peak = Math.max(...v.torqueCurve.map((p) => p[1]));
  if (dl.clutchCapacity !== undefined && dl.clutchCapacity < peak * 1.05) {
    const cap = Math.ceil((peak * 1.15) / 10) * 10;
    out.push({ changes: { 'clutch.capacity': cap }, label: `Set Clutch torque capacity to ${cap} Nm` });
  }
  if (!v.electric && dl.type !== 'cvt') {
    const fd = Math.max(1e-9, dl.finalDrive);
    const box = v.gearRatios.map((x) => x / fd);
    const sorted = [...box].sort((a, b) => b - a);
    if (sorted.some((x, i) => Math.abs(x - box[i]) > 1e-9)) {
      out.push({ changes: Object.fromEntries(sorted.map((x, i) => [`gearbox.gear${i + 1}`, Math.round(x * 100) / 100])), label: `Sort Gear 1-${box.length} ratios descending` });
    }
    const gap = res.shifts.find((s) => s.drop > maxShiftDrop(s.from) * s.rpmBefore && s.rpmBefore > 0);
    const overlap = box.some((x, i) => i < box.length - 1 && x / box[i + 1] < 1.04);
    if ((gap || overlap) && sorted.every((x, i) => Math.abs(x - box[i]) < 1e-9)) {
      // gentlest progression that clears both the big-drop and the overlap warnings (falls back to geometric)
      const ok = (r: number[]) => r.every((x, i) => i === r.length - 1 || (x / r[i + 1] >= 1.04 && 1 - r[i + 1] / x <= maxShiftDrop(i + 1)));
      const tries = [0.4, 0.25, 0.1, 0].map((pr) => progressiveRatios(box[0], box[box.length - 1], box.length, pr));
      const spaced = tries.find(ok) ?? tries[tries.length - 1];
      out.push({ changes: Object.fromEntries(spaced.map((x, i) => [`gearbox.gear${i + 1}`, Math.round(x * 100) / 100])), label: `Auto-space Gear 1-${box.length} ratios` });
    }
    const best = powerBalancedTopSpeed(v);
    if ((res.topLimit === 'rev' && best.speed > res.topSpeed * 1.03) || (res.topLimit === 'drag' && res.topRpmFraction < 0.8)) {
      const ratio = clamp(gearForSpeed(best.speed * 3.6, best.rpm, drivenRadius(v), fd), 0.2, 8);
      const id = `gearbox.gear${box.length}`;
      const rounded = Math.round(ratio * 100) / 100;
      if (Math.abs(rounded - box[box.length - 1]) >= 0.005) out.push({ changes: { [id]: rounded }, label: `Set Gear ${box.length} to ${rounded.toFixed(2)}:1 for power-balanced top speed` });
    }
  }
  return out;
}
