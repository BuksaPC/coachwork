/**
 * Pre-fit resolution of contradictory drawn lines. A trace of a real car often asks for the impossible (a beltline above the
 * roofline near the windscreen base, a sill line below the floor, an engine taller than the bonnet that was drawn). The fit
 * would turn each of those into a crease or a dent, so they are settled BEFORE fitting: the line that would make the surface
 * wrinkle is relaxed (the drawing the user made is never edited: only the copy handed to the fit) and the user is told, in
 * plain words, what was adjusted. Smoothness outranks fidelity to the drawing.
 */
import type { BlueprintCurve } from '../core/design';
import { evalAt, sampleCurve, type PackageFloor } from './blueprint';

/** Gap kept between the beltline and the profile top where both run over the bonnet / boot (metres). */
export const BELT_MARGIN = 0.05;
/** The sill (rocker) line stays at least this far above the cage's lip row (the rows between floor and sill need room). */
export const ROCKER_ABOVE_LIP = 0.06;
/** How far an engine may ask the drawn bonnet to rise. An engine that needs more is not honoured at all: the bonnet follows the drawing. */
export const ENGINE_LIFT_CAP = 0.15;

/** `lipZ`: height of the cage's sill-lip row between the wheel arches; the sill line cannot run lower than that. */
export interface ResolveOptions { lipZ?: number; floors?: PackageFloor[]; /** y of a cage station on the roof row (metres) */ stationY?: (station: number) => number }
export interface Resolved { curves: BlueprintCurve[]; floors: PackageFloor[]; notes: string[] }

const cm = (m: number) => `${Math.max(1, Math.round(m * 100))} cm`;
const withPoints = (c: BlueprintCurve, points: BlueprintCurve['points']): BlueprintCurve => ({ ...c, points });

/** Lowers handles of `curve` (in place of a copy) so the dense line stays at or below `limit(y)`; returns the copy and the largest drop. */
function clampBelow(curve: BlueprintCurve, limit: (y: number) => number | null): { curve: BlueprintCurve; drop: number } {
  let pts = curve.points.map((p) => ({ ...p })), drop = 0;
  for (let pass = 0; pass < 4; pass++) {
    let moved = false;
    for (const p of pts) {
      const lim = limit(p.h);
      if (lim !== null && p.v > lim) { drop = Math.max(drop, p.v - lim); p.v = lim; moved = true; }
    }
    // the curve between handles may still pass above: lower the nearer handle by the excess
    for (const [y, z] of sampleCurve(pts, 20)) {
      const lim = limit(y);
      if (lim === null || z <= lim + 1e-4) continue;
      let k = 0;
      for (let i = 1; i < pts.length; i++) if (Math.abs(pts[i].h - y) < Math.abs(pts[k].h - y)) k = i;
      pts[k].v -= z - lim; drop = Math.max(drop, curve.points[k].v - pts[k].v); moved = true;
    }
    if (!moved) break;
  }
  return { curve: withPoints(curve, pts), drop };
}

/** The beltline must run below the profile top: over the bonnet / boot a belt above the top would pierce the skin. */
export function resolveBelt(curves: BlueprintCurve[], notes: string[]): BlueprintCurve[] {
  const top = curves.find((c) => c.id === 'top' && c.visible !== false && c.points.length >= 2);
  const belt = curves.find((c) => c.id === 'belt' && c.visible !== false && c.points.length >= 2);
  if (!top || !belt) return curves;
  const poly = sampleCurve(top.points, 20);
  const { curve, drop } = clampBelow(belt, (y) => { const z = evalAt(poly, y, 0); return z === null ? null : z - BELT_MARGIN; });
  if (drop < 0.002) return curves;
  notes.push(`Your beltline sat above the roofline (bonnet or boot) in places, which would crease the body. It was lowered by up to ${cm(drop)} there; your drawn line is unchanged.`);
  return curves.map((c) => (c === belt ? curve : c));
}

/** The sill (rocker) line cannot run below the floor: the rows between floor and sill would be crushed into folds. */
export function resolveRocker(curves: BlueprintCurve[], lipZ: number | undefined, notes: string[]): BlueprintCurve[] {
  const rocker = curves.find((c) => c.id === 'rocker' && c.visible !== false && c.points.length >= 2);
  if (!rocker || lipZ === undefined || !Number.isFinite(lipZ)) return curves;
  const min = lipZ + ROCKER_ABOVE_LIP;
  const lift = Math.max(0, ...rocker.points.map((p) => min - p.v));
  if (lift < 0.002) return curves;
  notes.push(`Your sill line was lower than the floor allows, which would fold the lower body. It was raised by up to ${cm(lift)}; your drawn line is unchanged.`);
  return curves.map((c) => (c === rocker ? withPoints(c, c.points.map((p) => ({ ...p, v: Math.max(p.v, min) }))) : c));
}

const SECTION_NAME: Record<string, string> = { secF: 'front section', secM: 'middle section', secR: 'rear section' };
const SECTION_STATION: Record<string, number> = { secF: 4, secM: 21, secR: 37 };
/**
 * A section's top (its centre-line height) and the roofline are two statements about the same point of the car. When they
 * differ the fit would pinch the body between them (a dent over the roof or deck), so the roofline wins: the section's upper
 * part is moved (in proportion to its height above the middle) to meet the roofline at that station.
 */
export function resolveSections(curves: BlueprintCurve[], stationY: ((s: number) => number) | undefined, notes: string[]): BlueprintCurve[] {
  const top = curves.find((c) => c.id === 'top' && c.visible !== false && c.points.length >= 2);
  if (!top || !stationY) return curves;
  const poly = sampleCurve(top.points, 20);
  return curves.map((c) => {
    const name = SECTION_NAME[c.id];
    if (!name || c.visible === false || c.points.length < 3) return c;
    const st = c.station ?? SECTION_STATION[c.id], z = evalAt(poly, stationY(st), 0);
    const last = c.points[c.points.length - 1], first = c.points[0];
    if (z === null) return c;
    const delta = z - last.v;
    if (Math.abs(delta) < 0.015) return c;
    const mid = (first.v + last.v) / 2, span = last.v - mid || 1;
    notes.push(`The ${name} was ${cm(Math.abs(delta))} ${delta < 0 ? 'higher' : 'lower'} at the top than your roofline at the same spot. The ${name} was ${delta < 0 ? 'lowered' : 'raised'} to meet the roofline; your drawn line is unchanged.`);
    return withPoints(c, c.points.map((p) => (p.v > mid ? { ...p, v: p.v + delta * Math.min(1, (p.v - mid) / span) } : p)));
  });
}

/**
 * The engine's footprint as a smooth, capped bonnet floor. The raw floor is a staircase of 5 cm steps (the engine's top
 * edge): used as is it ripples the bonnet. It is evened out (moving maximum, then a moving average, so it still clears the
 * engine) and may lift the drawn bonnet by at most ENGINE_LIFT_CAP: a much taller engine is not honoured (choose a smaller
 * one), because a bonnet ballooned far above the drawing would dent against the windscreen base.
 */
export function resolveFloors(curves: BlueprintCurve[], floors: PackageFloor[], notes: string[]): PackageFloor[] {
  const engine = floors.filter((f) => f.label === 'engine'), rest = floors.filter((f) => f.label !== 'engine');
  const top = curves.find((c) => c.id === 'top' && c.visible !== false && c.points.length >= 2);
  if (!engine.length || !top) return floors;
  const poly = sampleCurve(top.points, 20), STEP = 0.025;
  const y0 = Math.min(...engine.map((f) => f.y0)) - 0.4, y1 = Math.max(...engine.map((f) => f.y1)) + 0.4;
  const n = Math.ceil((y1 - y0) / STEP) + 1, raw = new Float64Array(n).fill(-Infinity);
  for (let i = 0; i < n; i++) {
    const y = y0 + i * STEP;
    for (const f of engine) raw[i] = Math.max(raw[i], f.z - Math.max(0, f.y0 - y, y - f.y1));
  }
  const win = (a: Float64Array, r: number, f: (xs: number[]) => number) => a.map((_, i) => { const xs: number[] = []; for (let j = Math.max(0, i - r); j <= Math.min(n - 1, i + r); j++) xs.push(a[j]); return f(xs); });
  const mx = win(raw, 6, (xs) => Math.max(...xs));
  const avg = win(Float64Array.from(mx, (v) => (v === -Infinity ? NaN : v)), 6, (xs) => { const v = xs.filter(Number.isFinite); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : -Infinity; });
  let want = 0;
  for (let i = 0; i < n; i++) { const drawn = evalAt(poly, y0 + i * STEP, 0); if (drawn !== null && raw[i] > -1e8) want = Math.max(want, raw[i] - drawn); }
  if (want > ENGINE_LIFT_CAP) {
    // Halfway lifts do not help (the engine still would not fit) and a bonnet ballooning far above the drawing dents against the windscreen base.
    notes.push(`The engine is about ${cm(want)} taller than the bonnet you drew. The bonnet follows your drawing so it stays smooth; pick a smaller engine or draw a higher bonnet.`);
    return rest;
  }
  const out: PackageFloor[] = [];
  for (let i = 0; i < n; i++) {
    const y = y0 + i * STEP, z = Math.max(avg[i], raw[i] - 0.02), drawn = evalAt(poly, y, 0);
    if (Number.isFinite(z) && z > -1e8 && drawn !== null && z > drawn - 0.3) out.push({ y0: y - STEP * 0.6, y1: y + STEP * 0.6, z, label: 'engine' });
  }
  return [...rest, ...out];
}

/** Everything that can be settled before inferring the global dimensions (needs only the drawn lines). */
export function resolveDrawing(curves: BlueprintCurve[], notes: string[] = []): { curves: BlueprintCurve[]; notes: string[] } {
  return { curves: resolveBelt(curves, notes), notes };
}
/** What can only be settled once the global dimensions (ride height) and the packaging floors are known. */
export function resolveWithBody(curves: BlueprintCurve[], opts: ResolveOptions, notes: string[] = []): Resolved {
  const c1 = resolveSections(resolveRocker(curves, opts.lipZ, notes), opts.stationY, notes);
  return { curves: c1, floors: resolveFloors(c1, opts.floors ?? [], notes), notes };
}
