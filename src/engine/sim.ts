/**
 * 0-D engine performance model. See docs/engine.md for the physics. All pressures in Pa unless suffixed Bar.
 */
import type { EngineSpec } from '../core/contracts';
import type { Values } from '../core/design';
import { resolveCfg, firingPattern, type EngineCfg } from './config';
import { getGeometry } from './build';
import { resolveParams, numOrAuto } from '../core/params';
import { engineParamDefs } from './params';
import { electricSpec, packCurrentMassKg } from './electric';
import { HYBRID_STRATEGY, ASSIST_BURST_S, ASSIST_WINDOW } from './hybrid';

import { layoutDynamics } from './model/layout';
import { P0, RGAS, clamp, smooth, pick } from './model/math';
import { statics, turbineRatio, bearingDrag, wheelResponse, placementLag } from './model/state';
import { boostAt } from './model/induction';
import { fmepBar } from './model/friction';
import { derivedInputs } from './model/derived';
import { evaluate, fuelDensity, type PointResult } from './model/point';
import { analyzeFailures, failureTorqueScale } from './failure';
export { K } from './model/state';
export { boostAt, type BoostPoint } from './model/induction';
export { volumetricEfficiency } from './model/breathing';
export type { PointResult } from './model/point';

// ---------------------------------------------------------------------------------------------------------------

const DENS_BLOCK: Record<string, number> = { iron: 1750, aluminium: 1050, cgi: 1500, magnesium: 700 };
// Production pressure envelopes (bar); cast parts retain their lower ratings.
const PCP_BLOCK: Record<string, number> = { iron: 160, aluminium: 160, cgi: 200, magnesium: 110 };
const PCP_PISTON: Record<string, number> = { cast: 100, hypereutectic: 150, forged: 190 };
const PCP_ROD: Record<string, number> = { cast: 110, forged: 175, titanium: 175 };
const PCP_CRANK: Record<string, number> = { cast: 115, forged: 180, billet: 240 };

export interface MassBreakdown { total: number; block: number; parts: Record<string, number> }

export function engineMass(c: EngineCfg): MassBreakdown {
  const diesel = c.fuel.diesel;
  const parts: Record<string, number> = {};
  const rotary = c.layout === 'rotary';
  const disp = c.dispL;
  if (rotary) {
    const k = Math.pow(c.chamberL / 0.654, 0.7);
    parts.housings = 31 * c.rotors * k;
    parts.shaft = (5 + 3 * c.rotors) * k;
  } else {
    let vol = 0;
    let len = 0;
    for (const r of c.rows) {
      const ys = r.cyls.map((q) => q.y);
      const rl = Math.max(...ys) - Math.min(...ys) + c.spacing;
      len = Math.max(len, rl);
      vol += rl * (c.bore + 0.07 + (r.staggered ? 0.04 : 0)) * c.deck;
    }
    const caseW = c.stroke + 0.11 + (c.rows.length > 1 ? 0.06 : 0);
    vol += len * caseW * (c.stroke / 2 + 0.075);
    parts.block = DENS_BLOCK[c.block] * vol * (diesel ? 1.3 : 1);
    const cm = pick({ cast: 0.92, forged: 1, billet: 1.04 }, c.crank, 1);
    parts.crank = c.cyl * 2.9 * (c.spacing / 0.1) * (c.stroke / 0.09) * cm * (diesel ? 1.2 : 1);
    const bs = Math.pow(c.bore / 0.086, 3);
    parts.pistons = c.cyl * 0.43 * bs * pick({ cast: 1, hypereutectic: 0.97, forged: 0.88 }, c.pistons, 1) * (diesel ? 1.35 : 1);
    parts.rods = c.cyl * 0.58 * (c.rodLength / 0.15) * Math.pow(c.bore / 0.086, 2.5) * pick({ cast: 1.05, forged: 1, titanium: 0.62 }, c.rods, 1) * (diesel ? 1.3 : 1);
    const headBase = pick({ ohv: 2.8, sohc: 3.6, dohc: 4.4, desmo: 4.9, pneumatic: 4.2 }, c.valvetrain, 4);
    const hm = pick({ iron: 2.0, aluminium: 1, magnesium: 0.72 }, c.head, 1);
    parts.heads = c.cyl * (headBase * (1 + 0.06 * (c.valves - 2)) + (c.vvt === 'both' ? 0.7 : c.vvt === 'intake' ? 0.35 : 0)) * Math.pow(c.bore / 0.086, 2) * hm * (diesel ? 1.15 : 1);
  }
  const n = c.cyl;
  // intake
  let intake = 1.1 + 0.25 * n * (c.runner / 0.3) + (c.plenum - 1) * 0.8;
  if (c.intake === 'itb') intake = 1 + 0.9 * n;
  if (c.intake === 'carbs') intake = 1.6 + 1.8 * c.carbCount * Math.pow(c.barrels / 2, 0.7) + 0.2 * n;
  parts.intake = Math.max(1, intake) + pick({ paper: 1.2, foam: 0.6, cone: 0.4, none: 0.1 }, c.filter, 1);
  const em = pick({ cast: [3.0, 0.55], short: [0.9, 0.28], long: [1.2, 0.4], equal: [1.5, 0.5] }, c.manifold, [3, 0.5]);
  parts.intake *= Math.sqrt(c.x.runnerD / 0.04);
  parts.exhaust = (em[0] + em[1] * n) * (0.8 + 0.2 * c.exhD / 0.055) * (c.rows.length > 1 ? 1.0 : 1);
  if (c.cats > 0 && c.x.catType !== 'none') parts.catalysts = c.cats * (c.x.catType === 'high_flow' ? 1.6 : 2.3);
  if (c.manifold !== 'cast') parts.exhaust *= c.x.primaryL / 0.55 * c.x.primaryD / 0.04;
  parts.accessories = 14 + 0.3 * n + (diesel ? 8 + 0.5 * n : 0.4 * n);
  parts.flywheel = c.flywheel + 3.5 + 0.1 * c.flywheel;
  const oilL = 3.5 + 0.8 * disp + (c.lube === 'dry' ? 3 : 0);
  parts.fluids = (oilL + (c.x.oilCooler ? 0.4 : 0)) * 0.9 * (c.lube === 'dry' ? 0.65 : 1) + 0.35 * disp;
  parts.pan = c.lube === 'dry' ? 9.8 : 2.8 + 0.5 * disp;
  if (c.balance) parts.balance = Math.max(3, 1.2 * n);
  if (c.turbos > 0) {
    const sizes = turboSizes(c);
    parts.turbos = sizes.reduce((a, d) => a + 5.5 * Math.pow(d / 0.05, 2) + 1.6, 0) + (c.extWG ? 1.2 : 0) + 1.5 * c.turbos;
    // Split the legacy wheel/housing estimate between compressor and turbine.
    parts.turbos += sizes.reduce((a, d) => a + 2.75 * (d / 0.05) ** 2 * (turbineRatio(c) ** 2 - 1) - (c.x.billet ? 0.15 * (d / 0.05) ** 2 : 0), 0);
    if (c.x.placement === 'remote') parts.turboPiping = 7 + 0.5 * c.turbos;
    if (c.x.waterMeth) parts.waterMeth = 2.2 + 3 * 0.9; // tank/pump + 3 L mixture
    if (c.x.eAssist > 0) parts.turboAssist = 2 + 0.18 * c.x.eAssist;
  }
  if (c.scType === 'roots') parts.blower = 12 * Math.pow(c.blowerL / 1.7, 0.8) + 2.5;
  if (c.scType === 'twinscrew') parts.blower = 14 * Math.pow(c.blowerL / 1.7, 0.8) + 3;
  if (c.scType === 'centrifugal') parts.blower = 6.5 * Math.pow(c.turboD / 0.06, 2) + 2;
  if (c.ic === 'air_air') parts.intercooler = 4.5 * c.icSize + 2.5 + 0.2 * (c.x.chargeVolume - 3);
  if (c.ic === 'water_air') parts.intercooler = 3.8 * c.icSize + 4.5 + 0.2 * (c.x.chargeVolume - 3);
  if (c.hybrid !== 'none') {
    // Inverter always; the motor is engine-mounted for P2, or an e-axle unit (motor, reducer, housing) the BeamNG export
    // places at its own axle. Inverter and cable scale mildly with pack current (P / V).
    parts.hybridElectronics = 4 + 0.035 * c.motorKw + packCurrentMassKg(c.motorKw * 1000 / Math.max(1, c.batteryVoltage));
    parts.hybridMotor = c.hybridPlacement === 'crank' ? 5 + 0.105 * c.motorKw + 0.006 * c.motorNm : 9 + 0.13 * c.motorKw + 0.015 * c.motorNm;
  }
  if (c.x.radiator !== 1) parts.radiatorSize = 2.5 * (c.x.radiator - 1); // core and coolant relative to the 1x radiator already in the base mass
  if (c.x.nitrous !== 'none') parts.nitrous = 3 + c.x.bottleKg * 1.65 + (c.x.nitrous === 'direct_port' ? 1.2 : 0.5);
  if (c.x.oilCooler) parts.oilCooler = 2.2;
  if (c.x.lightPulley) parts.accessories -= 0.8;
  if (!rotary) parts.pistons *= pick({ full_skirt: 1, slipper: 0.9, racing: 0.83 }, c.x.pistonType, 1);
  if (diesel && c.x.dpf) parts.dpf = 4.5;
  if (diesel && c.x.egr > 0) parts.egr = 2.5;
  const dynamics = layoutDynamics(c);
  if (dynamics.damperMassKg) parts.torsionalDamper = dynamics.damperMassKg;
  let total = 0;
  for (const k of Object.keys(parts)) total += parts[k];
  if (rotary) total += 14 + 0.3 * n + parts.exhaust * 0; // ancillaries counted above
  return { total, block: parts.block ?? parts.housings ?? 30, parts };
}

export function turboSizes(c: EngineCfg): number[] {
  const d = c.turboD;
  if (c.asp === 'compound') return [d * 0.8, d * 1.35];
  if (c.asp === 'sequential') return [d * 0.75, d];
  return Array(c.turbos).fill(d);
}

/** The one launch-control clamp (model, readouts and BeamNG export): 0 = off, otherwise at least idle + 500 rpm and never above the redline. */
export const launchControlRpm = (requested: number, idle: number, redline: number): number =>
  requested > 0 ? Math.min(Math.max(requested, Math.round(idle / 10) * 10 + 500), redline) : 0;

const limiterRpm = (c: EngineCfg): number => Math.round((c.redline + Math.max(150, c.redline * 0.03)) / 50) * 50;

export function simulateEngine(values: Values): EngineSpec {
  if (values.type === 'electric') {
    const resolved = resolveParams(engineParamDefs, values);
    return { ...electricSpec(resolved), derived: Object.fromEntries(engineParamDefs
      .filter(d => d.kind === 'number' && d.auto && resolved[d.id] === 'auto').map(d => [d.id, d.default as number])) };
  }
  const c = resolveCfg(values);
  const s = statics(c);
  // Existing calibrated layouts retain their old top-level results/warnings; diagnostics are additive.
  const warnings: string[] = [...c.notes, ...(s.dynamics.incremental ? s.dynamics.warnings : [])];
  const redline = c.redline;
  const maxRPM = limiterRpm(c);
  const tableTop = Math.ceil((maxRPM + 250) / 250) * 250;

  const torqueCurve: [number, number][] = [];
  const powerCurve: [number, number][] = [];
  let peakT = { rpm: 0, nm: 0 };
  let peakP = { rpm: 0, kw: 0 };
  let bestEta = 0;
  let worstDeficit = -99;
  let maxPcp = 0;
  let maxRetard = 0;
  const pts: PointResult[] = [];
  for (let rpm = 0; rpm <= tableTop; rpm += 250) pts.push(rpm === 0 ? { ...evaluate(s, 100), torque: 0 } : evaluate(s, rpm));
  const failure = analyzeFailures(s, pts, values);
  failure.undamagedTorqueCurve = pts.map((p, i) => [i * 250, Math.max(0, p.torque)]);
  for (let rpm = 0; rpm <= tableTop; rpm += 250) {
    const p = pts[rpm / 250];
    const nm = Math.max(0, p.torque) * failureTorqueScale(failure, rpm);
    torqueCurve.push([rpm, Math.round(nm * 10) / 10]);
    const kw = (nm * rpm) / 9549;
    powerCurve.push([rpm, Math.round(kw * 100) / 100]);
    if (rpm <= redline) {
      if (nm > peakT.nm) peakT = { rpm, nm: Math.round(nm * 10) / 10 };
      if (kw > peakP.kw) peakP = { rpm, kw: Math.round(kw * 10) / 10 };
      if (rpm > 1500) {
        bestEta = Math.max(bestEta, p.etaBrake);
        worstDeficit = Math.max(worstDeficit, p.knockDeficit);
        maxRetard = Math.max(maxRetard, p.knockRetard);
      }
      maxPcp = Math.max(maxPcp, p.pcpBar);
    }
  }

  // mass and size
  const mass = engineMass(c);
  const geo = getGeometry(c);
  const size: [number, number, number] = [geo.size[0], geo.size[1], geo.size[2]];

  // inertia
  const rFly = 0.145;
  const crankMass = mass.parts.crank ?? 8 + 3 * c.rotors;
  const inertia = 0.5 * c.flywheel * rFly * rFly + 0.5 * crankMass * 0.05 * 0.05 + 0.006 * c.cyl + (c.x.lightPulley ? -0.002 : 0) + 0.004 * (c.scType && c.scType !== 'centrifugal' ? 1 : 0) + s.dynamics.damperInertia;

  // friction params
  const vdM3 = s.vdM3;
  const fmepAt = (rpm: number) => fmepBar(s, rpm, 0);
  const toNm = (bar: number) => (bar * 1e5 * vdM3) / (4 * Math.PI);
  const friction = toNm(fmepAt(0.01));
  const dynamicFriction = Math.max(0, (toNm(fmepAt(6000)) - friction) / ((6000 * 2 * Math.PI) / 60));
  const pumpClosed = s.diesel ? 0.12 : s.rotary ? 0.4 : 0.55 + 0.05 * (c.cam);
  const engineBrakeTorque = toNm(fmepAt(3000) + pumpClosed);

  const bsfcMin = bestEta > 0 ? (3600 / (bestEta * c.fuel.lhv)) * 0.98 : 300;

  // boost curves
  let turbo: EngineSpec['turbo'];
  let supercharger: EngineSpec['supercharger'];
  const boostCurve = (pick: (p: PointResult) => number): [number, number][] => {
    const out: [number, number][] = [];
    for (let rpm = 0; rpm <= tableTop; rpm += 500) {
      const p = pts[Math.min(pts.length - 1, Math.round(rpm / 250))];
      out.push([rpm, Math.round(Math.max(0, pick(p)) * 1000) / 1000]);
    }
    return out;
  };
  const prToBar = (pr: number): number => (pr - 1) * (P0 / 1e5);
  if (c.turbos > 0) {
    const curve = boostCurve((p) => prToBar(c.asp === 'twincharge' ? p.boost.turboPR : p.boost.pr));
    // Available hardware headroom, independent of the selected controller target.
    // Export tuning can then raise the target without re-exporting a target-capped map.
    const open = statics({ ...c, boost: 5, x: { ...c.x, controller: true, lowBoost: 1, highBoost: 1, boostCut: 0 } });
    const flowBoostCurve: [number, number][] = curve.map(([rpm]) => {
      if (rpm === 0) return [0, 0];
      const p = pts[Math.round(rpm / 250)];
      const ambient = 273 + c.x.temperature - (c.x.coldAir ? 8 : 0);
      const mdot0 = P0 / (RGAS * ambient) * s.vdM3 * rpm / 120 * p.ve;
      const b = boostAt(open, rpm, mdot0, true);
      return [rpm, Math.round(Math.max(0, prToBar(c.asp === 'twincharge' ? b.turboPR : b.pr)) * 1000) / 1000];
    });
    const d = c.turboD;
    let spoolF = clamp(1.25 - 9 * (d - 0.03), 0.08, 0.98) + (c.asp === 'twin_scroll' ? 0.08 : 0) + (c.asp === 'sequential' ? 0.15 : 0) + (c.asp === 'compound' ? 0.1 : 0) + (c.x.vgt ? 0.12 : 0) - 0.018 * (c.x.chargeVolume - 3) - 0.002 * (c.x.trim - 55) + (c.antiLag ? 0.12 : 0) - 0.1 * (c.turboAR - 0.7);
    if (c.asp === 'twin_turbo' || c.asp === 'quad_turbo') spoolF += 0.1;
    spoolF = clamp(spoolF / (wheelResponse(c) * placementLag(c)) + c.x.eAssist * 0.006, 0.05, 1);
    // Relative shaft inertia scales roughly with wheel diameter to the fifth.
    const turboInertia = (1.5 + 8 * (1 - spoolF)) / Math.sqrt(c.turbos)
      * (0.5 + 0.5 * turbineRatio(c) ** 5) * (c.x.billet ? 0.94 : 1) * bearingDrag(c);
    turbo = {
      count: c.turbos, maxBoostBar: Math.max(...curve.map((q) => q[1])), boostCurve: curve, flowBoostCurve, spoolFactor: Math.round(spoolF * 100) / 100,
      wastegateBar: c.x.spring, bovEnabled: c.bov,
      controllerEnabled: c.x.controller, targetBoostBar: c.boost, boostCutBar: c.x.boostCut,
      turboInertia, frictionCoef: 60 * bearingDrag(c),
      maxExhaustPower: (4000 + 3000 * c.turbos) * (c.turboD / 0.05 * turbineRatio(c)) ** 2,
      bovType: c.x.bovType === 'recirculating' ? 'recirculating' : 'atmosphere'
    };
  }
  if (c.scType) {
    const curve = boostCurve((p) => prToBar(p.boost.scPR));
    supercharger = { type: c.scType, maxBoostBar: Math.max(...curve.map((q) => q[1])), boostCurve: curve };
  }

  // Electric machine: constant torque to base speed, then constant power to maximum speed.
  let hybrid: EngineSpec['hybrid'];
  if (c.hybrid !== 'none') {
    const motorTorqueCurve: [number, number][] = [];
    const baseRpm = Math.min(c.motorMaxRpm, c.motorKw * 9549 / Math.max(1, c.motorNm));
    const step = Math.max(250, Math.ceil(c.motorMaxRpm / 20 / 250) * 250);
    for (let rpm = 0; rpm < c.motorMaxRpm; rpm += step) {
      const nm = rpm <= baseRpm ? c.motorNm : c.motorKw * 9549 / Math.max(1, rpm);
      motorTorqueCurve.push([rpm, Math.round(nm * 10) / 10]);
    }
    const endNm = c.motorMaxRpm <= baseRpm ? c.motorNm : c.motorKw * 9549 / c.motorMaxRpm;
    motorTorqueCurve.push([c.motorMaxRpm, Math.round(endNm * 10) / 10]);
    const strat = HYBRID_STRATEGY[c.hybridStrategy] ?? HYBRID_STRATEGY.balanced;
    const kgPerKWh = pick({ nimh: 42, lfp: 9.5, nmc: 6.4, nca: 5.8, lto: 13.5, solid: 4.5 }, c.batteryChemistry, 6.4);
    const batteryMassKg = 6 + c.batteryKWh * kgPerKWh + Math.max(0, c.batteryVoltage - 48) * 0.006;
    // The battery has to sustain the assist for a burst; a pack that cannot, limits the assist (one rule for chart, analysis, economy, export).
    const usableKWh = c.batteryKWh * ASSIST_WINDOW[c.hybrid];
    const sustainKw = usableKWh * 3600 / ASSIST_BURST_S;
    const assist = Math.round(Math.max(0, Math.min(strat.assist, sustainKw / Math.max(1, c.motorKw))) * 1000) / 1000;
    const assistTorqueCurve = motorTorqueCurve.map(([r, nm]) => [r, Math.round(nm * assist * 10) / 10] as [number, number]);
    const motorNmAt = (rpm: number) => {
      if (rpm > c.motorMaxRpm) return 0;
      return rpm <= baseRpm ? c.motorNm : Math.min(c.motorNm, c.motorKw * 9549 / Math.max(1, rpm));
    };
    let systemPeakKw = 0;
    let systemPeakNm = 0;
    let motorPeakKw = 0;
    for (const [rpm, nm] of motorTorqueCurve) motorPeakKw = Math.max(motorPeakKw, nm * rpm / 9549);
    if (c.hybridPlacement === 'crank') {
      for (const [rpm, iceNm] of torqueCurve) {
        if (rpm > redline) continue;
        const totalNm = iceNm + motorNmAt(rpm) * assist;
        systemPeakNm = Math.max(systemPeakNm, totalNm);
        systemPeakKw = Math.max(systemPeakKw, totalNm * rpm / 9549);
      }
    } else {
      // A separate axle adds the motor's reachable power (from its torque curve), not its nameplate.
      systemPeakKw = peakP.kw + motorPeakKw * assist;
      systemPeakNm = peakT.nm + c.motorNm * assist;
    }
    const baseSpeedRpm = c.motorKw * 9549 / Math.max(1, c.motorNm);
    if (baseSpeedRpm > c.motorMaxRpm) warnings.push('The motor speed limit is below base speed: rated power is not reached. Raise maximum rpm or torque.');
    if (assist < strat.assist - 0.005) warnings.push(`The ${c.batteryKWh.toFixed(1)} kWh battery can only sustain ${Math.round(assist * 100)}% of the motor for ${ASSIST_BURST_S} s of full assist; assist is limited to that.`);
    const usable = c.hybrid === 'plugin' ? 0.82 : c.hybrid === 'full' ? 0.58 : 0;
    hybrid = {
      kind: c.hybrid, placement: c.hybridPlacement, motorKw: c.motorKw, motorNm: c.motorNm,
      motorMaxRpm: c.motorMaxRpm, batteryKWh: c.batteryKWh, batteryVoltage: c.batteryVoltage,
      batteryMassKg: Math.round(batteryMassKg * 10) / 10, regen: c.regen,
      evRangeKm: c.hybrid === 'mild' ? 0 : Math.round(c.batteryKWh * usable / 0.18),
      systemPeakKw: Math.round(systemPeakKw * 10) / 10, systemPeakNm: Math.round(systemPeakNm * 10) / 10,
      motorTorqueCurve, assistTorqueCurve, strategy: (c.hybridStrategy in HYBRID_STRATEGY ? c.hybridStrategy : 'balanced') as 'assist' | 'balanced' | 'charge' | 'ev',
      assistScale: assist, evShare: c.hybrid === 'mild' ? 0 : strat.evShare, usableKWh,
      axleMotorMassKg: c.hybridPlacement === 'crank' ? 0 : Math.round((mass.parts.hybridMotor ?? 0) * 10) / 10,
      peakCurrentA: Math.round(c.motorKw * 1000 / Math.max(1, c.batteryVoltage))
    };
  }

  // thermal
  const dispL = c.dispL;
  const cap = c.cooling * c.x.radiator * (100 + 74 * dispL) * (c.x.oilCooler ? 1.08 : 1);
  const nominalPeakKw = Math.max(0, ...pts.filter(p => p.rpm <= redline).map(p => p.torque * p.rpm / 9549));
  const heatLoad = (failure.firstFailure ? nominalPeakKw : peakP.kw) * (s.diesel ? 0.9 : 1.0) * (1 + s.dynamics.coolingBurden);
  const thermalRatio = heatLoad / Math.max(.001, cap);
  const coolantLitres = Math.round((1.8 + 1.5 * dispL) * Math.sqrt(c.cooling * c.x.radiator) * 10) / 10;
  const oilLitres = Math.round((3.5 + 0.8 * dispL + (c.lube === 'dry' ? 3 : 0) + (c.x.oilCooler ? 0.4 : 0)) * 10) / 10;
  const thermal = { blockMassKg: Math.round(mass.block * 10) / 10, coolantLitres, oilLitres, radiatorArea: Math.round(c.cooling * c.x.radiator * (0.12 + 0.065 * dispL) * 1000) / 1000 };

  // reliability
  const redlineRatio = redline / s.mechLimit;
  let rel = 96 - (s.rotary ? 14 : 0) + (s.diesel ? 4 : 0);
  rel -= 60 * Math.pow(clamp((redlineRatio - 0.88) / 0.3, 0, 1), 1.3);
  const matLimit = Math.min(PCP_BLOCK[c.block] * (s.rotary ? 2 : 1), PCP_PISTON[c.pistons], PCP_ROD[c.rods], PCP_CRANK[c.crank]) * (s.diesel ? 1.35 : 1) * (s.rotary ? 2.2 : 1);
  const limitEff = s.rotary ? 130 * 1.4 : matLimit;
  rel -= 55 * Math.pow(clamp((maxPcp / limitEff - 0.8) / 0.5, 0, 1), 1.2);
  rel -= 22 * clamp((maxRetard - 8) / 10, 0, 1);
  if (!s.diesel) {
    const lean = pts.filter((p) => p.rpm > 2000 && p.rpm <= redline && p.boost.pr > 1.3 && p.phi < 0.92).length > 0;
    if (lean) rel -= 18 * clamp((0.96 - c.mixture) / 0.15, 0.3, 1);
  }
  rel -= 40 * clamp(thermalRatio - 1, 0, 1);
  rel -= (c.antiLag ? 8 : 0) + (c.balance ? -2 : 0) + (c.lube === 'dry' ? -2 : 0);
  rel -= 25 * (1 - c.tune);
  rel -= Math.max(0, c.timing - 0.6) * 12;
  rel -= (c.mixture > 1.25 ? 3 : 0);
  const fuelStarved = pts.some(p => p.rpm > s.idle && p.rpm <= redline && p.fuelDelivery < 0.98);
  if (fuelStarved) rel -= 25;
  if (!s.diesel && !c.x.knockSensor) rel -= 3 * clamp(worstDeficit, 0, 20);
  if (!s.rotary && c.x.viscosity < 25) rel -= (25 - c.x.viscosity) * (0.2 + 0.4 * thermalRatio);
  if (!s.rotary && c.x.ringTension < 0.7) rel -= (0.7 - c.x.ringTension) * 15;
  if (c.turbos && !c.bov) rel -= 3;
  if (!c.x.fan) rel -= 4;
  if (c.x.nitrous !== 'none') rel -= c.x.shotKw / Math.max(30, peakP.kw) * 25 * (c.x.nitrous === 'direct_port' ? 0.8 : 1.1) + Math.max(0, c.timing) * 8;
  if (c.turbos > 0 && c.x.placement === 'close') rel -= 1; // radiant hot-side exposure
  rel -= s.dynamics.reliabilityPenalty;
  const reliability = Math.round(clamp(rel, 0, 100));

  // warnings
  if (pts.some(p => p.rpm <= redline && p.boost.fuelCut)) warnings.push('Boost cut active: overboost protection cuts fuel/torque above the configured gauge-pressure limit.');
  if (c.x.waterMeth) warnings.push('Water-methanol needs a filled 3 L tank: an empty tank or pump failure risks detonation if timing/boost relies on injection.');
  if (c.turbos > 0 && c.x.bearing === 'ball') warnings.push('Ball-bearing cartridge costs more; clean oil and adequate cooling remain essential for bearing reliability.');
  if (c.x.eAssist > 0) warnings.push('Electric turbo assist requires a 48 V minimum supply and motor/inverter cooling; standalone supply assumed when no suitable hybrid is fitted.');
  if (fuelStarved) warnings.push('Fuel system undersized: injector or fuel pump capacity caps power; lean mixture / detonation risk.');
  if (!s.diesel && !c.x.knockSensor && worstDeficit > 3) warnings.push('Knock sensor disabled: unprotected detonation risk.');
  if (!c.x.fan) warnings.push('No electric fan: overheating risk at idle / in traffic despite road-speed radiator airflow.');
  if (c.x.nitrous !== 'none' && (c.timing > 0.4 || c.x.lambda > 1.05 || fuelStarved)) warnings.push('Nitrous detonation risk: reduce timing and supply enough enrichment fuel.');
  if (redline > s.mechLimit * 1.02) warnings.push(`Redline ${Math.round(redline)} rpm exceeds the mechanical limit (~${Math.round(s.mechLimit / 50) * 50} rpm); expect valve float or rod/piston failure.`);
  if (redline > s.floatLimit * 1.02 && !s.rotary) warnings.push(`Valvetrain floats above ~${Math.round(s.floatLimit / 50) * 50} rpm; stiffer springs or a better valvetrain would help.`);
  if (!s.rotary && c.stroke * redline / 30 > s.spLimit * 1.02) warnings.push(`Mean piston speed at redline is ${(2 * c.stroke * redline / 60).toFixed(1)} m/s; the bottom end is only good for ~${s.spLimit.toFixed(0)} m/s.`);
  if (maxRetard > 6) warnings.push(`Knock limit: the ignition retards up to ${maxRetard.toFixed(0)} degrees on ${c.fuel.id}; use higher-octane fuel, lower compression or boost, or a better intercooler.`);
  if (!s.diesel && c.cr > 14 && c.fuel.ron < 100) warnings.push('Very high compression for this fuel.');
  if (s.diesel && c.cr < 14) warnings.push('Low compression for a diesel: cold starts will be poor.');
  if (!s.diesel && c.cr > 17) warnings.push('Compression above 17:1 on a spark-ignition engine is not realistic.');
  if (s.diesel && c.mixture > 1.15) warnings.push('Rich diesel tune: black smoke.');
  if (s.diesel && c.cr > 21) warnings.push('Extreme diesel compression.');
  if (maxPcp > limitEff) warnings.push(`Peak cylinder pressure (~${maxPcp.toFixed(0)} bar) exceeds what this block/pistons/rods/crank can take (~${limitEff.toFixed(0)} bar).`);
  if (thermalRatio > 1.05) warnings.push(`Cooling is undersized (${(thermalRatio * 100).toFixed(0)}% of capacity); it will overheat under load.`);
  if (!s.rotary && c.rodRatio < 1.35) warnings.push(`Rod ratio ${c.rodRatio.toFixed(2)} is very low: high friction and side loads.`);
  if (!s.rotary && c.stroke / c.bore > 1.35) warnings.push('Very long stroke: limits rpm.');
  if (!s.rotary && c.bore / c.stroke > 1.5) warnings.push('Very short stroke: poor combustion chamber shape.');
  if (c.valves > 2 && c.valvetrain === 'ohv') warnings.push('Multi-valve pushrod heads are exotic and hard to package.');
  if (c.valves === 2 && c.cam >= 3 && !s.rotary) warnings.push('Race cams on a 2-valve head run out of breath early.');
  if (c.asp === 'na' && c.intake === 'itb' && c.layout === 'inline' && c.cyl > 6) warnings.push('Individual throttle bodies on this many cylinders are very expensive.');
  if (c.exhD < 0.04 && peakP.kw > 120) warnings.push('Exhaust pipe is too narrow for this power; back-pressure costs torque.');
  if (c.turbos > 0 && c.boost > 2.5 && c.ic === 'none') warnings.push('High boost with no intercooler: very hot charge.');
  if (c.antiLag) warnings.push('Anti-lag shortens turbo and exhaust life.');
  if (c.fuel.diesel && c.fuelSys === 'carb') warnings.push('A diesel needs injection; carburettor setting ignored in the model.');
  if (c.fuelSys === 'carb' && c.asp !== 'na' && !s.diesel) warnings.push('Boosting a carburetted engine is crude.');
  if (c.asp === 'twincharge' && c.boost > 2.5) warnings.push('Twincharge at this boost is brutal on the bottom end.');
  if (mass.total > 0 && peakP.kw / mass.total > 3.2) warnings.push('Power-to-weight above 3.2 kW/kg is unrealistic for a road engine.');
  if (reliability < 40) warnings.push(`Reliability is low (${reliability}/100).`);

  const requestedPressure = numOrAuto(c.v, 'fuel.peakPressureLimit') ?? 0;
  if (requestedPressure > 0 && pts.some(p => p.rpm <= redline && p.pcpBar > requestedPressure + 1e-8))
    warnings.push('Requested cylinder-pressure limit is below motoring compression; reduce boost or compression ratio.');

  const activeMapScale = c.x.map === 'eco' ? 0.85 : c.x.map === 'sport' ? 1.03 : 1;
  const ecu: EngineSpec['ecu'] = {
    revLimiter: c.x.limiter, launchControlRpm: launchControlRpm(c.x.launchRpm, s.idle, redline), antiLag: c.antiLag,
    activeMap: c.x.map,
    maps: [{ name: 'eco', torqueScale: 0.85 / activeMapScale }, { name: 'normal', torqueScale: 1 / activeMapScale }, { name: 'sport', torqueScale: 1.03 / activeMapScale }]
  };
  const nitrous: EngineSpec['nitrous'] = c.x.nitrous === 'none' ? undefined : {
    kind: c.x.nitrous as 'dry' | 'wet' | 'direct_port', shotKw: c.x.shotKw, bottleKg: c.x.bottleKg, minRpm: c.x.nitrousRpm, massKg: Math.round((mass.parts.nitrous ?? 0) * 10) / 10
  };
  // 1400 kg reference car, CdA 0.65 m², Crr .011, 90% driveline efficiency; BSFC part-load penalty.
  const cruiseKw = ((1400 * 9.81 * 0.011 + 0.5 * 1.2 * 0.65 * (100 / 3.6) ** 2) * (100 / 3.6) / 1000) / 0.9 + 1;
  const overlap = !s.rotary && c.x.customCam ? Math.max(0, (c.x.intakeDuration + c.x.exhaustDuration) / 2 - 2 * c.x.lsa) : c.cam * 3;
  let cycleBsfcMin = bsfcMin;
  if (c.x.nitrous !== 'none') {
    const off = statics({ ...c, x: { ...c.x, nitrous: 'none' } });
    const etaOff = Math.max(0.01, ...pts.filter(p => p.rpm > 1500 && p.rpm <= redline).map(p => evaluate(off, p.rpm).etaBrake));
    cycleBsfcMin = 3600 / (etaOff * c.fuel.lhv) * 0.98;
  }
  const cruiseBsfc = cycleBsfcMin * (1.15 + 0.06 * Math.log1p(c.dispL / 2) + overlap * 0.002);
  const enrichment = Math.max(0, 1 / c.x.lambda * c.mixture - 1);
  const cycleF = (1 + enrichment * 0.22) * (s.diesel ? 1 + 0.12 * c.x.egr + (c.x.dpf ? 0.018 : 0) : 1);
  const density = c.fuel.id === 'cng' ? 1 : fuelDensity(c);
  if (peakP.kw < cruiseKw) warnings.push('Insufficient engine power to sustain the 100 km/h reference road load; fuel-use figure is an extrapolation.');
  const fuelUse = {
    cruise100: Math.round(cruiseKw * cruiseBsfc / 1000 / density * cycleF * 100) / 100,
    mixed: Math.round((18 * 1.55 * cruiseBsfc / 1000 + 0.25 * c.dispL) / density * cycleF * (c.x.map === 'eco' ? 0.95 : c.x.map === 'sport' ? 1.035 : 1) * 100) / 100
  };
  const pattern = firingPattern(c);
  return {
    debug: pts.map((p,i) => ({ rpm: i*250, ve:p.ve, boostBar:(p.pr-1)*P0/1e5,
      afr:p.afr, sparkRetardDeg:p.knockRetard, fmepBar:p.fmepBar, machIndex:p.machIndex,
      intakeClosingDeg:p.intakeClosingDeg, pcpBar:p.pcpBar, airKgS:p.mdotAir,
      backPressureBar:p.backPressureBar, compressorPowerW:p.boost.compressorW, turbinePowerW:p.boost.turbineW })),
    derived: derivedInputs(s), nvh: s.dynamics.nvh, failure,
    torqueCurve, powerCurve, peakTorque: peakT, peakPower: peakP,
    displacementL: Math.round(c.dispLNominal * 1000) / 1000,
    cylinders: c.cyl, idleRPM: Math.round(s.idle / 10) * 10, maxRPM, redlineRPM: Math.round(redline),
    inertia: Math.round(inertia * 1e4) / 1e4,
    friction: Math.round(friction * 100) / 100, dynamicFriction: Math.round(dynamicFriction * 1e4) / 1e4, engineBrakeTorque: Math.round(engineBrakeTorque * 10) / 10,
    fuel: c.fuel.spec, fuelLhvMJkg: c.fuel.lhv, blockMaterial: s.rotary ? undefined : c.block as EngineSpec['blockMaterial'], nitrousMassKg: Math.round((mass.parts.nitrous ?? 0) * 10) / 10, bsfcMin: Math.round(bsfcMin), massKg: Math.round(mass.total * 10) / 10, size,
    turbo, supercharger, hybrid, ecu, nitrous, fuelUse, reference: c.reference, thermal, reliability, firingOrder: pattern.order, firingIntervalsDeg: pattern.intervals, warnings
  };
}

/** Internals exposed for tests and the UI (mechanical limit, per-rpm detail). */
export function engineDetails(values: Values): { mechLimit: number; floatLimit: number; points: PointResult[]; cfg: EngineCfg; idleVacuumKpa: number; overlapDeg: number; emissionsIndex: number; nitrousDurationSeconds: number; peakPistonSpeed: number } {
  const cfg = resolveCfg(values);
  const s = statics(cfg);
  const points: PointResult[] = [];
  for (let rpm = 250; rpm <= cfg.redline + 250; rpm += 250) points.push(evaluate(s, rpm));
  const overlapDeg = cfg.x.customCam && !s.rotary ? (cfg.x.intakeDuration + cfg.x.exhaustDuration) / 2 - 2 * cfg.x.lsa : cfg.cam * 3;
  const idleVacuumKpa = s.diesel ? 0 : clamp(65 - Math.max(0, overlapDeg) * 0.65 - cfg.cam * 3, 10, 70);
  const emissionsIndex = (1 + Math.max(0, overlapDeg) * 0.02) * (s.diesel ? (1 - 1.4 * cfg.x.egr) * (cfg.x.dpf ? 0.65 : 1) : 1 + Math.max(0, cfg.mixture / cfg.x.lambda - 1) * 2) * (cfg.cats && cfg.x.catType !== 'none' ? cfg.x.catType === 'oem' ? 0.15 : 0.35 : 1);
  const nitrousDurationSeconds = cfg.x.nitrous === 'none' ? 0 : cfg.x.bottleKg / Math.max(1e-6, cfg.x.shotKw * 0.00065);
  return { mechLimit: s.mechLimit, floatLimit: s.floatLimit, points, cfg, idleVacuumKpa, overlapDeg, emissionsIndex, nitrousDurationSeconds, peakPistonSpeed: s.rotary ? 0 : cfg.stroke * Math.PI * cfg.redline / 60 * Math.sqrt(1 + (1 / (2 * cfg.rodRatio)) ** 2) };
}
