import { engineBayStructure, panelStructure, windowTrim } from '../parts/panel-structure';
import { thickenSheet } from '../parts/sheet-metal';
import { pocketMeshGrid, recessMaterial, recessProfile } from './recesses';
import { fixtureFrame } from '../parts/fixture-transform';
import { fixtureBodyOps, footprintRegion, integratedFixture } from '../parts/body-integration';
import { fixtureIsCutAway } from '../parts/fixtures';
/**
 * Body module: a subdivision-surface car body driven by sliders and freeform sculpt, split into panels.
 *
 * Public API: BODY_TYPES, bodyParamDefs, bodyPreset(type), buildBody(design, opts?), applyBrush(design, body, stroke),
 * moveCagePoints(design, body, indices, delta, symmetric), defaultCuts(design), BrushKind, BrushStroke.
 * See docs/body.md.
 */
import type { BodyResult, BodySurface, CarLayout, PanelInfo } from '../core/contracts';
import type { BodyHole, CarDesign, PanelCut, SculptLayer } from '../core/design';
import type { MeshData, Vec3 } from '../core/mesh';
import { constrainTub, tubHalfWidth } from './open-wheel';
import { NS, RING } from './cage';
import { buildShape, SCULPT_LEVEL, TOPOLOGY, type ShapeBuild } from './build';
import { computeLayout } from './layout';
import { buildMeshes, type GlassPane, type Op, type Region } from './mesher';
import { computeLayout2D, expandCuts, partName, Probe } from './panels';
import { brush, moveCage, type BrushStroke } from './sculpt';
import { makeSurface } from './surface';
import { pushClear } from './grid';
import { holeLoops, holeOutline, localOutline } from './holes';
import { movePillar, pillarHandles, type PillarHandle } from './pillars';

export { ERA_STYLES, ERA_DEFS, applyEraStyle, eraOf, type EraStyle } from './era';
export { BODY_TYPES, bodyParamDefs, bodyPreset, TAIL_TYPES } from './params';
export type { BrushKind, BrushStroke } from './sculpt';
export { TOPOLOGY as SCULPT_TOPOLOGY } from './build';
export { CREASE_MODES, countFolds, creaseVertices, morphSelection, nearestFeature, snapToFeature, FEATURES, editSelection, selectionDomain, selectionRing, smartSelect, softWeights, transformSelection, visibleVertex } from './select-morph';
export type { Feature, FalloffCurve, MorphTransform, SelectionTool } from './select-morph';
export { LINE_PRESETS, createBodyLine } from './lines';
export { combineSculpt, saveMorph } from './sculpt-layers';
export { holeOutline, movePillar, pillarHandles };
export type { PillarHandle };

export interface BuildBodyOptions {
  /** Preview L2 / export L3 (High L4); active crisp lines promote these to L3 / L4. */
  quality?: 'preview' | 'export';
}

// level-2 shape data behind a BodyResult, reused by the brushes
const cache = new WeakMap<BodyResult, ShapeBuild>();

function probeFor(sb: ShapeBuild): Probe {
  const { U, V, us, vs } = sb.grid;
  return new Probe({ U, V, pos: sb.base, nrm: sb.grid.nrm, us, vs }, sb.cage.info);
}

/** Default panel cut lines of the design (doors, hood, trunk/hatch/tailgate, bumpers, front fenders). */
export function defaultCuts(design: CarDesign): PanelCut[] {
  const sb = buildShape({ ...design, body: { ...design.body, sculpt: { topology: '', offsets: {} }, morphs: [] } }, SCULPT_LEVEL);
  return computeLayout2D(probeFor(sb), null, design.body.blueprint).cuts;
}

export function buildBody(design: CarDesign, opts: BuildBodyOptions = {}): BodyResult {
  const fineLines = design.body.lines?.some((l) => l.visible && l.profile === 'crisp' && l.depth !== 0 && l.points.length > 1);
  const detailed = fineLines || design.fixtures.some(integratedFixture) || design.body.holes?.some((h) => h.recess);
  const adaptive = opts.quality === 'export' && design.body.values['surface.adaptiveExport'] === true;
  const level = adaptive ? 4 : opts.quality === 'export' ? SCULPT_LEVEL + (design.exportQuality === 'high' || fineLines ? 2 : 1) : SCULPT_LEVEL + (fineLines ? 1 : 0);
  const sb = buildShape(design, level);
  const warnings = [...sb.warnings];
  const userCuts = Array.isArray(design.body.cuts) && design.body.cuts.length ? design.body.cuts : null;
  const l2 = computeLayout2D(probeFor(sb), userCuts, design.body.blueprint);
  const cuts = expandCuts(l2.used);
  const probe = probeFor(sb);
  const removed = new Set(Array.isArray(design.body.removedPanels) ? design.body.removedPanels : []);
  const panes: GlassPane[] = l2.panes.filter((p) => !removed.has(p.part));
  const ops: Op[] = [];
  for (const op of l2.ops) {
    if (op.type === 'panel' && removed.has(op.part)) {
      ops.push({ type: 'hole', region: op.region, sealDepth: Math.max(0.025, op.depth * 2), sealMaterial: 'trim_black', name: `removed_${safeId(op.part)}_flange` });
      // no inner pane: a removed panel leaves an open aperture (only the narrow return flange), so whatever lies
      // below (engine bay, cabin) stays visible instead of a lid across the opening
    } else ops.push(op);
  }
  const surface = makeSurface(sb.grid, null as unknown as CarLayout);
  surface.layout = computeLayout(sb.cage.info, sb.grid, surface);
  const customOps: Op[] = [];
  for (const hole of validHoles(design.body.holes)) {
    const loops = holeLoops(hole, (u, v) => [probe.coordAt(u, v, 0), probe.coordAt(u, v, 1), probe.coordAt(u, v, 2)]);
    const region: Region = { loops };
    const rim = clampFinite(hole.rim, 0.004, 0.2, 0.02);
    if (hole.recess) {
      const frame = fixtureFrame(surface, hole.center.u, hole.center.v, hole.rotation);
      // Hole outlines use U along length and V around the section, unlike fixture XY.
      for (let i = 0; i < loops.length; i++) {
        const mirrored = i > 0;
        const fr = mirrored ? fixtureFrame(surface, hole.center.u, 1 - hole.center.v, -hole.rotation) : frame;
        const face = hole.recess.faceLocal && hole.shape !== 'polygon';
        const pocketRegion = face ? footprintRegion(surface, fr, [localOutline(hole)], hole.size[0], hole.size[1]) : { loops: [loops[i]] };
        customOps.push({ type: 'recess', name: `pocket_${safeId(hole.id)}${mirrored ? '_m' : ''}`, region: pocketRegion, material: recessMaterial(hole.recess.material), ...recessProfile(fr, face ? hole.size : [hole.size[1], hole.size[0]], hole.recess) });
      }
      continue;
    }
    customOps.push({ type: 'hole', region, sealDepth: rim, sealMaterial: 'metal_bare', name: `hole_${safeId(hole.id)}_rim` });
    panes.push({ name: `hole_${safeId(hole.id)}_inner`, part: 'body', region, overlap: -0.002, inset: rim + 0.035, material: 'trim_black' });
  }
  const pocketOps = customOps.filter((op) => op.type === 'recess');
  customOps.splice(0, customOps.length, ...customOps.filter((op) => op.type !== 'recess'));
  const firstPanel = ops.findIndex((op) => op.type === 'panel');
  if (firstPanel < 0) ops.push(...customOps);
  else ops.splice(firstPanel, 0, ...customOps);
  const physicsOps = [...ops], physicsPanes = [...panes];
  const integrated = fixtureBodyOps(design, surface, (a) => fixtureIsCutAway({ ...design, body: { ...design.body, cuts } }, surface, a));
  const firstRecess = ops.findIndex((op) => op.type === 'recess');
  ops.splice(firstRecess < 0 ? ops.length : firstRecess, 0, ...pocketOps, ...integrated.ops);
  panes.push(...integrated.panes);
  const rawBudget = Number(design.body.values['surface.triangleBudget'] ?? 240000);
  const triangleBudget = Number.isFinite(rawBudget) ? Math.max(200000, Math.min(1000000, rawBudget)) : 240000;
  const meshed = buildMeshes(detailed && opts.quality !== 'export' && !fineLines ? pocketMeshGrid(sb.grid, surface) : sb.grid, ops, panes, 'body', adaptive ? { triangleBudget } : undefined);
  const { meshes } = meshed;
  if (meshed.adaptive?.minimumExceeded) warnings.push(`Adaptive body triangle budget ${triangleBudget} is below the minimum required ${meshed.adaptive.triangles} triangles (including cut-outs, glass and flanges). Increase the budget.`);
  // cut points interpolate along cell edges and can dip a few mm into a tyre near the arch: clear them too
  for (const m of meshes) {
    if (sb.cage.info.openWheels) constrainTub(m.positions, tubHalfWidth(sb.cage.info.values, design.wheels));
    pushClear(m.positions, sb.cage.info.arches);
  }
  if (sb.cage.info.openWheels && removed.has(surface.layout.enginePlacement === 'front' ? 'hood' : 'trunk')) surface.layout.exposedEngine = true;
  // Cosmetic depth must not change a panel's physical bounds, mass or hinge anchors.
  const physicalMeshes = detailed ? buildMeshes(sb.grid, physicsOps, physicsPanes).meshes : meshes;
  if (detailed) for (const m of physicalMeshes) {
    if (sb.cage.info.openWheels) constrainTub(m.positions, tubHalfWidth(sb.cage.info.values, design.wheels));
    pushClear(m.positions, sb.cage.info.arches);
  }
  const panels = panelInfos(cuts, physicalMeshes, surface.pointAt);
  // Keep PanelInfo based on the original outer surfaces: cosmetic inner stampings
  // must not move the existing JBeam nodes, hinges or change panel mass.
  const panelIds = new Set(panels.map(p => p.id));
  const bumpers = new Set(cuts.filter(c => c.kind === 'bumper_front' || c.kind === 'bumper_rear').map(c => c.id));
  for (let i = 0; i < meshes.length; i++) {
    let m = meshes[i];
    if (!panelIds.has(m.part) || m.material.startsWith('glass') || m.material === 'rubber') continue;
    if (bumpers.has(m.part) && sb.cage.info.values['details.bumperFinish'] === 'black' && (m.material === 'paint' || m.material === 'paint2')) {
      m = { ...m, name: `${m.part}_cover${m.material === 'paint2' ? '_secondary' : ''}`, material: 'trim_black' };
    }
    meshes[i] = thickenSheet(m, bumpers.has(m.part) ? 0.003 : 0.0012, true);
  }
  meshes.push(...windowTrim(panes, surface, sb.cage.info.values), ...panelStructure(cuts, removed, surface, panes), ...engineBayStructure(surface, sb.cage.info.openWheels));
  // Inner surfaces also respect wheel travel/steering clearance.
  for (const m of meshes) {
    if (sb.cage.info.openWheels) constrainTub(m.positions, tubHalfWidth(sb.cage.info.values, design.wheels));
    pushClear(m.positions, sb.cage.info.arches);
  }
  surface.frontSideWindow = frontSideWindowOf(meshes);
  const result: BodyResult = { meshes, surface, panels, cage: cageOut(sb), warnings };
  if (meshed.adaptive) result.skinTriangles = meshed.adaptive.triangles;
  if (level === SCULPT_LEVEL) cache.set(result, sb);
  return result;
}

const safeId = (s: string) => String(s || 'opening').replace(/[^A-Za-z0-9_]/g, '_');
const clampFinite = (x: number, a: number, b: number, fallback: number) => (Number.isFinite(x) ? Math.min(b, Math.max(a, x)) : fallback);
const validHoles = (holes: BodyHole[] | undefined): BodyHole[] => (Array.isArray(holes) ? holes.filter((h) => h && typeof h.id === 'string' && h.center && typeof h.center.u === 'number' && typeof h.center.v === 'number') : []);

function shapeFor(design: CarDesign, body: BodyResult): ShapeBuild {
  return cache.get(body) ?? buildShape(design, SCULPT_LEVEL);
}

/**
 * Applies one brush dab and returns the new sculpt layer. Grab is evaluated against the given design/body (call it
 * with the design from the stroke start and the cumulative drag delta); the other brushes are incremental dabs.
 */
export function applyBrush(design: CarDesign, body: BodyResult, stroke: BrushStroke): SculptLayer {
  return brush(design, shapeFor(design, body), stroke);
}

/**
 * Moves control-cage points (indices into BodyResult.cage.positions / 3) by a world-space delta, as sculpt.
 * Like grab, call it with the design from the drag start and the cumulative delta.
 */
export function moveCagePoints(design: CarDesign, body: BodyResult, indices: number[], delta: Vec3, symmetric: boolean): SculptLayer {
  return moveCage(design, shapeFor(design, body), indices, delta, symmetric);
}

// ---------------------------------------------------------------------------------------------------------------

function cageOut(sb: ShapeBuild): { positions: Float32Array; edges: Uint32Array } {
  const positions = new Float32Array(NS * RING * 3);
  const { U, V, pos } = sb.grid;
  const f = (U - 1) / (NS - 1);
  // show the cage moved along with the sculpt: displacement of the matching fine vertex, scaled by the
  // approximate self-response of a cage point under two subdivision levels
  const selfW = (s: number, m: number) => {
    const w1 = (sh: number) => (sh >= 2 ? 1 : sh <= 0 ? 0.6875 : 0.6875 + (1 - 0.6875) * (sh / 2));
    return w1(sb.cage.sharpU[s * RING + m]) * w1(sb.cage.sharpV[s * RING + m]);
  };
  for (let s = 0; s < NS; s++)
    for (let m = 0; m < RING; m++) {
      const c = s * RING + m;
      const g = (s * f * V + m * (V / RING)) * 3;
      for (let k = 0; k < 3; k++) {
        const d = sb.sculptApplied ? (pos[g + k] - sb.base[g + k]) / Math.max(0.3, Math.min(1, selfW(s, m))) : 0;
        positions[c * 3 + k] = sb.cage.pos[c * 3 + k] + d;
      }
    }
  const edges: number[] = [];
  for (let s = 0; s < NS; s++)
    for (let m = 0; m < RING; m++) {
      edges.push(s * RING + m, s * RING + ((m + 1) % RING));
      if (s < NS - 1) edges.push(s * RING + m, (s + 1) * RING + m);
    }
  return { positions, edges: new Uint32Array(edges) };
}

type PointAt = (u: number, v: number) => { position: Vec3; normal: Vec3 };

function panelInfos(cuts: PanelCut[], meshes: MeshData[], pointAt: PointAt): PanelInfo[] {
  const out: PanelInfo[] = [];
  for (const c of cuts) {
    const id = partName(c);
    const own = meshes.filter((m) => m.part === id);
    if (!own.length) continue;
    const min: Vec3 = [Infinity, Infinity, Infinity],
      max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const m of own)
      for (let i = 0; i < m.positions.length; i += 3)
        for (let k = 0; k < 3; k++) {
          min[k] = Math.min(min[k], m.positions[i + k]);
          max[k] = Math.max(max[k], m.positions[i + k]);
        }
    const side: PanelInfo['side'] = c.side === 'LR' ? 'L' : c.side; // LR is expanded before this point
    const info: PanelInfo = { id, kind: c.kind, side, hinge: c.hinge, bounds: { min, max } };
    const axis = hingeAxis(c, pointAt);
    if (axis) info.hingeAxis = axis;
    out.push(info);
  }
  return out;
}

/** Extreme u of the loop along the line v (crossings), or null. */
function uAt(loop: [number, number][], v: number, pick: 'min' | 'max'): number | null {
  let best: number | null = null;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const a = loop[i],
      b = loop[j];
    if (a[1] > v !== b[1] > v) {
      const u = a[0] + ((b[0] - a[0]) * (v - a[1])) / (b[1] - a[1]);
      if (best === null || (pick === 'min' ? u < best : u > best)) best = u;
    }
  }
  return best;
}

function hingeAxis(c: PanelCut, pointAt: PointAt): [Vec3, Vec3] | undefined {
  if (c.hinge === 'none' || !c.loop || c.loop.length < 3) return undefined;
  let v0 = Infinity,
    v1 = -Infinity,
    u0 = Infinity,
    u1 = -Infinity;
  for (const [u, v] of c.loop) {
    v0 = Math.min(v0, v);
    v1 = Math.max(v1, v);
    u0 = Math.min(u0, u);
    u1 = Math.max(u1, u);
  }
  const inset = (p: { position: Vec3; normal: Vec3 }): Vec3 => [p.position[0] - p.normal[0] * 0.02, p.position[1] - p.normal[1] * 0.02, p.position[2] - p.normal[2] * 0.02];
  const at = (v: number, pick: 'min' | 'max') => {
    const u = uAt(c.loop, v, pick);
    return u === null ? null : inset(pointAt(u, v));
  };
  const centred = c.side === 'C';
  const span = v1 - v0;
  const vs = centred ? [0.5 - 0.4 * (0.5 - v0), 0.5 + 0.4 * (v1 - 0.5)] : [v0 + 0.15 * span, v0 + 0.7 * span];
  switch (c.hinge) {
    case 'front':
    case 'top': {
      const a = at(vs[0], 'min'),
        b = at(vs[1], 'min');
      return a && b ? [a, b] : undefined;
    }
    case 'rear': {
      const a = at(vs[0], 'max'),
        b = at(vs[1], 'max');
      return a && b ? [a, b] : undefined;
    }
    case 'bottom': {
      const a = at(v0 + 0.002, 'min'),
        b = at(v1 - 0.002, 'min');
      return a && b ? [a, b] : undefined;
    }
    case 'gullwing': {
      const a = inset(pointAt(u0 + 0.2 * (u1 - u0), 0.5)),
        b = inset(pointAt(u0 + 0.8 * (u1 - u0), 0.5));
      return [a, b];
    }
    case 'scissor': {
      const a = at(v0 + 0.1 * span, 'min');
      if (!a) return undefined;
      const sx = a[0] >= 0 ? -1 : 1;
      return [a, [a[0] + sx * 0.3, a[1], a[2]]];
    }
  }
  return undefined;
}

export { TOPOLOGY };

/** Top edge of the front side window on the +x side, from its glass pane (fixtures such as wind deflectors follow it). */
function frontSideWindowOf(meshes: MeshData[]): BodySurface['frontSideWindow'] {
  const m = meshes.find((q) => q.name === 'glass_side_FL');
  if (!m || m.positions.length < 9) return undefined;
  const p = m.positions;
  let y0 = Infinity, y1 = -Infinity, x1 = -Infinity;
  for (let i = 0; i < p.length; i += 3) { y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]); x1 = Math.max(x1, p[i]); }
  if (!(y1 - y0 > 0.1)) return undefined;
  const topAt = (lo: number, hi: number): [number, number] => {
    let zs = -Infinity, ys = 0, n = 0;
    for (let i = 0; i < p.length; i += 3) if (p[i + 1] >= lo && p[i + 1] <= hi) { zs = Math.max(zs, p[i + 2]); }
    for (let i = 0; i < p.length; i += 3) if (p[i + 1] >= lo && p[i + 1] <= hi && p[i + 2] > zs - 0.01) { ys += p[i + 1]; n++; }
    return [ys / Math.max(1, n), zs];
  };
  const w = (y1 - y0) * 0.15;
  const [yf, zf] = topAt(y0, y0 + w);
  const [yr, zr] = topAt(y1 - w, y1);
  return { x: x1, yFront: y0, yRear: y1, zFront: zf, zRear: zr, yFrontZ: yf, yRearZ: yr };
}
