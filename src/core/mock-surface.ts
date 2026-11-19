/**
 * A simple analytic car-shaped surface (superellipse sections with a cabin bump) implementing BodySurface.
 * For tests and for modules that need a body before src/body is wired in. Not used by the real pipeline.
 */
import type { BodySurface, CarLayout, SurfacePoint } from './contracts';
import type { Vec3 } from './mesh';

export function mockLayout(): CarLayout {
  const length = 4.4,
    width = 1.82,
    height = 1.38,
    wheelbase = 2.65;
  return {
    length,
    width,
    height,
    wheelbase,
    frontAxleY: -wheelbase / 2,
    rearAxleY: wheelbase / 2,
    trackFront: 1.56,
    trackRear: 1.56,
    wheelRadiusFront: 0.32,
    wheelRadiusRear: 0.32,
    wheelWidthFront: 0.225,
    wheelWidthRear: 0.225,
    hubZFront: 0.32,
    hubZRear: 0.32,
    floorZ: 0.14,
    engineBay: { min: [-0.6, -2.1, 0.25], max: [0.6, -0.9, 0.85] },
    cabin: { min: [-0.75, -0.8, 0.3], max: [0.75, 1.2, 1.3] },
    trunk: { min: [-0.6, 1.25, 0.4], max: [0.6, 2.1, 0.9] },
    seats: [
      [0.37, 0.05, 0.42],
      [-0.37, 0.05, 0.42]
    ],
    driverEye: [0.37, 0.15, 1.12],
    steeringWheel: [0.37, -0.35, 0.85],
    enginePlacement: 'front'
  };
}

export function mockSurface(): BodySurface {
  const layout = mockLayout();
  const y0 = -layout.length / 2,
    y1 = layout.length / 2;
  const halfWidth = (t: number) => (layout.width / 2) * Math.pow(Math.sin(Math.PI * Math.min(1, Math.max(0, t)) * 0.999 + 0.0005), 0.25);
  const top = (t: number) => {
    const cabin = Math.exp(-Math.pow((t - 0.55) / 0.2, 2));
    return 0.75 + (layout.height - 0.75) * cabin;
  };
  const bottom = 0.18;
  const pointAt = (u: number, v: number): SurfacePoint => {
    const y = y0 + u * (y1 - y0);
    const hw = halfWidth(u),
      zt = top(u),
      zc = (zt + bottom) / 2,
      hh = (zt - bottom) / 2;
    const a = (v - 0.25) * Math.PI * 2; // v=0.25 -> angle 0 (left side), v=0.5 -> top
    const c = Math.cos(a),
      s = Math.sin(a);
    const e = 0.4; // superellipse exponent
    const x = hw * Math.sign(c) * Math.pow(Math.abs(c), e);
    const z = zc + hh * Math.sign(s) * Math.pow(Math.abs(s), e);
    // normal of superellipse (approx): gradient direction
    let nx = Math.sign(c) * Math.pow(Math.abs(c), 2 - e) / Math.max(hw, 1e-3),
      nz = Math.sign(s) * Math.pow(Math.abs(s), 2 - e) / Math.max(hh, 1e-3),
      ny = u < 0.02 ? -1 : u > 0.98 ? 1 : 0;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    nz /= l;
    ny /= l;
    return { position: [x, y, z], normal: [nx, ny, nz], u, v };
  };
  const project = (p: Vec3): SurfacePoint => {
    const u = Math.min(1, Math.max(0, (p[1] - y0) / (y1 - y0)));
    const zc = (top(u) + bottom) / 2;
    let v = Math.atan2(p[2] - zc, p[0]) / (Math.PI * 2) + 0.25;
    if (v < 0) v += 1;
    return pointAt(u, v);
  };
  return {
    bounds: { min: [-layout.width / 2, y0, 0.18], max: [layout.width / 2, y1, layout.height] },
    pointAt,
    project,
    raycast(origin, dir) {
      // march toward the body; good enough for tests
      for (let t = 0; t < 20; t += 0.01) {
        const p: Vec3 = [origin[0] + dir[0] * t, origin[1] + dir[1] * t, origin[2] + dir[2] * t];
        const s = project(p);
        const d = Math.hypot(p[0] - s.position[0], p[1] - s.position[1], p[2] - s.position[2]);
        if (d < 0.01) return s;
      }
      return null;
    },
    section(y, n) {
      if (y < y0 || y > y1) return null;
      const u = (y - y0) / (y1 - y0);
      return Array.from({ length: n }, (_, i) => pointAt(u, i / n).position);
    },
    layout
  };
}
