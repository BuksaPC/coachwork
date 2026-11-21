/**
 * Body structure: rings of nodes fitted to the body surface at stations along the car, joined into a triangulated
 * shell (rings + longitudinals + shear diagonals + skip beams for bending). Crush zones front/rear, a stronger
 * safety cell between firewall and C pillar, optional ladder frame rails, outward-facing collision triangles and a
 * glass deform group on the greenhouse beams.
 */
import type { BodySurface } from '../core/contracts';
import type { BodyHole, PanelCut } from '../core/design';
import type { Vec3 } from '../core/mesh';
import { MATERIALS, STRUCTURES, addNode, v3, type BuildCtx, type MaterialKey, type NodeInfo, type StructureKey } from './ctx';
import { Part, type Props } from './jbeam';

/** v around the section: floor, sill, waist (belt line), top — left side; right side mirrored. */
const RING_V = [0.035, 0.13, 0.25, 0.37];
const RING_NAMES = ['f', 's', 'w', 't'];
export const RING_SIZE = 8;
/** Bounded density: at most 232 shell nodes, before optional ladder rails. */
export const MAX_BODY_STATIONS = 29;

export interface BodyStructure {
  part: Part;
  stations: number[];
  /** ring[i][k] node id; k = 0..3 left (floor..top), 4..7 right (top..floor). */
  rings: string[][];
  firewallIndex: number;
  cabinRange: [number, number];
  glassDeformGroup: string;
  group: string;
}

function ringId(i: number, k: number): string {
  return k < 4 ? `${RING_NAMES[k]}${i}l` : `${RING_NAMES[7 - k]}${i}r`;
}

export function buildBodyStructure(ctx: BuildCtx, surface: BodySurface, biwMass: number): BodyStructure {
  const { layout, vid, chassis } = ctx;
  const group = `${vid}_body`;
  const part = new Part(`${vid}_body`, `${vid}_body`, { name: 'Body structure', authors: ctx.design.meta.author || 'Coachwork', value: 8000 });
  const ymin = surface.bounds.min[1],
    ymax = surface.bounds.max[1];
  const L = ymax - ymin;
  const n = Math.max(9, Math.min(19, Math.round(L / 0.3) + 1));
  const u0 = 0.035,
    u1 = 0.965;
  let ys = Array.from({ length: n }, (_, i) => ymin + L * (u0 + ((u1 - u0) * i) / (n - 1)));
  const spacing = (L * (u1 - u0)) / (n - 1);
  const firewallY = layout.enginePlacement === 'front' ? Math.min(layout.engineBay.max[1], layout.cabin.min[1]) : layout.cabin.min[1];
  const keys = [layout.frontAxleY, layout.rearAxleY, firewallY, layout.cabin.max[1]];
  for (const k of keys) {
    let best = -1,
      bd = Infinity;
    ys.forEach((y, i) => {
      if (i === 0 || i === n - 1) return;
      const d = Math.abs(y - k);
      if (d < bd) (bd = d), (best = i);
    });
    if (best > 0 && bd < spacing * 0.45) ys[best] = k;
  }
  ys = [...ys].sort((a, b) => a - b);
  // Add resolution in crumple zones and around A/B/C pillars and door sills. Keep a minimum station
  // separation to avoid tiny beams and retain the same triangulated ring topology and total mass budget.
  const cabinMid = (layout.cabin.min[1] + layout.cabin.max[1]) / 2;
  const extra = [layout.cabin.min[1], cabinMid, layout.cabin.max[1]].flatMap(y => [y-0.13,y,y+0.13]);
  for (let i=0;i<ys.length-1;i++) {
    const mid = (ys[i]+ys[i+1])/2;
    if (mid < firewallY || mid > layout.cabin.max[1]) extra.push(mid);
  }
  // Door-sill reinforcement stations between the pillars, after the crash-critical stations.
  extra.push((layout.cabin.min[1]+cabinMid)/2,(cabinMid+layout.cabin.max[1])/2);
  for (const y of extra) if (ys.length < MAX_BODY_STATIONS && y > ys[0]+0.1 && y < ys[ys.length-1]-0.1 && ys.every(p => Math.abs(p-y) >= 0.11)) {
    ys.push(y);
    ys.sort((a,b) => a-b);
  }
  const firewallIndex = ys.reduce((bi, y, i) => (Math.abs(y - firewallY) < Math.abs(ys[bi] - firewallY) ? i : bi), 0);
  const cabinRange: [number, number] = [layout.cabin.min[1], layout.cabin.max[1]];

  const mat = MATERIALS[chassis['structure.material'] as MaterialKey] ?? MATERIALS.hss;
  const st = STRUCTURES[chassis['structure.type'] as StructureKey] ?? STRUCTURES.monocoque;
  const flex = chassis['structure.flexibility'] as number;
  const crash = chassis['structure.crashStrength'] as number;
  const bias = chassis['mass.frontBias'] as number;

  // node positions
  const inset = 0.03;
  const rings: string[][] = [];
  const positions: Vec3[][] = [];
  const arches = [
    { y: layout.frontAxleY, r: layout.wheelRadiusFront, t: layout.trackFront / 2, w: layout.wheelWidthFront, hub: layout.hubZFront },
    { y: layout.rearAxleY, r: layout.wheelRadiusRear, t: layout.trackRear / 2, w: layout.wheelWidthRear, hub: layout.hubZRear }
  ];
  for (let i = 0; i < ys.length; i++) {
    const y = ys[i];
    const u = (y - ymin) / L;
    const ring: Vec3[] = [];
    for (let k = 0; k < RING_SIZE; k++) {
      const v = k < 4 ? RING_V[k] : 1 - RING_V[7 - k];
      const sp = surface.pointAt(u, v);
      let p = v3.sub(sp.position, v3.scale(sp.normal, inset));
      p = [p[0], y, p[2]]; // keep exactly on the station
      for (const a of arches) {
        const dy = Math.abs(y - a.y);
        if (dy < a.r + 0.1 && p[2] < a.hub + a.r + 0.06) {
          const maxX = Math.max(0.12, a.t - a.w / 2 - 0.06);
          if (Math.abs(p[0]) > maxX) p = [Math.sign(p[0]) * maxX, p[1], p[2]];
        }
      }
      p[2] = Math.max(p[2], 0.08);
      ring.push(p);
    }
    // keep top nodes above waist nodes and waist above sill so rings never fold
    for (const [lo, hi] of [
      [1, 2],
      [2, 3],
      [6, 5],
      [5, 4]
    ])
      if (ring[hi][2] < ring[lo][2] + 0.05) ring[hi] = [ring[hi][0], y, ring[lo][2] + 0.05];
    // left/right nodes must not cross the centreline
    for (let k = 0; k < 4; k++) {
      if (ring[k][0] < 0.04) ring[k] = [0.04, y, ring[k][2]];
      if (ring[7 - k][0] > -0.04) ring[7 - k] = [-0.04, y, ring[7 - k][2]];
    }
    positions.push(ring);
  }

  // masses: structure mass spread over nodes, biased fore/aft and toward the floor (low CG)
  const rowW = [1.35, 1.25, 0.85, 0.6, 0.6, 0.85, 1.25, 1.35];
  const weights: number[][] = positions.map((ring) =>
    ring.map((p, k) => rowW[k] * Math.max(0.2, 1 - (bias * p[1]) / (L / 2)))
  );
  const wsum = weights.flat().reduce((a, b) => a + b, 0);
  const mass = (i: number, k: number) => Math.max(1.5, (biwMass * weights[i][k]) / wsum);

  const front = 0,
    rear = ys.length - 1;
  for (let i = 0; i < ys.length; i++) {
    const ids: string[] = [];
    for (let k = 0; k < RING_SIZE; k++) {
      const id = ringId(i, k);
      const props: Props = { group, collision: true, selfCollision: true, frictionCoef: 0.5, nodeMaterial: '|NM_METAL' };
      if (i <= 1 && (k === 3 || k === 4) && layout.enginePlacement !== 'rear') props.engineGroup = 'radiator';
      if (i >= rear - 1 && (k === 3 || k === 4) && layout.enginePlacement === 'rear') props.engineGroup = 'radiator';
      const info = addNode(ctx, part, id, positions[i][k], mass(i, k), props);
      ctx.bodyNodes.push(info);
      ids.push(id);
    }
    rings.push(ids);
  }

  // ---- beams ----
  const baseK = (2.2e6 * mat.stiff) / flex;
  const baseDeform = 95000 * mat.strength * crash;
  const strengthOf = (deform: number) => (mat.brittle ? deform * 1.5 : deform * 3.2);
  const zoneFactor = (y: number): { k: number; d: number } => {
    // crush zones ahead of the firewall and behind the rear axle: weaker, progressively stronger toward the cabin
    const fy = ys[firewallIndex];
    if (y < fy) {
      const t = Math.min(1, Math.max(0, (y - ys[front]) / Math.max(0.1, fy - ys[front])));
      return { k: 0.8, d: 0.35 + 0.65 * t * t };
    }
    if (y > cabinRange[1]) {
      const t = Math.min(1, Math.max(0, (ys[rear] - y) / Math.max(0.1, ys[rear] - cabinRange[1])));
      return { k: 0.8, d: 0.4 + 0.6 * t * t };
    }
    return { k: st.cabinStiff, d: st.cabinStrength };
  };
  const glassGroup = `${vid}_glass_break`;
  const inCabin = (y: number) => y >= cabinRange[0] - 0.05 && y <= cabinRange[1] + 0.05;
  const isGreenhouse = (a: string, b: string) => {
    const ka = /^[wt]/.test(a),
      kb = /^[wt]/.test(b);
    return ka && kb && (a.startsWith('t') || b.startsWith('t'));
  };
  const beam = (a: string, b: string, kMul: number, dMul: number, extra: Props = {}) => {
    const pa = ctx.nodes.get(a)!.pos,
      pb = ctx.nodes.get(b)!.pos;
    if (v3.dist(pa, pb) < 0.02) return;
    const y = (pa[1] + pb[1]) / 2;
    const z = zoneFactor(y);
    const deform = Math.round(baseDeform * dMul * z.d);
    const props: Props = {
      beamSpring: Math.round(baseK * kMul * z.k),
      beamDamp: 400,
      beamDeform: deform,
      beamStrength: Math.round(strengthOf(deform)),
      ...extra
    };
    if (inCabin(y) && isGreenhouse(a, b)) {
      props.deformGroup = glassGroup;
      props.deformationTriggerRatio = 0.015;
    }
    part.beam(a, b, props);
  };
  const ladder = chassis['structure.type'] === 'ladder';
  const space = chassis['structure.type'] === 'spaceframe';
  for (let i = 0; i < ys.length; i++) {
    const R = rings[i];
    const isFire = i === firewallIndex;
    // ring perimeter
    for (let k = 0; k < RING_SIZE; k++) beam(R[k], R[(k + 1) % RING_SIZE], 1, k === 7 ? 1.3 : 1);
    // cross members and ring triangulation
    const cross: [number, number, number][] = [
      [0, 6, 0.8],
      [1, 7, 0.8],
      [1, 5, 0.7],
      [2, 6, 0.7],
      [2, 4, 0.6],
      [3, 5, 0.6],
      [1, 6, 1.0],
      [2, 5, 0.8],
      // floor nodes up to the waist on both sides: a flat floor tied only within its own plane has no first-order
      // vertical stiffness (a trampoline that rings after every bump)
      [0, 2, 0.8],
      [7, 5, 0.8],
      [0, 5, 0.6],
      [7, 2, 0.6]
    ];
    for (const [a, b, m] of cross) beam(R[a], R[b], m * (isFire ? 1.3 : 1), isFire ? 1.4 : 1);
    if (i < ys.length - 1) {
      const N = rings[i + 1];
      for (let k = 0; k < RING_SIZE; k++) {
        const rail = k === 0 || k === 1 || k === 6 || k === 7;
        beam(R[k], N[k], rail ? 1.2 : 1, rail ? 1.5 : 1); // longitudinals (floor and sill rows are the rails)
        beam(R[k], N[(k + 1) % RING_SIZE], 0.7, 0.9); // shear diagonals
        beam(R[(k + 1) % RING_SIZE], N[k], 0.7, 0.9);
      }
    }
    if (i < ys.length - 2) {
      const M = rings[i + 2];
      for (const k of [0, 1, 3, 4, 6, 7]) beam(R[k], M[k], 0.6, 1.1); // skip beams: bending stiffness
      if (space) for (const k of [1, 2, 5, 6]) beam(R[k], M[k + 1 < RING_SIZE ? k + 1 : 0], 0.5, 0.9);
    }
  }

  if (ladder) {
    // separate frame rails under the floor, tied to the floor at every station (body-on-frame)
    const railX = Math.max(0.25, Math.min(layout.trackFront, layout.trackRear) / 2 - 0.42);
    for (let i = 0; i < ys.length; i++) {
      for (const s of [1, -1]) {
        const floor = ctx.nodes.get(rings[i][s > 0 ? 0 : 7])!.pos;
        const id = `lr${i}${s > 0 ? 'l' : 'r'}`;
        const info = addNode(ctx, part, id, [s * railX, ys[i], Math.max(0.12, floor[2] - 0.06)], Math.max(2.5, (biwMass * 0.25) / (ys.length * 2)), {
          group,
          collision: true,
          selfCollision: false,
          frictionCoef: 0.5,
          nodeMaterial: '|NM_METAL'
        });
        ctx.bodyNodes.push(info);
      }
      const l = `lr${i}l`,
        r = `lr${i}r`;
      beam(l, r, 1.1, 1.6);
      beam(l, rings[i][0], 0.8, 1.2, { breakGroup: `${vid}_bodymount_${i}` });
      beam(r, rings[i][7], 0.8, 1.2, { breakGroup: `${vid}_bodymount_${i}` });
      beam(l, rings[i][1], 0.6, 1.2);
      beam(r, rings[i][6], 0.6, 1.2);
      if (i > 0) {
        const pl = `lr${i - 1}l`,
          pr = `lr${i - 1}r`;
        beam(pl, l, 1.6, 2.2);
        beam(pr, r, 1.6, 2.2);
        beam(pl, r, 0.7, 1.2);
        beam(pr, l, 0.7, 1.2);
      }
    }
  }

  // ---- collision triangles: outer shell + end caps, wound so the front face points outward ----
  const tri = (a: string, b: string, c: string, outward: Vec3, props: Props) => {
    const pa = ctx.nodes.get(a)!.pos,
      pb = ctx.nodes.get(b)!.pos,
      pc = ctx.nodes.get(c)!.pos;
    const nrm = v3.cross(v3.sub(pb, pa), v3.sub(pc, pa));
    if (v3.len(nrm) < 1e-6) return;
    if (v3.dot(nrm, outward) < 0) part.tri(a, c, b, props);
    else part.tri(a, b, c, props);
  };
  const pointInLoop = (u: number, v: number, loop: [number, number][]) => {
    let inside = false;
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
      const a = loop[i], b = loop[j];
      if (a[1] > v !== b[1] > v && u < ((b[0] - a[0]) * (v - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
  };
  const mirrorLoop = (loop: [number, number][]): [number, number][] => loop.map(([u, v]) => [u, 1 - v]);
  const cutLoops: [number, number][][] = [];
  const removed = new Set(ctx.design.body.removedPanels ?? []);
  for (const cut of ctx.design.body.cuts ?? []) {
    if (removed.has(cut.id)) cutLoops.push(cut.loop);
    if (cut.side === 'LR') {
      if (removed.has(`${cut.id}L`)) cutLoops.push(cut.loop.reduce((s, p) => s + p[1], 0) / cut.loop.length <= 0.5 ? cut.loop : mirrorLoop(cut.loop));
      if (removed.has(`${cut.id}R`)) cutLoops.push(cut.loop.reduce((s, p) => s + p[1], 0) / cut.loop.length <= 0.5 ? mirrorLoop(cut.loop) : cut.loop);
    }
  }
  const inHole = (u: number, v: number, h: BodyHole) => {
    if (h.shape === 'polygon') return !!h.loop?.length && pointInLoop(u, v, h.loop);
    const circumference = Math.max(0.5, 2 * (layout.width + layout.height));
    let x = (u - h.center.u) * layout.length;
    let y = (v - h.center.v) * circumference;
    const a = (-h.rotation * Math.PI) / 180;
    [x, y] = [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
    const [w, height] = h.size.map((q) => Math.max(0.001, q));
    if (h.shape === 'circle') return (x / (w / 2)) ** 2 + (y / (height / 2)) ** 2 <= 1;
    if (h.shape === 'slot') {
      const r = Math.min(w, height) / 2, half = Math.max(w, height) / 2 - r;
      const along = w >= height ? Math.abs(x) : Math.abs(y), across = w >= height ? y : x;
      return (Math.max(0, along - half)) ** 2 + across ** 2 <= r ** 2;
    }
    const radius = Math.min(w, height) * Math.min(1, Math.max(0, h.corner)) / 2;
    const dx = Math.max(0, Math.abs(x) - w / 2 + radius), dy = Math.max(0, Math.abs(y) - height / 2 + radius);
    return Math.abs(x) <= w / 2 && Math.abs(y) <= height / 2 && (radius === 0 || dx * dx + dy * dy <= radius * radius);
  };
  const canonicalRemoved = (id: string, p: Vec3, u: number, v: number) => {
    const sideL = v < 0.5, inCab = p[1] >= layout.cabin.min[1] && p[1] <= layout.cabin.max[1];
    if (id === 'hood') return p[1] >= layout.engineBay.min[1] && p[1] <= layout.engineBay.max[1] && p[2] > layout.floorZ + 0.25;
    if (id === 'trunk') return p[1] >= layout.trunk.min[1] && p[1] <= layout.trunk.max[1] && p[2] > layout.floorZ + 0.2;
    if (id === 'roof') return inCab && v > 0.35 && v < 0.65;
    if (/^door_/.test(id)) return inCab && p[2] > layout.floorZ + 0.12 && (/_L$/.test(id) ? sideL : /_R$/.test(id) ? !sideL : true);
    if (id === 'bumper_F') return u < 0.1;
    if (id === 'bumper_R') return u > 0.9;
    if (/^fender_F/.test(id)) return Math.abs(p[1] - layout.frontAxleY) < layout.wheelRadiusFront * 1.25 && (/_L$/.test(id) ? sideL : !sideL);
    if (/^fender_R/.test(id)) return Math.abs(p[1] - layout.rearAxleY) < layout.wheelRadiusRear * 1.25 && (/_L$/.test(id) ? sideL : !sideL);
    return false;
  };
  const collisionOpening = (ids: string[]) => {
    const p = v3.scale(ids.map((id) => ctx.nodes.get(id)!.pos).reduce((a, b) => v3.add(a, b), [0, 0, 0] as Vec3), 1 / ids.length);
    const uv = surface.project(p);
    if (cutLoops.some((loop) => loop.length >= 3 && pointInLoop(uv.u, uv.v, loop))) return true;
    for (const h of ctx.design.body.holes ?? []) {
      if (inHole(uv.u, uv.v, h) || (h.mirror && inHole(uv.u, 1 - uv.v, h))) return true;
    }
    return [...removed].some((id) => canonicalRemoved(id, p, uv.u, uv.v));
  };
  for (let i = 0; i < ys.length - 1; i++) {
    const R = rings[i],
      N = rings[i + 1];
    const centre = v3.scale(
      [...R, ...N].map((id) => ctx.nodes.get(id)!.pos).reduce((a, b) => v3.add(a, b), [0, 0, 0] as Vec3),
      1 / 16
    );
    for (let k = 0; k < RING_SIZE; k++) {
      const a = R[k],
        b = R[(k + 1) % RING_SIZE],
        c = N[(k + 1) % RING_SIZE],
        d = N[k];
      const q = v3.scale(v3.add(v3.add(ctx.nodes.get(a)!.pos, ctx.nodes.get(b)!.pos), v3.add(ctx.nodes.get(c)!.pos, ctx.nodes.get(d)!.pos)), 0.25);
      const out = v3.sub(q, centre);
      out[1] = 0;
      const props: Props = { group, dragCoef: k === 7 ? 4 : 8, groundModel: 'metal' };
      if (!collisionOpening([a, b, c])) tri(a, b, c, out, props);
      if (!collisionOpening([a, c, d])) tri(a, c, d, out, props);
    }
  }
  for (const [i, dir] of [
    [front, -1],
    [rear, 1]
  ] as const) {
    const R = rings[i];
    for (let k = 1; k < RING_SIZE - 1; k++) if (!collisionOpening([R[0], R[k], R[k + 1]])) tri(R[0], R[k], R[k + 1], [0, dir, 0], { group, dragCoef: 12, groundModel: 'metal' });
  }

  return { part, stations: ys, rings, firewallIndex, cabinRange, glassDeformGroup: glassGroup, group };
}

/** Body nodes in a y-range, handy for mounts. */
export function bodyNodesNear(ctx: BuildCtx, y: number, dy: number): NodeInfo[] {
  return ctx.bodyNodes.filter((n) => Math.abs(n.pos[1] - y) <= dy);
}
