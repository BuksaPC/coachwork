/** Portions derived from engine-sim by AngeTheGreat (Ange Yaghi), MIT. See THIRD_PARTY_NOTICES.md. */
import type { EngineCfg } from '../config';
import { clamp } from './gas';
export function cylinderVolume(c: EngineCfg, degrees: number): number {
  const theta = degrees * Math.PI / 180, r = c.stroke / 2, l = c.rodLength;
  const x = r * (1 - Math.cos(theta)) + l - Math.sqrt(l * l - (r * Math.sin(theta)) ** 2);
  return Math.PI * c.bore ** 2 / 4 * (c.stroke / (c.cr - 1) + x);
}
export interface Cam { intakeDuration: number; exhaustDuration: number; intakeCentre: number; exhaustCentre: number; lift: number }
export function camAt(c: EngineCfg, rpm: number): Cam {
  // Named cams imply a matched lobe/spring package. Explicit lobes stay measured.
  let idx = c.cam;
  if (!c.x.customCam && !c.vvl && !c.fuel.diesel && c.valvetrain !== 'ohv') {
    idx += (c.springs === 'race' ? 1.2 : c.springs === 'stiff' ? 0.1 : 0) * clamp(c.cam - 1, 0, 1) * clamp((4 - c.cam) / 2, 0, 1);
  }
  const high = c.vvl && rpm >= c.x.vvlRpm;
  if (c.vvl && !c.x.customCam) {
    // Same inferred high-lobe package as the fast valve-area model. Retain the
    // cycle solver's own lift integration rather than reusing its VE curve.
    const reserve = clamp(c.cam - 1, 0, 1) * clamp(3 - c.cam, 0, 1)
      * (c.springs === 'stiff' || c.springs === 'race' ? 1 : 0);
    idx += high ? .7 + .5 * reserve : -.7;
  }
  const duration = 240 + 24 * (c.vvl && !c.x.customCam ? c.cam + (high ? -.2 : -.7) : idx);
  const lift = c.x.customCam ? c.x.lift : 0.0085 + 0.0015 * idx;
  // Custom durations are at .050 inch; convert to seat duration for this cosine lobe.
  const seatDuration = (d: number) => d * Math.PI / (2 * Math.acos(Math.sqrt(0.00127 / lift)));
  const lsa = c.x.customCam ? c.x.lsa : 112;
  const advance = c.vvt === 'none' ? 0 : c.x.vvtRange * clamp(1 - rpm / 8500, 0, 1) * 0.6;
  return {
    intakeDuration: c.x.customCam ? seatDuration(c.x.intakeDuration) : duration,
    exhaustDuration: c.x.customCam ? seatDuration(c.x.exhaustDuration) : duration + 6,
    intakeCentre: 360 + lsa - advance,
    exhaustCentre: 360 - lsa + (c.vvt === 'both' ? advance * 0.4 : 0), lift
  };
}
export function valveLift(degrees: number, centre: number, duration: number, lift: number): number {
  const delta = ((degrees - centre + 1080) % 720) - 360;
  return Math.abs(delta) < duration / 2 ? lift * Math.cos(Math.PI * delta / duration) ** 2 : 0;
}
export function valveArea(c: EngineCfg, lift: number, exhaust: boolean): number {
  const count = exhaust ? Math.max(1, Math.floor(c.valves / 2)) : Math.ceil(c.valves / 2);
  const d = c.bore * ([0, 0.48, 0.43, 0.34][count] ?? 0.29) * (exhaust ? 0.87 : 1);
  return 0.78 * count * Math.min(Math.PI * d * lift, Math.PI * d * d / 4 * 0.88);
}
