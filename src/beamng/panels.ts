/**
 * Opening and bolt-on panels (hood, trunk, doors, bumpers, fenders, roof, custom cuts) as separate parts with their
 * own nodes. Hinged panels get two hinge nodes on the hinge axis, each pinned to three body nodes (breakable
 * "hinge" groups), and a breakable latch on the opposite edge, like the vanilla door/hood jbeams. Bolt-on panels are
 * tied down along their outline with breakable mounts. Support beams stop panels being pushed into the body.
 */
import type { BodySurface, Box3, PanelInfo } from '../core/contracts';
import type { MeshData, Vec3 } from '../core/mesh';
import { meshBounds } from '../core/mesh';
import { MATERIALS, addNode, anchors, nearest, v3, type BuildCtx, type MaterialKey } from './ctx';
import { FLT_MAX, Part, type Props } from './jbeam';
import { addLatches, type LatchBuild } from './latches';

export interface PanelBuild {
  part: Part;
  partName: string; // MeshData.part, e.g. 'door_FL'
  group: string;
  slot: string;
  massKg: number;
  /** deform group of the panel's own beams, for door glass */
  deformGroup: string;
  /** Coupler latch and open/close controller (hinged panels only). */
  latch?: LatchBuild;
}

const FIXED_PARTS = new Set(['body', 'glass', 'engine', 'interior', 'steer', 'aero', 'fueltank', 'exhaust']);
export const isPanelPart = (p: string) => !FIXED_PARTS.has(p) && !/^(wheel|hub|suspension|cycle_fender|driveshaft)_/.test(p);

const PANEL_MASS: Record<string, number> = { door: 22, hood: 14, trunk: 12, bumper_front: 10, bumper_rear: 10, fender: 4, roof: 9, custom: 5 };

function kindOf(id: string, info?: PanelInfo): string {
  if (info?.kind) return info.kind;
  if (id.startsWith('door')) return 'door';
  if (id === 'bumper_F') return 'bumper_front';
  if (id === 'bumper_R') return 'bumper_rear';
  if (id.startsWith('fender')) return 'fender';
  if (id === 'hood' || id === 'trunk' || id === 'roof') return id;
  return 'custom';
}

function defaultHinge(kind: string, ctx: BuildCtx): string {
  if (kind === 'door') return 'front';
  if (kind === 'hood') return ctx.layout.enginePlacement === 'front' ? 'rear' : 'front';
  if (kind === 'trunk') return ctx.layout.enginePlacement === 'rear' ? 'rear' : 'front';
  return 'none';
}

export function buildPanels(ctx: BuildCtx, surface: BodySurface, panelsInfo: PanelInfo[], meshes: MeshData[]): PanelBuild[] {
  const parts = [...new Set(meshes.map((m) => m.part).filter(isPanelPart))];
  for (const p of panelsInfo) if (isPanelPart(p.id) && !parts.includes(p.id) && meshes.some((m) => m.part === p.id)) parts.push(p.id);
  const out: PanelBuild[] = [];
  const mat = MATERIALS[ctx.chassis['structure.material'] as MaterialKey] ?? MATERIALS.hss;
  const crash = ctx.chassis['structure.crashStrength'] as number;
  for (const id of parts) {
    const info = panelsInfo.find((p) => p.id === id);
    const pm = meshes.filter((m) => m.part === id);
    const bounds: Box3 = info?.bounds ?? meshBounds(pm);
    const kind = kindOf(id, info);
    const mass = (PANEL_MASS[kind] ?? 5) * mat.panel * Math.max(0.3, Math.min(1.3, boxArea(bounds) / 1.2));
    out.push(buildPanel(ctx, surface, id, kind, info, bounds, mass, mat.strength * crash));
  }
  return out;
}

function boxArea(b: Box3): number {
  const d = v3.sub(b.max, b.min).sort((a, c) => c - a);
  return Math.max(0.05, d[0] * d[1]);
}

function buildPanel(ctx: BuildCtx, surface: BodySurface, id: string, kind: string, info: PanelInfo | undefined, b: Box3, massKg: number, strength: number): PanelBuild {
  const { vid } = ctx;
  const group = `${vid}_${id}`;
  const part = new Part(`${vid}_${id}`, `${vid}_${id}`, { name: id.replace(/_/g, ' '), authors: ctx.design.meta.author || 'Coachwork', value: 300 });
  const pfx = `p${id.replace(/[^A-Za-z0-9]/g, '').toLowerCase()}`;
  // panel normal axis
  const centre = v3.scale(v3.add(b.min, b.max), 0.5);
  const ext = v3.sub(b.max, b.min);
  let axis = 0;
  if (kind === 'door' || kind === 'fender') axis = 0;
  else if (kind === 'bumper_front' || kind === 'bumper_rear') axis = 1;
  else if (kind === 'hood' || kind === 'roof') axis = 2;
  else {
    // trunk lids, hatches, tailgates and custom cuts: the thinnest direction (a tailgate is vertical, normal ±y)
    axis = ext.indexOf(Math.min(...ext));
    if (axis === 0 && kind === 'trunk') axis = 2;
  }
  const sign = axis === 2 ? 1 : axis === 1 ? (kind === 'bumper_front' || (kind !== 'bumper_rear' && centre[1] < 0) ? -1 : 1) : centre[0] >= 0 ? 1 : -1;
  const normal: Vec3 = [0, 0, 0];
  normal[axis] = sign;
  const [ua, ub] = [0, 1, 2].filter((a) => a !== axis);
  const n = Math.min(ext[ua], ext[ub]) < 0.12 ? 2 : 3;
  const grid: string[][] = [];
  const nodeMass = Math.max(1.0, massKg / (n * n + (n - 1) * (n - 1)));
  const props: Props = { group, collision: true, selfCollision: true, frictionCoef: 0.5, nodeMaterial: '|NM_METAL' };
  const used = new Set<string>();
  const face = (p: Vec3): Vec3 => {
    const origin = v3.add(p, v3.scale(normal, 1.0));
    const hit = surface.raycast(origin, v3.scale(normal, -1));
    const inBox = hit && hit.position.every((c, i) => c >= b.min[i] - 0.12 && c <= b.max[i] + 0.12);
    const q = inBox ? hit!.position : (() => {
      const o: Vec3 = [...p];
      o[axis] = sign > 0 ? b.max[axis] : b.min[axis];
      return o;
    })();
    return v3.sub(q, v3.scale(normal, 0.012));
  };
  for (let i = 0; i < n; i++) {
    const row: string[] = [];
    for (let j = 0; j < n; j++) {
      const p: Vec3 = [...centre];
      p[ua] = b.min[ua] + ext[ua] * (0.1 + (0.8 * i) / (n - 1));
      p[ub] = b.min[ub] + ext[ub] * (0.1 + (0.8 * j) / (n - 1));
      const nid = `${pfx}${i}${j}`;
      addNode(ctx, part, nid, face(p), nodeMass, props);
      row.push(nid);
      used.add(nid);
    }
    grid.push(row);
  }
  const all = grid.flat();
  // second layer: one node under each grid cell, so the panel is a stiff two-layer truss (not a flapping sheet)
  const P = (id: string) => ctx.nodes.get(id)!.pos;
  const cells: string[][] = [];
  const depth = Math.min(0.11, Math.max(0.05, 0.07 * Math.max(ext[ua], ext[ub])));
  for (let i = 0; i + 1 < n; i++) {
    const row: string[] = [];
    for (let j = 0; j + 1 < n; j++) {
      const q = [grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]];
      const cpos = v3.scale(q.map(P).reduce((a, c) => v3.add(a, c), [0, 0, 0] as Vec3), 0.25);
      const cid = `${pfx}c${i}${j}`;
      addNode(ctx, part, cid, v3.sub(cpos, v3.scale(normal, depth)), nodeMass, { ...props, collision: false, selfCollision: false });
      row.push(cid);
    }
    cells.push(row);
  }
  const inners = cells.flat();
  const inner = inners[0];

  const deformGroup = `${group}_damage`;
  const skin: Props = { beamSpring: 801000, beamDamp: 260, beamDeform: Math.round(14000 * strength), beamStrength: FLT_MAX, deformGroup, deformationTriggerRatio: 0.02 };
  const bm = (a: string, c: string, p: Props) => {
    if (v3.dist(ctx.nodes.get(a)!.pos, ctx.nodes.get(c)!.pos) > 0.02) part.beam(a, c, p);
  };
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      if (i + 1 < n) bm(grid[i][j], grid[i + 1][j], skin);
      if (j + 1 < n) bm(grid[i][j], grid[i][j + 1], skin);
      if (i + 1 < n && j + 1 < n) {
        bm(grid[i][j], grid[i + 1][j + 1], { ...skin, beamSpring: 501000, beamDeform: Math.round(9000 * strength) });
        bm(grid[i + 1][j], grid[i][j + 1], { ...skin, beamSpring: 501000, beamDeform: Math.round(9000 * strength) });
        for (const q of [grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]]) bm(q, cells[i][j], { ...skin, beamSpring: 501000 });
      }
    }
  for (let i = 0; i < cells.length; i++)
    for (let j = 0; j < cells[i].length; j++) {
      if (i + 1 < cells.length) bm(cells[i][j], cells[i + 1][j], skin);
      if (j + 1 < cells[i].length) bm(cells[i][j], cells[i][j + 1], skin);
      if (i + 1 < cells.length && j + 1 < cells[i].length) {
        bm(cells[i][j], cells[i + 1][j + 1], skin);
        bm(cells[i + 1][j], cells[i][j + 1], skin);
      }
    }
  // triangles (outward-facing)
  for (let i = 0; i + 1 < n; i++)
    for (let j = 0; j + 1 < n; j++) {
      const q = [grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]];
      for (const [a, c, d] of [
        [q[0], q[1], q[2]],
        [q[0], q[2], q[3]]
      ]) {
        const pa = ctx.nodes.get(a)!.pos,
          pc = ctx.nodes.get(c)!.pos,
          pd = ctx.nodes.get(d)!.pos;
        const nrm = v3.cross(v3.sub(pc, pa), v3.sub(pd, pa));
        if (v3.dot(nrm, normal) >= 0) part.tri(a, c, d, { group, dragCoef: 8, groundModel: 'metal' });
        else part.tri(a, d, c, { group, dragCoef: 8, groundModel: 'metal' });
      }
    }

  // attachment
  const hinge = info?.hinge && info.hinge !== '' ? info.hinge : defaultHinge(kind, ctx);
  const body = ctx.bodyNodes;
  // attachments use well-spread anchor nodes: nearest-only picks can all lie in the panel plane, which leaves the
  // panel free to move out of plane (a mechanism that never settles)
  const pin = (nid: string, count: number, p: Props) => {
    for (const t of anchors(body, ctx.nodes.get(nid)!.pos, count)) part.beam(nid, t.id, p);
  };
  let latch: LatchBuild | undefined;
  const hingeProps = (g: string): Props => ({ beamSpring: 2001000, beamDamp: 600, beamDeform: Math.round(25000 * strength), beamStrength: Math.round(60000 * strength), breakGroup: g });
  if (hinge !== 'none') {
    let axisPts: [Vec3, Vec3];
    if (info?.hingeAxis) axisPts = info.hingeAxis;
    else axisPts = edgeAxis(b, hinge, axis, sign, ua, ub);
    const h1 = `${pfx}h1`,
      h2 = `${pfx}h2`;
    addNode(ctx, part, h1, axisPts[0], nodeMass, { ...props, selfCollision: false });
    addNode(ctx, part, h2, axisPts[1], nodeMass, { ...props, selfCollision: false });
    for (const h of [h1, h2]) {
      const near = nearest(all.map((x) => ctx.nodes.get(x)!), ctx.nodes.get(h)!.pos, 3, 0.01);
      for (const t of near) part.beam(h, t.id, skin);
      const ci = nearest(inners.map((x) => ctx.nodes.get(x)!), ctx.nodes.get(h)!.pos, 1, 0.01)[0];
      part.beam(h, ci ? ci.id : inner, skin);
    }
    part.beam(h1, h2, skin);
    pin(h1, 3, hingeProps(`${group}_hinge_a`));
    pin(h2, 3, hingeProps(`${group}_hinge_b`));
    // latch: grid nodes on the edge farthest from the hinge axis
    // distance from the hinge LINE (not its midpoint): on tall doors the midpoint metric picks nodes next to the hinge
    const ax = v3.norm(v3.sub(axisPts[1], axisPts[0]));
    const lineDist = (id: string) => {
      const d = v3.sub(ctx.nodes.get(id)!.pos, axisPts[0]);
      return v3.len(v3.sub(d, v3.scale(ax, v3.dot(d, ax))));
    };
    const sorted = [...all].sort((p, q) => lineDist(q) - lineDist(p));
    const dMax = lineDist(sorted[0]);
    // the whole far edge latches (≥ 2 nodes): long panels held at two points flap after impacts
    const far = sorted.filter((id, i) => i < 2 || lineDist(id) > 0.85 * dMax).slice(0, n + 1);
    latch = addLatches(ctx, part, {
      id,
      kind,
      hinge,
      group,
      pfx,
      strength: Math.round(42000 * strength),
      normal,
      latchNodes: far,
      byDistance: sorted
    });
    // damped brackets from the inner layer to the body: a hinged lid on a heavy powertrain otherwise keeps ringing after impacts
    for (const ci of inners) pin(ci, 2, { beamSpring: 401000, beamDamp: 800, beamDeform: Math.round(12000 * strength), beamStrength: Math.round(25000 * strength), breakGroup: `${group}_mount` });
  } else {
    // bolt-on: outline nodes tied down; strong for a roof, weaker for bumpers/fenders
    const edge = all.filter((x) => x !== grid[1]?.[1] || n === 2);
    const s = kind === 'roof' ? 4 : 1;
    // inner nodes act as brackets to the body too (deep or folded bumpers otherwise ring after impacts)
    for (const ci of inners) pin(ci, 2, { beamSpring: 1001000, beamDamp: 400, beamDeform: Math.round(12000 * strength * s), beamStrength: Math.round(25000 * strength * s), breakGroup: `${group}_mount` });
    for (const e of edge)
      pin(e, 3, { beamSpring: 1501000, beamDamp: 600, beamDeform: Math.round(15000 * strength * s), beamStrength: Math.round(30000 * strength * s), breakGroup: `${group}_mount` });
  }
  // supports: resist pushing into the body only (vanilla uses |SUPPORT for this)
  const linked = new Set(part.beams.map((x) => [x.a, x.b].sort().join('|')));
  for (const g of [...all, ...inners]) {
    const t = nearest(body, ctx.nodes.get(g)!.pos, 1, 0.03)[0];
    if (t && !linked.has([g, t.id].sort().join('|'))) part.beam(g, t.id, { beamType: '|SUPPORT', beamLongBound: 20, beamSpring: 301000, beamDamp: 150, beamDeform: Math.round(20000 * strength), beamStrength: FLT_MAX, beamPrecompression: 1, optional: true });
  }
  return { part, partName: id, group, slot: `${vid}_${id}`, massKg, deformGroup, latch };
}

/** Two points on the hinge edge of the panel box. */
function edgeAxis(b: Box3, hinge: string, axis: number, sign: number, ua: number, ub: number): [Vec3, Vec3] {
  const c = v3.scale(v3.add(b.min, b.max), 0.5);
  const faceCoord = sign > 0 ? b.max[axis] - 0.02 : b.min[axis] + 0.02;
  const base: Vec3 = [...c];
  base[axis] = faceCoord;
  const p1: Vec3 = [...base],
    p2: Vec3 = [...base];
  // the edge axis is the in-plane axis that is NOT the hinge direction
  let edgeAlong = ua,
    across = ub;
  let at = 0;
  switch (hinge) {
    case 'front':
    case 'scissor':
      across = 1;
      at = b.min[1] + 0.03;
      break;
    case 'rear':
      across = 1;
      at = b.max[1] - 0.03;
      break;
    case 'top':
    case 'gullwing':
      across = 2;
      at = b.max[2] - 0.03;
      break;
    case 'bottom':
      across = 2;
      at = b.min[2] + 0.03;
      break;
    default:
      across = ub;
      at = b.min[ub] + 0.03;
  }
  if (across === axis) across = ub;
  edgeAlong = [ua, ub].find((a) => a !== across) ?? ua;
  p1[across] = at;
  p2[across] = at;
  const span = b.max[edgeAlong] - b.min[edgeAlong];
  p1[edgeAlong] = b.min[edgeAlong] + span * 0.2;
  p2[edgeAlong] = b.max[edgeAlong] - span * 0.2;
  return [p1, p2];
}
