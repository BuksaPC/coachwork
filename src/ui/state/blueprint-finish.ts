/**
 * What a finished blank build may still need: the bonnet drawn lower than the engine, and the old car's fixtures that were kept.
 * Pure design operations (the guide's finish card offers them as one click each); nothing here runs on its own.
 */
import type { CarDesign } from '../../core/design';
import { buildCar } from '../../core/pipeline';
import { applyPackagingEngine, packagingEngineChoices } from '../../body/blueprint-packaging';
import { FIXTURE_TYPES } from '../../parts/fixtures';
import { packageFloors } from './blueprint-ops';

/** How far (metres) the active engine stands above the hood according to the build warnings, 0 when it fits. */
export function engineMissOf(warnings: string[], d: CarDesign): number {
  const name = d.engines.find((e) => e.id === d.activeEngine)?.name ?? d.engines[0]?.name;
  const w = warnings.find((x) => x.startsWith(`Engine "${name}" doesn't fit`));
  const m = w && /(\d+) cm taller/.exec(w);
  return m ? +m[1] / 100 : 0;
}
const buildWarnings = (d: CarDesign) => buildCar({ ...d, fixtures: [], references: undefined }, { quality: 'preview' }).warnings;

/** The packaging engine that stands least above the drawn hood, when it is lower than the current one (else null). */
export function smallerEngine(d: CarDesign): CarDesign | null {
  let best: CarDesign | null = null, bestMiss = engineMissOf(buildWarnings(d), d);
  for (const p of packagingEngineChoices(d)) {
    const next = applyPackagingEngine(d, p.id), miss = engineMissOf(buildWarnings(next), next);
    if (miss < bestMiss - 1e-9) { best = next; bestMiss = miss; }
  }
  return best;
}

/**
 * The profile top raised over the engine so the hood clears it (the car refits by itself afterwards). Every inner handle near
 * the engine rises to the highest floor step within reach of it, so the curve between handles stays above the engine too
 * (raising one handle at a time only made the spline overshoot). The nose and tail ends stay where they were drawn.
 */
export function raiseBonnetLine(d: CarDesign, extra = 0.02, reach = 0.3): CarDesign {
  const bp = d.body.blueprint, top = bp?.curves.find((c) => c.id === 'top');
  if (!bp || !top) return d;
  const floors = packageFloors(d).filter((f) => f.label === 'engine');
  const r5 = (x: number) => Math.round(x * 1e5) / 1e5;
  const need = (y: number) => floors.reduce((m, f) => (y + reach >= f.y0 && y - reach <= f.y1 ? Math.max(m, f.z + extra) : m), 0);
  const points = top.points.map((p, i) => (i === 0 || i === top.points.length - 1 ? p : { ...p, v: r5(Math.max(p.v, need(p.h))) }));
  return { ...d, body: { ...d.body, blueprint: { ...bp, curves: bp.curves.map((c) => (c.id === 'top' ? { ...c, points } : c)) } } };
}

/** Both fixes in one: the lowest packaging engine, then the bonnet raised over whatever of it still shows. */
export function fitEngineUnderBonnet(d: CarDesign): CarDesign {
  const e = smallerEngine(d) ?? d;
  return raiseBonnetLine(e);
}

/** Names of the fixtures that came along from the car this blank build replaced. */
export function keptFixtureNames(d: CarDesign): string[] {
  const names = d.fixtures.map((f) => FIXTURE_TYPES.find((t) => t.id === f.type)?.label ?? f.type);
  const count = new Map<string, number>();
  for (const n of names) count.set(n, (count.get(n) ?? 0) + 1);
  return [...count].map(([n, c]) => (c > 1 ? `${n} x${c}` : n));
}
export const removeAllFixtures = (d: CarDesign): CarDesign => ({ ...d, fixtures: [] });
