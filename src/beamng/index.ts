/**
 * STUB — replaced by the beamng module. Public API (keep these names and signatures):
 *   chassisParamDefs, drivetrainParamDefs, buildVehicle(input), lintVehicle(vehicle), settleTest(vehicle)
 */
import type { BeamNGVehicle, BodyResult, EngineSpec, Issue, WheelBuild } from '../core/contracts';
import type { CarDesign } from '../core/design';
import type { MeshData } from '../core/mesh';
import type { ParamDef } from '../core/params';

export const chassisParamDefs: ParamDef[] = [];
export const drivetrainParamDefs: ParamDef[] = [];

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
}

export function buildVehicle(input: VehicleBuildInput): BeamNGVehicle {
  return { files: {}, flexbodies: {}, massKg: 1300, issues: [{ level: 'warning', where: 'beamng', message: 'BeamNG module not built yet (stub)' }] };
}

export function lintVehicle(_vehicle: BeamNGVehicle): Issue[] {
  return [];
}

export interface SettleResult {
  stable: boolean;
  /** Final ride height drop vs design (m), max node speed at the end (m/s), any beams broken. */
  sag: number;
  maxSpeed: number;
  brokenBeams: number;
  notes: string[];
}

export function settleTest(_vehicle: BeamNGVehicle, _seconds = 2): SettleResult {
  return { stable: true, sag: 0, maxSpeed: 0, brokenBeams: 0, notes: ['stub'] };
}
