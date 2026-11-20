/**
 * Animated interior props: a steering wheel that turns and gauge needles that move, as vanilla BeamNG `props` rows.
 *
 * Meshes flagged with `MeshData.prop` are exported by src/export in a local frame (origin = hub / dial centre, local
 * +Z toward the driver, tilted about X by `prop.pitch`). Each gets one `props` row:
 *   func            steering | wheelspeed | rpm | fuel | watertemp
 *   idRef/idX/idY   three body nodes near the pivot; the prop frame is x = idX - idRef, y = idY - idRef, z = x cross y
 *   baseTranslation pivot position in that frame
 *   baseRotation    degrees about X (the column / dial tilt)
 *   rotation        rotation axis in the mesh frame: z = 1 (the column / dial normal), times the func value
 *   min/max/multiplier/offset  func value -> degrees
 * Sign convention used here: positive angle about local +Z is counter-clockwise seen by the driver, so steering right
 * and a rising needle both use multiplier < 0. All of this is listed under "Verify in game" in docs/beamng-format.md.
 */
import type { EngineSpec } from '../core/contracts';
import type { MeshData, PropAnim, Vec3 } from '../core/mesh';
import { v3, type BuildCtx, type NodeInfo } from './ctx';

export const PROP_HEADER = ['func', 'mesh', 'idRef:', 'idX:', 'idY:', 'baseTranslation', 'baseRotation', 'rotation', 'min', 'max', 'offset', 'multiplier'];

export interface PropInfo {
  /** Steering wheel travel to full lock, degrees each side (steering ratio x road wheel lock). */
  steeringWheelLock: number;
  /** Top speed in m/s (sets the speedometer range). */
  topSpeedMs: number;
  engine: Pick<EngineSpec, 'maxRPM' | 'redlineRPM'>;
}

const FUNC: Record<PropAnim['func'], string> = { steering: 'steering', speedo: 'wheelspeed', tacho: 'rpm', fuel: 'fuel', temp: 'watertemp' };

/** Dial full-scale values for a car: speedo rounded up to 20 km/h above top speed, tacho to the next 1000 rpm. */
export function gaugeScales(info: PropInfo): Record<'speedo' | 'tacho' | 'fuel' | 'temp', { func: string; fullScale: number }> {
  const kmh = Math.min(400, Math.max(120, Math.ceil((info.topSpeedMs * 3.6 * 1.05) / 20) * 20));
  const rpm = Math.ceil(Math.max(info.engine.redlineRPM, info.engine.maxRPM) / 1000) * 1000;
  return {
    speedo: { func: 'wheelspeed', fullScale: kmh / 3.6 }, // m/s
    tacho: { func: 'rpm', fullScale: rpm },
    fuel: { func: 'fuel', fullScale: 1 },
    temp: { func: 'watertemp', fullScale: 120 } // degrees C
  };
}

const round = (v: number, d = 1000) => Math.round(v * d) / d;
const toObj = (v: Vec3) => ({ x: round(v[0]), y: round(v[1]), z: round(v[2]) });

/** Picks idRef (nearest), idX (toward +x) and idY (toward +y) body nodes so the prop frame is close to the vehicle axes. */
export function pickFrameNodes(nodes: NodeInfo[], p: Vec3): { ref: NodeInfo; x: NodeInfo; y: NodeInfo } | null {
  if (nodes.length < 3) return null;
  // the nearest node can sit on the body edge with nothing further toward +x/+y, so try the next nearest too
  const near = [...nodes].sort((a, b) => v3.dist(a.pos, p) - v3.dist(b.pos, p)).slice(0, 24);
  for (const ref of near) {
    const fr = frameFrom(nodes, ref);
    if (fr) return fr;
  }
  return null;
}

function frameFrom(nodes: NodeInfo[], ref: NodeInfo): { ref: NodeInfo; x: NodeInfo; y: NodeInfo } | null {
  const axis = (k: 0 | 1): NodeInfo | null => {
    let best: NodeInfo | null = null;
    let bestScore = -Infinity;
    for (const n of nodes) {
      const d = v3.sub(n.pos, ref.pos);
      const L = v3.len(d);
      if (d[k] < 0.25 || L < 1e-6) continue;
      const score = d[k] / L - 0.25 * L; // aligned with the axis, and not far away
      if (score > bestScore) (bestScore = score), (best = n);
    }
    return best;
  };
  const x = axis(0),
    y = axis(1);
  return x && y ? { ref, x, y } : null;
}

/** The `props` table (header + rows) for every prop mesh, or null when there is none. Missing frame nodes -> issue. */
export function buildProps(ctx: BuildCtx, meshes: MeshData[], info: PropInfo): unknown[] | null {
  const list = meshes.filter((m) => m.prop);
  if (!list.length) return null;
  const scales = gaugeScales(info);
  const rows: unknown[] = [PROP_HEADER];
  for (const m of list) {
    const a = m.prop as PropAnim;
    const fr = pickFrameNodes(ctx.bodyNodes, a.origin);
    if (!fr) {
      ctx.issues.push({ level: 'warning', where: `props ${m.name}`, message: 'no body nodes to anchor the prop; mesh is exported but not animated' });
      continue;
    }
    // frame of the three nodes (BeamNG: x = idX - idRef, y = idY - idRef, z = x cross y)
    const ex = v3.norm(v3.sub(fr.x.pos, fr.ref.pos));
    const ez = v3.norm(v3.cross(ex, v3.sub(fr.y.pos, fr.ref.pos)));
    const ey = v3.cross(ez, ex);
    const d = v3.sub(a.origin, fr.ref.pos);
    const base = toObj([v3.dot(d, ex), v3.dot(d, ey), v3.dot(d, ez)]);
    let min: number, max: number, mult: number;
    if (a.func === 'steering') {
      min = -info.steeringWheelLock;
      max = info.steeringWheelLock;
      mult = -1; // func value is wheel degrees, positive = right; right turn is clockwise seen by the driver
    } else {
      const sweep = a.sweepDeg ?? 270;
      min = 0;
      max = sweep;
      mult = -sweep / scales[a.func].fullScale; // needle clockwise from its rest angle
    }
    rows.push([FUNC[a.func], m.name, fr.ref.id, fr.x.id, fr.y.id, base, { x: round((a.pitch * 180) / Math.PI, 100), y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, round(min, 100), round(max, 100), 0, round(mult, 100000)]);
  }
  return rows.length > 1 ? rows : null;
}
