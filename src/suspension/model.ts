/**
 * Per-axle suspension model: turns the chassis values into kinematic curves (camber, toe, roll centre, motion ratio),
 * a wheel-rate curve (spring type, bump stop, rising rate) and a damper force-velocity curve. Pure functions; the
 * handling analysis and the Chassis tab both read the result. Formulas are documented in docs/handling.md.
 */
import type { AxleValues, DamperType, SpringType, SuspensionType } from '../beamng/params';
import { axleDims, hardpoints, isRigid, isRigidAxle, lowerAngleOf, rollBehaviour, strutAngleOf, sweepTravel, upperAngleOf, type AxleDims, type GeoOptions, type Hardpoints, type KinematicInput, type RollKinematics, type TravelSample } from './kinematics';

export type ResolvedSpring = Exclude<SpringType, 'auto'>;

export const resolveSpringType = (type: SuspensionType, s: SpringType): ResolvedSpring => (s !== 'auto' ? s : type === 'solid_axle_leaf' ? 'leaf' : 'coil');
/** Extra rising rate (x spring) the BeamNG export adds for gas springs: the closest a two-stage bound gets to the gas law. */
export const SPRING_EXPORT_EXTRA: Record<ResolvedSpring, number> = { coil: 0, leaf: 0, torsion_bar: 0, air: 0.9, hydropneumatic: 1.6 };
/** Gas spring reference length (m) and polytropic exponent: wheel rate scales as (1 - z/L)^-(gamma+1). */
const GAS: Partial<Record<ResolvedSpring, { L: number; gamma: number }>> = { air: { L: 0.3, gamma: 1.3 }, hydropneumatic: { L: 0.16, gamma: 1.4 } };
/** Seal and gas-pressure friction of each damper construction (N at the damper rod, shown at the wheel). */
export const DAMPER_FRICTION: Record<DamperType, number> = { twin_tube: 40, monotube: 90, coilover: 60 };

/** Progressive rate the exporter adds to the player's own rising-rate setting. */
export const effectiveProgressive = (av: Pick<AxleValues, 'progressive' | 'springType' | 'type'>) => av.progressive + SPRING_EXPORT_EXTRA[resolveSpringType(av.type, av.springType)];

export function geoOptionsOf(av: AxleValues): GeoOptions {
  return { lowerAngle: av.geoLowerAngle, upperAngle: av.geoUpperAngle, upperRatio: av.geoUpperRatio, strutAngle: av.geoStrutAngle, rollCentre: av.geoRollCentre, tieOffset: av.tieOffset };
}

/** Tilt (tan of the arm pivot axis angle, positive = rising toward the car's rear) the exporter builds for the anti-pitch settings. */
export function pivotTilt(av: Pick<AxleValues, 'antiDive' | 'antiSquat'>, axle: 'front' | 'rear', cogHeight: number, wheelbase: number): number {
  const k = cogHeight / Math.max(1, wheelbase);
  return axle === 'front' ? av.antiDive * k : -av.antiSquat * k;
}

/** Intrinsic roll stiffness (Nm/rad) of the axle itself, as built by chassis.ts: leaf pack or twist beam. */
export function intrinsicRollStiffness(type: SuspensionType): number {
  if (type === 'solid_axle_leaf') return 9000 * 0.75 * 0.75;
  if (type === 'torsion_beam') return 18000 * 0.45 * 0.45;
  return 0;
}

export interface RatePoint {
  z: number;
  /** Wheel rate (N/m) of the modelled spring including bump stop and rising rate. */
  rate: number;
  /** Same with the BeamNG export's approximation (only differs for gas springs). */
  exported: number;
}

export interface DamperCurve {
  /** Wheel velocity (m/s, bump positive) and damper force at the wheel (N, bump positive). */
  points: { v: number; f: number }[];
  /** Same for the Sport setting of adaptive dampers. */
  sport?: { v: number; f: number }[];
  splitWheelSpeed: number;
}

export interface AxleSuspension {
  type: SuspensionType;
  spring: ResolvedSpring;
  damper: DamperType;
  dims: AxleDims;
  hp: Hardpoints;
  samples: TravelSample[];
  staticIndex: number;
  roll: RollKinematics;
  rates: RatePoint[];
  damperCurve: DamperCurve;
  travelBump: number;
  travelDroop: number;
  /** Static roll-centre height (m) as the handling model uses it. */
  rollCentre: number;
  /** Spring motion ratio at the design position, and the installation ratio (its square). */
  motionRatio: number;
  installRatio: number;
  /** Spring rate at the spring itself (N/mm) for the chosen wheel rate. */
  springBeamNmm: number;
  /** Camber change (deg) over the first 25 mm of bump, and bump steer (deg) over the same. */
  camberGain25: number;
  bumpSteer25: number;
  /** Outer-wheel camber change relative to the ground per degree of body roll; camber relative to the body per degree. */
  camberRollRate: number;
  /** Intrinsic roll stiffness (Nm/rad). */
  rollExtra: number;
  kingpin: { inclinationDeg: number; scrub: number; casterTrail: number };
  /** Arm angles (deg, inboard up) and strut inclination of the geometry actually in use. */
  angles: { lower: number; upper: number; strut: number; ratio: number };
  antiDive: number;
  antiSquat: number;
  /** Exported pivot-axis tilt (tan). */
  tilt: number;
}

const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

export interface AxleSuspensionInput {
  av: AxleValues;
  axle: 'front' | 'rear';
  track: number;
  hubZ: number;
  tire: { width: number; radius: number; rimRadius: number };
  cogHeight: number;
  wheelbase: number;
  splitSpeed: number;
  adaptive: boolean;
  sportScale: number;
}

/** Wheel-rate curve over the swept travel. */
function rateCurve(av: AxleValues, spring: ResolvedSpring, samples: TravelSample[], staticIndex: number): RatePoint[] {
  const mr0 = samples[staticIndex]?.mr || 1;
  const k0 = (av.springNmm * 1000) / (mr0 * mr0); // spring beam rate N/m
  const zb = av.travelBump * av.bumpStopStart;
  const prog = av.progressive;
  const progExported = effectiveProgressive(av);
  const gas = GAS[spring];
  return samples.map((s) => {
    const mr2 = s.mr * s.mr;
    const base = k0 * mr2;
    let factor = 1;
    if (gas) factor = Math.pow(Math.max(0.2, 1 - s.z / gas.L), -(gas.gamma + 1));
    else if (spring === 'leaf') factor = Math.max(0.6, 1 + 0.25 * (s.z / Math.max(0.01, av.travelBump)));
    const stop = av.bumpStop * (smooth((s.z - zb) / (0.02 / s.mr)) + smooth((-s.z - av.travelDroop) / (0.02 / s.mr)));
    const pr = (p: number) => p * smooth((s.z - zb * 0.5) / (0.04 / s.mr));
    return { z: s.z, rate: base * (factor + stop + pr(prog)), exported: base * (1 + stop + pr(progExported)) };
  });
}

export function damperCurves(av: AxleValues, damper: DamperType, mr: number, splitSpeed: number, sportScale: number, adaptive: boolean): DamperCurve {
  const split = splitSpeed / Math.max(0.2, mr);
  const fr = DAMPER_FRICTION[damper];
  const force = (v: number, scale: number) => {
    const a = Math.abs(v);
    const c = v >= 0 ? av.bump : av.rebound;
    const fast = v >= 0 ? av.fastBump : av.fastRebound;
    const f = a <= split ? c * a : c * split + c * fast * (a - split);
    return Math.sign(v) * (f * scale + (a > 1e-4 ? fr : 0));
  };
  const vs = Array.from({ length: 41 }, (_, i) => -0.5 + i * 0.025);
  const points = vs.map((v) => ({ v, f: force(v, 1) }));
  return { points, sport: adaptive ? vs.map((v) => ({ v, f: force(v, sportScale) })) : undefined, splitWheelSpeed: split };
}

export function analyseAxleSuspension(inp: AxleSuspensionInput): AxleSuspension {
  const { av } = inp;
  const dims = axleDims(inp.track, inp.hubZ, inp.tire);
  const geo = geoOptionsOf(av);
  const spring = resolveSpringType(av.type, av.springType);
  const kin: KinematicInput = {
    type: av.type,
    dims,
    geo,
    staticCamber: av.camber,
    staticToe: av.toe,
    travelBump: av.travelBump,
    travelDroop: av.travelDroop,
    rideHeight: av.rideHeight
  };
  const { hp, samples, staticIndex } = sweepTravel(kin, 28, av.travelBump * 0.3);
  const roll = rollBehaviour(kin);
  const at = (z: number, key: 'camber' | 'toe') => {
    let best = samples[0];
    for (const s of samples) if (Math.abs(s.z - z) < Math.abs(best.z - z)) best = s;
    return best[key];
  };
  const mr0 = samples[staticIndex]?.mr ?? 1;
  const rcSample = samples[staticIndex]?.rc;
  const rollCentre = isRigid(av.type) ? hp.lateralHeight ?? 0.3 : Number.isFinite(rcSample) ? Math.max(-0.5, Math.min(1.5, rcSample as number)) : 0.1;
  const rates = rateCurve(av, spring, samples, staticIndex);
  const dz = Math.min(0.025, av.travelBump);
  const axis = { dy: hp.UO[0] - hp.LO[0], dz: hp.UO[1] - hp.LO[1] };
  const kpi = Math.atan2(-axis.dy, axis.dz);
  const yGround = hp.LO[0] + axis.dy * ((0 - hp.LO[1]) / axis.dz);
  const caster = av.caster * (Math.PI / 180);
  return {
    type: av.type,
    spring,
    damper: av.damperType,
    dims,
    hp,
    samples,
    staticIndex,
    roll,
    rates,
    damperCurve: damperCurves(av, av.damperType, mr0, inp.splitSpeed, inp.sportScale, inp.adaptive),
    travelBump: av.travelBump,
    travelDroop: av.travelDroop,
    rollCentre,
    motionRatio: mr0,
    installRatio: mr0 * mr0,
    springBeamNmm: av.springNmm / (mr0 * mr0),
    camberGain25: at(dz, 'camber') - at(0, 'camber'),
    bumpSteer25: at(dz, 'toe') - at(0, 'toe'),
    camberRollRate: roll.outerRate,
    rollExtra: intrinsicRollStiffness(av.type),
    kingpin: { inclinationDeg: (kpi * 180) / Math.PI, scrub: dims.halfTrack - yGround, casterTrail: Math.tan(caster) * dims.tyreRadius },
    angles: { lower: lowerAngleOf(hp), upper: upperAngleOf(hp), strut: strutAngleOf(hp), ratio: hp.lowerArmLength ? hp.upperArmLength / hp.lowerArmLength : 0 },
    antiDive: av.antiDive,
    antiSquat: av.antiSquat,
    tilt: pivotTilt(av, inp.axle, inp.cogHeight, inp.wheelbase)
  };
}

export { isRigidAxle };
