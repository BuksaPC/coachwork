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
import type { FixtureType } from './fixture-lib';
import { resolveGrillePlacement, resolveGrilleConform } from './grille';
import { fixturePose, type FixtureFrame } from './fixture-transform';
export type { FixtureFrame } from './fixture-transform';
import { RAD, add, clamp, cross, dot, len, mScale, mul, norm, sub, applyMat, type V3 } from './geom';

export type { FixtureType } from './fixture-lib';

export const FIXTURE_TYPES: FixtureType[] = [...LIGHT_TYPES, ...DETAIL_TYPES, ...AERO_TYPES, ...EXTRA_TYPES, bumper];

/**
 * Local frame of a fixture at surface parameters (u, v). Z = outward normal, Y = surface u direction (rearwards)
 * orthogonalised against Z; on end faces (normal mostly along the car's length) Y is "up the surface" instead.
 */
export function fixtureFrame(surface: BodySurface, u: number, v: number, rotationDeg = 0, offset = 0): FixtureFrame {
  const p = surface.pointAt(u, v);
  const N = norm(p.normal);
  const e = 0.004;
  const a = surface.pointAt(clamp(u - e, 0, 1), v).position;
  const b = surface.pointAt(clamp(u + e, 0, 1), v).position;
  let Y = sub(b, a);
  Y = sub(Y, mul(N, dot(Y, N)));
  if (Math.abs(N[1]) > 0.4 || len(Y) < 1e-6) {
    Y = sub([0, 0, 1], mul(N, N[2]));
    if (len(Y) < 1e-3) Y = sub([0, 1, 0], mul(N, N[1]));
  }
  Y = norm(Y);
  let X = cross(Y, N);
  if (rotationDeg) {
    const c = Math.cos(rotationDeg * RAD),
      s = Math.sin(rotationDeg * RAD);
    const X2 = add(mul(X, c), mul(Y, s));
    const Y2 = add(mul(Y, c), mul(X, -s));
    X = X2;
    Y = Y2;
  }
  return { origin: add(p.position, mul(N, offset)), x: X, y: Y, z: N };
}

const mirrorLocal = (m: MeshData): MeshData => applyMat(m, mScale(-1, 1, 1));

/** Heights of the surface above the tangent plane on a grid over the mesh footprint (for conforming bases). */
function heightField(surface: BodySurface, f: FixtureFrame, meshes: MeshData[]) {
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
  const G = 7;
  const grid: number[][] = [];
  for (let i = 0; i <= G; i++) {
    const row: number[] = [];
    for (let j = 0; j <= G; j++) {
      const x = x0 + ((x1 - x0) * i) / G,
        y = y0 + ((y1 - y0) * j) / G;
      const p = add(f.origin, add(mul(f.x, x), mul(f.y, y)));
      const sp = surface.project(p);
      row.push(clamp(dot(sub(sp.position, f.origin), f.z), -0.08, 0.08));
    }
    grid.push(row);
  }
  return (x: number, y: number): number => {
    const fx = clamp(((x - x0) / (x1 - x0 || 1)) * G, 0, G - 1e-6),
      fy = clamp(((y - y0) / (y1 - y0 || 1)) * G, 0, G - 1e-6);
    const i = Math.floor(fx),
      j = Math.floor(fy),
      tx = fx - i,
      ty = fy - j;
    return (grid[i][j] * (1 - tx) + grid[i + 1][j] * tx) * (1 - ty) + (grid[i][j + 1] * (1 - tx) + grid[i + 1][j + 1] * tx) * ty;
  };
}

function place(meshes: MeshData[], surface: BodySurface, f: FixtureFrame, conform: number, names: (m: MeshData) => string, conformFrame = f): MeshData[] {
  // Bend against the untransformed anchor frame, then apply explicit offsets/rotation. Otherwise projection
  // cancels normal/free displacement and the gizmo appears to spring back toward the body on release.
  const h = conform > 0 ? heightField(surface, conformFrame, meshes) : null;
  return meshes.map((m) => {
    const p = m.positions;
    const out = new Float32Array(p.length);
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i],
        y = p[i + 1];
      let z = p[i + 2];
      if (h) z += h(x, y) * clamp(1 - z / conform, 0, 1);
      out[i] = f.origin[0] + f.x[0] * x + f.y[0] * y + f.z[0] * z;
      out[i + 1] = f.origin[1] + f.x[1] * x + f.y[1] * y + f.z[1] * z;
      out[i + 2] = f.origin[2] + f.x[2] * x + f.y[2] * y + f.z[2] * z;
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
    const local = type.build(values, sc);
    // Explicit stand-off for lamps installed over a grille lip; old saved lamps keep their pose.
    if (inst.type === 'headlight' && values.overGrille === true) {
      for (const m of local) for (let i = 2; i < m.positions.length; i += 3) m.positions[i] += 0.055;
    }
    const suffix = (m: MeshData) => m.name.startsWith(type.id + '_') ? m.name.slice(type.id.length + 1) : m.name;
    const conform = ['grille', 'side_intake'].includes(inst.type) ? resolveGrilleConform(values) : type.conform ?? 0;
    const u = clamp(inst.anchor.u, 0, 1),
      v = inst.anchor.v;
    // The saved anchor owns the instance: if it is cut away the whole installed fixture is gone. A cut-out that
    // affects only the generated mirror, however, removes just that copy.
    if (fixtureIsCutAway(design, surface, { u, v }, panels)) continue;
    const base = fixtureFrame(surface, u, v);
    const primary = place(local, surface, fixturePose(base, inst), conform, (m) => `fx_${inst.id}_${suffix(m)}`, base);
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

/**
 * The (u, v) a raycast reports can be a few cm off the actual hit position near the nose and tail, where the
 * parameterisation is degenerate. Refines it so pointAt(u, v) lands on the hit point.
 */
export function refineUV(s: BodySurface, h: SurfacePoint): { u: number; v: number } {
  let u = h.u,
    v = h.v;
  const P = h.position;
  const err = (uu: number, vv: number) => {
    const q = s.pointAt(clamp(uu, 0, 1), ((vv % 1) + 1) % 1).position;
    return Math.hypot(q[0] - P[0], q[1] - P[1], q[2] - P[2]);
  };
  let e = err(u, v);
  if (e < 0.004) return { u, v };
  for (let step = 0.03; step > 1e-4 && e > 0.002; step *= 0.6)
    for (let iter = 0, improved = true; improved && iter < 8; iter++) {
      improved = false;
      for (const [du, dv] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
        const e2 = err(u + du, v + dv);
        if (e2 < e) {
          e = e2;
          u = clamp(u + du, 0, 1);
          v = (((v + dv) % 1) + 1) % 1;
          improved = true;
        }
      }
    }
  return { u, v };
}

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
  const open = /convertible|roadster/.test(t);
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
      inst('headlight', 'headlight', A(0.012, 0.3), { mirror: true }),
      inst('taillight', 'taillight', A(0.988, 0.3), { mirror: true }),
      inst('grille', 'grille', A(0.003, 0.08)),
      inst('plate_front', 'license_plate', A(0.0, 0.0)),
      inst('plate_rear', 'license_plate', A(1.0, 0.0)),
      inst('mirror', 'mirror', A(0.36, 0.38), { mirror: true }),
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
    put('headlight', 'headlight', 0.68, 0.72, { mirror: true, values: { style: exotic ? 'led_strip' : sporty ? 'projector' : /kei|hatch/.test(t) ? 'round' : 'rectangular', width: lampW, height: exotic ? 0.06 : /kei|hatch/.test(t) && !sporty ? lampW : lampW * 0.45 } });
    put('indicator_f', 'indicator', 0.82, 0.42, { mirror: true });
    put('foglight', 'foglight', 0.6, 0.18, { mirror: true });
    put('grille', 'grille', 0, 0.66, { offset: 0.006, values: { style: sporty ? 'honeycomb' : 'bars', width: clamp(bw * 0.3, 0.3, 0.7), height: clamp(rg * 0.28, 0.07, 0.18) } }, 0);
    put('badge_front', 'badge', 0, 0.88, { values: { shape: 'ring', size: 0.08 } }, 0);
    put('plate_front', 'license_plate', 0, 0.24, { offset: 0.045 }, 0);
    if (/pickup|suv/.test(t)) put('tow_hook', 'tow_hook', 0.35, 0.05, {});
  }
  if (rear) {
    const rg = rear.zHi - rear.zLo;
    const zAt = (f: number) => rear.zLo + f * rg;
    const put = (id: string, type: string, xf: number, zf: number, o: Partial<FixtureInstance> = {}, absX?: number) => {
      const z = Math.min(zAt(zf), rear.zLo + (type === 'taillight' ? 0.42 : 0.4));
      const vals = o.values ?? {};
      if (typeof vals.height === 'number') vals.height = Math.min(vals.height, rg * 0.65);
      if (typeof vals.width === 'number') vals.width = Math.min(vals.width, Math.max(0.06, rear.halfWidth(z) * (o.mirror ? 0.72 : 1.8)));
      const half = rear.halfWidth(z), w = typeof vals.width === 'number' ? vals.width : 0;
      const x = absX ?? Math.min(xf * half, Math.max(0, half - w / 2 - 0.02));
      const a = rear.at(x, z);
      if (a) list.push(inst(id, type, a, o));
    };
    put('taillight', 'taillight', 0.72, 0.62, { mirror: true, values: exotic ? { style: 'strip', width: lampW * 1.2, height: 0.07 } : sporty ? { style: 'strip', width: lampW * 1.3, height: 0.08 } : { style: 'cluster', width: lampW * 0.9, height: lampW * 0.4 } });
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
  if (mh) list.push(inst('mirror', 'mirror', { u: mh.u, v: mh.v }, { mirror: true, values: { style: sporty ? 'aero' : 'classic', doorFrame: true } }));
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
