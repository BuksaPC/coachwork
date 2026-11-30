/**
 * Fuel and energy economy from a drive-cycle simulation through the existing vehicle model.
 * Road load and gearing come from the analysis VehicleInput, the engine from EngineSpec. See docs/stats.md.
 */
import type { EngineSpec } from '../core/contracts';
import { effectiveMass } from '../analysis/drivetrain';
import { interp } from '../analysis/model';
import type { VehicleInput } from '../analysis/types';
import { highway, wltp, type Cycle } from './cycles';

const G = 9.81;
const RPM2RAD = Math.PI / 30;

/** Lower heating value (MJ/kg), density (kg/L), tailpipe CO2 (kg per L burned). */
export const FUELS: Record<string, { lhv: number; density: number; co2PerL: number }> = {
  gasoline: { lhv: 43.4, density: 0.745, co2PerL: 2.31 },
  diesel: { lhv: 42.6, density: 0.832, co2PerL: 2.65 },
  e85: { lhv: 29.2, density: 0.78, co2PerL: 1.6 },
  methanol: { lhv: 19.9, density: 0.792, co2PerL: 1.09 }
};
const fuelOf = (name: string) => FUELS[name] ?? FUELS.gasoline;

/** Extra mass of driver, passenger share and luggage in the test (WLTP adds 100 kg to kerb mass). */
export const TEST_PAYLOAD_KG = 100;
/** Cold-start and warm-up penalty applied to the cold cycle (WLTP). */
const COLD_START = 1.03;
/** Mechanical equivalent of the 12 V loads (alternator, pumps) at the crank, W. */
const ACCESSORY_W = 300;
/** Grid carbon intensity used for the EV "well to wheel" figure, g CO2 per kWh. */
export const GRID_G_PER_KWH = 250;
/** Wall-to-battery charging efficiency. */
const CHARGE_EFF = 0.9;

export interface CycleResult {
  id: Cycle['id'];
  label: string;
  distanceKm: number;
  avgKmh: number;
  maxKmh: number;
  /** Litres per 100 km (combustion), 0 for EVs. */
  l100: number;
  /** kWh per 100 km taken from the wall (EV), 0 for combustion. */
  kwh100: number;
  /** Average engine speed while moving, rpm. */
  avgRpm: number;
}

export interface Economy {
  electric: boolean;
  fuel: string;
  wltp: CycleResult;
  highway: CycleResult;
  /** 50/50 mix of the two cycles. */
  l100: number;
  mpg: number;
  kwh100: number;
  /** Tailpipe CO2, g/km (0 for an EV). */
  co2: number;
  /** Tailpipe plus grid CO2 for an EV, tailpipe for combustion, g/km. */
  co2Lifecycle: number;
  /** Range on a full tank or usable battery, km, at the combined consumption. */
  rangeKm: number;
}

export interface EconomyOptions {
  tankL: number;
}

/** Brake efficiency at an operating point from the Willans line: friction, pumping and indicated efficiency. */
function fuelPowerW(spec: EngineSpec, rpm: number, brakeW: number, pMaxW: number, fuelCut: boolean): number {
  const f = fuelOf(spec.fuel);
  const diesel = spec.fuel === 'diesel';
  const Vd = Math.max(0.2, spec.displacementL || spec.peakPower.kw / 60) / 1000;
  const etaPeak = 3600 / (spec.bsfcMin * f.lhv); // brake efficiency at the best point
  const etaInd = etaPeak * (diesel ? 1.1 : 1.14);
  if (fuelCut) return 0;
  const load = Math.min(1, Math.max(0, brakeW / Math.max(1, pMaxW)));
  const fmep = 0.85e5 + 0.15e5 * (rpm / 1000) + (diesel ? 0.25e5 : 0) + (spec.turbo || spec.supercharger ? 0.1e5 : 0);
  const pmep = (1 - load) * (diesel ? 0.08e5 : 0.55e5);
  const loss = ((fmep + pmep) * Vd * (rpm / 60)) / 2;
  let fuel = (Math.max(0, brakeW) + loss) / etaInd;
  if (!diesel && load > 0.85) fuel *= 1 + 0.35 * ((load - 0.85) / 0.15); // enrichment for knock and catalyst cooling
  return fuel;
}

interface Run { fuelJ: number; electricJ: number; metres: number; seconds: number; rpmSum: number; moving: number; maxV: number }

/** Hybrid energy model constants. */
const MOTOR_EFF = 0.9; // motor + inverter, one way
const BATTERY_EFF = 0.96; // battery and cabling, one way
/** Engine-to-battery chain when the engine must recharge a charge-sustaining pack: brake efficiency at a good point times generator efficiency. */
const GEN_CHAIN_EFF: Record<string, number> = { assist: 0.24 * 0.92, balanced: 0.27 * 0.92, charge: 0.28 * 0.92, ev: 0.31 * 0.92 }; // by how deliberately each strategy picks the engine's recharge points
/** Share of the pack the charge-sustaining controller may swing. */
const CS_SWING = { mild: 0.15, full: 0.3, plugin: 0.3 } as const;
/** Typical daily distance for the utility factor: UF = 1 - exp(-electric range / this). */
const UF_SCALE_KM = 60;

function runCycle(v: VehicleInput, spec: EngineSpec, cycle: Cycle, o: EconomyOptions, mode: 'cs' | 'cd' = 'cs'): Run {
  const dl = v.driveline!;
  const ev = !!spec.electric;
  const r = v.drive === 'FWD' ? v.front.tyreRadius : v.rear.tyreRadius;
  const mass = v.massKg + TEST_PAYLOAD_KG;
  const nGear = v.gearRatios.length;
  const span = Math.max(1, v.redlineRpm - v.idleRpm);
  const nUp = v.idleRpm + 0.2 * span;
  const run: Run = { fuelJ: 0, electricJ: 0, metres: 0, seconds: 0, rpmSum: 0, moving: 0, maxV: 0 };
  const hyb = spec.hybrid;
  // Hybrid energy: the pack energy (J) moves with assist, electric driving and regen. Charge-sustaining runs start mid-window and the
  // net swing is bought back (or credited) with engine fuel; charge-depleting runs (plug-in) start full and spend the electricity.
  const hCap = hyb ? hyb.batteryKWh * 3.6e6 * (mode === 'cd' ? 0.82 : CS_SWING[hyb.kind]) : 0;
  const hStart = mode === 'cd' ? hCap : hCap / 2;
  let batt = hStart;
  const motorW = hyb ? hyb.motorKw * 1000 : 0;
  const assist = hyb?.assistScale ?? 1;
  const evShare = hyb?.evShare ?? 0;
  const strategy = hyb?.strategy ?? 'balanced';
  // Power the engine may be switched off for: scales with the strategy's EV share, all of the motor in charge-depleting mode.
  const evMaxW = !hyb ? 0 : mode === 'cd' ? motorW * 0.8 : Math.min(motorW * 0.8 * assist, 70000 * evShare / 0.4);
  let gear = 0;
  const sp = cycle.speed;
  for (let t = 0; t < sp.length; t++) {
    const vel = sp[t];
    const acc = t + 1 < sp.length ? sp[t + 1] - vel : -(vel);
    const resist = v.rollingResistance * mass * G + 0.5 * v.airDensity * v.cdA * vel * vel;
    run.metres += vel;
    run.seconds += 1;
    run.maxV = Math.max(run.maxV, vel);
    // gear: highest gear that keeps the engine above the cycle shift speed, lower when the power is not there
    let rpm = v.idleRpm;
    let ratio = v.gearRatios[gear];
    if (!ev && vel > 0.3) {
      const need = (m: number) => (m * acc + resist) * vel;
      for (let g = nGear - 1; g >= 0; g--) {
        const rp = (vel / r) * v.gearRatios[g] / RPM2RAD;
        const lugging = rp < nUp + (acc > 0.3 ? 0.08 * span : 0);
        const pw = interp(v.torqueCurve, Math.max(rp, v.idleRpm)) * Math.max(rp, v.idleRpm) * RPM2RAD * (dl.gearEff[g] ?? v.driveEfficiency);
        if ((!lugging || g === 0) && rp <= v.redlineRpm * 0.95 && need(mass) <= 0.85 * pw) { gear = g; break; }
        if (g === 0) gear = 0;
      }
      ratio = v.gearRatios[gear];
      rpm = Math.max(v.idleRpm, (vel / r) * ratio / RPM2RAD);
    } else if (ev) {
      ratio = v.gearRatios[0];
      rpm = (vel / r) * ratio / RPM2RAD;
    }
    const m = effectiveMass(v, dl, ratio, vel > 0.3 ? 1 : 0.3) + TEST_PAYLOAD_KG;
    const wheelW = (m * acc + resist) * vel;
    const eff = 1 - (1 - (dl.gearEff[gear] ?? v.driveEfficiency));
    if (ev) {
      const e = spec.electric!;
      const aux = 450; // HVAC fan, pumps, 12 V
      const dis = 0.96; // battery discharge and cabling
      if (wheelW >= 0) run.electricJ += wheelW / (eff * e.electricalEfficiency * dis) + aux;
      else {
        const back = Math.min(-wheelW, 0.9 * Math.max(0, spec.peakPower.kw * 1000)) * Math.min(1, e.regen) * (eff * e.electricalEfficiency * dis);
        run.electricJ += aux - back;
      }
      continue;
    }
    const pMax = interp(v.torqueCurve, rpm) * rpm * RPM2RAD;
    const pMaxIce = interp(spec.torqueCurve, rpm) * rpm * RPM2RAD;
    const engineW = vel > 0.3 ? wheelW / eff : 0;
    if (hyb) {
      // engine off at a standstill (start-stop / hybrid), on a long overrun and while the battery drives
      if (vel <= 0.3) continue;
      if (wheelW < 0) {
        const gain = Math.min(-wheelW * eff, motorW * hyb.regen) * MOTOR_EFF * BATTERY_EFF;
        batt = Math.min(hCap, batt + gain);
        continue;
      }
      const floor = mode === 'cd' ? 0 : 0.12 * hCap;
      if (evMaxW > 0 && engineW <= evMaxW && batt > floor + engineW / (MOTOR_EFF * BATTERY_EFF)) {
        batt -= engineW / (MOTOR_EFF * BATTERY_EFF);
        continue;
      }
      let onW = engineW;
      // motor assist where the engine is working hard (above ~half load), limited by the strategy's assist and the pack
      if (assist > 0 && pMaxIce > 0 && onW > 0.5 * pMaxIce && batt > floor) {
        const pm = Math.min(motorW * assist, 0.15 * onW, batt - floor);
        batt -= pm / (MOTOR_EFF * BATTERY_EFF);
        onW -= pm;
      }
      // charge-sustaining controller loads the engine towards a better operating point while the pack has room
      if (strategy === 'charge' && mode === 'cs' && batt < 0.9 * hCap) {
        const chargeW = Math.max(0, Math.min(0.3 * pMaxIce - onW, motorW * 0.5, 12000));
        batt = Math.min(hCap, batt + chargeW * MOTOR_EFF * BATTERY_EFF);
        onW += chargeW;
      }
      run.rpmSum += rpm;
      run.moving += 1;
      run.fuelJ += fuelPowerW(spec, rpm, onW + ACCESSORY_W, pMaxIce, false);
      continue;
    }
    run.rpmSum += vel > 0.3 ? rpm : 0;
    run.moving += vel > 0.3 ? 1 : 0;
    if (wheelW < 0 && vel > 0.3) {
      // overrun: fuel cut above 1100 rpm, otherwise idle fuel
      run.fuelJ += rpm < 1100 ? fuelPowerW(spec, rpm, ACCESSORY_W, pMax, false) : 0;
    } else {
      run.fuelJ += fuelPowerW(spec, rpm, engineW + ACCESSORY_W, pMax, false);
    }
  }
  if (hyb) {
    const swing = hStart - batt; // positive = pack energy spent
    const GEN = GEN_CHAIN_EFF[strategy] ?? GEN_CHAIN_EFF.balanced;
    if (mode === 'cd') run.electricJ = Math.max(0, swing);
    else if (swing > 0) run.fuelJ += swing / GEN; // the engine must put back what the cycle took
    else run.fuelJ = Math.max(0.85 * run.fuelJ, run.fuelJ + swing / GEN); // surplus regen/charge credited, capped
  }
  return run;
}

export function simulateEconomy(v: VehicleInput, spec: EngineSpec, o: EconomyOptions): Economy {
  const ev = !!spec.electric;
  const f = fuelOf(spec.fuel);
  const hyb = spec.hybrid;
  const plugin = hyb?.kind === 'plugin';
  // Plug-in: share of distance driven charge-depleting (SAE-style utility factor from the electric range), blended with charge-sustaining.
  // Charge-sustaining strategy keeps the battery for later: half the distance is driven depleting.
  const uf = plugin ? (1 - Math.exp(-Math.max(0, hyb!.evRangeKm) / UF_SCALE_KM)) * (hyb!.strategy === 'charge' ? 0.5 : 1) : 0;
  const csL: number[] = [];
  const one = (c: Cycle): CycleResult => {
    const r = runCycle(v, spec, c, o);
    const km = r.metres / 1000;
    const fuelFactor = c.coldStart ? COLD_START : 1;
    const lCs = ev ? 0 : (r.fuelJ * fuelFactor) / (f.lhv * 1e6) / f.density / km * 100;
    let l100 = lCs;
    csL.push(lCs);
    let kwh100 = ev ? r.electricJ / 3.6e6 / CHARGE_EFF / km * 100 : 0;
    if (plugin) {
      const d = runCycle(v, spec, c, o, 'cd');
      const lCd = (d.fuelJ * fuelFactor) / (f.lhv * 1e6) / f.density / km * 100;
      l100 = uf * lCd + (1 - uf) * lCs;
      kwh100 = uf * (d.electricJ / 3.6e6 / CHARGE_EFF / km * 100);
    }
    return { id: c.id, label: c.label, distanceKm: km, avgKmh: (km / r.seconds) * 3600, maxKmh: r.maxV * 3.6, l100, kwh100, avgRpm: r.moving ? r.rpmSum / r.moving : 0 };
  };
  const w = one(wltp()), h = one(highway());
  const l100 = (w.l100 + h.l100) / 2;
  const kwh100 = (w.kwh100 + h.kwh100) / 2;
  const co2 = ev ? 0 : l100 * f.co2PerL * 10;
  const usable = ev ? spec.electric!.batteryKWh * 0.95 : 0;
  // A plug-in's range is the charge-sustaining tank range plus its electric range
  const csL100 = csL.reduce((x, y) => x + y, 0) / Math.max(1, csL.length);
  const rangeKm = ev ? (usable / Math.max(0.1, kwh100 * CHARGE_EFF)) * 100 : (o.tankL / Math.max(0.1, plugin ? csL100 : l100)) * 100 + (plugin ? hyb!.evRangeKm : 0);
  return {
    electric: ev, fuel: spec.fuel, wltp: w, highway: h, l100, mpg: l100 > 0 ? 235.215 / l100 : 0, kwh100, co2,
    co2Lifecycle: ev || plugin ? co2 + (kwh100 * GRID_G_PER_KWH) / 100 : co2, rangeKm
  };
}
