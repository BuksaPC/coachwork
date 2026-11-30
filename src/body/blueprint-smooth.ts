/** Is the fitted body smooth? Used to decide whether the plain fit stands or the lines are settled first (blueprint-solve.ts). */
import type { CarDesign } from '../core/design';
import { blueprintDefects } from './blueprint-defects';
import { buildShape } from './build';
import { regionMetrics } from './surface-metrics';

export interface Smoothness { defects: number; hood: number; roof: number; nose: number; tail: number }
export function measureSmoothness(design: CarDesign): Smoothness {
  const sb = buildShape(design, 2), m = regionMetrics(sb.grid);
  return { defects: blueprintDefects(design, sb).defects.length, hood: m.hood.p95Jump, roof: m.roof.p95Jump, nose: m.nose.p95Jump, tail: m.tail.p95Jump };
}
/** One number, lower is smoother: every defect weighs like 10 degrees of 95th-percentile normal change. */
export const roughness = (d: CarDesign): number => { const s = measureSmoothness(d); return s.defects * 10 + s.hood * 2 + s.nose + s.tail * 2; };
/** The defect checker is the standard: a fit with no defect stands exactly as drawn. */
export const isSmooth = (d: CarDesign): boolean => blueprintDefects(d).defects.length === 0;
