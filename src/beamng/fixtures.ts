/**
 * Installed fixtures as removable parts: every fixture category gets its own slot `<id>_fx_<category>` with the
 * installed fixtures as the default part (and BeamNG's usual "empty" choice), so players can remove them in the
 * parts menu. Aero pieces (spoilers, splitters, canards, diffusers, skirts, flares, bars) get their own small node
 * box with breakable mounts so they can be knocked off; other fixtures (lights, badges, grilles, ...) flex with the
 * body and only move their flexbody rows into the fixture part.
 */
import { addFixtureLights } from './lights';
import { instanceOfMesh } from '../parts/light-meshes';
import type { FixtureInstance } from '../core/design';
import type { MeshData, Vec3 } from '../core/mesh';
import { meshBounds } from '../core/mesh';
import { fixtureCategoryOf } from '../parts/catalog';
import { MATERIALS, addNode, anchors, v3, type BuildCtx, type MaterialKey } from './ctx';
import { activeModeOf, addActiveWing } from './activeaero';
import { FLT_MAX, Part, type Props } from './jbeam';

export interface FixtureBuild {
  part: Part;
  slot: string;
  category: string;
  /** Node group the category's breakable aero meshes use (null: they flex with the body). */
  group: string | null;
  meshes: Set<string>;
  /** Meshes that get their own breakable node box (aero). */
  aeroMeshes: Set<string>;
}

const BREAKABLE = /spoiler|wing|splitter|canard|diffuser|skirt|flare|bull_bar|roof_rack|light_bar|lip/;

export const safeId = (s: string) => s.toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/_+/g, '_').slice(0, 40);

/** Instance owning a fixture mesh (fx_<instanceId>_...), longest id first so prefixes can't collide. */
export function fixtureOfMesh(fixtures: FixtureInstance[], meshName: string): FixtureInstance | undefined {
  return instanceOfMesh(fixtures, meshName);
}

export function buildFixtures(ctx: BuildCtx, meshes: MeshData[]): FixtureBuild[] {
  const fixtures = ctx.design.fixtures ?? [];
  if (!fixtures.length) return [];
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
    const fb: FixtureBuild = { part, slot, category: cat, group: null, meshes: new Set(), aeroMeshes: new Set() };
    for (const { inst, meshes: ms } of list) {
      for (const m of ms) fb.meshes.add(m.name);
      const breakable = ms.some((m) => m.part === 'aero') || BREAKABLE.test(inst.type) || BREAKABLE.test(cat);
      addFixtureLights(ctx, part, ms);
      if (!breakable) continue;
      // one node box per mirrored half: split meshes by side of the centreline when the instance is mirrored
      const halves = inst.mirror ? [ms.filter((m) => !m.name.startsWith(`fx_${inst.id}_m_`)), ms.filter((m) => m.name.startsWith(`fx_${inst.id}_m_`))] : [ms];
      halves.forEach((h, hi) => {
        if (!h.length) return;
        const group = `${slot}_${safeId(inst.id)}${hi ? '_m' : ''}`;
        const boxIds = aeroBox(ctx, part, group, h, mat.strength * crash, mat.panel);
        if (/spoiler|wing/.test(inst.type)) addActiveWing(ctx, part, safeId(inst.id), activeModeOf(inst.values.active), group, boxIds);
        for (const m of h) fb.aeroMeshes.add(m.name);
        fb.group = fb.group ?? group;
        (fb as FixtureBuild & { groupOf?: Map<string, string> }).groupOf ??= new Map();
        for (const m of h) (fb as FixtureBuild & { groupOf: Map<string, string> }).groupOf.set(m.name, group);
      });
    }
    out.push(fb);
  }
  return out;
}

export function groupOfFixtureMesh(fb: FixtureBuild, mesh: string): string | null {
  return (fb as FixtureBuild & { groupOf?: Map<string, string> }).groupOf?.get(mesh) ?? null;
}

/** Eight nodes on the (slightly shrunk) bounds of the piece, braced into a rigid box, mounted with breakable beams. */
function aeroBox(ctx: BuildCtx, part: Part, group: string, ms: MeshData[], strength: number, density: number): string[] {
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
        addNode(ctx, part, id, [x, y, z], Math.max(1, massKg / 8), { group, collision: true, selfCollision: true, frictionCoef: 0.5, nodeMaterial: '|NM_PLASTIC' });
        ids.push(id);
      }
  const rigid: Props = { beamSpring: 801000, beamDamp: 200, beamDeform: Math.round(8000 * strength), beamStrength: FLT_MAX };
  for (let a = 0; a < ids.length; a++) for (let c = a + 1; c < ids.length; c++) part.beam(ids[a], ids[c], rigid);
  // mount the four nodes nearest the body; breakable so the piece can be knocked off
  const near = [...ids].sort((p, q) => distToBody(ctx, p) - distToBody(ctx, q)).slice(0, 4);
  for (const id of near)
    for (const t of anchors(ctx.bodyNodes, ctx.nodes.get(id)!.pos, 3))
      part.beam(id, t.id, { beamSpring: 601000, beamDamp: 300, beamDeform: Math.round(6000 * strength), beamStrength: Math.round(14000 * strength), breakGroup: `${group}_mount` });
  // top face collides and has drag
  const top = ids.filter((_, k) => k % 2 === 1); // z = max
  const [p0, p1, p2, p3] = [top[0], top[1], top[3], top[2]];
  part.tri(p0, p2, p1, { group, dragCoef: 10, groundModel: 'metal' });
  part.tri(p0, p3, p2, { group, dragCoef: 10, groundModel: 'metal' });
  return ids;
}

function distToBody(ctx: BuildCtx, id: string): number {
  const p = ctx.nodes.get(id)!.pos;
  let d = Infinity;
  for (const n of ctx.bodyNodes) d = Math.min(d, v3.dist(n.pos, p));
  return d;
}

function hash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h.toString(36);
}
