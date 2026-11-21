import { fixtureFrame } from '../parts/fixture-transform';
import { add, mul } from '../parts/geom';
import type { BodyResult } from '../core/contracts';
import type { BodyHole, CarDesign } from '../core/design';
import type { Vec3 } from '../core/mesh';
import type { UV } from './mesher';

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));

type PointAt = (u: number, v: number) => Vec3;

function metric(at: PointAt, u: number, v: number): [number, number] {
  const e = 0.001;
  const a = at(clamp(u - e), v), b = at(clamp(u + e), v);
  const c = at(u, clamp(v - e)), d = at(u, clamp(v + e));
  const mu = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / Math.max(1e-6, clamp(u + e) - clamp(u - e));
  const mv = Math.hypot(d[0] - c[0], d[1] - c[1], d[2] - c[2]) / Math.max(1e-6, clamp(v + e) - clamp(v - e));
  return [Math.max(0.1, mu), Math.max(0.1, mv)];
}

export function localOutline(h: BodyHole): [number, number][] {
  const w = Math.max(0.002, Math.abs(h.size?.[0] ?? 0.1));
  const hgt = Math.max(0.002, Math.abs(h.size?.[1] ?? w));
  if (h.shape === 'polygon' && h.loop && h.loop.length >= 3) return [];
  if (h.shape === 'circle')
    return Array.from({ length: 32 }, (_, i) => {
      const a = (i * Math.PI * 2) / 32;
      return [Math.cos(a) * w * 0.5, Math.sin(a) * hgt * 0.5];
    });
  if (h.shape === 'slot') {
    const horizontal = w >= hgt;
    const r = Math.min(w, hgt) * 0.5;
    const straight = Math.max(0, (horizontal ? w : hgt) * 0.5 - r);
    return Array.from({ length: 32 }, (_, i) => {
      const a = (i * Math.PI * 2) / 32;
      const x = Math.cos(a) * r + (horizontal ? (Math.cos(a) >= 0 ? straight : -straight) : 0);
      const y = Math.sin(a) * r + (!horizontal ? (Math.sin(a) >= 0 ? straight : -straight) : 0);
      return [x, y];
    });
  }
  const r = Math.min(w, hgt) * 0.5 * clamp(h.corner ?? 0);
  if (r < 1e-5) return [[-w / 2, -hgt / 2], [w / 2, -hgt / 2], [w / 2, hgt / 2], [-w / 2, hgt / 2]];
  const out: [number, number][] = [];
  for (const [cx, cy, a0] of [[w / 2 - r, -hgt / 2 + r, -Math.PI / 2], [w / 2 - r, hgt / 2 - r, 0], [-w / 2 + r, hgt / 2 - r, Math.PI / 2], [-w / 2 + r, -hgt / 2 + r, Math.PI]] as const)
    for (let k = 0; k < 5; k++) {
      const a = a0 + (Math.PI / 2) * (k / 4);
      out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
  return out;
}

/** Builds the primary and optional mirrored outlines in surface parameter space. */
export function holeLoops(hole: BodyHole, at: PointAt): UV[][] {
  const u = clamp(Number(hole.center?.u) || 0);
  const v = clamp(Number(hole.center?.v) || 0);
  const [mu, mv] = metric(at, u, v);
  const a = ((Number(hole.rotation) || 0) * Math.PI) / 180;
  const ca = Math.cos(a), sa = Math.sin(a);
  let loop: UV[];
  if (hole.shape === 'polygon' && hole.loop && hole.loop.length >= 3) {
    loop = hole.loop.map(([pu, pv]) => {
      const x = (pu - u) * mu, y = (pv - v) * mv;
      return [clamp(u + (x * ca - y * sa) / mu), clamp(v + (x * sa + y * ca) / mv)];
    });
  } else {
    loop = localOutline(hole).map(([x, y]) => [clamp(u + (x * ca - y * sa) / mu), clamp(v + (x * sa + y * ca) / mv)]);
  }
  const loops = [loop];
  if (hole.mirror && Math.abs(v - 0.5) > 1e-6) loops.push(loop.map(([pu, pv]) => [pu, 1 - pv] as UV).reverse());
  return loops;
}

/** World-space outline used by the editor overlay. The primary outline is returned; mirror it for the second side. */
export function holeOutline(_design: CarDesign, body: BodyResult, hole: BodyHole): Vec3[] {
  if (hole.recess?.faceLocal && hole.shape !== 'polygon') {
    const f = fixtureFrame(body.surface, hole.center.u, hole.center.v, hole.rotation);
    return localOutline(hole).map(([x, y]) => {
      const p = add(f.origin, add(mul(f.x, x), mul(f.y, y)));
      return body.surface.raycast(add(p, mul(f.z, 0.6)), mul(f.z, -1))?.position ?? p;
    });
  }
  const loop = holeLoops(hole, (u, v) => body.surface.pointAt(u, v).position)[0] ?? [];
  return loop.map(([u, v]) => body.surface.pointAt(u, v).position);
}
