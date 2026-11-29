/**
 * Design-level aero numbers shared by the analysis (cdA, clA) and the BeamNG export (per-triangle dragCoef/liftCoef
 * calibration), so both use the same figures. Pure: depends on nothing else in the app.
 */
export interface AeroFixture {
  type: string;
  mirror?: boolean;
  values: Record<string, unknown>;
}
export interface FixtureAero {
  dCdA: number;
  clAFront: number;
  clARear: number;
}

export const CD_BY_BODY: Record<string, number> = {
  sedan: 0.29, coupe: 0.30, hatchback: 0.32, hot_hatch: 0.33, wagon: 0.31, convertible: 0.33, roadster: 0.35, supercar: 0.34, prototype: 0.40,
  pickup: 0.42, van: 0.37, suv: 0.36, offroader: 0.45, minibus: 0.38, cabover_truck: 0.55, kei: 0.35, microcar: 0.36, muscle: 0.36,
  shooting_brake: 0.31, limousine: 0.31, coupe_utility: 0.40, formula: 0.9, buggy: 0.6, hotrod: 0.6, roadster_cycle: 0.5
};
export const AIR_DENSITY = 1.2;

/** Body drag area: Cd by body template x 0.8 of the bounding frontal area. */
export const bodyCdA = (template: string, width: number, height: number): number => (CD_BY_BODY[template] ?? 0.33) * 0.8 * width * height;

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** Drag area and lift areas (m^2, positive = downforce) of ONE spoiler/splitter/diffuser/canard (estimates, docs/handling.md). */
export function fixtureAero(f: AeroFixture, width: number, rearShare?: number): FixtureAero {
  const v = f.values;
  const out: FixtureAero = { dCdA: 0, clAFront: 0, clARear: 0 };
  if (f.type === 'spoiler') {
    const style = String(v.style ?? 'pedestal');
    const span = num(v.span, width * 0.75),
      chord = num(v.chord, 0.24),
      ang = num(v.angle, 8);
    const area = span * chord;
    if (style === 'lip' || style === 'ducktail') {
      const cl = 0.25 + 0.03 * Math.max(0, ang);
      out.clARear = cl * area * 0.6;
      out.dCdA = 0.02 * area;
    } else {
      // finite wing: CL = 2pi (a+2deg) AR/(AR+2), capped at stall; biplane ~1.7x
      const ar = (span * span) / Math.max(0.01, area);
      const cl = Math.min(1.6, ((2 * Math.PI * ((ang + 2) * Math.PI)) / 180) * (ar / (ar + 2)));
      const k = style === 'biplane' ? 1.7 : 1;
      const clA = Math.max(0, cl) * area * k * 0.8; // 0.8: wake of the car
      out.clARear = clA;
      out.dCdA = (0.02 * area + (clA * clA) / (Math.PI * ar * 0.8 * Math.max(area, 0.01))) * k;
    }
  } else if (f.type === 'splitter') {
    const depth = num(v.depth, 0.1);
    const span = Math.max(0, num(v.span, width * 0.8));
    out.clAFront = 1.0 * depth * span * 0.8 * (v.upturn ? 1.2 : 1);
    out.dCdA = 0.05 * depth * (span / Math.max(0.1, width));
  } else if (f.type === 'diffuser') {
    const len = num(v.length, 0.3),
      ang = num(v.angle, 10);
    const span = Math.max(0, num(v.span, width * 0.55));
    out.clARear = 0.9 * len * span * 0.6 * Math.min(1.5, ang / 12);
    out.dCdA = 0.02 * len * (span / Math.max(0.1, width));
  } else if (f.type === 'canard') {
    // small dive planes: ~CL 0.8 on the plan area (x2 when mirrored, x stack), at the front axle
    const area = num(v.span, 0.18) * num(v.chord, 0.11) * Math.round(num(v.count, 1)) * (f.mirror ? 2 : 1);
    out.clAFront = 0.8 * area;
    out.dCdA = 0.03 * area;
  }
  if (rearShare !== undefined && Number.isFinite(rearShare)) {
    // placement decides the axle, not the fixture type
    const w = Math.min(1, Math.max(0, rearShare)),
      total = out.clAFront + out.clARear;
    out.clAFront = total * (1 - w);
    out.clARear = total * w;
  }
  return out;
}

/** Share (0 front axle .. 1 rear axle) of a fixture whose meshes span longitudinal [minY, maxY], as the BeamNG calibration splits its lift. */
export function rearShareAt(centreY: number, frontY: number, rearY: number): number {
  return rearY > frontY ? Math.min(1, Math.max(0, (centreY - frontY) / (rearY - frontY))) : 0.5;
}

export function aeroOfFixtures(fixtures: readonly AeroFixture[], width: number, shareOf?: (f: AeroFixture) => number | undefined): FixtureAero {
  const t: FixtureAero = { dCdA: 0, clAFront: 0, clARear: 0 };
  for (const f of fixtures) {
    const a = fixtureAero(f, width, shareOf?.(f));
    t.dCdA += a.dCdA;
    t.clAFront += a.clAFront;
    t.clARear += a.clARear;
  }
  return t;
}
