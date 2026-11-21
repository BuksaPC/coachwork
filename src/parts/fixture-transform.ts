import type { BodySurface } from '../core/contracts';
/** Body-relative fixture transforms, shared by the builder and viewport. Angles use local XYZ Euler order. */
import type { FixtureInstance } from '../core/design';
import type { Vec3 } from '../core/mesh';
import { add, clamp, cross, len, norm, dot, mApply, mBasis, mmul, mRotX, mRotY, mRotZ, mul, RAD, sub, type Mat } from './geom';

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

export function fixtureFrame(surface: BodySurface, u: number, v: number, rotationDeg = 0, offset = 0): FixtureFrame {
  const p = surface.pointAt(u, v);
  const N = norm(p.normal);
  const e = 0.004;
  const a = surface.pointAt(clamp(u - e, 0, 1), v).position;
  const b = surface.pointAt(clamp(u + e, 0, 1), v).position;
  let Y = sub(b, a);
  Y = sub(Y, mul(N, dot(Y, N)));
  if (Math.abs(N[1]) > 0.4 || len(Y) < 1e-6) {
    Y = sub([0, 0, 1], mul(N, N[2]));
    if (len(Y) < 1e-3) Y = sub([0, 1, 0], mul(N, N[1]));
  }
  Y = norm(Y);
  let X = cross(Y, N);
  if (rotationDeg) {
    const c = Math.cos(rotationDeg * RAD),
      s = Math.sin(rotationDeg * RAD);
    const X2 = add(mul(X, c), mul(Y, s));
    const Y2 = add(mul(Y, c), mul(X, -s));
    X = X2;
    Y = Y2;
  }
  return { origin: add(p.position, mul(N, offset)), x: X, y: Y, z: N };
}
