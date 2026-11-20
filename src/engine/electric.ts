/** Constant-torque / constant-power motor model; no combustion settings participate. */
import type { ElectricSpec, EngineSpec } from '../core/contracts';
import type { Values } from '../core/design';

export function electricSpec(v: Values): EngineSpec {
  const motorCount = v['electric.motorCount'] === '2' ? 2 : 1;
  const motorKw = Number(v['electric.power']), motorNm = Number(v['electric.torque']);
  const maxRPM = Number(v['electric.maxRpm']);
  const baseRPM = motorKw * 1000 * 60 / (2 * Math.PI * motorNm);
  const rpmSamples = new Set([0, maxRPM, maxRPM + 250]);
  if (baseRPM < maxRPM) rpmSamples.add(baseRPM);
  for (let r = 250; r < maxRPM; r += 250) rpmSamples.add(r);
  const motorTorqueCurve: [number, number][] = [...rpmSamples].sort((a, b) => a - b).map(rpm => [rpm, rpm > maxRPM ? 0 : Math.min(motorNm, motorKw * 1000 / Math.max(1e-9, rpm * 2 * Math.PI / 60))]);
  const torqueCurve: [number, number][] = motorTorqueCurve.map(([r, t]) => [r, t * motorCount]);
  const powerCurve: [number, number][] = torqueCurve.map(([r, t]) => [r, t * r * 2 * Math.PI / 60000]);
  const peak = powerCurve.reduce((a, b) => b[1] > a[1] + 1e-8 ? b : a, [0, 0]);
  const chemistry = v['electric.chemistry'] as ElectricSpec['chemistry'];
  const motorType = v['electric.motorType'] as ElectricSpec['motorType'];
  const batteryKWh = Number(v['electric.battery']);
  // Pack-level (not cell-level) specific energy, including case and cooling.
  const batteryMassKg = batteryKWh / (chemistry === 'lfp' ? 0.14 : 0.18);
  const motorMassKg = 42 + motorKw * (motorType === 'induction' ? 0.27 : 0.23);
  const scale = Math.cbrt(motorKw / 160);
  const electric: ElectricSpec = {
    motorCount, placement: motorCount === 2 ? 'both' : v['electric.placement'] as 'front' | 'rear',
    motorType, motorKw, motorNm, motorMaxRpm: maxRPM, motorTorqueCurve, motorMassKg,
    batteryKWh, batteryVoltage: Number(v['electric.voltage']), chemistry, batteryMassKg,
    electricalEfficiency: motorType === 'pmsm' ? 0.95 : 0.92,
    regen: Number(v['electric.regen']), reductionRatio: Number(v['electric.reduction'])
  };
  const warnings: string[] = [];
  if (baseRPM > maxRPM) warnings.push('The motor speed limit is below base speed: rated power is not reached. Raise maximum rpm or torque.');
  return {
    electric, torqueCurve, powerCurve, peakTorque: { rpm: 0, nm: motorNm * motorCount }, peakPower: { rpm: peak[0], kw: peak[1] },
    displacementL: 0, cylinders: 0, idleRPM: 0, maxRPM, redlineRPM: maxRPM,
    inertia: 0.08 * scale * scale, friction: 0, dynamicFriction: 0, engineBrakeTorque: 0,
    fuel: 'electricEnergy', bsfcMin: 0, massKg: batteryMassKg + motorMassKg * motorCount,
    size: [0.54 * scale, 0.42 * scale, 0.4 * scale],
    thermal: { blockMassKg: 0, coolantLitres: 4, oilLitres: 0, radiatorArea: 0.2 }, reliability: 95,
    firingOrder: [], firingIntervalsDeg: [], warnings,
    reference: v['reference.enabled'] === true ? { label: String(v['reference.label']), kw: Number(v['reference.kw']), nm: Number(v['reference.nm']) } : undefined
  };
}
