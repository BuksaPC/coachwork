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
  /** Multiplier on fuel energy (engine quality), 1 = unchanged. */
  fuelFactor?: number;
  /** Multiplier on driveline efficiency losses (drivetrain quality), 1 = unchanged. */
  lossFactor?: number;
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

function runCycle(v: VehicleInput, spec: EngineSpec, cycle: Cycle, o: EconomyOptions): Run {
  const dl = v.driveline!;
  const ev = !!spec.electric;
  const r = v.drive === 'FWD' ? v.front.tyreRadius : v.rear.tyreRadius;
  const mass = v.massKg + TEST_PAYLOAD_KG;
  const loss = o.lossFactor ?? 1;
  const nGear = v.gearRatios.length;
  const span = Math.max(1, v.redlineRpm - v.idleRpm);
  const nUp = v.idleRpm + 0.2 * span;
  const run: Run = { fuelJ: 0, electricJ: 0, metres: 0, seconds: 0, rpmSum: 0, moving: 0, maxV: 0 };
  const hyb = spec.hybrid;
  let recovered = 0;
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
    const eff = 1 - (1 - (dl.gearEff[gear] ?? v.driveEfficiency)) * loss;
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
    run.rpmSum += vel > 0.3 ? rpm : 0;
    run.moving += vel > 0.3 ? 1 : 0;
    const pMax = interp(v.torqueCurve, rpm) * rpm * RPM2RAD;
    const engineW = vel > 0.3 ? wheelW / eff : 0;
    if (wheelW < 0 && vel > 0.3) {
      // overrun: fuel cut above 1100 rpm, regen in a hybrid, otherwise brakes
      if (hyb) recovered += -wheelW * eff * hyb.regen * 0.7;
      run.fuelJ += rpm < 1100 ? fuelPowerW(spec, rpm, ACCESSORY_W, pMax, false) : 0;
    } else {
      run.fuelJ += fuelPowerW(spec, rpm, engineW + ACCESSORY_W, pMax, false);
    }
  }
  if (recovered > 0) run.fuelJ = Math.max(0.5 * run.fuelJ, run.fuelJ - recovered / 0.33);
  if (hyb && hyb.kind !== 'mild') run.fuelJ *= 1; // engine stop-start and load shifting are not modelled beyond regen
  return run;
}

export function simulateEconomy(v: VehicleInput, spec: EngineSpec, o: EconomyOptions): Economy {
  const ev = !!spec.electric;
  const f = fuelOf(spec.fuel);
  const one = (c: Cycle): CycleResult => {
    const r = runCycle(v, spec, c, o);
    const km = r.metres / 1000;
    const fuelFactor = (o.fuelFactor ?? 1) * (c.coldStart ? COLD_START : 1);
    const l100 = ev ? 0 : (r.fuelJ * fuelFactor) / (f.lhv * 1e6) / f.density / km * 100;
    const kwh100 = ev ? (r.electricJ * (o.fuelFactor ?? 1)) / 3.6e6 / CHARGE_EFF / km * 100 : 0;
    return { id: c.id, label: c.label, distanceKm: km, avgKmh: (km / r.seconds) * 3600, maxKmh: r.maxV * 3.6, l100, kwh100, avgRpm: r.moving ? r.rpmSum / r.moving : 0 };
  };
  const w = one(wltp()), h = one(highway());
  const l100 = (w.l100 + h.l100) / 2;
  const kwh100 = (w.kwh100 + h.kwh100) / 2;
  const co2 = ev ? 0 : l100 * f.co2PerL * 10;
  const usable = ev ? spec.electric!.batteryKWh * 0.95 : 0;
  const rangeKm = ev ? (usable / Math.max(0.1, kwh100 * CHARGE_EFF)) * 100 : (o.tankL / Math.max(0.1, l100)) * 100;
  return {
    electric: ev, fuel: spec.fuel, wltp: w, highway: h, l100, mpg: l100 > 0 ? 235.215 / l100 : 0, kwh100, co2,
    co2Lifecycle: ev ? (kwh100 * GRID_G_PER_KWH) / 100 : co2, rangeKm
  };
}
