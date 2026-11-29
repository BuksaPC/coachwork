/**
 * Era realism (optional, meta.eraRealism, off by default): warnings about technology that did not exist in the model year,
 * plus two small stat nudges. Warn only, never blocks. The date table is src/core/era-table.ts; see docs/stats.md.
 */
import type { CarDesign } from './design';
import { ERA_TABLE } from './era-table';

export const eraOn = (d: CarDesign): boolean => d.meta.eraRealism === true && Number.isFinite(d.meta.year);

/** One warning per technology the design uses that is newer than meta.year. Empty when the mode is off. */
export function eraWarnings(d: CarDesign): string[] {
  if (!eraOn(d)) return [];
  const y = Math.round(d.meta.year);
  return ERA_TABLE.filter((e) => y < e.since && e.test(d)).map((e) => `Era: ${e.label} was not available in ${y} (from about ${e.since}: ${e.source}).`);
}

/** Safety rating points added for the era's lower expectations: 0 from 2010, up to +15 for a 1950s car. */
export function eraSafetyBonus(d: CarDesign): number {
  if (!eraOn(d)) return 0;
  return Math.max(0, Math.min(15, (2010 - d.meta.year) * 0.25));
}

/** Price multiplier converting 2026 dollars to the model year's money: 3.5 % a year compounded, floored at 0.1. Never above 1. */
export function eraCostIndex(d: CarDesign): number {
  if (!eraOn(d)) return 1;
  return Math.max(0.1, Math.min(1, Math.pow(1.035, -(2026 - d.meta.year))));
}
