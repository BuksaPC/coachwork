/**
 * Installed fixtures as removable parts: every fixture category gets its own slot `<id>_fx_<category>` with the
 * installed fixtures as the default part (and BeamNG's usual "empty" choice), so players can remove them in the
 * parts menu. Aero pieces (spoilers, splitters, canards, diffusers, skirts, flares, bars) get their own small node
 * box with breakable mounts so they can be knocked off; other fixtures (lights, badges, grilles, ...) flex with the
 * nearest body/panel group and only move their flexbody rows into the fixture part.
 */
import { addFixtureLights } from './lights';
import { instanceOfMesh } from '../parts/light-meshes';
import type { FixtureInstance } from '../core/design';
import type { MeshData, Vec3 } from '../core/mesh';
import { meshBounds } from '../core/mesh';
import { fixtureCategoryOf } from '../parts/catalog';
import { MATERIALS, addNode, anchors, v3, type BuildCtx, type MaterialKey, type NodeInfo } from './ctx';
import type { PanelBuild } from './panels';
import { activeModeOf, addActiveWing } from './activeaero';
import { FLT_MAX, Part, type JTri, type Props } from './jbeam';
import { fixtureAero, rearShareAt, type FixtureAero } from '../analysis/aero';

export interface AeroBox {
  type: string;
  tris: JTri[];
  /** Part of the fixture's analysis drag/lift area carried by this box. */
  target: FixtureAero;
}
/** Incidence (deg) of the box top face; the trailing edge is raised, which gives downforce. Only a model of the effect, see docs. */
function incidenceDeg(type: string, v: Record<string, unknown>): number {
  const a = type === 'spoiler' ? v.angle : type === 'diffuser' ? v.angle : undefined;
  const d = typeof a === 'number' && Number.isFinite(a) ? a : type === 'spoiler' ? 8 : type === 'diffuser' ? 10 : type === 'splitter' ? 8 : 10;
  return Math.min(25, Math.max(6, d));
}

export interface FixtureBuild {
  part: Part;
  slot: string;
  category: string;
  /** First breakable aero group in this category (null if all meshes use existing skin groups). */
  group: string | null;
  meshes: Set<string>;
  /** Physical group per mesh, including independently attached mirrored halves. */
  groupOf: Map<string, string>;
  /** Meshes that get their own breakable node box (aero). */
  aeroMeshes: Set<string>;
  /** Aero boxes (one per attached half) with the analysis share they must reproduce; calibrated in aero.ts. */
  aeroBoxes: AeroBox[];
}

const BREAKABLE = /spoiler|wing|splitter|canard|diffuser|skirt|flare|bull_bar|roof_rack|light_bar|lip/;

export const safeId = (s: string) => s.toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/_+/g, '_').slice(0, 40);

/** Instance owning a fixture mesh (fx_<instanceId>_...), longest id first so prefixes can't collide. */
export function fixtureOfMesh(fixtures: FixtureInstance[], meshName: string): FixtureInstance | undefined {
  return instanceOfMesh(fixtures, meshName);
}

/** Rear-axle share of a fixture from where its meshes actually sit. */
export function fixtureRearShare(ms: MeshData[], layout: { frontAxleY: number; rearAxleY: number }): number | undefined {
  if (!ms.length) return undefined;
  const b = meshBounds(ms);
  return rearShareAt((b.min[1] + b.max[1]) / 2, layout.frontAxleY, layout.rearAxleY);
}

export function buildFixtures(ctx: BuildCtx, meshes: MeshData[], panels: PanelBuild[] = [], bodyGroup = `${ctx.vid}_body`): FixtureBuild[] {
  const fixtures = ctx.design.fixtures ?? [];
  if (!fixtures.length) return [];
  // Use the actual exported skin rather than catalogue type or saved anchor: free offsets may put a grille on
  // a door, and panel nodes are deliberately inset from (and much sparser than) their visible mesh.
  const panelOf = new Map(panels.map((p) => [p.partName, p]));
  const skin = meshes.filter((m) => !m.prop && !fixtureOfMesh(fixtures, m.name) && (m.part === 'body' || panelOf.has(m.part)));
  const attachment = (ms: MeshData[]): { group: string; nodes: NodeInfo[] } => {
    const b = meshBounds(ms), center = v3.scale(v3.add(b.min, b.max), 0.5);
    let best = Infinity, panel: PanelBuild | undefined;
    for (const m of skin) {
      const distance = distanceToMesh(center, m);
      // Prefer a real panel at coincident seams/overlapping legacy body skins.
      if (distance < best - 1e-7 || (Math.abs(distance - best) <= 1e-7 && panelOf.has(m.part))) {
        best = distance;
        panel = panelOf.get(m.part);
      }
    }
    return panel ? { group: panel.group, nodes: panel.part.nodes.map((n) => ctx.nodes.get(n.id)!).filter(Boolean) }
      : { group: bodyGroup, nodes: ctx.bodyNodes };
  };
  const byCat = new Map<string, { inst: FixtureInstance; meshes: MeshData[] }[]>();
  for (const inst of fixtures) {
    const own = meshes.filter((m) => fixtureOfMesh(fixtures, m.name) === inst);
    if (!own.length) continue;
    const cat = safeId(fixtureCategoryOf(inst) ?? inst.type);
    if (!byCat.has(cat)) byCat.set(cat, []);
    byCat.get(cat)!.push({ inst, meshes: own });
  }
  const out: FixtureBuild[] = [];
  const mat = MATERIALS[ctx.chassis['structure.material'] as MaterialKey] ?? MATERIALS.hss;
  const crash = ctx.chassis['structure.crashStrength'] as number;
  for (const [cat, list] of byCat) {
    const slot = `${ctx.vid}_fx_${cat}`;
    const part = new Part(slot, slot, { name: `${cat.replace(/_/g, ' ')} (installed)`, authors: ctx.design.meta.author || 'Coachwork', value: 200 });
    const fb: FixtureBuild = { part, slot, category: cat, group: null, meshes: new Set(), aeroMeshes: new Set(), aeroBoxes: [], groupOf: new Map() };
    for (const { inst, meshes: ms } of list) {
      for (const m of ms) fb.meshes.add(m.name);
      const breakable = inst.type === 'bumper' || ms.some((m) => m.part === 'aero') || BREAKABLE.test(inst.type) || BREAKABLE.test(cat);
      // Attach each mirrored half independently; aero additionally gets one node box per half.
      const halves = inst.mirror ? [ms.filter((m) => !m.name.startsWith(`fx_${inst.id}_m_`)), ms.filter((m) => m.name.startsWith(`fx_${inst.id}_m_`))] : [ms];
      halves.forEach((h, hi) => {
        if (!h.length) return;
        const mount = attachment(h);
        if (!breakable) {
          addFixtureLights({ ...ctx, bodyNodes: mount.nodes }, part, h);
          for (const m of h) fb.groupOf.set(m.name, mount.group);
          return;
        }
        const group = `${slot}_${safeId(inst.id)}${hi ? '_m' : ''}`;
        const shared = fixtureAero(inst, ctx.layout.width, fixtureRearShare(ms, ctx.layout));
        const nHalves = halves.filter((x) => x.length).length;
        const target = { dCdA: shared.dCdA / nHalves, clAFront: shared.clAFront / nHalves, clARear: shared.clARear / nHalves };
        const tris: JTri[] = [];
        const boxIds = aeroBox(ctx, part, group, h, mount.nodes, mat.strength * crash, mat.panel, tris, target.clAFront + target.clARear > 0 ? incidenceDeg(inst.type, inst.values) : 0);
        if (shared.dCdA + shared.clAFront + shared.clARear > 0) fb.aeroBoxes.push({ type: inst.type, tris, target });
        addFixtureLights({ ...ctx, bodyNodes: boxIds.map((id) => ctx.nodes.get(id)!) }, part, h);
        if (/spoiler|wing/.test(inst.type)) addActiveWing(ctx, part, safeId(inst.id), activeModeOf(inst.values.active), group, boxIds);
        for (const m of h) fb.aeroMeshes.add(m.name);
        fb.group = fb.group ?? group;
        for (const m of h) fb.groupOf.set(m.name, group);
      });
    }
    out.push(fb);
  }
  return out;
}

export function groupOfFixtureMesh(fb: FixtureBuild, mesh: string): string | null {
  return fb.groupOf.get(mesh) ?? null;
}

/** Eight nodes on the (slightly shrunk) bounds of the piece, braced into a rigid box, mounted with breakable beams. */
function aeroBox(ctx: BuildCtx, part: Part, group: string, ms: MeshData[], mountNodes: NodeInfo[], strength: number, density: number, triOut: JTri[], tiltDeg: number): string[] {
  const b = meshBounds(ms);
  const min: Vec3 = [...b.min],
    max: Vec3 = [...b.max];
  for (let k = 0; k < 3; k++) {
    const c = (min[k] + max[k]) / 2;
    const half = Math.max(0.03, ((max[k] - min[k]) / 2) * 0.9);
    min[k] = c - half;
    max[k] = c + half;
  }
  const ext = v3.sub(max, min);
  const area = Math.max(ext[0] * ext[1], ext[0] * ext[2], ext[1] * ext[2]);
  const massKg = Math.max(2, (2 + area * 12) * Math.max(0.4, density));
  const ids: string[] = [];
  let i = 0;
  for (const x of [min[0], max[0]])
    for (const y of [min[1], max[1]])
      for (const z of [min[2], max[2]]) {
        const id = `fx${hash(group)}_${i++}`;
        // tilt the top face: trailing edge (+y, rearward) up, leading edge down, about the box centre
        const tilt = z === max[2] && tiltDeg > 0 ? (y === max[1] ? 0.5 : -0.5) * (max[1] - min[1]) * Math.tan((tiltDeg * Math.PI) / 180) : 0;
        addNode(ctx, part, id, [x, y, z + tilt], Math.max(1, massKg / 8), { group, collision: true, selfCollision: true, frictionCoef: 0.5, nodeMaterial: '|NM_PLASTIC' });
        ids.push(id);
      }
  const rigid: Props = { beamSpring: 801000, beamDamp: 200, beamDeform: Math.round(8000 * strength), beamStrength: FLT_MAX };
  for (let a = 0; a < ids.length; a++) for (let c = a + 1; c < ids.length; c++) part.beam(ids[a], ids[c], rigid);
  // Mount damping is high on purpose: a long rigid skirt on stiff, lightly damped mounts rings the drivetrain (0.58 -> 0.41 m/s at 2.5 s).
  // Mount the four nodes nearest the supporting panel/body; breakable so the piece can be knocked off.
  // Anchor only to body nodes close to the piece (a skirt must not be tied up to roof/window nodes across the cabin):
  // grow the search margin until at least 4 candidates fall inside the box bounds plus that margin.
  let local = mountNodes;
  for (const margin of [0.12, 0.2, 0.3, 0.45]) {
    local = mountNodes.filter((n) => n.pos.every((c, k) => c >= min[k] - margin && c <= max[k] + margin));
    if (local.length >= 4 && !degenerateMount(local, ext)) break;
  }
  if (local.length < 4) local = mountNodes;
  const near = [...ids].sort((p, q) => distToNodes(ctx.nodes.get(p)!.pos, local) - distToNodes(ctx.nodes.get(q)!.pos, local)).slice(0, 4);
  for (const id of near)
    for (const t of anchors(local, ctx.nodes.get(id)!.pos, 3))
      part.beam(id, t.id, { beamSpring: 601000, beamDamp: 800, beamDeform: Math.round(6000 * strength), beamStrength: Math.round(14000 * strength), breakGroup: `${group}_mount` });
  // top face collides and has drag
  const top = ids.filter((_, k) => k % 2 === 1); // z = max
  const [p0, p1, p2, p3] = [top[0], top[1], top[3], top[2]];
  part.tri(p0, p2, p1, { group, dragCoef: 10, groundModel: 'metal' });
  part.tri(p0, p3, p2, { group, dragCoef: 10, groundModel: 'metal' });
  triOut.push(...part.triangles.slice(-2));
  return ids;
}

/** True when the candidates are (nearly) collinear along the piece's long axis, so mounts to them would only form a hinge. */
function degenerateMount(nodes: NodeInfo[], ext: Vec3): boolean {
  const long = ext.indexOf(Math.max(...ext));
  return [0, 1, 2].filter((k) => k !== long).some((k) => {
    const cs = nodes.map((n) => n.pos[k]);
    return Math.max(...cs) - Math.min(...cs) < 0.1 && ext[long] > 0.5;
  });
}

function distToNodes(p: Vec3, nodes: NodeInfo[]): number {
  let d = Infinity;
  for (const n of nodes) d = Math.min(d, v3.dist(n.pos, p));
  return d;
}

/** Squared point-to-triangle distance, including edges and degenerate triangles. No three.js in generators. */
function distanceToMesh(p: Vec3, mesh: MeshData): number {
  const vertex = (i: number): Vec3 => [mesh.positions[i * 3], mesh.positions[i * 3 + 1], mesh.positions[i * 3 + 2]];
  const edgeDistance = (a: Vec3, b: Vec3) => {
    const ab = v3.sub(b, a), length = v3.dot(ab, ab);
    const t = length ? Math.max(0, Math.min(1, v3.dot(v3.sub(p, a), ab) / length)) : 0;
    const delta = v3.sub(p, v3.add(a, v3.scale(ab, t)));
    return v3.dot(delta, delta);
  };
  let distance = Infinity;
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const a = vertex(mesh.indices[i]), b = vertex(mesh.indices[i + 1]), c = vertex(mesh.indices[i + 2]);
    const ab = v3.sub(b, a), ac = v3.sub(c, a), ap = v3.sub(p, a);
    const aa = v3.dot(ab, ab), cc = v3.dot(ac, ac), cross = v3.dot(ab, ac);
    const det = aa * cc - cross * cross;
    if (det > 1e-16) {
      const u = (cc * v3.dot(ap, ab) - cross * v3.dot(ap, ac)) / det;
      const v = (aa * v3.dot(ap, ac) - cross * v3.dot(ap, ab)) / det;
      if (u >= 0 && v >= 0 && u + v <= 1) {
        const delta = v3.sub(ap, v3.add(v3.scale(ab, u), v3.scale(ac, v)));
        distance = Math.min(distance, v3.dot(delta, delta));
        continue;
      }
    }
    distance = Math.min(distance, edgeDistance(a, b), edgeDistance(b, c), edgeDistance(c, a));
  }
  return distance;
}

function hash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h.toString(36);
}
