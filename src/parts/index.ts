/**
 * STUB — replaced by the parts module. Public API (keep these names and signatures):
 *   wheelParamDefs, interiorParamDefs, paintParamDefs, FIXTURE_TYPES,
 *   buildWheels(design, layout), buildFixtures(design, surface), buildInterior(design, layout), materialLook(id, paint)
 */
import type { BodySurface, CarLayout, MaterialLook, WheelBuild } from '../core/contracts';
import type { CarDesign, Values } from '../core/design';
import type { MaterialId, MeshData } from '../core/mesh';
import type { ParamDef } from '../core/params';
import { cylinder } from '../core/shapes';

export const wheelParamDefs: ParamDef[] = [];
export const interiorParamDefs: ParamDef[] = [];
export const paintParamDefs: ParamDef[] = [];

export interface FixtureType {
  id: string;
  label: string;
  category: string; // 'Lights', 'Aero', 'Intakes', 'Details', ...
  paramDefs: ParamDef[];
  defaultAnchor: { u: number; v: number };
  /** Usually placed in mirrored pairs. */
  mirrorable: boolean;
  /**
   * Builds the fixture in a local frame: origin at the anchor point, +Z along the surface normal (out of the body),
   * +Y along the surface u direction (toward the rear), +X = Y × Z. The pipeline places it on the body.
   */
  build(values: Values, scale: [number, number, number]): MeshData[];
}

export const FIXTURE_TYPES: FixtureType[] = [];

export function buildWheels(_design: CarDesign, layout: CarLayout): WheelBuild {
  const meshes: MeshData[] = [];
  for (const [corner, x, y, r] of [
    ['FL', layout.trackFront / 2, layout.frontAxleY, layout.wheelRadiusFront],
    ['FR', -layout.trackFront / 2, layout.frontAxleY, layout.wheelRadiusFront],
    ['RL', layout.trackRear / 2, layout.rearAxleY, layout.wheelRadiusRear],
    ['RR', -layout.trackRear / 2, layout.rearAxleY, layout.wheelRadiusRear]
  ] as const)
    meshes.push(cylinder(`tire_${corner}`, `wheel_${corner}`, 'rubber', [x, y, r], r, 0.22, 'x'));
  const spec = { radius: layout.wheelRadiusFront, rimRadius: 0.2, width: 0.225, grip: 1, pressurePsi: 30, brakeDiscRadius: 0.15 };
  return { meshes, front: spec, rear: { ...spec, radius: layout.wheelRadiusRear } };
}

export function buildFixtures(_design: CarDesign, _surface: BodySurface): MeshData[] {
  return [];
}

export function buildInterior(_design: CarDesign, _layout: CarLayout): MeshData[] {
  return [];
}

export function materialLook(id: MaterialId, _paint: Values): MaterialLook {
  if (id === 'paint') return { color: [0.6, 0.05, 0.05], metalness: 0.4, roughness: 0.35, opacity: 1, clearcoat: 1 };
  if (id === 'glass') return { color: [0.1, 0.12, 0.14], metalness: 0, roughness: 0.05, opacity: 0.35 };
  if (id === 'rubber') return { color: [0.03, 0.03, 0.03], metalness: 0, roughness: 0.9, opacity: 1 };
  return { color: [0.5, 0.5, 0.5], metalness: 0.5, roughness: 0.5, opacity: 1 };
}
