import { numOrAuto } from '../../core/params';
import type { EngineCfg } from '../config';
import type { Statics } from './state';
import { K, turbineRatio } from './state';
import { boostAt, type BoostPoint } from './induction';
import { volumetricEfficiency, inletMach, valveProfile } from './breathing';
import { combustionAt } from './combustion';
export { fuelDensity } from './combustion';
import { fmepBar } from './friction';
import { P0, RGAS, clamp, smooth, pick } from './math';
const limiterRpm = (c: EngineCfg): number => Math.round((c.redline + Math.max(150, c.redline * 0.03)) / 50) * 50;
export interface PointResult {
  rpm: number;
  octaneRequirement: number;
  machIndex: number;
  afr: number;
  intakeClosingDeg: number;
  torque: number;
  ve: number;
  pr: number;
  knockRetard: number;
  knockDeficit: number;
  etaBrake: number;
  mdotAir: number;
  imepBar: number;
  fmepBar: number;
  boost: BoostPoint;
  pcpBar: number;
  phi: number;
  fuelFlowKgS: number;
  fuelDelivery: number;
  nitrousKw: number;
  backPressureBar: number;
  exhaustBackPressureBar: number;
}

export function evaluate(s: Statics, rpm: number, nominalOnly = false): PointResult {
  const c = s.c;
  const ve0 = volumetricEfficiency(s, rpm);
  const vdot = (s.vdM3 * rpm) / 120;
  const rho0 = P0 / (RGAS * (273 + c.x.temperature - (c.x.coldAir ? 8 : 0)));
  // Intake-valve-closing reversion at low speed is suppressed when the manifold is pressurised above the cylinder, so a
  // boosted engine loses less volumetric efficiency at low rpm. The compressor sees the flow the cylinders actually swallow.
  const veBoosted = (pr: number): number => {
    if (c.turbos === 0) return ve0;
    return Math.max(ve0, K.VFLOOR * (s.diesel ? K.VE_DIESEL : 0.97) * smooth((pr - 1) / 0.8) * (1 - smooth((rpm - K.VF_RPM) / 2000)));
  };
  let boost = boostAt(s, rpm, rho0 * vdot * ve0);
  let ve = veBoosted(boost.pr);
  if (c.turbos > 0 && K.VFLOOR > 0) {
    boost = boostAt(s, rpm, rho0 * vdot * ve);
    ve = veBoosted(boost.pr);
  }
  const t3 = boost.t3;
  const fuel = c.fuel;
  // charge cooling by fuel evaporation
  const coolBase = c.fuelSys === 'direct' ? 1 : c.fuelSys === 'port_direct' ? 0.85 : c.fuelSys === 'carb' ? 0.45 : 0.6;
  const dens = P0 * boost.pr / (RGAS * (t3 - fuel.coolK * coolBase * 0.5 - (c.fuelSys === 'direct' ? 8 : c.fuelSys === 'port_direct' ? 5 : 0)));
  const mdotAir = dens * ve * vdot;

  const { imepPa, imepBar, retard, deficit, theta, fuelDelivery, nitrousDemandKw,
    extraFuel, fuelDemand, mapScale, phi, octaneRequirement } = combustionAt(s, rpm, boost, dens, ve, mdotAir);

  // losses
  const sp = (2 * s.strokeEq * rpm) / 60;
  let peakPressure = (boost.pr * P0 / 1e5) * c.cr ** (s.diesel ? 1.35 : 1.3) * (boost.fuelCut ? 1 : s.diesel ? 1 + .45 * phi / .72 : 2.9 * (1 + .1 * Math.max(0, theta) / 4));
  const pressureLimit = numOrAuto(c.v, 'fuel.peakPressureLimit') ?? 0;
  let pressureFuelScale = 1;
  if (pressureLimit > 0) {
    // Fuel can remove firing-pressure rise, but cannot remove motoring compression.
    const compression = (boost.pr * P0 / 1e5) * c.cr ** (s.diesel ? 1.35 : 1.3);
    pressureFuelScale = clamp((pressureLimit - compression) / Math.max(1e-9, peakPressure - compression), 0, 1);
    peakPressure = compression + (peakPressure - compression) * pressureFuelScale;
  }
  const fm = fmepBar(s, rpm, peakPressure);
  const pm = 0.05 + 0.1 * Math.pow(sp / 18, 2) + Math.max(0, boost.turbinePR - boost.pr) * .65 + (boost.turboPR - 1) * .10 * Math.pow(turbineRatio(c), -1.4);
  const exhaustVelocity = mdotAir * 1.07 / 0.42 / (s.exhPipes * Math.PI * (c.exhD / 2) ** 2);
  const substrateK = (c.x.catType === 'none' ? 0 : c.cats * (c.x.catType === 'high_flow' ? 0.8 : 2.5)) + (s.diesel && c.x.dpf ? 2 : 0);
  let exhaustBackPressure = 0.5 * 0.42 * exhaustVelocity ** 2 / 1e5 * (substrateK + pick({ stock: 3, sport: 1.4, straight: 0.5, none: 0.2 }, c.muffler, 3));
  const measuredBackPressure = numOrAuto(c.v, 'exh.backPressure');
  if (measuredBackPressure !== undefined) {
    const referenceFlow = 1.165 * s.vdM3 * c.redline / 120 * .95;
    exhaustBackPressure = measuredBackPressure * (mdotAir / Math.max(1e-9, referenceFlow)) ** 2;
  }
  const bmepPa = imepPa * pressureFuelScale - (fm + pm + exhaustBackPressure) * 1e5;
  const omega = (rpm * 2 * Math.PI) / 60;
  let torque = (bmepPa * s.vdM3) / (4 * Math.PI);
  if (omega > 1) torque -= boost.parasiticW / omega;
  // low speed cutoff
  torque *= smooth(rpm / (0.55 * s.idle));
  // valve float / mechanical overspeed
  const fl = s.floatLimit;
  if (rpm > fl) torque *= Math.max(0.15, 1 - 4 * (rpm / fl - 1));
  // Injector/pump shortfall is a hard energy cap, never a free lean-power gain.
  torque *= fuelDelivery;
  let nitrousKw = nitrousDemandKw * pressureFuelScale * fuelDelivery * (c.x.nitrous === 'dry' ? 0.98 : 1) * (1 - Math.min(0.25, retard * 0.004));
  if (omega > 1) torque += nitrousKw * 1000 / omega;
  torque *= mapScale;
  if (omega > 1) torque -= (numOrAuto(c.v, 'misc.accessoryLoad') ?? 0) * 1000 / omega;
  const torqueLimit = numOrAuto(c.v, 'ecu.torqueLimit') ?? 0;
  const powerLimit = numOrAuto(c.v, 'ecu.powerLimit') ?? 0;
  if (torqueLimit > 0) torque = Math.min(torque, torqueLimit);
  if (powerLimit > 0 && omega > 1) torque = Math.min(torque, powerLimit * 1000 / omega);
  if (c.x.limiter === 'soft') torque *= 1 - smooth((rpm - c.redline + 150) / Math.max(150, s.c.redline * 0.03 + 150));
  else if (rpm >= limiterRpm(c)) torque *= c.x.limiter === 'time' ? 0.08 : 0;
  if (boost.fuelCut) torque = 0;
  if (nominalOnly) torque = Math.max(torque, 0);
  // Peak pressure includes nitrous. Its simple added-heat estimate is closed after
  // delivered brake work is known; a second fuel reduction keeps pressure metadata
  // and delivered energy consistent. Compression pressure is an irreducible floor.
  const provisionalPower = torque * omega;
  const nitrousPressure = 1 + nitrousDemandKw / Math.max(25, (provisionalPower - nitrousKw * 1000) / 1000) * 0.45;
  let pcp = nitrousPressure * peakPressure;
  if (pressureLimit > 0 && pcp > pressureLimit && nitrousKw > 0) {
    const compression = (boost.pr * P0 / 1e5) * c.cr ** (s.diesel ? 1.35 : 1.3);
    const fraction = clamp((pressureLimit - compression) / Math.max(1e-9, pcp - compression), 0, 1);
    torque *= fraction;
    nitrousKw *= fraction;
    pressureFuelScale *= fraction;
    pcp = compression + (pcp - compression) * fraction;
  }
  const power = torque * omega;
  const fuelFlow = boost.fuelCut ? 0 : (fuelDemand + extraFuel) * fuelDelivery * mapScale * pressureFuelScale;
  const etaB = power > 0 && fuelFlow > 0 ? power / (fuelFlow * fuel.lhv * 1e6) : 0;
  return { rpm, octaneRequirement, machIndex: inletMach(s, rpm), afr: phi > 0 ? fuel.afr / phi : 0, intakeClosingDeg: valveProfile(s, rpm).ivc, torque, ve, pr: boost.pr, knockRetard: retard, knockDeficit: deficit, etaBrake: etaB, mdotAir, imepBar, fmepBar: fm, boost, pcpBar: pcp, phi, fuelFlowKgS: fuelFlow, fuelDelivery, nitrousKw, exhaustBackPressureBar: exhaustBackPressure, backPressureBar: pm + exhaustBackPressure };
}

