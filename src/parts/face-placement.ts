/** Human-scale placement coordinates. Only u/v anchors are persisted. */
import type { BodySurface, CarLayout } from '../core/contracts';
import type { Vec3 } from '../core/mesh';
import { refineUV } from './fixtures';

export type FixtureFace = 'front' | 'rear' | 'left' | 'right';
export interface FacePlacement { face: FixtureFace; horizontal: number; height: number }

/** Across is signed vehicle X (positive left); along is rearward from the front axle. */
export function facePlacement(position: Vec3, normal: Vec3, layout: CarLayout): FacePlacement {
  const face: FixtureFace = Math.abs(normal[1]) > 0.5 ? normal[1] < 0 ? 'front' : 'rear' : position[0] >= 0 ? 'left' : 'right';
  return { face, horizontal: face === 'front' || face === 'rear' ? position[0] : position[1] - layout.frontAxleY, height: position[2] };
}

/** A face ray, not a closest-point projection: misses never silently jump onto a hood or roof. */
export function facePlacementAnchor(surface: BodySurface, c: FacePlacement): { u: number; v: number } | null {
  if (![c.horizontal, c.height].every(Number.isFinite)) return null;
  const { min, max } = surface.bounds;
  const front = c.face === 'front', rear = c.face === 'rear', end = front || rear;
  const origin: Vec3 = end ? [c.horizontal, front ? min[1] - 1 : max[1] + 1, c.height]
    : [c.face === 'left' ? max[0] + 1 : min[0] - 1, surface.layout.frontAxleY + c.horizontal, c.height];
  const direction: Vec3 = end ? [0, front ? 1 : -1, 0] : [c.face === 'left' ? -1 : 1, 0, 0];
  const hit = surface.raycast(origin, direction);
  if (!hit || (end ? Math.abs(hit.normal[1]) < 0.35 : Math.abs(hit.normal[0]) < 0.35)) return null;
  return refineUV(surface, hit);
}
