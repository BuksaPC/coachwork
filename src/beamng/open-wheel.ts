/** Visible suspension is derived from buildAxle's actual hardpoints, never a second geometry model. */
import type { CarLayout, EngineSpec, TireSpec } from '../core/contracts';
import type { CarDesign } from '../core/design';
import { meshBounds, type MeshData, type Vec3 } from '../core/mesh';
import { num, resolveParams, str } from '../core/params';
import { bodyParamDefs } from '../body/params';
import { openWheels } from '../body/open-wheel';
import { MB, bar } from '../parts/geom';
import { buildAxle, type AxleBuild } from './chassis';
import { addNode, anchors, makeCtx, nearest, v3, type BuildCtx } from './ctx';
import { Part } from './jbeam';
import { electricDrive } from './electric';
import type { DriveType } from './params';

export function buildOpenWheelMeshes(design: CarDesign, layout: CarLayout, tires: { front: TireSpec; rear: TireSpec }, engines: EngineSpec[] = []): MeshData[] {
  if (!openWheels(design.body.values)) return [];
  const ctx = makeCtx(design, layout, tires, engines);
  // Match the exporter: selectable EV variants can drive a different axle from the combustion drivetrain.
  const drive = ctx.drivetrain.drive as DriveType;
  const drives = engines.length ? engines.map(s => electricDrive(s, drive)) : [drive];
  const out: MeshData[] = [];
  for (const A of ['F', 'R'] as const) {
    const ax = buildAxle(ctx, A, drives.some(d => d !== (A === 'F' ? 'RWD' : 'FWD')));
    const P = A.toLowerCase();
    const pairs = new Map<string, [string, string, number]>();
    const add = (a: string, b: string, radius = 0.012) => {
      if (ctx.nodes.has(a) && ctx.nodes.has(b) && v3.dist(ctx.nodes.get(a)!.pos, ctx.nodes.get(b)!.pos) > 0.025)
        pairs.set(`${a}_${b}`, [a, b, radius]);
    };
    // Physical links, track rods, rockers and dampers. Skip chassis anchoring beams and the knuckle's rigid cage.
    for (const b of [...ax.part.beams, ...ax.part.hydros]) {
      if (!ctx.nodes.has(b.a) || !ctx.nodes.has(b.b)) continue;
      const knuckle = (id: string) => new RegExp(`^${P}(h[1345]|w1)[lr]+$`).test(id);
      if (knuckle(b.a) && knuckle(b.b)) continue;
      const mechanical = new RegExp(`^${P}(h[1345]|bc[12]|ab2|ax)[lrct]*$`);
      if (mechanical.test(b.a) || mechanical.test(b.b)) add(b.a, b.b, String(b.props.name ?? '').includes('pushrod') ? 0.015 : 0.012);
    }
    for (const s of ax.springs) add(s.beam.a, s.beam.b, 0.026);
    for (const side of ['l', 'r']) {
      const upright = new MB('metal_bare');
      bar(upright, ctx.nodes.get(`${P}h1${side}`)!.pos, ctx.nodes.get(`${P}h4${side}`)!.pos, 0.027, 8);
      out.push(upright.build(`upright_${A}${side.toUpperCase()}`, `hub_${A}${side.toUpperCase()}`)!);
      if (ax.diffNode) add(ax.diffNode, `${P}w1${side}`, 0.018);
    }
    for (const [key, [a, b, radius]] of pairs) {
      const mb = new MB('metal_bare');
      bar(mb, ctx.nodes.get(a)!.pos, ctx.nodes.get(b)!.pos, radius, 8);
      out.push(mb.build(`link_${key}`, `suspension_${A}_${a}_${b}`)!);
    }
  }
  if (design.body.values['layout.wheels'] === 'cycle_fenders') out.push(...cycleFenders(design, layout));
  return out;
}

function cycleFenders(design: CarDesign, l: CarLayout): MeshData[] {
  const p = resolveParams(bodyParamDefs, design.body.values);
  return ['FL', 'FR', 'RL', 'RR'].map(corner => {
    const front = corner[0] === 'F', side = corner[1] === 'L' ? 1 : -1;
    const x = side * (front ? l.trackFront : l.trackRear) / 2;
    const y = front ? l.frontAxleY : l.rearAxleY, z = front ? l.hubZFront : l.hubZRear;
    const r = (front ? l.wheelRadiusFront : l.wheelRadiusRear) + num(p, 'cycle.gap');
    const w = (front ? l.wheelWidthFront : l.wheelWidthRear) + num(p, 'cycle.width');
    const arc = num(p, 'cycle.coverage') * Math.PI / 180 * (front ? 1 : 0.9);
    const mb = new MB('paint');
    // Closed 6 mm sheet with turned-down side edges, rather than a one-sided ribbon.
    const rows: Vec3[][] = [];
    for (let i = 0; i <= 32; i++) {
      const t = -arc / 2 + arc * i / 32;
      const crown = str(p, 'cycle.style') === 'flat' ? Math.min(r, r * Math.cos(t) + 0.045) : r * Math.cos(t);
      rows.push([[-w/2, -0.016], [-w/2, 0], [w/2, 0], [w/2, -0.016], [w/2-0.006, -0.016],
        [w/2-0.006, -0.006], [-w/2+0.006, -0.006], [-w/2+0.006, -0.016]]
        .map(([xx, dz]) => [x + xx, y + r * Math.sin(t), z + crown + dz] as Vec3));
    }
    mb.grid(rows, { closedJ: true });
    // This section is concave (a shallow inverted U), so a centroid fan would bridge the hollow.
    for (const [i, flip] of [[0, true], [32, false]] as const) {
      for (const indices of [[0, 1, 6, 7], [1, 2, 5, 6], [2, 3, 4, 5]]) {
        const face = indices.map(j => rows[i][j]);
        mb.face(flip ? face.reverse() : face);
      }
    }
    // Stays to the upright (front) / body-side rear bracket are part of the breakable fender.
    const edge = x - side * w / 2;
    // Keep the stays fully inboard even at the minimum extra-width setting. A short top tab joins the lip.
    const inner = edge - side * 0.012;
    for (const dy of [-0.1, 0.1]) {
      const top = z + Math.sqrt(r * r - dy * dy) - 0.012;
      bar(mb, [inner, y + dy, z + 0.06], [inner, y + dy, top], 0.009, 6);
      bar(mb, [inner, y + dy, top], [edge, y + dy, top], 0.009, 6);
    }
    return mb.build(`cycle_fender_${corner}`, `cycle_fender_${corner}`)!;
  });
}

export interface OpenWheelPart { part: Part; slot: string; group: string; mesh: string }

/** Cycle fenders have independent breakable cages: front cages attach ONLY to steering knuckle nodes. */
export function buildCycleFenderParts(ctx: BuildCtx, axles: Record<'F' | 'R', AxleBuild>, meshes: MeshData[]): OpenWheelPart[] {
  const out: OpenWheelPart[] = [];
  for (const m of meshes.filter(m => /^cycle_fender_[FR][LR]$/.test(m.part))) {
    const corner = m.part.slice(-2), ax = axles[corner[0] as 'F' | 'R'];
    const group = `${ctx.vid}_${m.part}`, slot = group;
    const part = new Part(group, slot, { name: `Cycle fender ${corner}`, authors: ctx.design.meta.author || 'Coachwork', value: 150 });
    const bounds = meshBounds([m]);
    const ids: string[] = [];
    const candidates = corner[0] === 'F'
      ? ax.part.nodes.filter(n => (Array.isArray(n.props.group) ? n.props.group : [n.props.group]).includes(ax.hubGroups[corner])).map(n => ctx.nodes.get(n.id)!)
      : ctx.bodyNodes;
    for (let i = 0; i < 8; i++) {
      const p: Vec3 = [i & 1 ? bounds.max[0] : bounds.min[0], i & 2 ? bounds.max[1] : bounds.min[1], i & 4 ? bounds.max[2] : bounds.min[2]];
      const id = `cf${corner.toLowerCase()}${i}`;
      addNode(ctx, part, id, p, 0.8, { group, collision: true, selfCollision: false, frictionCoef: 0.5, nodeMaterial: '|NM_METAL' });
      for (const n of anchors(candidates, p, 4)) part.beam(id, n.id, { beamSpring: 600000, beamDamp: 35, beamDeform: 30000, beamStrength: 80000, breakGroup: `${group}_mount` });
      for (const prev of ids) part.beam(id, prev, { beamSpring: 600000, beamDamp: 25, beamDeform: 30000, beamStrength: 100000 });
      ids.push(id);
    }
    out.push({ part, slot, group, mesh: m.name });
  }
  return out;
}

/** Restrict each link's flexbody to its endpoint hardpoints and nearby orientation supports. */
export function suspensionFlex(ctx: BuildCtx, axles: Record<'F' | 'R', AxleBuild>, mesh: MeshData): { part: Part; group: string } | null {
  const match = /^suspension_([FR])_([^_]+)_([^_]+)$/.exec(mesh.part);
  if (!match) return null;
  const ax = axles[match[1] as 'F' | 'R'], a = ctx.nodes.get(match[2]), b = ctx.nodes.get(match[3]);
  if (!a || !b) return null;
  const group = `${ctx.vid}_${mesh.part}`;
  const supports = new Set([a.id, b.id, ...nearest(ax.part.nodes.map(n => ctx.nodes.get(n.id)!), a.pos, 2, 0.03).map(n => n.id),
    ...nearest(ax.part.nodes.map(n => ctx.nodes.get(n.id)!), b.pos, 2, 0.03).map(n => n.id)]);
  for (const n of ax.part.nodes) if (supports.has(n.id)) {
    const groups = Array.isArray(n.props.group) ? n.props.group : [n.props.group];
    n.props.group = [...groups, group];
  }
  return { part: ax.part, group };
}
