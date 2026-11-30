/**
 * Step 0 of the guided blank build: the car's proportions (wheelbase, tyre size, tracks, overall length and height). Pure
 * data: maps those numbers onto the existing body sliders and wheel parameters (so the wheels in the viewer follow without
 * a fit), gives the faint guide geometry the drawing views show, and seeds the arch-lip lines at the set wheel centres.
 */
import type { BlueprintHandle, CarDesign, Values } from '../core/design';
import { tireDims } from '../core/wheels';
import { arcHandles } from './blueprint-draw';
import { bodyParamDefs } from './params';

export interface Proportions {
  wheelbase: number; tyreDiameter: number; trackFront: number; trackRear: number;
  /** Overall length (bumper to bumper) and the front overhang; the rear overhang is what remains. */
  length: number; frontOverhang: number;
  /** Overall height above the ground (roof), metres. */
  height: number;
}

const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n));
const range = (id: string): [number, number] => { const p = bodyParamDefs.find((d) => d.id === id); return p && p.kind === 'number' ? [p.min, p.max] : [0, 100]; };
const num = (v: unknown, fb: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fb);
/** The smallest rear overhang the setup allows. */
export const MIN_REAR_OVERHANG = 0.3;
/** Tyre diameter limits, metres. */
export const TYRE_DIAMETER: [number, number] = [0.45, 1.0];

export function proportionsOf(d: CarDesign): Proportions {
  const v = d.body.values;
  return {
    wheelbase: num(v['size.wheelbase'], 2.65), tyreDiameter: tireDims(d.wheels, 'front').radius * 2,
    trackFront: num(v['size.trackFront'], 1.58), trackRear: num(v['size.trackRear'], 1.6),
    length: num(v['size.length'], 4.45), frontOverhang: num(v['size.frontOverhang'], 0.9),
    height: num(v['size.height'], 1.2) + num(v['size.rideHeight'], 0.13)
  };
}

/** Clamps to the slider limits and keeps the rear overhang positive (length follows when it would not fit). */
export function normalizeProportions(p: Proportions): Proportions {
  const wheelbase = clamp(p.wheelbase, ...range('size.wheelbase'));
  const frontOverhang = clamp(p.frontOverhang, ...range('size.frontOverhang'));
  const length = clamp(Math.max(p.length, wheelbase + frontOverhang + MIN_REAR_OVERHANG), ...range('size.length'));
  return { wheelbase, frontOverhang, length, trackFront: clamp(p.trackFront, ...range('size.trackFront')), trackRear: clamp(p.trackRear, ...range('size.trackRear')),
    tyreDiameter: clamp(p.tyreDiameter, ...TYRE_DIAMETER), height: Math.max(0.5, p.height) };
}
export const rearOverhang = (p: Proportions) => p.length - p.wheelbase - p.frontOverhang;

/** Rim and aspect ratio for a tyre of the given outer diameter at the current tyre width (a plausible 62 % rim split). */
export function tyreParams(diameter: number, widthMm: number): { rim: number; aspect: number } {
  const rim = clamp(Math.round(diameter * 0.62 / 0.0254), 10, 30);
  return { rim, aspect: clamp(Math.round((((diameter - rim * 0.0254) / 2) / (widthMm / 1000)) * 1000) / 10, 15, 100) };
}

/** The design with the proportions applied: body size sliders and both axles' tyre size. Nothing else changes. */
export function applyProportions(d: CarDesign, input: Proportions): CarDesign {
  const p = normalizeProportions(input), ride = num(d.body.values['size.rideHeight'], 0.13);
  const values: Values = { ...d.body.values, 'size.wheelbase': p.wheelbase, 'size.length': p.length, 'size.frontOverhang': p.frontOverhang,
    'size.trackFront': p.trackFront, 'size.trackRear': p.trackRear, 'size.height': Math.round(clamp(p.height - ride, ...range('size.height')) * 1e4) / 1e4 };
  const wheels: Values = { ...d.wheels };
  // the tyre is only re-derived when its diameter really changed (editing the wheelbase must not rewrite a chosen rim size)
  const changed = ['front', 'rear'].some((a) => Math.abs(tireDims(d.wheels, a as 'front' | 'rear').radius * 2 - p.tyreDiameter) > 0.0015);
  if (changed) for (const axle of ['front', 'rear'] as const) {
    const t = tyreParams(p.tyreDiameter, num(d.wheels[`${axle}.tireWidthMm`], 225));
    wheels[`${axle}.rimDiameterIn`] = t.rim; wheels[`${axle}.aspect`] = t.aspect;
  }
  return { ...d, body: { ...d.body, values }, wheels };
}

export interface ProportionPreset { id: string; label: string; p: Proportions }
export const PROPORTION_PRESETS: ProportionPreset[] = [
  { id: 'city', label: 'City car', p: { wheelbase: 2.5, tyreDiameter: 0.6, trackFront: 1.45, trackRear: 1.45, length: 3.75, frontOverhang: 0.7, height: 1.5 } },
  { id: 'sedan', label: 'Sedan', p: { wheelbase: 2.84, tyreDiameter: 0.66, trackFront: 1.59, trackRear: 1.6, length: 4.8, frontOverhang: 0.93, height: 1.45 } },
  { id: 'coupe', label: 'Sports coupe', p: { wheelbase: 2.6, tyreDiameter: 0.67, trackFront: 1.6, trackRear: 1.62, length: 4.4, frontOverhang: 0.92, height: 1.27 } },
  { id: 'suv', label: 'SUV', p: { wheelbase: 2.85, tyreDiameter: 0.77, trackFront: 1.65, trackRear: 1.65, length: 4.75, frontOverhang: 0.92, height: 1.75 } }
];

/** Side-view guide geometry (plane coordinates: h along the car, front negative; v up from the ground). */
export interface SetupGuideGeometry { wheelF: { h: number; r: number }; wheelR: { h: number; r: number }; frontLimit: number; rearLimit: number; height: number; wheelbase: number; length: number }
export function setupGuides(d: CarDesign): SetupGuideGeometry {
  const p = proportionsOf(d), rf = tireDims(d.wheels, 'front').radius, rr = tireDims(d.wheels, 'rear').radius;
  return { wheelF: { h: -p.wheelbase / 2, r: rf }, wheelR: { h: p.wheelbase / 2, r: rr }, frontLimit: -(p.wheelbase / 2 + p.frontOverhang),
    rearLimit: p.wheelbase / 2 + Math.max(MIN_REAR_OVERHANG, rearOverhang(p)), height: p.height, wheelbase: p.wheelbase, length: p.length };
}

/** Arch-lip arcs (3 points, left to right) at the wheel centres: the crown sits at the tyre top, which is what the fitter reads back. */
export function archSeeds(d: CarDesign): { archF: BlueprintHandle[]; archR: BlueprintHandle[] } {
  const g = setupGuides(d);
  const seed = (w: { h: number; r: number }) => arcHandles({ h: w.h - w.r - 0.06, v: w.r }, { h: w.h, v: 2 * w.r + 0.035 }, { h: w.h + w.r + 0.06, v: w.r });
  return { archF: seed(g.wheelF), archR: seed(g.wheelR) };
}
