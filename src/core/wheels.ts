/**
 * Wheel/tyre size parameters shared by src/body (wheel arches, layout) and src/parts (wheel meshes).
 * src/parts must define ParamDefs with exactly these ids in wheelParamDefs.
 */
import type { Values } from './design';

export const WHEEL_SIZE_IDS = {
  rearSameAsFront: 'rearSameAsFront', // boolean
  rimDiameterIn: (axle: 'front' | 'rear') => `${axle}.rimDiameterIn`, // inches, e.g. 17
  tireWidthMm: (axle: 'front' | 'rear') => `${axle}.tireWidthMm`, // e.g. 225
  aspect: (axle: 'front' | 'rear') => `${axle}.aspect`, // sidewall % of width, e.g. 45
  rimWidthIn: (axle: 'front' | 'rear') => `${axle}.rimWidthIn` // e.g. 8
} as const;

export interface TireDims {
  rimRadius: number; // m
  sidewall: number; // m
  radius: number; // outer, m
  width: number; // tyre section width, m
  rimWidth: number; // m
}

const n = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

export function tireDims(wheels: Values, axle: 'front' | 'rear'): TireDims {
  const use = axle === 'rear' && wheels[WHEEL_SIZE_IDS.rearSameAsFront] === true ? 'front' : axle;
  const rimIn = n(wheels[WHEEL_SIZE_IDS.rimDiameterIn(use)], 17);
  const widthMm = n(wheels[WHEEL_SIZE_IDS.tireWidthMm(use)], 225);
  const aspect = n(wheels[WHEEL_SIZE_IDS.aspect(use)], 45);
  const rimWidthIn = n(wheels[WHEEL_SIZE_IDS.rimWidthIn(use)], 8);
  const rimRadius = (rimIn * 0.0254) / 2;
  const sidewall = (widthMm / 1000) * (aspect / 100);
  return { rimRadius, sidewall, radius: rimRadius + sidewall, width: widthMm / 1000, rimWidth: rimWidthIn * 0.0254 };
}
