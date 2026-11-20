/** Portions derived from engine-sim by AngeTheGreat (Ange Yaghi), MIT. See THIRD_PARTY_NOTICES.md. */
import type { Values } from '../../core/design';
import { resolveParams } from '../../core/params';
import { resolveCfg, unusualLayout } from '../config';
import { engineParamDefs } from '../params';
import { engineDetails, simulateEngine } from '../sim';
import { solvePoint } from './solver';
import type { DetailedDyno } from './types';
export type { DetailedDyno, CyclePoint, CycleSample } from './types';
export { cylinderVolume, camAt, valveLift } from './valvetrain';
/** Canonical resolved inputs: stale saved sweeps are never used after hardware edits. */
export function cycleInputKey(values: Values): string {
  const v = resolveParams(engineParamDefs, values);
  return JSON.stringify([unusualLayout(resolveCfg(values)) ? 'physical-model-3-layout' : 'physical-model-2', Object.keys(v).sort().map(k => [k, v[k]])]);
}
export function simulateCycle(values: Values): DetailedDyno {
  const fast = simulateEngine(values), details = engineDetails(values), c = details.cfg;
  const result: DetailedDyno = { version: 1, inputKey: cycleInputKey(values), mode: 'cycle', torqueCurve: [[0, 0]], powerCurve: [[0, 0]],
    veCurve: [], peakPower: { rpm: 0, kw: 0 }, peakTorque: { rpm: 0, nm: 0 }, points: [], warnings: [] };
  if (c.layout === 'rotary' || fast.electric) {
    return { ...result, mode: fast.electric ? 'electric-fallback' : 'rotary-fallback', torqueCurve: fast.torqueCurve,
      powerCurve: fast.powerCurve, peakPower: fast.peakPower, peakTorque: fast.peakTorque,
      warnings: ['Detailed piston cycles are not applicable; showing the fast model.'] };
  }
  if (c.rodLength <= c.stroke / 2) throw new RangeError('Connecting rod must be longer than the crank radius for a piston cycle');
  for (const boundary of details.points) {
    if (boundary.rpm < 750) continue;
    const p = solvePoint(c, boundary);
    result.points.push(p);
    result.torqueCurve.push([p.rpm, p.torque]); result.powerCurve.push([p.rpm, p.powerKw]); result.veCurve.push([p.rpm, p.ve]);
    if (p.rpm <= c.redline) {
      if (p.torque > result.peakTorque.nm) result.peakTorque = { rpm: p.rpm, nm: p.torque };
      if (p.powerKw > result.peakPower.kw) result.peakPower = { rpm: p.rpm, kw: p.powerKw };
    }
  }
  result.torqueCurve.push([fast.maxRPM + 250, 0]); result.powerCurve.push([fast.maxRPM + 250, 0]);
  const unconverged = result.points.filter(p => !p.converged).length;
  if (unconverged) result.warnings.push(`${unconverged} rpm points reached the cycle limit before 1% periodic convergence.`);
  return result;
}
