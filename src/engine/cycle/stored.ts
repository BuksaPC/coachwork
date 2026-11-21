/** Portions derived from engine-sim by AngeTheGreat (Ange Yaghi), MIT. See THIRD_PARTY_NOTICES.md. */
import type { EngineVariant } from '../../core/design';
import type { EngineSpec } from '../../core/contracts';
import type { DetailedDyno } from './types';
import { cycleInputKey } from './index';
import { failureTorqueScale } from '../failure';
/** Validate persisted/worker results before displaying or exporting them. No implicit re-simulation on load/export. */
export function currentDyno(variant: EngineVariant): DetailedDyno | undefined {
  const d = variant.detailedDyno;
  if (!d || d.version !== 1 || d.mode !== 'cycle' || d.inputKey !== cycleInputKey(variant.values)) return undefined;
  const curve = (a: unknown): a is [number, number][] => Array.isArray(a) && a.length >= 2 && a.every((p, i) =>
    Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && p[0] >= 0 && p[1] >= 0 && (!i || p[0] > a[i - 1][0]));
  if (!curve(d.torqueCurve) || !curve(d.powerCurve) || !curve(d.veCurve)) return undefined;
  if (![d.peakPower?.rpm, d.peakPower?.kw, d.peakTorque?.rpm, d.peakTorque?.nm].every(x => Number.isFinite(x) && x >= 0)) return undefined;
  if (!Array.isArray(d.warnings) || !d.warnings.every(x => typeof x === 'string') || !Array.isArray(d.points) || !d.points.length) return undefined;
  if (!d.points.every(p => p && [p.rpm, p.torque, p.powerKw, p.ve, p.indicatedWorkJ, p.frictionBar, p.cycles, p.convergenceError].every(Number.isFinite)
    && typeof p.converged === 'boolean' && Array.isArray(p.samples) && p.samples.length >= 2 && p.samples.every(s => s &&
      [s.angleDeg, s.volumeM3, s.pressurePa, s.temperatureK, s.massKg, s.intakePressurePa, s.exhaustPressurePa].every(Number.isFinite)
      && s.volumeM3 > 0 && s.pressurePa > 0 && s.temperatureK > 0 && s.massKg > 0))) return undefined;
  return d;
}
export function detailedExportSpec(variant: EngineVariant, fast: EngineSpec): EngineSpec {
  const d = variant.useDetailedCurve ? currentDyno(variant) : undefined;
  if (!d || fast.failure?.status === 'impossible') return fast;
  if (fast.failure?.status !== 'willFail') return { ...fast, torqueCurve: d.torqueCurve, powerCurve: d.powerCurve, peakPower: d.peakPower, peakTorque: d.peakTorque };
  const failure = { ...fast.failure, undamagedTorqueCurve: d.torqueCurve };
  const torqueCurve: [number, number][] = d.torqueCurve.map(([rpm, nm]) => [rpm, nm * failureTorqueScale(failure, rpm)]);
  const powerCurve: [number, number][] = torqueCurve.map(([rpm, nm]) => [rpm, nm * rpm / 9549]);
  const peakT = torqueCurve.filter(([rpm]) => rpm <= fast.redlineRPM).reduce((a, b) => b[1] > a[1] ? b : a, [0, 0]);
  const peakP = powerCurve.filter(([rpm]) => rpm <= fast.redlineRPM).reduce((a, b) => b[1] > a[1] ? b : a, [0, 0]);
  return { ...fast, failure, torqueCurve, powerCurve, peakTorque: { rpm: peakT[0], nm: peakT[1] }, peakPower: { rpm: peakP[0], kw: peakP[1] } };
}
