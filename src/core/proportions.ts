/**
 * Real-car proportion reference ranges per body class, and a realism score for a design.
 *
 * Ranges are approximate envelopes of well-known published dimensions (manufacturer spec sheets, e.g. VW Golf VII
 * 4258/1799/1452 mm wb 2637; BMW 3 Series G20 4709/1827/1435 wb 2851; Toyota Camry XV70; Mazda MX-5 ND 3915/1735/1235
 * wb 2310; Porsche 911 992 4519/1852/1300; Ford F-150 / Toyota Hilux / Ranger pickups; Ford Transit and Mercedes
 * Sprinter vans; Toyota RAV4 / BMW X5 SUVs; Suzuki Alto / Honda N-Box kei cars; smart fortwo; Ferrari / Lamborghini
 * mid-engine supercars; Dallara/Tatuus formula cars). They are not exact: they describe where real cars of a class
 * cluster, not hard limits. The score only needs to flag proportions a designer would call "off".
 *
 * Metrics are all dimensionless ratios except roof height (metres):
 *  wheelbase    wheelbase / overall length
 *  frontOverhang, rearOverhang   overhang / overall length
 *  dashToAxle   front axle to windscreen base / wheelbase ("dash-to-axle": long for RWD sports, short for FWD/cab-forward)
 *  glassRatio   side-glass height (roof - beltline) / overall height
 *  wheelHeight  wheel diameter / overall height
 *  track        front track / body width (above 1 on open-wheel cars, whose tub is narrower than the track)
 *  roofHeight   overall height incl. ride height, m
 */
import type { CarDesign, Values } from './design';
import { tireDims } from './wheels';

export type MetricId = 'wheelbase' | 'frontOverhang' | 'rearOverhang' | 'dashToAxle' | 'glassRatio' | 'wheelHeight' | 'track' | 'roofHeight';
export type Range = readonly [number, number];
export type ClassRanges = Partial<Record<MetricId, Range>>;
export interface ProportionClass { id: string; label: string; article: string; ranges: ClassRanges }
/** A design, or anything built from one (BuiltCar and the UI's lite build). */
export type RealismInput = CarDesign | { design: CarDesign; wheels: { front: { radius: number } } };
export type Measured = Record<MetricId, number>;

export const METRIC_LABELS: Record<MetricId, string> = {
  wheelbase: 'Wheelbase / length', frontOverhang: 'Front overhang', rearOverhang: 'Rear overhang', dashToAxle: 'Dash-to-axle',
  glassRatio: 'Glass / body height', wheelHeight: 'Wheel / body height', track: 'Track / width', roofHeight: 'Roof height'
};

const R = (wheelbase: Range, frontOverhang: Range, rearOverhang: Range, dashToAxle: Range, glassRatio: Range | undefined,
  wheelHeight: Range, track: Range, roofHeight: Range): ClassRanges =>
  ({ wheelbase, frontOverhang, rearOverhang, dashToAxle, ...(glassRatio ? { glassRatio } : {}), wheelHeight, track, roofHeight });

const C = (id: string, label: string, article: string, ranges: ClassRanges): ProportionClass => ({ id, label, article, ranges });
/** One class per body template id. Wheel/height ranges: Golf .43, Fiesta .41, 3 Series .46, 911 .51, RAV4/X5 .43-.44,
 *  F-150/Hilux .41, Transit .32-.34, Sprinter .29, Huracan/488 .58-.60, Alto .36, N-Box .31, smart .36 (diameter / height). */
const LIST: ProportionClass[] = [
  C('hatchback', 'hatchback', 'a', R([.58, .66], [.15, .23], [.14, .21], [.16, .30], [.30, .42], [.39, .47], [.82, .89], [1.35, 1.52])),
  C('sedan', 'sedan', 'a', R([.57, .63], [.17, .22], [.18, .24], [.20, .32], [.30, .40], [.43, .50], [.83, .89], [1.36, 1.50])),
  C('coupe', 'coupe', 'a', R([.56, .62], [.17, .23], [.18, .24], [.22, .38], [.26, .36], [.46, .54], [.83, .90], [1.25, 1.42])),
  C('wagon', 'wagon', 'a', R([.57, .62], [.17, .22], [.18, .24], [.20, .32], [.32, .43], [.41, .48], [.83, .89], [1.40, 1.55])),
  C('convertible', 'convertible', 'a', R([.56, .62], [.17, .23], [.19, .25], [.26, .38], [.30, .40], [.44, .52], [.83, .90], [1.20, 1.40])),
  C('pickup', 'pickup', 'a', R([.58, .66], [.14, .20], [.18, .25], [.24, .36], [.28, .38], [.38, .46], [.82, .88], [1.70, 1.95])),
  C('van', 'van', 'a', R([.60, .68], [.15, .22], [.14, .22], [.04, .20], [.42, .52], [.31, .38], [.82, .90], [1.90, 2.15])),
  C('suv', 'SUV', 'an', R([.57, .64], [.15, .22], [.17, .24], [.20, .32], [.30, .40], [.40, .48], [.82, .89], [1.55, 1.85])),
  C('supercar', 'supercar', 'a', R([.56, .62], [.18, .24], [.17, .23], [.08, .22], [.30, .40], [.54, .62], [.82, .88], [1.08, 1.20])),
  C('prototype', 'prototype racer', 'a', R([.58, .66], [.17, .23], [.15, .21], [.10, .22], [.38, .48], [.52, .62], [.78, .86], [1.05, 1.20])),
  C('kei', 'kei car', 'a', R([.66, .76], [.12, .20], [.09, .17], [.05, .22], [.38, .48], [.31, .38], [.84, .92], [1.45, 1.70])),
  C('microcar', 'microcar', 'a', R([.62, .72], [.12, .20], [.12, .20], [.05, .22], [.34, .44], [.34, .40], [.84, .92], [1.40, 1.60])),
  C('minibus', 'minibus', 'a', R([.58, .68], [.13, .20], [.15, .24], [.02, .18], [.42, .54], [.28, .35], [.82, .90], [2.10, 2.45])),
  C('cabover_truck', 'cab-over truck', 'a', R([.52, .62], [.05, .12], [.28, .40], [.02, .12], [.34, .45], [.26, .33], [.80, .90], [2.20, 2.50])),
  C('muscle', 'muscle coupe', 'a', R([.55, .60], [.18, .22], [.20, .27], [.32, .46], [.24, .33], [.44, .52], [.80, .88], [1.28, 1.40])),
  C('roadster', 'roadster', 'a', R([.56, .64], [.18, .24], [.16, .22], [.28, .42], [.28, .38], [.48, .55], [.84, .90], [1.10, 1.25])),
  C('shooting_brake', 'shooting brake', 'a', R([.56, .62], [.17, .23], [.17, .23], [.28, .40], [.34, .44], [.42, .50], [.83, .89], [1.35, 1.50])),
  C('offroader', 'off-roader', 'an', R([.58, .66], [.12, .18], [.18, .26], [.10, .25], [.28, .40], [.36, .44], [.84, .90], [1.65, 1.90])),
  C('limousine', 'limousine', 'a', R([.64, .72], [.13, .18], [.12, .20], [.16, .26], [.30, .40], [.40, .48], [.82, .90], [1.38, 1.52])),
  C('hot_hatch', 'hot hatch', 'a', R([.58, .66], [.15, .23], [.14, .21], [.16, .30], [.30, .42], [.44, .50], [.84, .91], [1.32, 1.45])),
  C('coupe_utility', 'coupe utility', 'a', R([.56, .62], [.16, .22], [.20, .27], [.22, .34], [.30, .42], [.42, .50], [.82, .88], [1.38, 1.52])),
  C('formula', 'open-wheel racer', 'an', R([.58, .68], [.15, .22], [.13, .22], [.15, .30], undefined, [.58, .72], [1.20, 1.70], [.80, .95])),
  C('buggy', 'dune buggy', 'a', R([.58, .66], [.12, .20], [.18, .26], [.14, .42], [.30, .44], [.45, .62], [1.20, 1.60], [1.10, 1.45])),
  C('hotrod', 'hot rod', 'a', R([.60, .68], [.12, .20], [.16, .24], [.30, .45], [.30, .40], [.45, .58], [1.20, 1.60], [1.15, 1.35])),
  C('roadster_cycle', 'cycle-fender roadster', 'a', R([.62, .70], [.14, .22], [.13, .20], [.30, .40], [.30, .44], [.48, .60], [1.20, 1.60], [1.05, 1.20]))
];
export const PROPORTION_CLASSES: Record<string, ProportionClass> = Object.fromEntries(LIST.map((c) => [c.id, c]));

/**
 * Typical factory tyre per class (front = rear): [rim in, width mm, aspect %, rim width in]. Overall diameters:
 * kei 155/65R14 0.56 m, hatch 185/60R15 0.60, sedan 225/50R17 0.66, SUV 225/65R17 0.72, pickup 265/65R17 0.78,
 * van 215/65R16 0.69, supercar 255/40R19 0.69. Classes not listed (coupe, open-wheel, prototype) keep the default.
 */
export const CLASS_TYRES: Record<string, [number, number, number, number]> = {
  hatchback: [15, 185, 60, 6], sedan: [17, 225, 50, 7.5], wagon: [17, 225, 50, 7.5], convertible: [16, 215, 55, 7],
  pickup: [17, 265, 65, 7.5], van: [16, 215, 65, 6.5], suv: [17, 225, 65, 7], supercar: [19, 255, 40, 9],
  kei: [14, 155, 65, 4.5], microcar: [14, 155, 65, 4.5], minibus: [16, 235, 65, 6.5], cabover_truck: [16, 215, 75, 6],
  muscle: [18, 245, 45, 8], roadster: [16, 205, 50, 6.5], shooting_brake: [17, 225, 50, 7.5], offroader: [16, 235, 70, 7],
  limousine: [17, 225, 55, 7.5], hot_hatch: [18, 225, 40, 7.5], coupe_utility: [17, 235, 55, 7.5]
};
/** Wheel values for a body template (empty when the default tyre stays). */
export function classWheelValues(template: string): Values {
  const t = CLASS_TYRES[template];
  return t ? { 'front.rimDiameterIn': t[0], 'front.tireWidthMm': t[1], 'front.aspect': t[2], 'front.rimWidthIn': t[3], rearSameAsFront: true } : {};
}

const num = (v: Values, id: string, fb = 0) => (typeof v[id] === 'number' ? (v[id] as number) : fb);

/** Measures the proportions of a design (or built car). Uses the body values and the real tyre sizes. */
export function measureProportions(input: RealismInput): Measured {
  const car = 'design' in input ? input : null;
  const d = car ? car.design : (input as CarDesign);
  const v = d.body.values;
  const L = num(v, 'size.length', 4.45), W = num(v, 'size.width', 1.84), wb = num(v, 'size.wheelbase', 2.65);
  const H = num(v, 'size.height', 1.2) + num(v, 'size.rideHeight', 0.13);
  const fo = num(v, 'size.frontOverhang', 0.9) + num(v, 'engineBay.frontOverhang');
  const dash = num(v, 'cabin.aPillar', 0.7) + num(v, 'engineBay.hoodLength');
  const belt = num(v, 'sides.beltline', 0.76);
  const wheelD = 2 * (car ? car.wheels.front.radius : tireDims(d.wheels, 'front').radius);
  return {
    wheelbase: wb / L, frontOverhang: fo / L, rearOverhang: (L - wb - fo) / L, dashToAxle: dash / wb,
    glassRatio: Math.max(0, (num(v, 'size.height', 1.2) + num(v, 'cabin.glassHeight') - belt) / H),
    wheelHeight: wheelD / H, track: num(v, 'size.trackFront', 1.58) / W, roofHeight: H
  };
}

interface MetricInfo { low: string; high: string; weight: number }
const INFO: Record<MetricId, (c: ProportionClass) => MetricInfo> = {
  wheelbase: (c) => ({ low: `wheelbase short for ${c.article} ${c.label} (cabin and overhangs dominate)`, high: `wheelbase very long for ${c.article} ${c.label}`, weight: 14 }),
  frontOverhang: (c) => ({ low: `front overhang short for ${c.article} ${c.label}`, high: `front overhang long for ${c.article} ${c.label}`, weight: 12 }),
  rearOverhang: (c) => ({ low: `rear overhang short for ${c.article} ${c.label}`, high: `rear overhang long for ${c.article} ${c.label}`, weight: 12 }),
  dashToAxle: (c) => ({ low: `windscreen base too close to the front axle for ${c.article} ${c.label} (cab-forward)`, high: `windscreen base set far back for ${c.article} ${c.label} (very long hood)`, weight: 10 }),
  glassRatio: () => ({ low: 'greenhouse unusually shallow (slit windows)', high: 'greenhouse unusually tall', weight: 12 }),
  wheelHeight: (c) => ({ low: `wheels small for this body height (${c.label})`, high: `wheels very large for this body height (${c.label})`, weight: 14 }),
  track: (c) => ({ low: `track narrow for the body width of ${c.article} ${c.label}`, high: `track wide relative to the body (wheels may poke out)`, weight: 12 }),
  roofHeight: (c) => ({ low: `roof unusually low for ${c.article} ${c.label}`, high: `roof unusually high for ${c.article} ${c.label}`, weight: 14 })
};

export interface RealismResult {
  /** 0..100; 100 = every measured proportion inside the class range. */
  score: number;
  classId: string;
  classLabel: string;
  measured: Measured;
  /** Plain-language hints, worst first. */
  hints: string[];
}

/** Realism score of a design against its body class. Pass an explicit class id to compare against another class. */
export function realismScore(input: RealismInput, classId?: string): RealismResult {
  const d = 'design' in input ? input.design : input;
  const cls = PROPORTION_CLASSES[classId ?? d.body.template] ?? PROPORTION_CLASSES.sedan;
  const measured = measureProportions(input);
  let loss = 0;
  const found: { sev: number; text: string }[] = [];
  for (const id of Object.keys(cls.ranges) as MetricId[]) {
    const [lo, hi] = cls.ranges[id]!;
    const x = measured[id], span = hi - lo;
    const excess = x < lo ? lo - x : x > hi ? x - hi : 0;
    if (excess <= 0) continue;
    const info = INFO[id](cls);
    // Full weight lost once a metric is a whole range-width outside; hints only for visible misses (>10% of the range).
    const sev = Math.min(1, excess / span);
    loss += info.weight * sev;
    if (excess > 0.1 * span) found.push({ sev, text: x < lo ? info.low : info.high });
  }
  found.sort((a, b) => b.sev - a.sev);
  return { score: Math.max(0, Math.round(100 - loss)), classId: cls.id, classLabel: cls.label, measured, hints: found.map((f) => f.text) };
}
