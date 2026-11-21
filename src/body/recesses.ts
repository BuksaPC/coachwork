import type { BodySurface } from '../core/contracts';
import type { SurfaceGrid } from './grid';
/** Closed pocket profiles shared by user openings and body-integrated fixtures. No physics changes. */
import type { BodyRecess } from '../core/design';
import type { MaterialId, Vec3 } from '../core/mesh';
import { add, clamp, dot, mul, sub } from '../parts/geom';
import type { FixtureFrame } from '../parts/fixture-transform';
import type { RecessOp } from './mesher';

export const recessMaterial = (m: BodyRecess['material']): MaterialId => m === 'body' ? 'paint' : m === 'chrome' ? 'trim_chrome' : 'trim_black';

/** Same mapping is used for floor vertices and every boundary wall endpoint (no detached cup/sticker). */
export function recessProfile(frame: FixtureFrame, size: [number, number], settings: BodyRecess): Pick<RecessOp, 'depth' | 'profile' | 'wallSteps'> {
  const depth = Number.isFinite(settings.depth) ? clamp(settings.depth, 0.004, 0.35) : 0.05;
  const finite = (n: number | undefined) => Number.isFinite(n) ? n! : 0;
  const angle = clamp(finite(settings.backAngle), -60, 60) * Math.PI / 180;
  const edge = clamp(finite(settings.edgeRadius), 0, Math.min(...size) * 0.2);
  const draft = Math.tan(clamp(finite(settings.draft), 0, 45) * Math.PI / 180) * depth;
  const inset = Math.min(edge + draft, Math.min(...size) * 0.3);
  return { depth, wallSteps: settings.edgeStyle === 'round' && edge > 0 ? 6 : edge > 0 ? 2 : 1,
    profile(p, _n, _u, _v, t): Vec3 {
      if (t === 0) return p;
      const d = sub(p, frame.origin), x = dot(d, frame.x), y = dot(d, frame.y);
      // Tilted plane measured in the anchor frame, independent of split skin normals at a crease.
      const travel = Math.max(0.002, depth + dot(d, frame.z) - y * Math.tan(angle));
      const lateral = settings.edgeStyle === 'round' ? Math.sin(t * Math.PI / 2) : Math.min(1, t * 2);
      return add(p, add(mul(frame.z, -travel * t), add(mul(frame.x, -x * inset / Math.max(0.001, size[0] / 2) * lateral), mul(frame.y, -y * inset / Math.max(0.001, size[1] / 2) * lateral))));
    }
  };
}

/** Bilinear resampling adds contour resolution, not subdivision smoothing or physics/cage changes. */
export function pocketMeshGrid(g: SurfaceGrid, surface: BodySurface): SurfaceGrid {
  const U = g.U * 2 - 1, V = g.V * 2;
  const us = Float64Array.from({ length: U }, (_, i) => i % 2 ? (g.us[(i - 1) / 2] + g.us[(i + 1) / 2]) / 2 : g.us[i / 2]);
  const vs = Float64Array.from({ length: V }, (_, j) => j % 2 ? (g.vs[(j - 1) / 2] + (j + 1 === V ? 1 : g.vs[(j + 1) / 2])) / 2 : g.vs[j / 2]);
  const pos = new Float64Array(U * V * 3), nrm = new Float64Array(pos.length);
  const sharpU = new Float32Array(U * V), sharpV = new Float32Array(U * V);
  for (let i = 0; i < U; i++) for (let j = 0; j < V; j++) {
    if (i % 2 === 0 && g.sharpU) {
      const a = (i / 2) * g.V + Math.floor(j / 2), b = (i / 2) * g.V + (Math.floor(j / 2) + 1) % g.V;
      sharpU[i * V + j] = j % 2 ? (g.sharpU[a] + g.sharpU[b]) / 2 : g.sharpU[a];
    }
    if (j % 2 === 0 && g.sharpV) {
      const a = Math.floor(i / 2) * g.V + j / 2, b = Math.min(g.U - 1, Math.floor(i / 2) + 1) * g.V + j / 2;
      sharpV[i * V + j] = i % 2 ? (g.sharpV[a] + g.sharpV[b]) / 2 : g.sharpV[a];
    }
    const p = surface.pointAt(us[i], vs[j]); pos.set(p.position, (i * V + j) * 3); nrm.set(p.normal, (i * V + j) * 3);
  }
  return { U, V, pos, nrm, us, vs, sharpU, sharpV };
}
