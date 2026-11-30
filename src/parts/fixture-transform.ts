import type { BodySurface, SurfacePoint } from '../core/contracts';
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

/**
 * The (u, v) a raycast reports can be a few cm off the actual hit position near the nose and tail, where the
 * parameterisation is degenerate. Refines it so pointAt(u, v) lands on the hit point.
 */
export function refineUV(s: BodySurface, h: SurfacePoint): { u: number; v: number } {
  let u = h.u,
    v = h.v;
  const P = h.position;
  const err = (uu: number, vv: number) => {
    const q = s.pointAt(clamp(uu, 0, 1), ((vv % 1) + 1) % 1).position;
    return Math.hypot(q[0] - P[0], q[1] - P[1], q[2] - P[2]);
  };
  let e = err(u, v);
  if (e < 0.004) return { u, v };
  for (let step = 0.03; step > 1e-4 && e > 0.002; step *= 0.6)
    for (let iter = 0, improved = true; improved && iter < 8; iter++) {
      improved = false;
      for (const [du, dv] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
        const e2 = err(u + du, v + dv);
        if (e2 < e) {
          e = e2;
          u = clamp(u + du, 0, 1);
          v = (((v + dv) % 1) + 1) % 1;
          improved = true;
        }
      }
    }
  return { u, v };
}


/** The normal lift a fixture may carry (the "offset from surface" slider): a part is never left far off the panel. */
export const MAX_LIFT = 0.08;
export const MIN_LIFT = -0.1;

/**
 * The frame a fixture is built in, always seated on the body. A tangent `localOffset` slides the part over the panel
 * by re-anchoring at the nearest surface point to the slid position (it follows curvature and crease changes, and
 * never leaves the part floating in mid-air); its normal component is ignored and the `offset` lift is clamped.
 */
export function seatedPose(surface: BodySurface, u: number, v: number, inst: FixtureInstance): { base: FixtureFrame; pose: FixtureFrame } {
  const lift = clamp(Number.isFinite(inst.offset) ? inst.offset : 0, MIN_LIFT, MAX_LIFT);
  const o = inst.localOffset;
  const seated = { ...inst, offset: lift, localOffset: undefined as FixtureInstance['localOffset'] };
  let base = fixtureFrame(surface, u, v);
  if (o && (Math.abs(o[0]) > 1e-6 || Math.abs(o[1]) > 1e-6)) {
    const target = add(base.origin, add(mul(base.x, o[0]), mul(base.y, o[1])));
    const sp = surface.project(target);
    const uv = refineUV(surface, sp);
    base = fixtureFrame(surface, uv.u, uv.v);
  }
  return { base, pose: fixturePose(base, seated) };
}

