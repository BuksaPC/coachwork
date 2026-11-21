/** Body-relative fixture transforms, shared by the builder and viewport. Angles use local XYZ Euler order. */
import type { FixtureInstance } from '../core/design';
import type { Vec3 } from '../core/mesh';
import { add, dot, mApply, mBasis, mmul, mRotX, mRotY, mRotZ, mul, RAD, sub, type Mat } from './geom';

export interface FixtureFrame { origin: Vec3; x: Vec3; y: Vec3; z: Vec3 }
export const fixtureRotation = (f: FixtureInstance): Vec3 => f.rotation3 ?? [0, 0, f.rotation];

/** Local offset does not rotate with the part: it stays in the body's tangent frame as sliders change. */
export function fixturePose(base: FixtureFrame, f: FixtureInstance): FixtureFrame {
  const o = f.localOffset ?? [0, 0, 0];
  const origin = add(base.origin, add(mul(base.x, o[0]), add(mul(base.y, o[1]), mul(base.z, o[2] + f.offset))));
  const r = fixtureRotation(f);
  const m = mmul(mBasis(base.x, base.y, base.z), mmul(mRotX(r[0] * RAD), mmul(mRotY(r[1] * RAD), mRotZ(r[2] * RAD))));
  return { origin, x: mApply(m, [1, 0, 0]), y: mApply(m, [0, 1, 0]), z: mApply(m, [0, 0, 1]) };
}

export const frameMatrix = (f: FixtureFrame): Mat => mBasis(f.x, f.y, f.z, f.origin);
export function fixtureLocalOffset(base: FixtureFrame, point: Vec3, normalOffset = 0): Vec3 {
  const d = sub(point, base.origin);
  return [dot(d, base.x), dot(d, base.y), dot(d, base.z) - normalOffset];
}
