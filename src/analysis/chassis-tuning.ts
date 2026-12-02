/** Pure chassis setup helpers shared by the Chassis UI and unit tests. */
import type { CarDesign } from '../core/design';
import type { AxleInput, VehicleInput } from './types';
import { G } from './model';
import { bodyParamDefs } from '../body';
import { resolveParams } from '../core/params';
import { openWheels } from '../body/open-wheel';

export type TuneMode = 'comfort' | 'sport' | 'track';
export interface TuneTargets {
  frontHz: number;
  rearHz: number;
  bumpZeta: number;
  reboundZeta: number;
  arbFraction: number;
}

export const TUNE_TARGETS: Record<TuneMode, TuneTargets> = {
  comfort: { frontHz: 1.15, rearHz: 1.3, bumpZeta: 0.28, reboundZeta: 0.48, arbFraction: 0.18 },
  sport: { frontHz: 1.6, rearHz: 1.75, bumpZeta: 0.36, reboundZeta: 0.58, arbFraction: 0.3 },
  track: { frontHz: 2.2, rearHz: 2.35, bumpZeta: 0.45, reboundZeta: 0.7, arbFraction: 0.45 }
};

const snap = (x: number, step: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(x / step) * step));
const sprungCornerMass = (a: AxleInput, axleLoadN: number) => Math.max(10, axleLoadN / 2 / G - a.unsprungKg);

/** Wheel spring rate (N/mm) which gives the requested sprung ride frequency, including tyre stiffness in series. */
export function springRateForFrequency(a: AxleInput, axleLoadN: number, hz: number): number {
  const m = sprungCornerMass(a, axleLoadN);
  const effective = (2 * Math.PI * hz) ** 2 * m;
  if (effective >= a.tyreVertical * 0.95) return 400;
  return (effective * a.tyreVertical) / (a.tyreVertical - effective) / 1000;
}

/** Wheel damping coefficient (N s/m) for a damping ratio at the requested ride frequency. */
export function dampingForRatio(a: AxleInput, axleLoadN: number, hz: number, zeta: number): number {
  const m = sprungCornerMass(a, axleLoadN);
  const effective = (2 * Math.PI * hz) ** 2 * m;
  return 2 * zeta * Math.sqrt(effective * m);
}

/** A coherent spring/damper/ARB patch. Applying the returned object once is one undo step. */
export function tuneChassis(v: VehicleInput, mode: TuneMode): Record<string, number | boolean> {
  const t = TUNE_TARGETS[mode];
  const out: Record<string, number | boolean> = {};
  for (const [name, a, load, hz] of [
    ['front', v.front, v.frontFrac * v.massKg * G, t.frontHz],
    ['rear', v.rear, (1 - v.frontFrac) * v.massKg * G, t.rearHz]
  ] as const) {
    const spring = snap(springRateForFrequency(a, load, hz), 1, 5, 400);
    out[`${name}.springRate`] = spring;
    out[`${name}.damperBump`] = snap(dampingForRatio(a, load, hz, t.bumpZeta), 50, 200, 20000);
    out[`${name}.damperRebound`] = snap(dampingForRatio(a, load, hz, t.reboundZeta), 50, 200, 30000);
    out[`${name}.antiRollBarOn`] = true;
    out[`${name}.antiRollBar`] = snap(spring * t.arbFraction, 1, 0, 200);
  }
  return out;
}

/** Approximate outside-front-tyre (kerb-to-kerb) turning diameter from bicycle geometry. */
export function turningDiameter(wheelbase: number, frontTrack: number, lockDeg: number): number {
  const lock = Math.max(1, Math.min(89, lockDeg)) * Math.PI / 180;
  const rearCentreRadius = wheelbase / Math.tan(lock);
  return 2 * Math.hypot(rearCentreRadius + frontTrack / 2, wheelbase);
}

/** Static tyre-to-wheelhouse crown room. Open-wheel layouts have no arch collision. */
export function archBumpClearance(design: CarDesign, axle: 'front' | 'rear'): number {
  const b = resolveParams(bodyParamDefs, design.body.values);
  if (openWheels(b)) return Infinity;
  const gap = Number(b['arches.wheelGap']);
  const well = Number(b['arches.wellDepth']);
  const ride = Number(design.chassis[`${axle}.rideHeight`] ?? 0);
  return Math.max(0, gap + well + ride);
}
