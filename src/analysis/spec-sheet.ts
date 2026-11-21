/** Plain-text spec sheet for the summary page (copy / download). */
import type { CarLayout, EngineSpec } from '../core/contracts';
import type { Analysis } from './types';

export interface SpecSheetInput {
  meta: { name: string; brand: string; year: number; author: string };
  body: string;
  layout: CarLayout;
  mass: number;
  frontFraction: number;
  engine: EngineSpec;
  engineName: string;
  induction: string;
  drivetrain: Record<string, unknown>;
  chassis: Record<string, unknown>;
  analysis: Analysis;
  warnings: string[];
}

export function specSheetText(s: SpecSheetInput): string {
  const a = s.analysis,
    h = a.handling,
    p = a.performance;
  const f = (n: number, d = 1) => n.toFixed(d);
  const lines = [
    `${s.meta.brand} ${s.meta.name} (${s.meta.year})`,
    `Body: ${s.body}; ${f(s.layout.length, 2)} x ${f(s.layout.width, 2)} x ${f(s.layout.height, 2)} m, wheelbase ${f(s.layout.wheelbase, 2)} m`,
    `Mass: ${Math.round(s.mass)} kg, ${Math.round(s.frontFraction * 100)}/${Math.round((1 - s.frontFraction) * 100)} F/R, CoG ${Math.round(a.input.cogHeight * 1000)} mm`,
    `Engine: ${s.engineName}, ${s.engine.electric ? 'electric' : `${s.engine.cylinders} cyl ${f(s.engine.displacementL, 2)} L`}, ${s.induction}; ${f(s.engine.peakPower.kw, 0)} kW, ${f(s.engine.peakTorque.nm, 0)} Nm, redline ${Math.round(s.engine.redlineRPM)} rpm, reliability ${f(s.engine.reliability, 0)}/100`,
    `Drive: ${a.input.drive}, ${String(s.drivetrain['gearbox.type'] ?? '')}, ${a.input.gearRatios.length} ratios`,
    `Suspension F: ${String(s.chassis['front.suspension'])} ${String(s.chassis['front.springRate'])} N/mm; R: ${String(s.chassis['rear.suspension'])} ${String(s.chassis['rear.springRate'])} N/mm`,
    `0-100 km/h: ${p.t0to100 ? f(p.t0to100) + ' s' : 'n/a'}; 0-200: ${p.t0to200 ? f(p.t0to200) + ' s' : 'n/a'}; quarter mile: ${p.quarterMile ? f(p.quarterMile.time) + ' s' : 'n/a'}; top speed ${f(p.topSpeed * 3.6, 0)} km/h; 100-0 ${f(p.brake100.distance)} m; ${f(p.powerToWeight, 0)} kW/t`,
    `Handling: understeer gradient ${f(h.kLow, 2)} deg/g (${f(h.kHigh, 1)} near the limit), max lateral ${f(h.maxLatG, 2)} g, roll ${f(h.rollGradient)} deg/g, ride ${f(h.ride.front.freq, 2)}/${f(h.ride.rear.freq, 2)} Hz F/R`
  ];
  if (s.warnings.length) lines.push('Warnings:', ...s.warnings.map((w) => `- ${w}`));
  lines.push('Figures are estimates from a steady-state model, not BeamNG measurements.');
  return lines.join('\n');
}
