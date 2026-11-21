/**
 * BeamNG module: generates the .jbeam physics structure, .pc configs and info files for a design, lints them and
 * runs a small 2000 Hz soft-body simulation of the result. See docs/beamng.md and docs/beamng-format.md.
 *
 * Public API: chassisParamDefs, drivetrainParamDefs, VehicleBuildInput, buildVehicle(input), lintVehicle(vehicle),
 * settleTest(vehicle, seconds), SettleResult (+ driveTest, dropTest, simulate, loadVehicle).
 */
import type { BeamNGVehicle, BodyResult, EngineSpec, WheelBuild } from '../core/contracts';
import type { CarDesign } from '../core/design';
import type { MeshData } from '../core/mesh';
import { buildVehicleImpl } from './build';
import { simulate, type SimResult } from './sim';

export { chassisParamDefs, drivetrainParamDefs, SUSPENSION_TYPES, DRIVE_TYPES, GEARBOX_TYPES, DIFF_TYPES } from './params';
export { lintVehicle, vehicleMass } from './lint';
export { loadVehicle } from './jbeam';
export { simulate } from './sim';
export type { SimResult } from './sim';

export interface VehicleBuildInput {
  design: CarDesign;
  body: BodyResult;
  /** One spec per design.engines entry, same order. */
  engines: EngineSpec[];
  wheels: WheelBuild;
  /** Every visible mesh (body coords), with .part set. Includes the active engine's meshes. */
  meshes: MeshData[];
  /** Placed meshes of every engine variant (design.engines order); each variant becomes its own engine part. */
  engineMeshes: MeshData[][];
  /** ICE-only accessory visuals, including for inactive ICE variants. */
  accessoryMeshes?: MeshData[];
  /** Settle the car once in the built-in simulator and add the missing spring preload (default true). */
  trimRideHeight?: boolean;
}

export function buildVehicle(input: VehicleBuildInput): BeamNGVehicle {
  try {
    return buildVehicleImpl(input);
  } catch (e) {
    return { files: {}, flexbodies: {}, massKg: 0, issues: [{ level: 'error', where: 'beamng', message: `generator failed: ${(e as Error).message}` }] };
  }
}

export interface SettleResult {
  stable: boolean;
  /** Final ride height drop vs design (m), max node speed at the end (m/s), any beams broken. */
  sag: number;
  maxSpeed: number;
  brokenBeams: number;
  notes: string[];
}

/** Holds the brakes and lets the car settle for `seconds`; reports sag vs the design ride height. */
export function settleTest(vehicle: BeamNGVehicle, seconds = 2): SettleResult {
  if (!Object.keys(vehicle.files).length) return { stable: false, sag: 0, maxSpeed: 0, brokenBeams: 0, notes: ['no files'] };
  const r = simulate(vehicle, { seconds, brakes: true });
  const stable = r.ok && r.maxSpeed < 0.6 && r.brokenBeams === 0 && Math.abs(r.sag) < 0.08 && r.upright > 0.97 && r.lowestBodyZ > 0.02;
  return {
    stable,
    sag: r.sag,
    maxSpeed: r.maxSpeed,
    brokenBeams: r.brokenBeams,
    notes: [
      `front sag ${(r.axleSag.front * 1000).toFixed(1)} mm, rear sag ${(r.axleSag.rear * 1000).toFixed(1)} mm`,
      `lowest body node ${(r.lowestBodyZ * 1000).toFixed(0)} mm above ground`,
      ...r.notes
    ]
  };
}

/** Settles for 1 s, then applies `torque` Nm to every driven wheel for `seconds`. Moving forward means −Y. */
export function driveTest(vehicle: BeamNGVehicle, seconds = 3, torque = 450): SimResult {
  return simulate(vehicle, { seconds: seconds + 1, driveTorque: torque, driveDelay: 1 });
}

/** Lifts the car by `height` and drops it; reports broken/deformed beams and how it lands. */
export function dropTest(vehicle: BeamNGVehicle, height = 0.5, seconds = 2.5): SimResult {
  return simulate(vehicle, { seconds, drop: height, brakes: true });
}
