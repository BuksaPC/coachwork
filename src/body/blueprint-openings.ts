/**
 * Opening outlines -> fixtures. A drawn outline (headlamp, grille, tail lamp, plate, intake, fog lamp, side indicator,
 * exhaust tip, bumper; roles in blueprint-opening-defs.ts) places and sizes the matching fixture:
 *
 *  - the fixture is created when missing (an unlinked fixture of the same kind on that end of the car is adopted first),
 *    with a default variant whose style follows the outline (round lamp for a round outline, rectangle otherwise);
 *  - its anchor (u, v) comes from the face-placement ray (src/parts/face-placement.ts) through the outline centre. A ray
 *    through the exact centre can slip through a seam or hit the wrong end of the body, so the hit must face the right
 *    way (front hits have u < 0.5, rear hits u > 0.5) and the ray is nudged a few millimetres until it does;
 *  - width / height / shape come from the outline; an outline drawn on one side only makes a mirrored pair;
 *  - the fixture keeps `link` = the role id, so redrawing the outline and syncing again updates it.
 *
 * Bumper outlines set the bumper's height, vertical position, width and wrap (how far the body curves back at its ends);
 * the side-view bumper outline sets how far it stands out.
 */
import type { BodySurface } from '../core/contracts';
import type { BlueprintCurve, CarDesign, FixtureInstance, Values } from '../core/design';
import { buildCar } from '../core/pipeline';
import { FIXTURE_VARIANTS } from '../parts/catalog';
import { facePlacementAnchor } from '../parts/face-placement';
import { refineUV } from '../parts/fixtures';
import { openingDef, OPENINGS, PLATE_SIZES, type OpeningDef } from './blueprint-opening-defs';

type P2 = [number, number];
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;

export interface OutlineStats { h0: number; h1: number; v0: number; v1: number; cx: number; cz: number; w: number; h: number; fill: number; round: boolean; oval: boolean; tapered: boolean }

/** Size and form of a closed outline (handle plane coordinates: front / rear x and z, side y and z). */
export function outlineStats(c: BlueprintCurve): OutlineStats {
  // measured on the handle polygon: the smooth curve through a few handles overshoots them at corners
  const poly: P2[] = c.points.map((p) => [p.h, p.v]);
  let h0 = Infinity, h1 = -Infinity, v0 = Infinity, v1 = -Infinity, a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    h0 = Math.min(h0, p[0]); h1 = Math.max(h1, p[0]); v0 = Math.min(v0, p[1]); v1 = Math.max(v1, p[1]);
    a += p[0] * q[1] - q[0] * p[1];
  }
  const w = h1 - h0, h = v1 - v0, fill = Math.abs(a) / 2 / Math.max(1e-9, w * h), aspect = w / Math.max(1e-9, h);
  const band = (lo: number, hi: number) => { const s = poly.filter((p) => p[1] >= lo && p[1] <= hi).map((p) => p[0]); return s.length ? Math.max(...s) - Math.min(...s) : w; };
  const top = band(v1 - h * 0.25, v1), bot = band(v0, v0 + h * 0.25);
  const oval = fill < 0.87;
  return { h0, h1, v0, v1, cx: (h0 + h1) / 2, cz: (v0 + v1) / 2, w, h, fill, oval, round: oval && aspect > 0.78 && aspect < 1.28, tapered: !oval && Math.abs(top - bot) / Math.max(1e-9, w) > 0.15 };
}

export interface OpeningResult {
  role: string;
  fixtureId: string;
  created: boolean;
  adopted: boolean;
  mirror: boolean;
  anchor: { u: number; v: number } | null;
  width: number;
  height: number;
  /** Style / outline shape the fixture got. */
  shape: string;
  /** Distance (m) between the outline centre and the placed fixture's centre in the outline's view. */
  miss: number;
  /** How far (m) the ray had to be nudged off the outline centre to land on a front / rear facing hit. */
  nudge: number;
  warnings: string[];
}

const NUDGE = [0, 0.004, 0.008, 0.015, 0.03];
/** Face-placement ray through (h, z) of an end face; nudged until the hit faces the right end and lands near the aim. */
export function rayAnchor(surface: BodySurface, end: 'front' | 'rear' | 'side', h: number, z: number): { anchor: { u: number; v: number }; nudge: number; at: [number, number, number]; /** No ray hit: the nearest body point was used. */ nearest?: boolean } | null {
  const face = end === 'side' ? 'left' : end;
  const horizontal = end === 'side' ? h - surface.layout.frontAxleY : h;
  for (const r of NUDGE) for (let k = 0; k < (r === 0 ? 1 : 8); k++) {
    const t = (k / 8) * Math.PI * 2, dh = r * Math.cos(t), dz = r * Math.sin(t);
    const a = facePlacementAnchor(surface, { face, horizontal: horizontal + dh, height: z + dz });
    if (!a) continue;
    if (end === 'front' && a.u >= 0.5) continue; // seam / wrong end: the front hit must be on the front half
    if (end === 'rear' && a.u <= 0.5) continue;
    const p = surface.pointAt(a.u, a.v).position;
    if (end === 'side' ? p[0] < 0 : false) continue;
    const miss = end === 'side' ? Math.hypot(p[1] - h, p[2] - z) : Math.hypot(p[0] - h, p[2] - z);
    if (miss > 0.05 + r) continue;
    return { anchor: a, nudge: r, at: p };
  }
  // nothing straight behind the outline (a tip hanging below the bumper, an outline just off the body): nearest surface point
  const aim: [number, number, number] = end === 'side' ? [surface.bounds.max[0], h, z] : [h, end === 'front' ? surface.bounds.min[1] : surface.bounds.max[1], z];
  const np = surface.project(aim);
  if (end === 'front' ? np.u < 0.5 : end === 'rear' ? np.u > 0.5 : true) {
    const anchor = refineUV(surface, np), p = surface.pointAt(anchor.u, anchor.v).position;
    return { anchor, nudge: end === 'side' ? Math.hypot(p[1] - h, p[2] - z) : Math.hypot(p[0] - h, p[2] - z), at: p, nearest: true };
  }
  return null;
}

const mm = (v: number, lo: number, hi: number) => r4(clamp(v, lo, hi));
interface Patch { values: Values; scale?: [number, number, number]; shape: string }

/** Fixture parameters an outline asks for (`prev` = the fixture being updated: its style is kept except where the outline decides it). */
function patchFor(def: OpeningDef, s: OutlineStats, prev: FixtureInstance | undefined): Patch {
  const keep = (k: string) => prev?.values[k];
  const w = s.w, h = s.h;
  switch (def.type) {
    case 'headlight': {
      const style = prev ? String(keep('style') ?? 'rectangular') : s.round ? 'round' : w / h > 3.5 ? 'led_strip' : 'rectangular';
      return s.round && style === 'round'
        ? { values: { style, width: mm((w + h) / 2, 0.06, 0.8), height: mm((w + h) / 2, 0.02, 0.4) }, shape: style }
        : { values: { style, width: mm(w, 0.06, 0.8), height: mm(h, 0.02, 0.4) }, shape: style };
    }
    case 'taillight': {
      const style = prev ? String(keep('style') ?? 'cluster') : s.round ? 'round' : h / w > 2 ? 'vertical' : w / h > 3.5 ? 'strip' : 'cluster';
      const d = style === 'round' ? (w + h) / 2 : 0;
      return { values: { style, width: mm(d || w, 0.04, 1.8), height: mm(d || h, 0.02, 0.4) }, shape: style };
    }
    case 'grille': {
      const shape = s.oval ? 'oval' : s.tapered ? 'trapezoid' : 'rect';
      return { values: { ...(prev && keep('shape') === 'scudetto' ? {} : { shape }), width: mm(w, 0.06, 2.8), height: mm(h, 0.03, 1.2) }, shape: String(keep('shape') === 'scudetto' ? 'scudetto' : shape) };
    }
    case 'side_intake': {
      const shape = s.oval ? 'oval' : s.tapered ? 'trapezoid' : 'rect';
      return { values: { shape, width: mm(w, 0.06, 2.8), height: mm(h, 0.03, 1.2) }, shape };
    }
    case 'license_plate': {
      const size = w / h > 3 ? 'eu' : 'us', [nw, nh] = PLATE_SIZES[size];
      const sx = w / nw, sy = h / nh, scale: [number, number, number] | undefined = Math.abs(sx - 1) > 0.03 || Math.abs(sy - 1) > 0.03 ? [r4(sx), r4(sy), 1] : undefined;
      return { values: { size }, scale, shape: size };
    }
    case 'foglight': {
      const style = s.round || s.oval ? 'round' : 'rect';
      return { values: { style, size: mm(style === 'round' ? (w + h) / 2 : w, 0.04, 0.3) }, shape: style };
    }
    case 'indicator':
      return { values: { style: 'sidemarker', width: mm(w, 0.02, 0.5), height: mm(h, 0.01, 0.2) }, shape: 'sidemarker' };
    case 'exhaust_tip': {
      const oval = !s.round && w / h > 1.5;
      return { values: { style: oval ? 'oval' : 'round', radius: mm(oval ? w / 2.7 : (w + h) / 4, 0.015, 0.1) }, shape: oval ? 'oval' : 'round' };
    }
    default: // bumper
      return { values: { width: mm(w, 0.2, 3), height: mm(h, 0.035, 0.6) }, shape: 'bar' };
  }
}

const curveFor = (bp: CarDesign['body']['blueprint'], id: string): BlueprintCurve | undefined => {
  const c = bp?.curves.find((x) => x.id === id && x.visible !== false);
  return c && c.points.length >= 3 ? c : undefined;
};

/** Drawn opening roles (primary outlines, then the side-view ones that feed them) in the blueprint. */
export const drawnOpenings = (d: CarDesign): string[] => OPENINGS.filter((o) => curveFor(d.body.blueprint, o.id)).map((o) => o.id);

const variantOf = (id: string) => FIXTURE_VARIANTS.find((v) => v.id === id);
const endOf = (f: FixtureInstance): 'front' | 'rear' => (f.anchor.u < 0.5 ? 'front' : 'rear');
const freeId = (base: string, used: Set<string>) => { let id = base, n = 2; while (used.has(id)) id = `${base}_${n++}`; used.add(id); return id; };

/**
 * Places / sizes the fixtures of the drawn opening outlines (all of them, or `only` role ids). Returns the new design (the
 * same object when nothing changed) and one result per role. Needs the body surface: built once from the design.
 */
export function syncOpenings(design: CarDesign, only?: string[]): { design: CarDesign; results: OpeningResult[] } {
  const bp = design.body.blueprint;
  const prim = only?.map((id) => openingDef(id)?.feeds ?? id);
  const roles = OPENINGS.filter((o) => !o.feeds && (!prim || prim.includes(o.id)) && (curveFor(bp, o.id) || (OPENINGS.some((f) => f.feeds === o.id && curveFor(bp, f.id)) && o.type === 'bumper')));
  if (!bp || !roles.length) return { design, results: [] };
  const surface = buildCar({ ...design, fixtures: [], references: undefined }, { quality: 'preview' }).body.surface;
  const fixtures = design.fixtures.map((f) => ({ ...f }));
  const used = new Set(fixtures.map((f) => f.id)), claimed = new Set(fixtures.filter((f) => f.link && !roles.some((r) => r.id === f.link)).map((f) => f.id));
  const results: OpeningResult[] = [];
  for (const def of roles) {
    const main = curveFor(bp, def.id), side = OPENINGS.filter((o) => o.feeds === def.id).map((o) => curveFor(bp, o.id)).find(Boolean);
    const warnings: string[] = [];
    const st = main ? outlineStats(main) : undefined, sst = side ? outlineStats(side) : undefined;
    // existing fixture: the linked one, else an unlinked one of this kind on this end (the closest to the outline)
    let prev = fixtures.find((f) => f.link === def.id);
    let adopted = false;
    const ray = (h: number, z: number) => rayAnchor(surface, def.end, h, z);
    const aimH = st ? (def.type === 'bumper' ? 0 : st.cx) : undefined;
    if (!prev) {
      const cands = fixtures.filter((f) => !f.link && !claimed.has(f.id) && f.type === def.type && (def.end === 'side' ? f.values.style === 'sidemarker' : endOf(f) === def.end));
      if (cands.length) { const a = aimH !== undefined && st ? ray(aimH, st.cz)?.anchor : undefined; prev = a ? cands.reduce((b, c) => (Math.abs(c.anchor.v - a.v) < Math.abs(b.anchor.v - a.v) ? c : b)) : cands[0]; adopted = true; }
    }
    if (!st && !(def.type === 'bumper' && sst)) {
      results.push({ role: def.id, fixtureId: prev?.id ?? '', created: false, adopted: false, mirror: false, anchor: null, width: 0, height: 0, shape: '', miss: Infinity, nudge: 0, warnings: ['Needs the front / rear outline of this role (the side-view one only refines it).'] });
      continue;
    }
    const base = st ?? sst!; // bumper with only the side outline: height and place from it, centred
    const centreH = st ? aimH! : 0;
    const hit = ray(centreH, base.cz);
    if (!hit) { results.push({ role: def.id, fixtureId: prev?.id ?? '', created: false, adopted: false, mirror: false, anchor: null, width: base.w, height: base.h, shape: '', miss: Infinity, nudge: 0, warnings: ['No body surface found behind the outline centre (outline outside the body?).'] }); continue; }
    if (hit.nearest) warnings.push('No ray hit behind the outline centre: placed on the nearest body point.');
    // an exhaust tip is a single pipe unless the car already has a mirrored pair
    const mirror = def.pair && !!st && st.h0 * st.h1 >= 0 && Math.abs(st.cx) > 0.02 && (def.type !== 'exhaust_tip' || prev?.mirror === true);
    let patch: Patch;
    if (def.type === 'bumper') {
      const width = st ? st.w : clamp(((surface.bounds.max[0] - surface.bounds.min[0])) * 0.9, 0.2, 3);
      const sd = { ...base, w: width, h: base.h } as OutlineStats;
      patch = patchFor(def, sd, prev);
      const front = def.end === 'front', ax = Math.max(0.05, width / 2 - 0.01);
      const yAt = (x: number) => { const p = surface.raycast([x, front ? surface.bounds.min[1] - 1 : surface.bounds.max[1] + 1, base.cz], [0, front ? 1 : -1, 0]); return p ? p.position[1] : undefined; };
      const y0 = yAt(0), y1 = yAt(ax);
      if (y0 !== undefined && y1 !== undefined) patch.values.wrap = mm(front ? y1 - y0 : y0 - y1, 0, 0.6);
      if (sst && y0 !== undefined) patch.values.protrusion = mm(front ? y0 - sst.h0 : sst.h1 - y0, 0, 0.3);
    } else patch = patchFor(def, st!, prev);
    let created = false, inst: FixtureInstance;
    if (prev) {
      inst = prev;
      Object.assign(inst, { anchor: hit.anchor, mirror: def.pair ? mirror : false, link: def.id, values: { ...inst.values, ...patch.values } });
      if (patch.scale) inst.scale = patch.scale; else if (def.type === 'license_plate') inst.scale = [1, 1, 1];
    } else {
      const variant = variantOf(def.type === 'license_plate' ? `plate_${def.end}_${patch.values.size}` : def.variant) ?? variantOf(def.variant);
      if (!variant) { warnings.push(`No catalogue variant ${def.variant}.`); results.push({ role: def.id, fixtureId: '', created: false, adopted: false, mirror, anchor: hit.anchor, width: base.w, height: base.h, shape: patch.shape, miss: Infinity, nudge: hit.nudge, warnings }); continue; }
      inst = { id: freeId(variant.id, used), type: def.type, values: { ...variant.values, ...patch.values, _variant: variant.id }, anchor: hit.anchor, offset: def.type === 'license_plate' ? 0.045 : 0, rotation: 0, scale: patch.scale ?? [1, 1, 1], mirror: def.pair ? mirror : false, link: def.id };
      fixtures.push(inst); created = true;
    }
    claimed.add(inst.id);
    const p = surface.pointAt(inst.anchor.u, inst.anchor.v).position;
    const miss = def.end === 'side' ? Math.hypot(p[1] - base.cx, p[2] - base.cz) : Math.hypot(p[0] - centreH, p[2] - base.cz);
    const [w, h] = [base.w, base.h];
    results.push({ role: def.id, fixtureId: inst.id, created, adopted: adopted && !created, mirror: inst.mirror, anchor: inst.anchor, width: w, height: h, shape: patch.shape, miss, nudge: hit.nudge, warnings });
  }
  const changed = results.some((r) => r.fixtureId);
  return { design: changed ? { ...design, fixtures } : design, results };
}

/** Re-places the fixtures of every drawn opening outline (after a refit or an edit). Same design when none are drawn. */
export const syncLinkedOpenings = (design: CarDesign): CarDesign => (drawnOpenings(design).length ? syncOpenings(design).design : design);

/** Drops the link of fixtures that followed `role` (the fixture itself stays). */
export function unlinkOpening(design: CarDesign, role: string): CarDesign {
  if (!design.fixtures.some((f) => f.link === role)) return design;
  return { ...design, fixtures: design.fixtures.map((f) => { if (f.link !== role) return f; const { link: _l, ...rest } = f; return rest; }) };
}
export { openingDef };
