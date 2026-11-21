/** Fixture footprints consumed by the body mesher; keeps optical/infill placement and skin cuts in sync. */
import type { BodySurface } from '../core/contracts';
import type { CarDesign, FixtureInstance } from '../core/design';
import type { MeshData, Vec3 } from '../core/mesh';
import type { GlassPane, Op, Region } from '../body/mesher';
import { recessProfile } from '../body/recesses';
import { resolveParams } from '../core/params';
import { grille, side_intake, grilleOutline, resolveGrillePlacement } from './grille';
import { headlight, taillight } from './fixtures-lights';
import { housingOutline } from './lamp-housing';
import { fixtureFrame, fixturePose, type FixtureFrame } from './fixture-transform';
import { add, dot, mul, sub, type P2 } from './geom';

export const integratedFixture = (f: FixtureInstance): boolean => (['headlight', 'taillight'].includes(f.type) && f.values.housing === true) || (['grille', 'side_intake'].includes(f.type) && f.values.cutIntoBody === true);
const safe = (id: string) => id.replace(/[^A-Za-z0-9_]/g, '_');

export function polygonDistance(poly: P2[], x: number, y: number): number {
  let inside = false, best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j], dx = b[0] - a[0], dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / Math.max(1e-12, dx * dx + dy * dy)));
    best = Math.min(best, Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t));
    if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside ? -best : best;
}

/** A signed face-local silhouette field evaluated on the uncut shell, including degenerate cap UVs. */
export function footprintRegion(surface: BodySurface, frame: FixtureFrame, loops: P2[][], width: number, height: number): Region {
  return { fn(u, v) {
    const p = surface.pointAt(u, v), delta = sub(p.position, frame.origin);
    const z = dot(delta, frame.z);
    if (dot(p.normal, frame.z) < 0.08 || Math.abs(z) > Math.max(width, height, 0.3)) return 1;
    return Math.min(...loops.map((poly) => polygonDistance(poly, dot(delta, frame.x), dot(delta, frame.y))));
  } };
}

export function fixtureBodyOps(design: CarDesign, surface: BodySurface, cutAway: (anchor: FixtureInstance['anchor']) => boolean): { ops: Op[]; panes: GlassPane[] } {
  const ops: Op[] = [], panes: GlassPane[] = [];
  for (const saved of design.fixtures) {
    if (!integratedFixture(saved) || cutAway(saved.anchor)) continue;
    const f = resolveGrillePlacement(design, surface, saved);
    const lamp = ['headlight', 'taillight'].includes(f.type);
    const type = f.type === 'headlight' ? headlight : f.type === 'taillight' ? taillight : f.type === 'side_intake' ? side_intake : grille;
    const v = { ...f.values, ...resolveParams(type.paramDefs, f.values) };
    const width = (typeof v.width === 'number' ? v.width : 0.3) * Math.abs(f.scale[0] || 0.001);
    const height = (typeof v.height === 'number' ? v.height : 0.12) * Math.abs(f.scale[1] || 0.001);
    const loops = lamp ? [housingOutline(String(v.housingShape ?? 'teardrop'), width, height, v.housingPoints)] : grilleOutline(String(v.shape), width, height, v.radius as number, v.freeformPoints, v.splitGap as number);
    const frame = fixturePose(fixtureFrame(surface, f.anchor.u, f.anchor.v), f);
    const depth = (lamp ? (v.housingDepth as number ?? 0.065) : (v.cutDepth as number ?? 0.07)) * Math.abs(f.scale[2] || 0.001);
    const instances: { frame: FixtureFrame; suffix: string }[] = [{ frame, suffix: '' }];
    const vm = (1 - f.anchor.v) % 1;
    if (f.mirror && Math.abs(vm - f.anchor.v) > 0.02 && !cutAway({ u: f.anchor.u, v: vm })) {
      const reflect = (p: Vec3): Vec3 => [-p[0], p[1], p[2]];
      instances.push({ frame: { origin: reflect(frame.origin), x: reflect(frame.x), y: reflect(frame.y), z: reflect(frame.z) }, suffix: '_m' });
    }
    for (const copy of instances) {
      const fr = copy.frame;
      const region = footprintRegion(surface, fr, loops, width, height);
      const name = `pocket_fx_${safe(f.id)}${copy.suffix}`;
      ops.push({ type: 'recess', name, region, material: 'trim_black', ...recessProfile(fr, [width, height], { depth, edgeRadius: lamp ? v.housingEdge as number ?? 0.004 : 0, edgeStyle: 'round' }) });
      if (lamp) panes.push({ name: `fx_${safe(f.id)}${copy.suffix}_flush_lens`, part: 'body', region, material: 'glass_clear', overlap: 0, inset: -0.001 });
    }
  }
  return { ops, panes };
}

/** Bends only the rim to the original skin; negative z reaches a flat recessed floor, never a raised sticker. */
export function placeIntegrated(meshes: MeshData[], surface: BodySurface, frame: FixtureFrame, depth: number): MeshData[] {
  const hits = new Map<string, number>();
  return meshes.map((m) => {
    const positions = new Float32Array(m.positions.length);
    for (let i = 0; i < positions.length; i += 3) {
      const x = m.positions[i], y = m.positions[i + 1], z = m.positions[i + 2];
      const p = add(frame.origin, add(mul(frame.x, x), mul(frame.y, y)));
      const key = `${x.toFixed(5)},${y.toFixed(5)}`;
      let height = hits.get(key);
      if (height === undefined) {
        const hit = surface.raycast(add(p, mul(frame.z, 0.6)), mul(frame.z, -1));
        height = hit ? dot(sub(hit.position, p), frame.z) : 0;
        hits.set(key, height);
      }
      const h = z + height * Math.max(0, Math.min(1, 1 + z / depth));
      const q = add(p, mul(frame.z, h));
      positions.set(q, i);
    }
    return { ...m, positions, normals: undefined };
  });
}

/** Opt-in endpoint binding for front hood ridges/V lines; saved UV points remain untouched. */
export function terminateHoodLines(design: CarDesign, surface: BodySurface): CarDesign['body']['lines'] {
  const shield = design.fixtures.find((f) => f.type === 'grille' && f.values.cutIntoBody === true && f.values.terminateHoodLines === true);
  if (!shield) return design.body.lines;
  const frame = fixturePose(fixtureFrame(surface, shield.anchor.u, shield.anchor.v), shield);
  if (frame.z[1] > -0.4) return design.body.lines;
  const w = (shield.values.width as number ?? 0.35) * shield.scale[0], h = (shield.values.height as number ?? 0.45) * shield.scale[1];
  return design.body.lines?.map((line) => {
    if (line.type !== 'ridge' || line.points.length < 2) return line;
    const ends = [0, line.points.length - 1];
    const endpoint = ends.sort((a, b) => surface.pointAt(...line.points[a]).position[1] - surface.pointAt(...line.points[b]).position[1])[0];
    const p = surface.pointAt(...line.points[endpoint]);
    if (p.position[1] > frame.origin[1] + 0.6 || Math.abs(p.position[0] - frame.origin[0]) > w + 0.2 || p.normal[2] < 0.15) return line;
    const x = Math.abs(p.position[0] - frame.origin[0]) < 0.03 ? 0 : Math.sign(p.position[0] - frame.origin[0]) * w * 0.38;
    const target = add(frame.origin, add(mul(frame.y, h / 2), mul(frame.x, x)));
    const hit = surface.project(target);
    return { ...line, points: line.points.map((p, i) => i === endpoint ? [hit.u, hit.v] : p) };
  });
}
