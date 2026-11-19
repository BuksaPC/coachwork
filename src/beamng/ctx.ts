/**
 * Shared build context: geometry helpers, node registry, material tables and the 2000 Hz stability budget.
 */
import type { CarLayout, EngineSpec, TireSpec } from '../core/contracts';
import type { CarDesign, Values } from '../core/design';
import type { Vec3 } from '../core/mesh';
import { resolveParams } from '../core/params';
import { Part, type Props } from './jbeam';
import { chassisParamDefs, drivetrainParamDefs } from './params';

export const DT = 1 / 2000; // BeamNG physics step

export const v3 = {
  add: (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a: Vec3) => Math.hypot(a[0], a[1], a[2]),
  dist: (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]),
  norm: (a: Vec3): Vec3 => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  },
  lerp: (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
};

export const MATERIALS = {
  mild_steel: { stiff: 1.0, strength: 0.8, density: 1.1, brittle: false, panel: 1.0 },
  hss: { stiff: 1.05, strength: 1.25, density: 1.0, brittle: false, panel: 0.95 },
  aluminium: { stiff: 0.85, strength: 0.95, density: 0.68, brittle: false, panel: 0.6 },
  carbon: { stiff: 1.2, strength: 1.6, density: 0.5, brittle: true, panel: 0.35 }
} as const;
export type MaterialKey = keyof typeof MATERIALS;

export const STRUCTURES = {
  monocoque: { mass: 1.0, cabinStiff: 1.0, cabinStrength: 1.3 },
  ladder: { mass: 1.3, cabinStiff: 0.8, cabinStrength: 1.1 },
  spaceframe: { mass: 0.8, cabinStiff: 1.1, cabinStrength: 1.3 },
  tub: { mass: 0.75, cabinStiff: 1.35, cabinStrength: 1.8 }
} as const;
export type StructureKey = keyof typeof STRUCTURES;

export interface NodeInfo {
  id: string;
  pos: Vec3;
  mass: number;
  part: string;
}

export interface BuildCtx {
  vid: string;
  design: CarDesign;
  layout: CarLayout;
  chassis: Values;
  drivetrain: Values;
  tires: { front: TireSpec; rear: TireSpec };
  engines: EngineSpec[];
  /** Every node created so far, by id (all parts). */
  nodes: Map<string, NodeInfo>;
  /** Body structure nodes (for attaching subframes, panels, mounts). */
  bodyNodes: NodeInfo[];
  issues: { level: 'error' | 'warning'; where: string; message: string }[];
  /** Beams that the stability budget must not rescale (springs, dampers, tuning-driven beams). */
  protectedBeams: Set<object>;
  parts: Part[];
}

export function makeCtx(design: CarDesign, layout: CarLayout, tires: { front: TireSpec; rear: TireSpec }, engines: EngineSpec[]): BuildCtx {
  return {
    vid: design.meta.vehicleId,
    design,
    layout,
    chassis: resolveParams(chassisParamDefs, design.chassis),
    drivetrain: resolveParams(drivetrainParamDefs, design.drivetrain),
    tires,
    engines,
    nodes: new Map(),
    bodyNodes: [],
    issues: [],
    protectedBeams: new Set(),
    parts: []
  };
}

/** Adds a node to a part and the registry. Throws on duplicate ids (a generator bug). */
export function addNode(ctx: BuildCtx, part: Part, id: string, pos: Vec3, mass: number, props: Props = {}): NodeInfo {
  if (ctx.nodes.has(id)) throw new Error(`beamng: duplicate node id ${id}`);
  const p: Vec3 = [pos[0], pos[1], Math.max(0.03, pos[2])];
  part.node(id, p, { nodeWeight: Math.round(mass * 1000) / 1000, ...props });
  const info = { id, pos: p, mass, part: part.name };
  ctx.nodes.set(id, info);
  return info;
}

/** k nearest nodes from a list, skipping ones closer than minDist (avoids near-zero-length beams). */
export function nearest(list: NodeInfo[], p: Vec3, k: number, minDist = 0.02, exclude: Set<string> = new Set()): NodeInfo[] {
  return list
    .filter((n) => !exclude.has(n.id))
    .map((n) => ({ n, d: v3.dist(n.pos, p) }))
    .filter((x) => x.d >= minDist)
    .sort((a, b) => a.d - b.d)
    .slice(0, k)
    .map((x) => x.n);
}

/**
 * Picks `k` attachment nodes that are well spread (not collinear/coplanar with p), so a node tied to them is fully
 * constrained. Greedy: nearest first, then prefer candidates that add a new direction.
 */
export function anchors(list: NodeInfo[], p: Vec3, k: number, exclude: Set<string> = new Set()): NodeInfo[] {
  const cands = nearest(list, p, Math.max(14, k * 4), 0.04, exclude);
  const out: NodeInfo[] = [];
  const dirs: Vec3[] = [];
  for (const c of cands) {
    if (out.length >= k) break;
    const d = v3.norm(v3.sub(c.pos, p));
    if (dirs.some((e) => Math.abs(v3.dot(e, d)) > 0.94)) continue;
    if (dirs.length === 2) {
      const nrm = v3.norm(v3.cross(dirs[0], dirs[1]));
      if (Math.abs(v3.dot(nrm, d)) < 0.12 && out.length === 2 && cands.length > 3) continue;
    }
    out.push(c);
    dirs.push(d);
  }
  for (const c of cands) if (out.length < k && !out.includes(c)) out.push(c);
  return out;
}

export const sideSign = (side: 'L' | 'R') => (side === 'L' ? 1 : -1);
export const sfx = (side: 'L' | 'R') => (side === 'L' ? 'l' : 'r');

/** Per-node 3×3 stiffness/damping estimate used by the stability budget and by lint. */
export interface StabilityBeam {
  a: string;
  b: string;
  k: number;
  c: number;
}

/**
 * Stability index per node for explicit integration at dt: s = (dt²·λk + 2·dt·λc) / 4 where λ are the largest
 * eigenvalues of Σ k·(1/mi + 1/mj)·u·uᵀ (and the same for damping). s ≥ 1 diverges; we aim for s ≤ ~0.35.
 */
export function stabilityIndex(nodes: Map<string, { pos: Vec3; mass: number }>, beams: StabilityBeam[], dt = DT): Map<string, number> {
  const K = new Map<string, number[]>();
  const C = new Map<string, number[]>();
  const acc = (m: Map<string, number[]>, id: string, w: number, u: Vec3) => {
    let a = m.get(id);
    if (!a) m.set(id, (a = [0, 0, 0, 0, 0, 0, 0, 0, 0]));
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) a[i * 3 + j] += w * u[i] * u[j];
  };
  for (const b of beams) {
    const na = nodes.get(b.a),
      nb = nodes.get(b.b);
    if (!na || !nb) continue;
    const L = v3.dist(na.pos, nb.pos);
    if (L < 1e-6) continue;
    const u = v3.scale(v3.sub(nb.pos, na.pos), 1 / L);
    const inv = 1 / na.mass + 1 / nb.mass;
    acc(K, b.a, b.k * inv, u);
    acc(K, b.b, b.k * inv, u);
    acc(C, b.a, b.c * inv, u);
    acc(C, b.b, b.c * inv, u);
  }
  const out = new Map<string, number>();
  for (const id of new Set([...K.keys(), ...C.keys()])) {
    const lk = lambdaMax(K.get(id));
    const lc = lambdaMax(C.get(id));
    out.set(id, (dt * dt * lk + 2 * dt * lc) / 4);
  }
  return out;
}

function lambdaMax(m?: number[]): number {
  if (!m) return 0;
  let v: Vec3 = [0.577, 0.577, 0.577];
  let lam = 0;
  for (let it = 0; it < 30; it++) {
    const w: Vec3 = [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
    lam = v3.len(w);
    if (lam < 1e-12) return 0;
    v = v3.scale(w, 1 / lam);
  }
  return lam;
}

/**
 * Rescales stiffness/damping of unprotected beams so every node stays under `target` stability index. Each beam is
 * scaled by the smaller factor of its two nodes; two passes converge in practice.
 */
export function applyStabilityBudget(ctx: BuildCtx, target = 0.32): { scaled: number } {
  const nodes = new Map<string, { pos: Vec3; mass: number }>();
  for (const n of ctx.nodes.values()) nodes.set(n.id, n);
  let scaled = 0;
  const all = ctx.parts.flatMap((p) => [...p.beams, ...p.hydros]);
  const val = (x: unknown) => (typeof x === 'number' ? x : 0);
  for (let pass = 0; pass < 3; pass++) {
    const sb: StabilityBeam[] = all.map((b) => ({
      a: b.a,
      b: b.b,
      k: Math.max(val(b.props.beamSpring), val(b.props.beamLimitSpring) * (b.props.beamType === '|BOUNDED' ? 1 : 0)),
      c: Math.max(val(b.props.beamDamp), val(b.props.beamDampRebound), val(b.props.beamLimitDamp))
    }));
    const s = stabilityIndex(nodes, sb);
    let changed = false;
    for (const b of all) {
      if (ctx.protectedBeams.has(b)) continue;
      const f = Math.min(target / Math.max(s.get(b.a) ?? 0, 1e-9), target / Math.max(s.get(b.b) ?? 0, 1e-9), 1);
      if (f < 0.999) {
        for (const key of ['beamSpring', 'beamDamp', 'beamLimitSpring', 'beamLimitDamp', 'beamDampRebound']) {
          const x = b.props[key];
          if (typeof x === 'number') b.props[key] = Math.max(1, Math.round(x * f));
        }
        scaled++;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return { scaled };
}

export function engineSpecOf(ctx: BuildCtx, i: number): EngineSpec {
  return ctx.engines[i];
}

export const round = (v: number, d = 1000) => Math.round(v * d) / d;
