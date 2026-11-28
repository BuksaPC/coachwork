/**
 * Warnings about unrealistic suspension combinations. Worded to be classified under "Chassis" by ui/warnings.ts
 * (so they avoid the words wheel, tyre, engine, gear, motor).
 */
import { G, rideAxle, rollCamber, rollGradientOf } from './model';
import { inputFromCar, type CarLike } from './inputs';
import type { AxleInput, VehicleInput } from './types';

export const RIDE_HZ_RANGE: [number, number] = [0.8, 3.5];

export function suspensionWarningsFor(v: VehicleInput, rollGradientDegPerG: number): string[] {
  const out: string[] = [];
  const staticF = v.frontFrac * v.massKg * G,
    staticR = (1 - v.frontFrac) * v.massKg * G;
  const axles: [string, AxleInput, number][] = [
    ['Front', v.front, staticF],
    ['Rear', v.rear, staticR]
  ];
  const ride = axles.map(([, a, w]) => rideAxle(a, w));
  axles.forEach(([name, a, w], i) => {
    const r = ride[i];
    if (r.freq < RIDE_HZ_RANGE[0] || r.freq > RIDE_HZ_RANGE[1]) out.push(`${name} suspension: ride frequency ${r.freq.toFixed(2)} Hz is outside the usual ${RIDE_HZ_RANGE[0]}-${RIDE_HZ_RANGE[1]} Hz (${r.freq < RIDE_HZ_RANGE[0] ? 'floaty' : 'harsh'}).`);
    if (r.zetaBump < 0.2 || r.zetaRebound < 0.2) out.push(`${name} suspension: damping ratio ${Math.min(r.zetaBump, r.zetaRebound).toFixed(2)} is below 0.2, the body will keep bouncing after a bump.`);
    if (r.zetaBump > 1 || r.zetaRebound > 1) out.push(`${name} suspension: damping ratio ${Math.max(r.zetaBump, r.zetaRebound).toFixed(2)} is above 1.0, the damper is stiffer than critical and the axle will pack down.`);
    const s = a.susp;
    if (s) {
      const corner = w / 2;
      const defl = corner / a.springNm;
      const bumpTravel = s.travelBump;
      if (bumpTravel > 0 && defl > 2 * bumpTravel) out.push(`${name} suspension: bump travel (${(bumpTravel * 1000).toFixed(0)} mm) is under half the static spring deflection (${(defl * 1000).toFixed(0)} mm), the bump stop takes over almost immediately.`);
      const droop = s.travelDroop;
      if (defl > 3 * droop && droop > 0) out.push(`${name} suspension: static spring deflection (${(defl * 1000).toFixed(0)} mm) is more than three times the droop travel (${(droop * 1000).toFixed(0)} mm), the spring will lose its load at full droop.`);
      if (s.rollCentre > 0.45) out.push(`${name} suspension: roll centre at ${(s.rollCentre * 1000).toFixed(0)} mm is very high, expect jacking forces and abrupt lateral load transfer.`);
      if ((s.antiDive > 0.8 && name === 'Front') || (s.antiSquat > 0.8 && name === 'Rear')) out.push(`${name} suspension: anti-${name === 'Front' ? 'dive' : 'squat'} above 80 % stiffens the ride over bumps (kick-back through the arms).`);
      const rollRad = (rollGradientDegPerG * Math.PI) / 180;
      const outer = rollCamber(a, rollRad)[0];
      if (outer > 3) out.push(`${name} suspension: the outside tyre reaches ${outer.toFixed(1)} deg of positive camber at 1 g, cornering grip suffers. Add negative camber or camber gain.`);
    }
  });
  if (ride[1].freq < 0.8 * ride[0].freq) out.push(`Rear suspension ride frequency (${ride[1].freq.toFixed(2)} Hz) is far below the front (${ride[0].freq.toFixed(2)} Hz): the car will pitch instead of riding flat. Aim for a rear frequency at or a little above the front.`);
  return out;
}

/** Suspension warnings for a built car. Never throws: a failing estimate must not break a build. */
export function suspensionWarnings(car: CarLike): string[] {
  try {
    const v = inputFromCar(car);
    return suspensionWarningsFor(v, rollGradientOf(v));
  } catch {
    return [];
  }
}
