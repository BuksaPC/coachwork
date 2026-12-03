import { integratedFixture, placeIntegrated } from './body-integration';
/** Fixture registry, placement on the body surface, and sensible default sets per body type. */
import type { BodySurface, PanelInfo, SurfacePoint } from '../core/contracts';
import type { BodyHole, CarDesign, FixtureInstance, PanelCut } from '../core/design';
import { computeNormals, type MeshData } from '../core/mesh';
import { resolveParams } from '../core/params';
import { bumper } from './fixtures-bumper';
import { AERO_TYPES } from './fixtures-aero';
import { DETAIL_TYPES } from './fixtures-details';
import { splitLightMesh } from './light-meshes';
import { LIGHT_TYPES } from './fixtures-lights';
import { EXTRA_TYPES } from './fixtures-extra';
import { UTILITY_TYPES } from './fixtures-utility';
import { MODERN_TYPES } from './fixtures-modern';
import { LAMP_TYPES } from './fixtures-lamps';
import type { FixtureType } from './fixture-lib';
import { resolveGrillePlacement, resolveGrilleConform } from './grille';
import { blendDefault, resolveBlend } from './fixture-blend';
import { fixtureFrame, fixturePose, seatedPose, refineUV, type FixtureFrame } from './fixture-transform';
export type { FixtureFrame } from './fixture-transform';
import { RAD, add, clamp, dot, len, mScale, mul, norm, sub, applyMat, type V3 } from './geom';

export type { FixtureType } from './fixture-lib';

export const FIXTURE_TYPES: FixtureType[] = [...LIGHT_TYPES, ...DETAIL_TYPES, ...AERO_TYPES, ...EXTRA_TYPES, ...UTILITY_TYPES, ...MODERN_TYPES, ...LAMP_TYPES, bumper];

/**
 * Local frame of a fixture at surface parameters (u, v). Z = outward normal, Y = surface u direction (rearwards)
 * orthogonalised against Z; on end faces (normal mostly along the car's length) Y is "up the surface" instead.
 */
export { fixtureFrame, seatedPose, MAX_LIFT, MIN_LIFT } from './fixture-transform';

const mirrorLocal = (m: MeshData): MeshData => applyMat(m, mScale(-1, 1, 1));

/** Spacing (m) between conform samples, and the cap on samples per axis / in total (keeps long trims affordable). */
const SAMPLE_STEP = 0.025;
const MAX_AXIS = 64;
const MAX_SAMPLES = 1400;
/** Largest rise of the conform offset per metre of footprint (tan of the steepest panel slope a part will follow). */
const MAX_SLOPE = 0.9;

/** Number of grid cells along the footprint axes: density scales with the footprint instead of a fixed 7x7. */
export function conformGrid(w: number, h: number): [number, number] {
  let gx = clamp(Math.ceil(w / SAMPLE_STEP), 3, MAX_AXIS),
    gy = clamp(Math.ceil(h / SAMPLE_STEP), 3, MAX_AXIS);
  const k = Math.sqrt(MAX_SAMPLES / ((gx + 1) * (gy + 1)));
  if (k < 1) {
    gx = Math.max(3, Math.floor(gx * k));
    gy = Math.max(3, Math.floor(gy * k));
  }
  return [gx, gy];
}

/** The surface under a footprint point: its offset above the tangent plane (m, along the frame's z) and unit normal. */
interface Sample {
  h: number;
  nx: number;
  ny: number;
  nz: number;
}

/**
 * The surface under the mesh footprint on a grid (for wrapping a part around curved panels). Each node is found by a
 * ray along the frame's -z through the node, so the sample lies exactly under (x, y) and a base vertex there lands
 * on the panel; nodes the ray misses fall back to the nearest surface point. The offset along the normal is limited
 * to a footprint-dependent range (a long trim may follow a much bigger sweep than a badge can).
 */
function heightField(surface: BodySurface, f: FixtureFrame, meshes: MeshData[], reach: number) {
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity;
  for (const m of meshes)
    for (let i = 0; i < m.positions.length; i += 3) {
      x0 = Math.min(x0, m.positions[i]);
      x1 = Math.max(x1, m.positions[i]);
      y0 = Math.min(y0, m.positions[i + 1]);
      y1 = Math.max(y1, m.positions[i + 1]);
    }
  if (!(x1 >= x0)) return null;
  const [GX, GY] = conformGrid(x1 - x0, y1 - y0);
  const limit = clamp(0.08 + reach * Math.max(x1 - x0, y1 - y0), 0.08, 0.3);
  const top = add(f.origin, mul(f.z, limit + 0.12)),
    down = mul(f.z, -1);
  const grid: Sample[][] = [];
  for (let i = 0; i <= GX; i++) {
    const row: Sample[] = [];
    for (let j = 0; j <= GY; j++) {
      const x = x0 + ((x1 - x0) * i) / GX,
        y = y0 + ((y1 - y0) * j) / GY;
      const lat = add(mul(f.x, x), mul(f.y, y));
      const p = add(f.origin, lat);
      let h: number,
        n: V3 = f.z;
      const hit = surface.raycast(add(top, lat), down);
      const hh = hit ? dot(sub(hit.position, p), f.z) : NaN;
      if (hit && Math.abs(hh) <= limit && dot(hit.normal, f.z) > 0.2) {
        h = hh;
        n = hit.normal;
      } else {
        const sp = surface.project(p);
        h = dot(sub(sp.position, p), f.z);
        if (dot(sp.normal, f.z) > 0.2) n = sp.normal;
      }
      row.push({ h: clamp(h, -limit, limit), nx: n[0], ny: n[1], nz: n[2] });
    }
    grid.push(row);
  }
  // Do not follow the panel round a crease or an edge: the offset may change by at most MAX_SLOPE per metre of
  // footprint, walking outward from the node nearest the anchor (a lamp at a nose/hood fold stays on the nose face).
  const cx = clamp(Math.round(((0 - x0) / (x1 - x0 || 1)) * GX), 0, GX),
    cy = clamp(Math.round(((0 - y0) / (y1 - y0 || 1)) * GY), 0, GY);
  const dx = (x1 - x0) / GX,
    dy = (y1 - y0) / GY;
  const order: [number, number][] = [];
  for (let i = 0; i <= GX; i++) for (let j = 0; j <= GY; j++) order.push([i, j]);
  order.sort((a, b) => Math.max(Math.abs(a[0] - cx), Math.abs(a[1] - cy)) - Math.max(Math.abs(b[0] - cx), Math.abs(b[1] - cy)));
  for (const [i, j] of order) {
    const di = Math.sign(i - cx),
      dj = Math.sign(j - cy);
    if (!di && !dj) continue;
    const ref = grid[i - di][j - dj],
      lim = MAX_SLOPE * Math.hypot(di * dx, dj * dy),
      node = grid[i][j];
    if (Math.abs(node.h - ref.h) > lim) node.h = ref.h + Math.sign(node.h - ref.h) * lim;
  }
  return (x: number, y: number): Sample => {
    const fx = clamp(((x - x0) / (x1 - x0 || 1)) * GX, 0, GX - 1e-6),
      fy = clamp(((y - y0) / (y1 - y0 || 1)) * GY, 0, GY - 1e-6);
    const i = Math.floor(fx),
      j = Math.floor(fy),
      tx = fx - i,
      ty = fy - j;
    const a = grid[i][j],
      b = grid[i + 1][j],
      c = grid[i][j + 1],
      d = grid[i + 1][j + 1];
    const w00 = (1 - tx) * (1 - ty),
      w10 = tx * (1 - ty),
      w01 = (1 - tx) * ty,
      w11 = tx * ty;
    const mix = (k: keyof Sample) => a[k] * w00 + b[k] * w10 + c[k] * w01 + d[k] * w11;
    return { h: mix('h'), nx: mix('nx'), ny: mix('ny'), nz: mix('nz') };
  };
}

/**
 * Places meshes (local fixture frame) on the surface. With `conform` > 0 and `blend` > 0 each vertex is moved toward
 * down onto the surface under it (its height above the tangent plane, along the frame's z), faded out over `conform`
 * metres of height and scaled by `blend`; 0 leaves the part rigid. Exported for tests and previews.
 */
export function place(meshes: MeshData[], surface: BodySurface, f: FixtureFrame, conform: number, names: (m: MeshData) => string, conformFrame = f, blend = 1, reach = 0.12): MeshData[] {
  // Bend against the untransformed anchor frame, then apply explicit offsets/rotation. Otherwise projection
  // cancels normal/free displacement and the gizmo appears to spring back toward the body on release.
  const amount = clamp(blend, 0, 1);
  const h = conform > 0 && amount > 0 ? heightField(surface, conformFrame, meshes, reach) : null;
  return meshes.map((m) => {
    const p = m.positions;
    const out = new Float32Array(p.length);
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i],
        y = p[i + 1];
      let z = p[i + 2];
      let sx = 0,
        sy = 0,
        sz = 0;
      if (h) {
        const s = h(x, y),
          w = amount * clamp(1 - z / conform, 0, 1);
        // The part's seat follows the panel; the height above it stays along the frame's z so the bounds of a
        // tall part do not swing sideways on a steep panel. Below the seat (embedding) the vertex follows the normal.
        const emb = Math.min(0, z);
        z += s.h * w;
        sx = s.nx * emb * w;
        sy = s.ny * emb * w;
        sz = s.nz * emb * w;
        z -= emb * w;
      }
      out[i] = f.origin[0] + f.x[0] * x + f.y[0] * y + f.z[0] * z + sx;
      out[i + 1] = f.origin[1] + f.x[1] * x + f.y[1] * y + f.z[1] * z + sy;
      out[i + 2] = f.origin[2] + f.x[2] * x + f.y[2] * y + f.z[2] * z + sz;
    }
    const res: MeshData = { ...m, name: names(m), positions: out, normals: undefined };
    res.normals = computeNormals(res);
    return res;
  });
}

/** Places every fixture on the surface. Mesh names contain the instance id: fx_<id>_<suffix>, mirrored fx_<id>_m_<suffix>. */
function insidePoly(poly: [number, number][], u: number, v: number): boolean {
  if (poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i],
      [xj, yj] = poly[j];
    const dx = xj - xi,
      dy = yj - yi,
      l2 = dx * dx + dy * dy;
    const t = l2 ? clamp(((u - xi) * dx + (v - yi) * dy) / l2, 0, 1) : 0;
    if (Math.hypot(u - (xi + t * dx), v - (yi + t * dy)) < 1e-7) return true;
    if (yi > v !== yj > v && u < ((xj - xi) * (v - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const wrapV = (v: number): number => ((v % 1) + 1) % 1;

/** Anchor coordinates in metres in the hole centre's local (surface-u, surface-v) tangent plane. */
function holeCoords(surface: BodySurface, hole: BodyHole, centerV: number, anchor: { u: number; v: number }, mirrored: boolean): [number, number] {
  const u = clamp(hole.center.u, 0, 1),
    v = wrapV(centerV),
    e = 0.002;
  const c = surface.pointAt(u, v).position;
  const d = sub(surface.pointAt(clamp(u + e, 0, 1), v).position, surface.pointAt(clamp(u - e, 0, 1), v).position);
  const vv0 = wrapV(v - e),
    vv1 = wrapV(v + e);
  let U = norm(d);
  let V = sub(surface.pointAt(u, vv1).position, surface.pointAt(u, vv0).position);
  V = sub(V, mul(U, dot(V, U)));
  if (len(U) < 1e-6 || len(V) < 1e-6) {
    const f = fixtureFrame(surface, u, v);
    U = f.y;
    V = f.x;
  } else V = norm(V);
  const delta = sub(surface.pointAt(clamp(anchor.u, 0, 1), wrapV(anchor.v)).position, c);
  let x = dot(delta, U),
    y = dot(delta, V);
  const a = (mirrored ? hole.rotation : -hole.rotation) * RAD,
    ca = Math.cos(a),
    sa = Math.sin(a);
  [x, y] = [x * ca - y * sa, x * sa + y * ca];
  return [x, y];
}

function insideHole(surface: BodySurface, hole: BodyHole, anchor: { u: number; v: number }, mirrored: boolean): boolean {
  if (hole.shape === 'polygon') {
    if (!hole.loop?.length) return false;
    const loop = mirrored ? hole.loop.map(([u, v]): [number, number] => [u, 1 - v]) : hole.loop;
    return insidePoly(loop, anchor.u, anchor.v);
  }
  const [x, y] = holeCoords(surface, hole, mirrored ? 1 - hole.center.v : hole.center.v, anchor, mirrored);
  const hx = Math.max(1e-6, Math.abs(hole.size[0]) / 2),
    hy = Math.max(1e-6, Math.abs(hole.size[1]) / 2);
  if (hole.shape === 'circle') return (x / hx) ** 2 + (y / hy) ** 2 <= 1;
  if (hole.shape === 'slot') {
    if (hx >= hy) return Math.hypot(Math.max(0, Math.abs(x) - (hx - hy)), y) <= hy;
    return Math.hypot(x, Math.max(0, Math.abs(y) - (hy - hx))) <= hx;
  }
  const r = clamp(hole.corner, 0, 1) * Math.min(hx, hy);
  if (r < 1e-6) return Math.abs(x) <= hx && Math.abs(y) <= hy;
  return Math.hypot(Math.max(0, Math.abs(x) - (hx - r)), Math.max(0, Math.abs(y) - (hy - r))) <= r;
}

function cutContains(cut: PanelCut, removed: Set<string>, anchor: { u: number; v: number }): boolean {
  if (!cut.loop?.length) return false;
  if (removed.has(cut.id)) return insidePoly(cut.loop, anchor.u, anchor.v);
  if (cut.side !== 'LR') return false;
  const meanV = cut.loop.reduce((sum, p) => sum + p[1], 0) / cut.loop.length;
  const left = meanV <= 0.5 ? cut.loop : cut.loop.map(([u, v]): [number, number] => [u, 1 - v]);
  if (removed.has(`${cut.id}L`) && insidePoly(left, anchor.u, anchor.v)) return true;
  const right = left.map(([u, v]): [number, number] => [u, 1 - v]);
  return removed.has(`${cut.id}R`) && insidePoly(right, anchor.u, anchor.v);
}

/** True when the anchor lies in a cut-out hole or on a removed panel (such fixtures are not built). */
export function fixtureIsCutAway(design: CarDesign, surface: BodySurface, anchor: { u: number; v: number }, panels?: PanelInfo[]): boolean {
  const a = { u: clamp(anchor.u, 0, 1), v: wrapV(anchor.v) };
  const p = surface.pointAt(a.u, a.v).position;
  for (const h of design.body?.holes ?? []) {
    if (h.recess) continue;
    if (insideHole(surface, h, a, false) || (h.mirror && insideHole(surface, h, a, true))) return true;
  }
  const removed = new Set(design.body?.removedPanels ?? []);
  if (removed.size) {
    for (const cut of design.body.cuts ?? []) if (cutContains(cut, removed, a)) return true;
    for (const pi of panels ?? [])
      if (removed.has(pi.id) && p[0] >= pi.bounds.min[0] - 0.01 && p[0] <= pi.bounds.max[0] + 0.01 && p[1] >= pi.bounds.min[1] - 0.01 && p[1] <= pi.bounds.max[1] + 0.01 && p[2] >= pi.bounds.min[2] - 0.01 && p[2] <= pi.bounds.max[2] + 0.01) return true;
  }
  return false;
}

/**
 * Places every fixture on the surface. Fixtures sitting in a hole or on a removed panel are skipped (pass the body's
 * `panels` so removed panels can be matched by their bounds).
 */
export function buildFixtures(design: CarDesign, surface: BodySurface, panels?: PanelInfo[]): MeshData[] {
  const out: MeshData[] = [];
  for (const saved of design.fixtures) {
    const inst = resolveGrillePlacement(design, surface, saved);
    const type = FIXTURE_TYPES.find((t) => t.id === inst.type);
    if (!type) continue;
    const values = { ...inst.values, ...resolveParams(type.paramDefs, inst.values) };
    const sc = (Array.isArray(inst.scale) ? inst.scale : [1, 1, 1]) as [number, number, number];
    let local = type.build(values, sc);
    const integrated = integratedFixture(inst);
    const pocketDepth = ((values.housing === true ? values.housingDepth : values.cutDepth) as number ?? 0.065) * Math.abs(sc[2]);
    if (integrated && values.housing === true) local = local.map((m) => ({ ...m, positions: m.positions.map((x, i) => i % 3 === 2 ? x - pocketDepth : x) }));
    // Explicit stand-off for lamps installed over a grille lip; old saved lamps keep their pose.
    if (inst.type === 'headlight' && values.overGrille === true && !integrated) {
      for (const m of local) for (let i = 2; i < m.positions.length; i += 3) m.positions[i] += 0.055;
    }
    const suffix = (m: MeshData) => m.name.startsWith(type.id + '_') ? m.name.slice(type.id.length + 1) : m.name;
    const conform = ['grille', 'side_intake'].includes(inst.type) ? resolveGrilleConform(values) : blendDefault(inst.type, type.conform ?? 0).conform;
    const blend = resolveBlend(inst, type.conform ?? 0);
    const u = clamp(inst.anchor.u, 0, 1),
      v = inst.anchor.v;
    // The saved anchor owns the instance: if it is cut away the whole installed fixture is gone. A cut-out that
    // affects only the generated mirror, however, removes just that copy.
    if (fixtureIsCutAway(design, surface, { u, v }, panels)) continue;
    const { base, pose } = seatedPose(surface, u, v, inst);
    const primary = integrated ? placeIntegrated(local, surface, pose, pocketDepth).map((m) => { const out = { ...m, name: `fx_${inst.id}_${suffix(m)}` }; out.normals = computeNormals(out); return out; }) : place(local, surface, pose, conform, (m) => `fx_${inst.id}_${suffix(m)}`, base, blend, blendDefault(inst.type, type.conform ?? 0).reach);
    out.push(...primary);
    const vm = (((1 - v) % 1) + 1) % 1;
    const vn = ((v % 1) + 1) % 1;
    const distinct = Math.abs(vm - vn) > 0.02 && Math.abs(vm - vn) < 0.98;
    if (inst.mirror && distinct && !fixtureIsCutAway(design, surface, { u, v: vm }, panels))
      out.push(...primary.map((m) => ({ ...mirrorLocal(m), name: m.name.replace(`fx_${inst.id}_`, `fx_${inst.id}_m_`) })));
  }
  return out.flatMap(splitLightMesh);
}

// ---------------------------------------------------------------------------------------------------------------
// Defaults


type Vec = V3;
const hitOf = (s: BodySurface, o: Vec, d: Vec): SurfacePoint | null => s.raycast(o, d);

export { refineUV } from './fixture-transform';

export interface Face {
  zLo: number;
  zHi: number;
  /** Half-width of the face (m) at height z. */
  halfWidth(z: number): number;
  /** Anchor on the face at lateral x, height z (null when the ray misses). */
  at(x: number, z: number): { u: number; v: number } | null;
}

/** Finds the steep, end-facing part of the nose (front) or tail (rear) from rays shot along the car's length. */
export function endFace(s: BodySurface, front: boolean): Face | null {
  const { min, max } = s.bounds;
  const y0 = front ? min[1] - 1 : max[1] + 1;
  const dir: Vec = [0, front ? 1 : -1, 0];
  const steep = (h: SurfacePoint | null, lim: number) => !!h && Math.abs(h.normal[1]) > lim && (front ? h.normal[1] < 0 : h.normal[1] > 0);
  const ray = (x: number, z: number) => hitOf(s, [x, y0, z], dir);
  let zLo = NaN,
    zHi = NaN,
    miss = 0,
    prevY = NaN;
  for (let z = min[2] + 0.04; z < max[2]; z += 0.02) {
    const h = ray(0, z);
    if (steep(h, 0.55) && (Number.isNaN(prevY) || Math.abs(h!.position[1] - prevY) < 0.12)) {
      if (Number.isNaN(zLo)) zLo = z;
      zHi = z;
      miss = 0;
      prevY = h!.position[1];
    } else if (!Number.isNaN(zLo) && ++miss > 1) break;
  }
  if (Number.isNaN(zLo) || zHi - zLo < 0.05) return null;
  const widths = new Map<number, number>();
  return {
    zLo,
    zHi,
    halfWidth(z) {
      const cached = widths.get(z);
      if (cached !== undefined) return cached;
      let w = 0;
      for (let x = 0; x < max[0]; x += 0.03) {
        const h = ray(x, z);
        if (!steep(h, 0.35)) break;
        w = x;
      }
      widths.set(z, w);
      return w;
    },
    at(x, z) {
      const h = ray(x, z);
      return h ? refineUV(s, h) : null;
    }
  };
}

/**
 * A sensible starting set of fixtures for a body-type template. With a real body surface the anchors are found
 * semantically by shooting rays at the nose, tail, flanks and roof line; without one, rough parameter guesses are used.
 */
export function defaultFixtures(template: string, surface?: BodySurface): FixtureInstance[] {
  const t = template.toLowerCase();
  const sporty = /coupe|sport|super|proto|roadster|convertible|gt|race/.test(t);
  const exotic = /super|proto/.test(t);
  const tall = /suv|truck|pickup|van|off|kei/.test(t);
  const open = /convertible|roadster|formula|buggy|hotrod/.test(t);
  const inst = (id: string, type: string, a: { u: number; v: number }, o: Partial<FixtureInstance> = {}): FixtureInstance => ({
    id,
    type,
    values: o.values ?? {},
    anchor: a,
    offset: o.offset ?? 0,
    rotation: o.rotation ?? 0,
    scale: o.scale ?? [1, 1, 1],
    mirror: o.mirror ?? false
  });
  if (!surface) {
    const A = (u: number, v: number) => ({ u, v });
    return [
      inst('headlight', 'modern_headlight', A(0.012, 0.3), { mirror: true, values: { style: 'projector', drlShape: 'l', width: 0.28, height: 0.09, _variant: 'hl_mod_projector_l' } }),
      inst('taillight', 'modern_taillight', A(0.988, 0.3), { mirror: true, values: { style: 'c', width: 0.27, height: 0.09, indicator: true, _variant: 'tl_mod_c' } }),
      inst('grille', 'grille', A(0.003, 0.08), { values: { style: 'honeycomb', shape: 'trapezoid', finish: 'black', count: 14, width: 0.54, height: 0.14, _variant: 'grille_honeycomb' } }),
      inst('plate_front', 'license_plate', A(0.0, 0.0)),
      inst('plate_rear', 'license_plate', A(1.0, 0.0)),
      inst('mirror', 'mirror', A(0.36, 0.38), { mirror: true, values: { style: 'aero', housing: 'body', doorFrame: true, _variant: 'mirror_aero' } }),
      inst('door_handle', 'door_handle', A(0.43, 0.3), { mirror: true }),
      inst('exhaust', 'exhaust_tip', A(0.995, 0.03), { mirror: true })
    ];
  }
  const { min, max } = surface.bounds;
  const lay = surface.layout;
  const bw = max[0] - min[0];
  const list: FixtureInstance[] = [];
  const front = endFace(surface, true);
  const rear = endFace(surface, false);
  const lampW = clamp(bw * 0.17, 0.14, 0.34);

  if (front) {
    const rg = front.zHi - front.zLo;
    const zAt = (f: number) => front.zLo + f * rg;
    const put = (id: string, type: string, xf: number, zf: number, o: Partial<FixtureInstance> = {}, absX?: number) => {
      const z = Math.min(zAt(zf), front.zLo + 0.5);
      const vals = o.values ?? {};
      if (typeof vals.height === 'number') vals.height = Math.min(vals.height, rg * 0.65);
      if (typeof vals.width === 'number') vals.width = Math.min(vals.width, Math.max(0.06, front.halfWidth(z) * (o.mirror ? 0.72 : 1.8)));
      if (vals.style === 'round' && typeof vals.width === 'number') vals.width = vals.height = Math.min(vals.width, vals.height as number);
      const half = front.halfWidth(z), w = typeof vals.width === 'number' ? vals.width : 0;
      const x = absX ?? Math.min(xf * half, Math.max(0, half - w / 2 - 0.02));
      const a = front.at(x, z);
      if (a) list.push(inst(id, type, a, o));
    };
    put('headlight', 'modern_headlight', 0.68, 0.72, { mirror: true, values: {
      style: exotic ? 'split' : /truck|pickup|van|off/.test(t) ? 'matrix' : 'projector',
      drlShape: sporty ? 'l' : 'eyebrow', cells: tall ? 6 : 5,
      width: lampW, height: clamp(lampW * (exotic ? 0.28 : tall ? 0.42 : 0.34), 0.055, 0.13),
      _variant: exotic ? 'hl_mod_split' : tall ? 'hl_mod_matrix' : 'hl_mod_projector_l'
    } });
    put('indicator_f', 'indicator', 0.82, 0.42, { mirror: true });
    put('foglight', 'foglight', 0.6, 0.18, { mirror: true });
    put('grille', 'grille', 0, 0.52, { offset: 0.006, values: {
      style: sporty ? 'honeycomb' : 'bars', shape: sporty ? 'trapezoid' : 'rect', finish: sporty ? 'black' : 'chrome',
      width: clamp(bw * (tall ? 0.38 : 0.3), 0.3, 0.74), height: clamp(rg * (tall ? 0.34 : 0.28), 0.07, 0.2),
      _variant: sporty ? 'grille_honeycomb' : 'grille_bars'
    } }, 0);
    put('badge_front', 'badge', 0, 0.88, { values: { shape: 'ring', size: 0.08 } }, 0);
    put('plate_front', 'license_plate', 0, 0.24, { offset: 0.045 }, 0);
    if (/pickup|suv/.test(t)) put('tow_hook', 'tow_hook', 0.35, 0.05, {});
  }
  if (rear) {
    const rg = rear.zHi - rear.zLo;
    const zAt = (f: number) => rear.zLo + f * rg;
    const put = (id: string, type: string, xf: number, zf: number, o: Partial<FixtureInstance> = {}, absX?: number) => {
      const z = Math.min(zAt(zf), rear.zLo + (/taillight/.test(type) ? 0.42 : 0.4));
      const vals = o.values ?? {};
      if (typeof vals.height === 'number') vals.height = Math.min(vals.height, rg * 0.65);
      if (typeof vals.width === 'number') vals.width = Math.min(vals.width, Math.max(0.06, rear.halfWidth(z) * (o.mirror ? 0.72 : 1.8)));
      const half = rear.halfWidth(z), w = typeof vals.width === 'number' ? vals.width : 0;
      const x = absX ?? Math.min(xf * half, Math.max(0, half - w / 2 - 0.02));
      const a = rear.at(x, z);
      if (a) list.push(inst(id, type, a, o));
    };
    put('taillight', 'modern_taillight', 0.72, 0.62, { mirror: true, values: {
      style: exotic ? 'blades' : sporty ? 'c' : tall ? 'l' : 'smoked',
      width: clamp(lampW * (sporty ? 1.15 : 0.95), 0.14, 0.38), height: clamp(lampW * 0.35, 0.055, 0.12),
      blades: 6, indicator: true, _variant: exotic ? 'tl_mod_blades' : sporty ? 'tl_mod_c' : tall ? 'tl_mod_l' : 'tl_mod_smoked'
    } });
    put('plate_rear', 'license_plate', 0, 0.24, { offset: 0.045 }, 0);
    put('exhaust', 'exhaust_tip', exotic ? 0.35 : 0.6, 0.0, { mirror: true, values: { style: sporty ? 'oval' : 'round' } });
  }
  // flanks: A-pillar base mirror and door handle
  const belt = lay.cabin.min[2] + 0.6 * (lay.cabin.max[2] - lay.cabin.min[2]);
  const side = (y: number, z: number) => hitOf(surface, [max[0] + 1, y, z], [-1, 0, 0]);
  // windscreen base: first station behind the nose where the top surface climbs steeply
  let yBase = lay.cabin.min[1];
  {
    let prev: number | null = null;
    for (let y = Math.max(min[1] + 0.3, lay.cabin.min[1] - 0.35); y < lay.cabin.min[1] + 0.2; y += 0.02) {
      const h = hitOf(surface, [bw * 0.2, y, max[2] + 1], [0, 0, -1]);
      if (!h) continue;
      if (prev !== null && h.position[2] - prev > 0.012) {
        yBase = Math.max(y, lay.cabin.min[1] - 0.06);
        break;
      }
      prev = h.position[2];
    }
  }
  let mh = side(yBase + 0.3, belt + 0.02);
  // Low open tubs need their mirror stalk mounted on the cockpit side, below the conventional beltline.
  for (const dz of [0.08, 0.16, 0.24, 0.32]) {
    if (mh) break;
    mh = side(yBase + 0.3, belt + 0.02 - dz);
  }
  if (mh) list.push(inst('mirror', 'mirror', { u: mh.u, v: mh.v }, { mirror: true, values: { style: sporty ? 'aero' : 'door', housing: 'body', doorFrame: true, _variant: sporty ? 'mirror_aero' : 'mirror_door' } }));
  const hy = (lay.seats[0]?.[1] ?? 0.2) + 0.3;
  const hh = side(hy, belt - 0.08);
  if (hh) list.push(inst('door_handle', 'door_handle', { u: hh.u, v: hh.v }, { mirror: true }));
  const wh = hitOf(surface, [bw * 0.12, yBase + 0.05, max[2] + 1], [0, 0, -1]);
  if (wh) list.push(inst('wiper', 'wiper', { u: wh.u, v: wh.v }, { values: { length: clamp(bw * 0.28, 0.3, 0.6) } }));
  // trailing edge of the deck / roof for spoilers
  const wantsSpoiler = !open && !/pickup|van|suv|kei|sedan|wagon/.test(t) ? (/hatch/.test(t) ? 'lip' : exotic ? (/proto/.test(t) ? 'swan' : 'pedestal') : 'ducktail') : /sedan/.test(t) ? 'lip' : '';
  if (wantsSpoiler) {
    for (let y = max[1] - 0.01; y > max[1] - 1.2; y -= 0.02) {
      const h = hitOf(surface, [0, y, max[2] + 1], [0, 0, -1]);
      if (h && h.normal[2] > 0.8) {
        const back = wantsSpoiler === 'ducktail' ? 0.08 : wantsSpoiler === 'lip' ? 0.04 : 0.25;
        const a = hitOf(surface, [0, y - back, max[2] + 1], [0, 0, -1]);
        if (a)
          list.push(
            inst('spoiler', 'spoiler', { u: a.u, v: a.v }, { offset: wantsSpoiler === 'ducktail' || wantsSpoiler === 'lip' ? -0.008 : 0, values: { style: wantsSpoiler, span: clamp(bw * (wantsSpoiler === 'pedestal' || wantsSpoiler === 'swan' ? 0.85 : 0.7), 0.6, 1.6), chord: wantsSpoiler === 'ducktail' ? 0.16 : wantsSpoiler === 'lip' ? 0.08 : 0.24, height: 0.12 } })
          );
        break;
      }
    }
  }
  void tall;
  return list;
}
