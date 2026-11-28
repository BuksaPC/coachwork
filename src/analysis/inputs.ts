/** Builds the analysis input from a built car (design values + generated mass properties). */
import { resolveParams } from '../core/params';
import type { BeamNGVehicle, CarDesign, CarLayout, EngineSpec, TireSpec } from '../core/contracts';
import { chassisParamDefs, drivetrainParamDefs } from '../beamng';
import { axleValues } from '../beamng/params';
import { analyseAxleSuspension } from '../suspension/model';
import type { DriveType } from '../beamng/params';
import { electricDrive } from '../beamng/electric';
import { interp } from './model';
import { drivelineFromValues } from './drivetrain';
import type { AxleInput, VehicleInput } from './types';

const CD_BY_BODY: Record<string, number> = {
  sedan: 0.29, coupe: 0.30, hatchback: 0.32, hot_hatch: 0.33, wagon: 0.31, convertible: 0.33, roadster: 0.35, supercar: 0.34, prototype: 0.40,
  pickup: 0.42, van: 0.37, suv: 0.36, offroader: 0.45, minibus: 0.38, cabover_truck: 0.55, kei: 0.35, microcar: 0.36, muscle: 0.36,
  shooting_brake: 0.31, limousine: 0.31, coupe_utility: 0.40, formula: 0.9, buggy: 0.6, hotrod: 0.6, roadster_cycle: 0.5
};
/** Static roll-centre height (m) typical of each suspension type at design ride height. An estimate, not read from geometry. */
export const ROLL_CENTRE: Record<string, number> = { macpherson: 0.09, double_wishbone: 0.06, multilink: 0.1, torsion_beam: 0.25, solid_axle_coil: 0.35, solid_axle_leaf: 0.4, pushrod: 0.04 };
const CRR: Record<string, number> = { eco: 0.009, standard: 0.012, sport: 0.013, semislick: 0.015, slick: 0.017 };

/** The parts of a BuiltCar (or the UI's BuiltLite) the analysis reads. */
export interface CarLike {
  design: CarDesign;
  body: { layout?: CarLayout; surface?: { layout: CarLayout } };
  engine: EngineSpec;
  wheels: { front: TireSpec; rear: TireSpec };
  vehicle: BeamNGVehicle;
}

const layoutOf = (car: CarLike): CarLayout => (car.body.layout ?? car.body.surface!.layout);

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** Drag and lift areas from the installed spoilers, splitters and diffusers (estimates, documented in docs/handling.md). */
export function aeroFromFixtures(car: CarLike): { dCdA: number; clAFront: number; clARear: number } {
  const w = layoutOf(car).width;
  let dCdA = 0,
    clF = 0,
    clR = 0;
  for (const f of car.design.fixtures) {
    const v = f.values;
    if (f.type === 'spoiler') {
      const style = String(v.style ?? 'pedestal');
      const span = num(v.span, w * 0.75),
        chord = num(v.chord, 0.24),
        ang = num(v.angle, 8);
      const area = span * chord;
      if (style === 'lip' || style === 'ducktail') {
        const cl = 0.25 + 0.03 * Math.max(0, ang);
        clR += cl * area * 0.6;
        dCdA += 0.02 * area;
      } else {
        // finite wing: CL = 2π (α+2°) AR/(AR+2), capped at stall; biplane ~1.7x
        const ar = (span * span) / Math.max(0.01, area);
        const cl = Math.min(1.6, ((2 * Math.PI * ((ang + 2) * Math.PI)) / 180) * (ar / (ar + 2)));
        const k = style === 'biplane' ? 1.7 : 1;
        const clA = Math.max(0, cl) * area * k * 0.8; // 0.8: wake of the car
        clR += clA;
        dCdA += (0.02 * area + (clA * clA) / (Math.PI * ar * 0.8 * Math.max(area, 0.01))) * k;
      }
    } else if (f.type === 'splitter') {
      const depth = num(v.depth, 0.1);
      clF += 1.0 * depth * w * 0.8 * (v.upturn ? 1.2 : 1);
      dCdA += 0.05 * depth;
    } else if (f.type === 'diffuser') {
      const len = num(v.length, 0.3),
        ang = num(v.angle, 10);
      clR += 0.9 * len * w * 0.6 * Math.min(1.5, ang / 12);
      dCdA += 0.02 * len;
    }
  }
  return { dCdA, clAFront: clF, clARear: clR };
}

export function inputFromCar(car: CarLike): VehicleInput {
  const d = car.design;
  const ch = resolveParams(chassisParamDefs, d.chassis);
  const dt = resolveParams(drivetrainParamDefs, d.drivetrain);
  const L = layoutOf(car);
  const veh = car.vehicle;
  const spec: EngineSpec = car.engine;
  const frontFrac = veh.frontWeightFraction ?? 0.5;
  const cogZ = veh.centerOfGravity?.[2] ?? L.height * 0.33;

  const sensitivity = num(ch['tires.loadSensitivity'], 1);
  const soft = num(ch['tires.softness'], 0.6);
  const side = num(ch['tires.sidewall'], 1);
  const axle = (a: 'front' | 'rear'): AxleInput => {
    const av = axleValues(ch, a);
    const tire = car.wheels[a];
    const track = a === 'front' ? L.trackFront : L.trackRear;
    const solid = av.type === 'solid_axle_coil' || av.type === 'solid_axle_leaf';
    const susp = analyseAxleSuspension({
      av,
      axle: a,
      track,
      hubZ: a === 'front' ? L.hubZFront : L.hubZRear,
      tire,
      cogHeight: cogZ,
      wheelbase: L.wheelbase,
      splitSpeed: num(ch['dampers.splitSpeed'], 0.1),
      adaptive: ch['dampers.adaptive'] === true,
      sportScale: num(ch['dampers.sportScale'], 1.6)
    });
    const psi = Math.max(5, tire.pressurePsi + av.pressureDelta);
    return {
      springNm: av.springNmm * 1000,
      arbNm: av.arbOn ? av.arbNmm * 1000 : 0,
      track,
      bumpDamp: av.bump,
      reboundDamp: av.rebound,
      tyreRadius: tire.radius,
      tyreWidth: tire.width,
      grip: tire.grip * (1 + 0.25 * (soft - 0.6)),
      loadSens: Math.min(0.5, 0.15 * sensitivity),
      unsprungKg: 12 + 38 * tire.radius + (solid ? 25 : 0),
      rollCentre: susp.rollCentre,
      rollExtra: susp.rollExtra,
      camberStatic: av.camber,
      camberRollRate: susp.camberRollRate,
      antiDive: av.antiDive,
      antiSquat: av.antiSquat,
      susp,
      tyreVertical: 200000 * Math.sqrt(psi / 32) * Math.sqrt(tire.width / 0.205) * side
    };
  };

  const driveCfg = dt.drive as DriveType;
  const drive = electricDrive(spec, driveCfg);
  const gbType = String(dt['gearbox.type']);
  const fd = num(dt['gearbox.finalDrive'], 3.7);
  let boxRatios: number[];
  if (spec.electric) boxRatios = [spec.electric.reductionRatio];
  else if (gbType === 'cvt') {
    const lo = num(dt['gearbox.cvtLow'], 2.6),
      hi = num(dt['gearbox.cvtHigh'], 0.5);
    boxRatios = Array.from({ length: 8 }, (_, i) => lo * Math.pow(hi / lo, i / 7));
  } else {
    const n = Math.round(num(dt['gearbox.gears'], 6));
    boxRatios = Array.from({ length: n }, (_, i) => num(dt[`gearbox.gear${i + 1}`], 1));
    boxRatios.sort((a, b) => b - a);
  }
  const ratios = boxRatios.map((r) => r * (spec.electric ? 1 : fd));
  const tyreRadius = drive === 'FWD' ? car.wheels.front.radius : car.wheels.rear.radius;
  const driveline = drivelineFromValues(dt, { boxRatios, engineInertia: spec.inertia, peakTorque: spec.peakTorque.nm, tyreRadius, electric: !!spec.electric });
  // hybrid motor on the crank adds to the torque curve
  let torque = spec.torqueCurve;
  const h = spec.hybrid;
  if (h && h.placement === 'crank' && h.motorTorqueCurve?.length) torque = torque.map(([r, t]) => [r, t + interp(h.motorTorqueCurve, r)] as [number, number]);
  const peakRpm = spec.peakTorque.rpm;
  const aero = aeroFromFixtures(car);
  const cd = CD_BY_BODY[d.body.template] ?? 0.33;
  const frontal = 0.8 * L.width * L.height;
  const compound = String(d.wheels['tire.compound'] ?? 'standard');

  return {
    massKg: veh.massKg,
    frontFrac,
    cogHeight: cogZ,
    wheelbase: L.wheelbase,
    front: axle('front'),
    rear: axle('rear'),
    steeringRatio: num(ch['steering.ratio'], 14.5),
    cdA: cd * frontal + aero.dCdA,
    clAFront: aero.clAFront,
    clARear: aero.clARear,
    airDensity: 1.2,
    rollingResistance: CRR[compound] ?? 0.012,
    drive,
    torqueCurve: torque,
    idleRpm: spec.idleRPM,
    redlineRpm: spec.redlineRPM,
    maxRpm: spec.maxRPM,
    gearRatios: ratios,
    driveEfficiency: driveline.gearEff.reduce((a, b) => a + b, 0) / Math.max(1, driveline.gearEff.length),
    shiftTime: driveline.shiftTime,
    driveline,
    electric: !!spec.electric,
    launchRpm: Math.min(spec.redlineRPM * 0.8, Math.max(spec.idleRPM * 1.5, peakRpm * 1.05)),
    brakeBias: num(ch['brakes.bias'], 0.66),
    brakeTorqueTotal: num(ch['brakes.torque'], 5200),
    abs: ch['brakes.abs'] !== false
  };
}
