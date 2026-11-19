/** Fixture registry, placement on the body surface, and sensible default sets per body type. */
import type { BodySurface, CarLayout } from '../core/contracts';
import type { CarDesign, FixtureInstance } from '../core/design';
import { computeNormals, type MeshData } from '../core/mesh';
import { resolveParams } from '../core/params';
import { AERO_TYPES } from './fixtures-aero';
import { DETAIL_TYPES } from './fixtures-details';
import { LIGHT_TYPES } from './fixtures-lights';
import type { FixtureType } from './fixture-lib';
import { RAD, add, clamp, cross, dot, len, mScale, mul, norm, sub, applyMat, type V3 } from './geom';

export type { FixtureType } from './fixture-lib';

export const FIXTURE_TYPES: FixtureType[] = [...LIGHT_TYPES, ...DETAIL_TYPES, ...AERO_TYPES];

export interface FixtureFrame {
  origin: V3;
  /** Lateral (+X = Y x Z), along-surface rearwards (+Y) and outward normal (+Z) axes. */
  x: V3;
  y: V3;
  z: V3;
}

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
  if (Math.abs(N[1]) > 0.7 || len(Y) < 1e-6) {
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
  const G = 5;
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

function place(meshes: MeshData[], surface: BodySurface, f: FixtureFrame, conform: number, names: (m: MeshData) => string): MeshData[] {
  const h = conform > 0 ? heightField(surface, f, meshes) : null;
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
export function buildFixtures(design: CarDesign, surface: BodySurface): MeshData[] {
  const out: MeshData[] = [];
  for (const inst of design.fixtures) {
    const type = FIXTURE_TYPES.find((t) => t.id === inst.type);
    if (!type) continue;
    const values = resolveParams(type.paramDefs, inst.values);
    const sc = (Array.isArray(inst.scale) ? inst.scale : [1, 1, 1]) as [number, number, number];
    const local = type.build(values, sc);
    const suffix = (m: MeshData) => m.name.startsWith(type.id + '_') ? m.name.slice(type.id.length + 1) : m.name;
    const conform = type.conform ?? 0;
    const u = clamp(inst.anchor.u, 0, 1),
      v = inst.anchor.v;
    out.push(...place(local, surface, fixtureFrame(surface, u, v, inst.rotation, inst.offset), conform, (m) => `fx_${inst.id}_${suffix(m)}`));
    const vm = (((1 - v) % 1) + 1) % 1;
    const vn = ((v % 1) + 1) % 1;
    const distinct = Math.abs(vm - vn) > 0.02 && Math.abs(vm - vn) < 0.98;
    if (inst.mirror && distinct)
      out.push(...place(local.map(mirrorLocal), surface, fixtureFrame(surface, u, vm, -inst.rotation, inst.offset), conform, (m) => `fx_${inst.id}_m_${suffix(m)}`));
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Defaults

let counter = 0;
void counter;

/** A sensible starting set of fixtures for a body-type template (ids are stable per type). */
export function defaultFixtures(template: string, layout?: CarLayout): FixtureInstance[] {
  const t = template.toLowerCase();
  const sporty = /coupe|sport|super|roadster|gt|race|spider/.test(t);
  const tall = /suv|truck|pickup|van|wagon|off|jeep|bus/.test(t);
  const notch = /sedan|saloon|hatch|wagon|suv|van/.test(t);
  const L = layout?.length ?? 4.4;
  const uOf = (y: number) => clamp((y + L / 2) / L, 0, 1);
  const cabinFront = layout ? layout.cabin.min[1] : -0.8;
  const cabinBack = layout ? layout.cabin.max[1] : 1.2;
  const uHandle = uOf(cabinFront + (cabinBack - cabinFront) * 0.3);
  const uMirror = uOf(cabinFront + 0.05);
  const uWiper = uOf(cabinFront - 0.1);
  const inst = (id: string, type: string, u: number, v: number, o: Partial<FixtureInstance> & { values?: FixtureInstance['values'] } = {}): FixtureInstance => ({
    id,
    type,
    values: o.values ?? {},
    anchor: { u, v },
    offset: o.offset ?? 0,
    rotation: o.rotation ?? 0,
    scale: o.scale ?? [1, 1, 1],
    mirror: o.mirror ?? false
  });
  const list: FixtureInstance[] = [
    inst('headlight', 'headlight', 0.012, 0.3, { mirror: true, values: { style: sporty ? 'projector' : tall ? 'round' : 'rectangular', width: tall ? 0.2 : 0.3, height: tall ? 0.2 : 0.11 } }),
    inst('taillight', 'taillight', 0.988, 0.3, { mirror: true, values: sporty ? { style: 'strip', width: 0.4, height: 0.07 } : { style: 'cluster' } }),
    inst('indicator_f', 'indicator', 0.02, 0.2, { mirror: true }),
    inst('foglight', 'foglight', 0.01, 0.12, { mirror: true }),
    inst('grille', 'grille', 0.003, 0.08, { values: { style: sporty ? 'honeycomb' : 'bars', width: sporty ? 0.7 : 0.55, height: sporty ? 0.14 : 0.16 } }),
    inst('badge_front', 'badge', 0.003, 0.2, { values: { shape: 'ring', size: 0.09 } }),
    inst('plate_front', 'license_plate', 0.0, 0.0, {}),
    inst('plate_rear', 'license_plate', 1.0, 0.0, {}),
    inst('mirror', 'mirror', uMirror, 0.36, { mirror: true, values: { style: sporty ? 'aero' : 'classic' } }),
    inst('door_handle', 'door_handle', uHandle, 0.3, { mirror: true }),
    inst('exhaust', 'exhaust_tip', 0.995, 0.03, { mirror: true, values: { style: sporty ? 'oval' : 'round' } }),
    inst('wiper', 'wiper', uWiper, 0.46, {})
  ];
  if (notch) list.push(inst('brakelight3', 'brakelight3', 0.93, 0.5, {}));
  if (sporty && !/roadster|spider/.test(t)) list.push(inst('spoiler', 'spoiler', 0.93, 0.5, { values: { style: 'ducktail', span: 1.3, chord: 0.16 } }));
  if (/pickup|truck|suv|off/.test(t)) list.push(inst('tow_hook', 'tow_hook', 0.0, 0.04, { mirror: false }));
  return list;
}
