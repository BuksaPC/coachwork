import { numOrAuto } from '../../core/params';
import type { Statics } from './state';
import { clamp, smooth, pick } from './math';
/** Chen–Flynn: bar = A + B*Pmax[bar] + C*Sp[m/s] + D*Sp². */
export function fmepBar(s: Statics, rpm: number, pmaxBar: number): number {
  const c = s.c;
  const sp = (2 * s.strokeEq * rpm) / 60;
  let f0 = 0.45 * (s.diesel ? 1.25 : s.rotary ? 0.95 : 1) * Math.pow(0.5 / s.vCylL, 0.12);
  const vt = pick({ ohv: -0.02, sohc: 0, dohc: 0.05, desmo: 0.03, pneumatic: -0.08, none: 0 }, c.valvetrain, 0);
  f0 += .10 + vt + 0.025 * (c.valves - 2) + (c.vvt !== 'none' ? 0.02 : 0) + (c.vvl ? 0.02 : 0) + (c.balance ? 0.04 : 0) + (c.lube === 'dry' ? 0.03 : 0);
  if (c.rodRatio > 0 && c.rodRatio < 1.5) f0 += 0.1 * (1.5 - c.rodRatio);
  f0 += s.dynamics.frictionBar * (0.5 + 0.5 * rpm / 6000);
  const k = 1 + (0.85 - c.tune) * 0.6;
  const dieselK = s.diesel ? 1.15 : 1;
  const kp = c.pistons === 'forged' ? 1.015 : 1;
  const pistonF = s.rotary ? 1 : pick({ full_skirt: 1, slipper: 0.96, racing: 0.93 }, c.x.pistonType, 1);
  const oilF = 1 + 0.0018 * (c.x.viscosity - 30);
  const ringF = s.rotary ? 1 : 1 + 0.14 * (c.x.ringTension - 1);
  const rodF = s.rotary ? 1 : clamp(1 + 0.018 * (1.74 - c.rodRatio), 0.95, 1.08);
  // Oil entrainment becomes appreciable at high piston speeds. Scavenging
  // removes that loss progressively, not a constant percentage of brake power.
  // Bore-dependent entrainment is a smaller correction to the Sp² film term;
  // charging the full old large-bore penalty here counted it nearly twice.
  const windage = c.lube === 'dry' ? -sp * sp * (0.00018 + 0.0015 * smooth((sp - 18) / 8)) : (.0012 + .0006 * smooth((c.bore - .086) / .015)) * sp * sp * smooth((sp - 14) / 8) * clamp((c.stroke - .07) / .02, 0, 1);
  return (numOrAuto(c.v, 'misc.frictionMultiplier') ?? 1) * Math.max(0.05, (f0 + (0.035 * sp + 0.0013 * sp * sp) * dieselK + windage) * k * kp * pistonF * oilF * ringF * rodF + 0.0045 * pmaxBar);
}

