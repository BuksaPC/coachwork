/** Builds the analysis input from a built car (design values + generated mass properties). */
import { resolveParams } from '../core/params';
import type { BeamNGVehicle, CarDesign, CarLayout, EngineSpec, TireSpec } from '../core/contracts';
import { chassisParamDefs, drivetrainParamDefs } from '../beamng';
import { axleValues } from '../beamng/params';
import { analyseAxleSuspension } from '../suspension/model';
import type { DriveType } from '../beamng/params';
import { electricDrive, separateAxleMotor } from '../beamng/electric';
import { motorTorqueAt } from '../engine/hybrid';
import { AIR_DENSITY, aeroOfFixtures, bodyCdA, type AeroFixture } from './aero';
import { fixtureOfMesh, fixtureRearShare } from '../beamng/fixtures';
import type { MeshData } from '../core/mesh';
import { drivelineFromValues } from './drivetrain';
import { brakeSpecOf, effectiveBrakes } from './brakes';
import { compoundOf } from '../core/tyre-compounds';
import type { AxleInput, VehicleInput } from './types';

/** Static roll-centre height (m) typical of each suspension type at design ride height. An estimate, not read from geometry. */
export const ROLL_CENTRE: Record<string, number> = { macpherson: 0.09, double_wishbone: 0.06, multilink: 0.1, torsion_beam: 0.25, solid_axle_coil: 0.35, solid_axle_leaf: 0.4, pushrod: 0.04 };

/** The parts of a BuiltCar (or the UI's BuiltLite) the analysis reads. */
export interface CarLike {
  design: CarDesign;
  body: { layout?: CarLayout; surface?: { layout: CarLayout } };
  engine: EngineSpec;
  wheels: { front: TireSpec; rear: TireSpec };
  vehicle: BeamNGVehicle;
  /** Built meshes; when present fixture downforce is split by where the fixture sits. */
  meshes?: MeshData[];
}

const layoutOf = (car: CarLike): CarLayout => (car.body.layout ?? car.body.surface!.layout);

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** Drag and lift areas from the installed spoilers, splitters, diffusers and canards (estimates, docs/handling.md). */
export function aeroFromFixtures(car: CarLike): { dCdA: number; clAFront: number; clARear: number } {
  const L = layoutOf(car);
  const meshes = car.meshes;
  // where each fixture really sits (its built meshes) decides front/rear downforce, as in the BeamNG export
  const shareOf = meshes && L.rearAxleY !== undefined
    ? (f: AeroFixture) => fixtureRearShare(meshes.filter((m) => fixtureOfMesh(car.design.fixtures, m.name) === f), L)
    : undefined;
  return aeroOfFixtures(car.design.fixtures, L.width, shareOf);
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

  const compoundId = String(d.wheels['tire.compound'] ?? 'standard');
  const sensitivity = num(ch['tires.loadSensitivity'], 1) * compoundOf(compoundId).loadSens;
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
  const primaryDrive = electricDrive(spec, driveCfg);
  let drive = primaryDrive;
  const hyb = spec.hybrid;
  // a motor on the axle the combustion drive does NOT power is a separate branch and makes the car all-wheel drive;
  // on a combustion-driven axle it is folded into the crank torque (same rule as the BeamNG export)
  const axleHybrid = hyb && hyb.motorTorqueCurve?.length && !spec.electric && separateAxleMotor(hyb, drive) ? hyb : undefined;
  if (axleHybrid) drive = 'AWD';
  const gbType = String(dt['gearbox.type']);
  const fd = num(dt['gearbox.finalDrive'], 3.7);
  let boxRatios: number[];
  if (spec.electric) boxRatios = [spec.electric.reductionRatio];
  else if (gbType === 'cvt') {
    const a = num(dt['gearbox.cvtLow'], 2.6),
      b = num(dt['gearbox.cvtHigh'], 0.5);
    const lo = Math.max(a, b),
      hi = Math.min(a, b);
    boxRatios = Array.from({ length: 8 }, (_, i) => lo * Math.pow(hi / lo, i / 7));
  } else {
    const n = Math.round(num(dt['gearbox.gears'], 6));
    boxRatios = Array.from({ length: n }, (_, i) => num(dt[`gearbox.gear${i + 1}`], 1));
  }
  const ratios = boxRatios.map((r) => r * (spec.electric ? 1 : fd));
  // hybrid motor on the crank adds to the torque curve
  let torque = spec.torqueCurve;
  const h = spec.hybrid;
  if (h && !axleHybrid && h.motorTorqueCurve?.length) torque = torque.map(([r, t]) => [r, t + motorTorqueAt(h, r)] as [number, number]);
  const peakInputTorque = Math.max(...torque.map(([, t]) => t));
  const tyreRadius = primaryDrive === 'FWD' ? car.wheels.front.radius : car.wheels.rear.radius;
  // Auto-sized clutches see crank-mounted hybrid assist too. A separate e-axle never passes through this gearbox.
  const driveline = drivelineFromValues(dt, {
    boxRatios,
    engineInertia: spec.inertia,
    peakTorque: peakInputTorque,
    tyreRadius,
    electric: !!spec.electric,
    electricRearShare: spec.electric?.placement === 'both' ? 0.5 : undefined
  });
  const peakRpm = spec.peakTorque.rpm;
  const aero = aeroFromFixtures(car);
  const compound = compoundOf(String(d.wheels['tire.compound'] ?? 'standard'));
  const brakes = brakeSpecOf(ch, car.wheels);
  const eb = effectiveBrakes(num(ch['brakes.torque'], 5200), num(ch['brakes.bias'], 0.66), brakes);

  return {
    massKg: veh.massKg,
    frontFrac,
    cogHeight: cogZ,
    wheelbase: L.wheelbase,
    front: axle('front'),
    rear: axle('rear'),
    steeringRatio: num(ch['steering.ratio'], 14.5),
    cdA: bodyCdA(d.body.template, L.width, L.height) + aero.dCdA,
    clAFront: aero.clAFront,
    clARear: aero.clARear,
    airDensity: AIR_DENSITY,
    rollingResistance: compound.crr,
    drive,
    ...(!spec.electric && axleHybrid ? { primaryDrive: primaryDrive as 'FWD' | 'RWD' } : {}),
    torqueCurve: torque,
    idleRpm: spec.idleRPM,
    redlineRpm: spec.redlineRPM,
    maxRpm: spec.maxRPM,
    gearRatios: ratios,
    driveEfficiency: driveline.gearEff.reduce((a, b) => a + b, 0) / Math.max(1, driveline.gearEff.length),
    shiftTime: driveline.shiftTime,
    driveline,
    ...(axleHybrid ? { axleMotor: {
      curve: axleHybrid.assistTorqueCurve ?? axleHybrid.motorTorqueCurve,
      maxRpm: axleHybrid.motorMaxRpm,
      ratio: fd,
      efficiency: 0.92,
      axle: axleHybrid.placement === 'front_axle' ? 'front' as const : 'rear' as const,
      tyreRadius: axleHybrid.placement === 'front_axle' ? car.wheels.front.radius : car.wheels.rear.radius
    } } : {}),
    electric: !!spec.electric,
    launchRpm: Math.min(spec.redlineRPM * 0.8, Math.max(spec.idleRPM * 1.5, peakRpm * 1.05)),
    brakeBias: eb.bias,
    brakeTorqueTotal: eb.total,
    brakes,
    abs: ch['brakes.abs'] !== false
  };
}
