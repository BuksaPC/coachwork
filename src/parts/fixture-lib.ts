/** Shared helpers for fixture definitions: param constructors, the FixtureType shape and common sub-assemblies. */
import type { Values } from '../core/design';
import type { MaterialId, MeshData } from '../core/mesh';
import { resolveParams, type ParamDef } from '../core/params';
import {
  Kit, MB, applyMat, boxC, clamp, extrude, lathe, mBasis, mScale, sweep, rectSection, superRing, type P2, type V3
} from './geom';

export interface FixtureType {
  id: string;
  label: string;
  category: string; // 'Lights', 'Aero', 'Intakes', 'Details', ...
  paramDefs: ParamDef[];
  defaultAnchor: { u: number; v: number };
  /** Usually placed in mirrored pairs. */
  mirrorable: boolean;
  /**
   * Builds the fixture in a local frame: origin at the anchor point, +Z along the surface normal (out of the body),
   * +Y along the surface u direction (toward the rear), +X = Y × Z. The pipeline places it on the body.
   */
  build(values: Values, scale: [number, number, number]): MeshData[];
  /**
   * Height (m, local z) over which the part's base is bent to follow the surface curvature when placed;
   * 0 = rigid. Optional additive field.
   */
  conform?: number;
}

export const nParam = (id: string, label: string, group: string, min: number, max: number, step: number, def: number, extra: Partial<Extract<ParamDef, { kind: 'number' }>> = {}): ParamDef => ({
  id, label, group, kind: 'number', min, max, step, default: def, ...extra
});
export const mm = (id: string, label: string, group: string, min: number, max: number, def: number, step = 0.005): ParamDef =>
  nParam(id, label, group, min, max, step, def, { unit: 'mm', displayScale: 1000 });
export const cParam = (id: string, label: string, group: string, def: string, options: [string, string][]): ParamDef => ({
  id, label, group, kind: 'choice', default: def, options: options.map(([value, label]) => ({ value, label }))
});
export const bParam = (id: string, label: string, group: string, def: boolean): ParamDef => ({ id, label, group, kind: 'boolean', default: def });

export interface FixtureDef {
  id: string;
  label: string;
  category: string;
  part?: 'body' | 'aero';
  mirrorable: boolean;
  anchor: { u: number; v: number };
  conform?: number;
  params: ParamDef[];
  make(k: Kit, v: Values): void;
}

export function scaleMeshes(meshes: MeshData[], s: [number, number, number]): MeshData[] {
  if (s[0] === 1 && s[1] === 1 && s[2] === 1) return meshes;
  const m = mScale(s[0] || 1e-3, s[1] || 1e-3, s[2] || 1e-3);
  return meshes.map((mesh) => applyMat(mesh, m));
}

export function defFixture(d: FixtureDef): FixtureType {
  return {
    id: d.id,
    label: d.label,
    category: d.category,
    paramDefs: d.params,
    defaultAnchor: d.anchor,
    mirrorable: d.mirrorable,
    conform: d.conform ?? 0,
    build(values, scale) {
      const v = { ...resolveParams(d.params, values), ...(typeof values.housingPoints === 'string' ? { housingPoints: values.housingPoints } : {}) };
      const k = new Kit(d.part ?? 'body');
      d.make(k, v);
      return scaleMeshes(k.done(d.id), scale);
    }
  };
}

export const n = (v: Values, id: string): number => v[id] as number;
export const s = (v: Values, id: string): string => v[id] as string;
export const b = (v: Values, id: string): boolean => v[id] as boolean;

/** Chrome / black / body-colour trim choice -> material. */
export const trimMat = (choice: string): MaterialId => (choice === 'black' ? 'trim_black' : choice === 'body' ? 'paint' : 'trim_chrome');
export const FINISH_OPTS: [string, string][] = [['chrome', 'Chrome'], ['black', 'Black'], ['body', 'Body colour']];

/** Extrudes a CCW polygon in the (y,z) plane along x from x0 to x1. */
export function extrudeYZ(mb: MB, poly: P2[], x0: number, x1: number): void {
  mb.at(mBasis([0, 1, 0], [0, 0, 1], [1, 0, 0]), () => extrude(mb, poly, x0, x1));
}
/** Extrudes a CCW polygon in the (x,y) plane... same as extrude; polygon in (x,z) plane along y (from y0 to y1). */
export function extrudeXZ(mb: MB, poly: P2[], y0: number, y1: number): void {
  mb.at(mBasis([1, 0, 0], [0, 0, 1], [0, -1, 0]), () => extrude(mb, poly, -y1, -y0));
}

/** Lathe-built round lamp assembly (bezel, reflector, lens), axis +z, base at z=0. */
export function roundLamp(k: Kit, r: number, bezel: MaterialId, lens: MaterialId, depth = 0.03): void {
  const bz = k.m(bezel);
  lathe(bz, [[r, -0.012], [r, depth * 0.45], [r * 0.86, depth * 0.55], [r * 0.84, depth * 0.3], [r * 0.84, -0.012]], { n: 32, closedI: true });
  const ch = k.m('trim_chrome');
  lathe(ch, [[r * 0.84, depth * 0.4], [r * 0.78, depth * 0.55], [r * 0.45, depth * 0.1], [0, 0.0]], { n: 32 });
  const ln = k.m(lens);
  lathe(ln, [[r * 0.77, depth * 0.3], [r * 0.72, depth * 0.62], [r * 0.5, depth * 0.88], [0, depth]], { n: 32 });
}

/** Rounded-rectangle lamp assembly: housing + lens, axis +z. */
export function rectLamp(k: Kit, hx: number, hy: number, bezel: MaterialId, lens: MaterialId, depth = 0.03, p = 5): void {
  const bz = k.m(bezel);
  const fil = Math.min(hx, hy) * 0.35;
  slabInto(bz, 0, 0, -0.012, hx, hy, depth * 0.6 + 0.012, p, fil * 0.4);
  slabInto(k.m(lens), 0, 0, depth * 0.2, hx * 0.93, hy * 0.86, depth * 0.8, p, Math.min(depth * 0.7, fil));
}
import { slab } from './geom';
export function slabInto(mb: MB, cx: number, cy: number, z0: number, hx: number, hy: number, depth: number, p = 4, fillet = 0, taper = 0): void {
  slab(mb, { cx, cy, z0, hx, hy, depth, p, fillet, taper, n: 24 });
}

/** Airfoil section ring in (y,z), CCW, chord along y centred; camber negative bulges the underside. */
export function airfoil(chord: number, thick: number, camber: number, angleDeg: number, m = 10): P2[] {
  const pts: P2[] = [];
  const yt = (x: number) => 5 * thick * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
  const mean = (x: number) => -camber * 4 * x * (1 - x);
  for (let i = 0; i <= m; i++) {
    const x = 1 - i / m;
    pts.push([x, mean(x) + yt(x)]);
  }
  for (let i = 1; i < m; i++) {
    const x = i / m;
    pts.push([x, mean(x) - yt(x)]);
  }
  const a = (angleDeg * Math.PI) / 180;
  const ca = Math.cos(a),
    sa = Math.sin(a);
  return pts.map(([x, z]) => {
    const y = (x - 0.5) * chord,
      zz = z * chord;
    return [y * ca - zz * sa, y * sa + zz * ca] as P2;
  });
}

/** Straight prism of a (y,z) section along x. */
export function prismX(mb: MB, section: P2[], x0: number, x1: number, z = 0): void {
  const frames = [x0, x1].map((x) => ({ p: [x, 0, z] as V3, a: [0, 1, 0] as V3, b: [0, 0, 1] as V3 }));
  sweep(mb, frames, section);
}

export { boxC, clamp, rectSection, superRing };
