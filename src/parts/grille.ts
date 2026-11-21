/** Pure, bounded grille designer shared by nose grilles and side / bumper intakes. */
import type { BodySurface } from '../core/contracts';
import type { CarDesign, FixtureInstance, Values } from '../core/design';
import { computeNormals, type MaterialId, type MeshData } from '../core/mesh';
import { resolveParams, type ParamDef } from '../core/params';
import { buildCage } from '../body/cage';
import { bParam, cParam, mm, nParam, scaleMeshes, type FixtureType } from './fixture-lib';
import { Kit, clamp, extrude, roundRectPoly, triangulate, type MB, type P2 } from './geom';

/** Values deliberately retain the old shape/style ids so saved catalogue fixtures still load. */
export const GRILLE_SHAPES: [string, string][] = [
  ['rect', 'Rectangle'], ['rounded', 'Rounded rectangle'], ['oval', 'Oval'], ['hex', 'Hexagon'],
  ['trapezoid', 'Trapezoid'], ['shield', 'Shield'], ['scudetto', 'Deep triangular scudetto'], ['twin', 'Split kidney'],
  ['splitHorizontal', 'Split horizontal'], ['freeform', 'Freeform polygon'], ['bodyOpening', 'Body opening']
];
export const GRILLE_PATTERNS: [string, string][] = [
  ['bars', 'Horizontal slats'], ['slats', 'Vertical slats'], ['honeycomb', 'Honeycomb'],
  ['diamond', 'Diamond mesh'], ['square', 'Square mesh'], ['crosshatch', 'Crosshatch'],
  ['truck', 'Vertical truck bars'], ['studs', 'Dotted / stud'], ['solid', 'Solid with badge'], ['open', 'Open']
];
export const DEFAULT_GRILLE_POINTS = '[[-1,-1],[1,-1],[1,0.6],[0.65,1],[-0.65,1],[-1,0.6]]';
export const GRILLE_TRIANGLE_BUDGET = 24000;

export function grilleParams(width = 0.6, height = 0.16, style = 'mesh'): ParamDef[] {
  return [
    bParam('cutIntoBody', 'Cut into body', 'Grille outline', false),
    mm('cutDepth', 'Body opening depth', 'Grille outline', 0.015, 0.25, 0.07, 0.001),
    bParam('terminateHoodLines', 'Terminate hood lines at shield top', 'Grille outline', false),
    cParam('shape', 'Outline shape', 'Grille outline', 'rect', GRILLE_SHAPES),
    { ...bParam('fitOpening', 'Fit position to body opening', 'Grille outline', true), visible: (v) => v.shape === 'bodyOpening' },
    mm('width', 'Width', 'Grille outline', 0.06, 2.8, width, 0.01),
    mm('height', 'Height', 'Grille outline', 0.03, 1.2, height, 0.005),
    mm('radius', 'Corner radius', 'Grille outline', 0, 0.3, 0.025, 0.001),
    mm('splitGap', 'Split gap', 'Grille outline', 0.004, 0.3, 0.035, 0.001),
    cParam('style', 'Infill pattern', 'Grille infill', style, [...GRILLE_PATTERNS, ['mesh', 'Woven mesh (classic)'], ['eggcrate', 'Egg-crate (classic)']]),
    nParam('count', 'Pattern density', 'Grille infill', 2, 40, 1, 7),
    mm('thickness', 'Bar thickness', 'Grille infill', 0.001, 0.06, 0.004, 0.001),
    mm('depth', 'Bar depth', 'Grille infill', 0.002, 0.15, 0.012, 0.001),
    nParam('angle', 'Pattern angle', 'Grille infill', -90, 90, 1, 0, { unit: '°' }),
    mm('recess', 'Recess depth', 'Grille infill', 0, 0.15, 0.02, 0.001),
    cParam('material', 'Infill material', 'Grille finish', 'legacy', [['legacy', 'Match classic finish'], ['blackGloss', 'Black gloss'], ['blackMatte', 'Black matte'], ['chrome', 'Chrome'], ['body', 'Body colour'], ['carbon', 'Carbon']]),
    cParam('frameStyle', 'Surround', 'Grille frame', 'thin', [['none', 'None'], ['thin', 'Thin'], ['thick', 'Thick'], ['chrome', 'Chrome'], ['body', 'Body colour']]),
    mm('frame', 'Frame thickness', 'Grille frame', 0.001, 0.12, 0.018, 0.001),
    cParam('finish', 'Frame finish', 'Grille frame', 'chrome', [['chrome', 'Chrome'], ['black', 'Black'], ['body', 'Body colour']]),
    bParam('badge', 'Badge placeholder', 'Grille badge', false),
    nParam('badgeX', 'Badge horizontal position', 'Grille badge', -1, 1, 0.01, 0),
    nParam('badgeY', 'Badge vertical position', 'Grille badge', -1, 1, 0.01, 0),
    mm('badgeSize', 'Badge size', 'Grille badge', 0.01, 0.25, 0.055, 0.001),
    nParam('curvature', 'Follow surface curvature', 'Grille outline', 0, 1, 0.05, 1)
  ];
}

const area = (p: P2[]) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2;
const cross = (a: P2, b: P2, c: P2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** Reject degenerate and self-intersecting user outlines; cap point count for interactive/export budgets. */
export function parseGrillePoints(value: unknown): P2[] {
  let pts: unknown;
  try { pts = typeof value === 'string' ? JSON.parse(value) : value; } catch { pts = null; }
  const fallback = () => JSON.parse(DEFAULT_GRILLE_POINTS) as P2[];
  if (!Array.isArray(pts) || pts.length < 3 || pts.length > 32 || !pts.every((p) => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === 'number' && Number.isFinite(n)))) return fallback();
  let p: P2[] = pts.map(([x, y]) => [clamp(x, -1, 1), clamp(y, -1, 1)]);
  if (p.length > 3 && Math.hypot(p[0][0] - p.at(-1)![0], p[0][1] - p.at(-1)![1]) < 1e-6) p.pop();
  if (Math.abs(area(p)) < 0.005) return fallback();
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-5) return fallback();
    for (let j = i + 2; j < p.length; j++) {
      if ((j + 1) % p.length === i) continue;
      const c = p[j], d = p[(j + 1) % p.length];
      if (cross(a, b, c) * cross(a, b, d) <= 0 && cross(c, d, a) * cross(c, d, b) <= 0 && Math.max(Math.min(a[0], b[0]), Math.min(c[0], d[0])) <= Math.min(Math.max(a[0], b[0]), Math.max(c[0], d[0])) && Math.max(Math.min(a[1], b[1]), Math.min(c[1], d[1])) <= Math.min(Math.max(a[1], b[1]), Math.max(c[1], d[1]))) return fallback();
    }
  }
  if (area(p) < 0) p = p.reverse();
  return p;
}

/** Outline loops in local metres. A split grille returns two disjoint CCW loops. */
export function grilleOutline(shape: string, width = 1, height = 0.4, radius = 0.04, points: unknown = DEFAULT_GRILLE_POINTS, gap = 0.035): P2[][] {
  const hx = width / 2, hy = height / 2;
  const ellipse = (x: number, y: number, cx = 0, cy = 0): P2[] => Array.from({ length: 32 }, (_, i) => [cx + x * Math.cos(i * Math.PI / 16), cy + y * Math.sin(i * Math.PI / 16)]);
  switch (shape) {
    case 'oval': return [ellipse(hx, hy)];
    case 'hex': return [[[hx, 0], [hx * 0.55, hy], [-hx * 0.55, hy], [-hx, 0], [-hx * 0.55, -hy], [hx * 0.55, -hy]]];
    case 'trapezoid': return [[[hx, -hy], [hx * 0.8, hy], [-hx * 0.8, hy], [-hx, -hy]]];
    case 'scudetto': return [[[0, -hy], [hx * 0.24, -hy * 0.65], [hx * 0.65, hy * 0.2], [hx * 0.96, hy * 0.75], [hx, hy * 0.9], [hx * 0.78, hy], [-hx * 0.78, hy], [-hx, hy * 0.9], [-hx * 0.96, hy * 0.75], [-hx * 0.65, hy * 0.2], [-hx * 0.24, -hy * 0.65]]];
    case 'shield': return [[[0, -hy], [hx * 0.8, -hy * 0.35], [hx, hy], [-hx, hy], [-hx * 0.8, -hy * 0.35]]];
    case 'rounded': return [roundRectPoly(hx, hy, Math.max(0.00001, radius), 0, 0, 4)];
    case 'twin': {
      const g = Math.min(gap, width * 0.4), rx = (width - g) / 4;
      return [-1, 1].map((sign) => {
        const cx = sign * (g / 2 + rx);
        return ellipse(rx, hy, cx).map(([x, y]): P2 => [cx + (x - cx + sign * rx * 0.14 * (1 - (y / hy) ** 2)) / 1.14, y]);
      });
    }
    case 'splitHorizontal': {
      const g = Math.min(gap, height * 0.4), ry = (height - g) / 4;
      return [-1, 1].map((sign) => roundRectPoly(hx, ry, Math.max(0.00001, radius), 0, sign * (g / 2 + ry), 3));
    }
    case 'freeform': return [parseGrillePoints(points).map(([x, y]): P2 => [x * hx, y * hy])];
    default: return [[[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]]];
  }
}

function pointInside(poly: P2[], p: P2): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j], b = poly[i];
    if (Math.abs(cross(a, b, p)) < 1e-9 && p[0] >= Math.min(a[0], b[0]) - 1e-9 && p[0] <= Math.max(a[0], b[0]) + 1e-9 && p[1] >= Math.min(a[1], b[1]) - 1e-9 && p[1] <= Math.max(a[1], b[1]) + 1e-9) return true;
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** Convex clipping against a triangle; used only for bars that meet an outline edge. */
function clip(poly: P2[], triangle: P2[]): P2[] {
  let out = poly;
  for (let i = 0; i < 3; i++) {
    const a = triangle[i], b = triangle[(i + 1) % 3], input = out;
    out = [];
    for (let j = 0; j < input.length; j++) {
      const p = input[j], q = input[(j + 1) % input.length], dp = cross(a, b, p), dq = cross(a, b, q);
      if (dp >= -1e-10) out.push(p);
      if ((dp >= 0) !== (dq >= 0)) { const t = dp / (dp - dq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
    }
  }
  // Coincident clipping corners must not leave zero-area faces or repeated edges.
  return out.filter((p, i) => Math.hypot(p[0] - out[(i + out.length - 1) % out.length][0], p[1] - out[(i + out.length - 1) % out.length][1]) > 1e-8);
}

function inset(poly: P2[], amount: number): P2[] {
  const cx = poly.reduce((s, p) => s + p[0], 0) / poly.length, cy = poly.reduce((s, p) => s + p[1], 0) / poly.length;
  const hx = Math.max(...poly.map((p) => Math.abs(p[0] - cx))), hy = Math.max(...poly.map((p) => Math.abs(p[1] - cy)));
  return poly.map(([x, y]) => [cx + (x - cx) * Math.max(0.1, 1 - amount / hx), cy + (y - cy) * Math.max(0.1, 1 - amount / hy)]);
}

function ring(mb: MB, outer: P2[], inner: P2[], z0: number, z1: number): void {
  for (let i = 0; i < outer.length; i++) {
    const j = (i + 1) % outer.length, a = outer[i], b = outer[j], c = inner[j], d = inner[i];
    mb.face([[a[0], a[1], z1], [b[0], b[1], z1], [c[0], c[1], z1], [d[0], d[1], z1]]);
    mb.face([[a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1]]);
    mb.face([[d[0], d[1], z0], [d[0], d[1], z1], [c[0], c[1], z1], [c[0], c[1], z0]]);
    mb.face([[d[0], d[1], z0], [c[0], c[1], z0], [b[0], b[1], z0], [a[0], a[1], z0]]);
  }
}

const material = (v: string): MaterialId => v === 'chrome' ? 'trim_chrome' : v === 'body' ? 'paint' : v === 'carbon' ? 'carbon' : v === 'blackGloss' ? 'grille_mesh' : 'trim_black';

function makeGrille(k: Kit, v: Values): void {
  const width = v.width as number, height = v.height as number, depth = v.depth as number;
  const style = v.style as string, surround = v.frameStyle as string;
  const frame = surround === 'none' ? 0 : (v.frame as number) * (surround === 'thick' ? 1.8 : 1);
  // The body is not boolean-cut by a fixture: recess the infill relative to a raised lip, never behind the skin.
  const cut = v.cutIntoBody === true;
  const floor = cut ? -(v.cutDepth as number) + 0.003 : 0;
  const thick = v.thickness as number, z0 = floor + 0.007, z1 = z0 + depth;
  const lipZ = cut ? 0.003 : z1 + (v.recess as number);
  const finish = v.material === 'legacy' ? (['bars', 'slats', 'eggcrate', 'solid', 'truck'].includes(style) ? v.finish as string : 'blackGloss') : v.material as string;
  const mb = k.m(material(finish));
  for (const outer of grilleOutline(v.shape as string, width, height, v.radius as number, v.freeformPoints, v.splitGap as number)) {
    const poly = inset(outer, frame), ix = triangulate(poly);
    const tris = Array.from({ length: ix.length / 3 }, (_, i) => [poly[ix[i * 3]], poly[ix[i * 3 + 1]], poly[ix[i * 3 + 2]]]);
    if (frame > 0) ring(k.m(material(surround === 'chrome' || surround === 'body' ? surround : v.finish as string)), outer, poly, cut ? floor : style === 'open' ? Math.min(-0.012, -(v.recess as number)) : -0.006, style === 'open' ? 0.012 : lipZ);
    // Open infill is genuinely open: no hidden backing plate. A narrow mounting edge remains when frame=none.
    if (surround === 'none') ring(mb, outer, inset(outer, Math.min(0.001, Math.min(width, height) * 0.02)), -0.002, 0);
    if (style === 'open') continue;
    // Opaque back panel prevents body paint showing through the whole opening.
    extrude(k.m('trim_black'), poly, floor + 0.001, floor + 0.004);
    const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const w = maxX - minX, h = maxY - minY, cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const angle = (v.angle as number) * Math.PI / 180;
    const rot = ([x, y]: P2, a = angle): P2 => [cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a), cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a)];
    const emitPiece = (p: P2[]) => {
      // Reserve room for surrounds/badges even for a maximally jagged 32-point freeform outline.
      if (mb.idx.length / 3 + p.length * 4 - 4 <= GRILLE_TRIANGLE_BUDGET - 1024) extrude(mb, p, z0, z1);
    };
    const emit = (p: P2[]) => {
      if (Math.abs(area(p)) < 1e-10) return;
      // Convex polygons accept this fast path. For concave freeform outlines, clip all cells per triangle.
      if (v.shape !== 'freeform' && p.every((pt) => pointInside(poly, pt))) emitPiece(p);
      else for (const tri of tris) { const cut = clip(p, tri); if (cut.length >= 3 && Math.abs(area(cut)) > 1e-10) emitPiece(cut); }
    };
    const segment = (a: P2, b: P2, t = thick) => {
      const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
      if (len < 1e-8) return;
      const x = -dy / len * t / 2, y = dx / len * t / 2;
      emit([[a[0] - x, a[1] - y], [b[0] - x, b[1] - y], [b[0] + x, b[1] + y], [a[0] + x, a[1] + y]]);
    };
    let count = Math.round(v.count as number);
    if (style === 'mesh') count = Math.min(60, count * 3);
    if (style === 'eggcrate') count = Math.min(60, count * 2);
    // Density is along the longer dimension; aspect ratio and a cell limit keep even giant grilles bounded.
    const pitch = Math.max(Math.max(w, h) / (count + 1), Math.sqrt(w * h / (style === 'honeycomb' ? 130 : 210)));
    const lines = (a: number, bars: number | null = null, t = thick) => {
      const radius = Math.hypot(w, h) * 0.55;
      const extent = (Math.abs(Math.sin(a)) * w + Math.abs(Math.cos(a)) * h) / 2;
      const step = bars === null ? pitch : (2 * extent) / (bars + 1);
      for (let c = -extent + step; c < extent - step * 0.25; c += step) segment(rot([cx - radius, cy + c], a), rot([cx + radius, cy + c], a), t);
    };
    if (style === 'solid') extrude(mb, poly, z0, z1);
    else if (style === 'honeycomb') {
      const r = pitch / Math.sqrt(3), hh = r * Math.sqrt(3), ww = r * 1.5;
      for (let row = -1, x = minX - r; x <= maxX + r; x += ww, row++) {
        for (let y = minY - hh + (row % 2 ? hh / 2 : 0); y <= maxY + hh; y += hh) {
          const p = Array.from({ length: 6 }, (_, i): P2 => rot([x + r * Math.cos(i * Math.PI / 3), y + r * Math.sin(i * Math.PI / 3)]));
          // Every edge is shared with one neighbouring cell: three edges per cell avoids duplicate faces.
          for (let i = 0; i < 3; i++) segment(p[i], p[i + 1], Math.min(thick, pitch * 0.3));
        }
      }
    } else if (style === 'studs') {
      for (let x = minX + pitch / 2; x < maxX; x += pitch) for (let y = minY + pitch / 2; y < maxY; y += pitch) {
        const r = Math.min(thick * 1.5, pitch * 0.3);
        emit(Array.from({ length: 8 }, (_, i): P2 => rot([x + r * Math.cos(i * Math.PI / 4), y + r * Math.sin(i * Math.PI / 4)])));
      }
    } else if (style === 'bars') lines(angle, count);
    else if (style === 'slats') lines(angle + Math.PI / 2, count);
    else if (style === 'truck') lines(angle + Math.PI / 2, Math.max(2, Math.min(count, 16)), thick * 2.5);
    else if (style === 'diamond' || style === 'crosshatch') { lines(angle + Math.PI / 4); lines(angle - Math.PI / 4, null, style === 'crosshatch' ? thick * 0.6 : thick); }
    else if (style !== 'solid') { lines(angle); lines(angle + Math.PI / 2); }
  }
  if (v.badge || v.style === 'solid') {
    const size = Math.min(v.badgeSize as number, width * 0.5, height * 0.75);
    const x = (v.badgeX as number) * Math.max(0, width / 2 - size / 2), y = (v.badgeY as number) * Math.max(0, height / 2 - size / 2);
    extrude(k.m('trim_chrome'), roundRectPoly(size / 2, size * 0.35, size * 0.15, x, y, 3), Math.max(0.014, z1 + 0.002), Math.max(0.018, z1 + 0.006));
  }
}

/** Subdivide long faces before the placement pass bends them; otherwise long slats bridge a curved nose.
 * Only actual geometry is emitted, merged per material, and the complete fixture stays under its hard budget. */
function subdivideGrille(mesh: MeshData, maxEdge: number, triangleLimit: number): MeshData {
  const pos = Array.from(mesh.positions), uv = mesh.uvs ? Array.from(mesh.uvs) : null;
  const out: number[] = [], edges = new Map<string, number>();
  const stack: [number, number, number][] = [];
  for (let i = 0; i < mesh.indices.length; i += 3) stack.push([mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]]);
  let count = stack.length;
  const length2 = (a: number, b: number) => (pos[a * 3] - pos[b * 3]) ** 2 + (pos[a * 3 + 1] - pos[b * 3 + 1]) ** 2 + (pos[a * 3 + 2] - pos[b * 3 + 2]) ** 2;
  const midpoint = (a: number, b: number) => {
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    const saved = edges.get(key); if (saved !== undefined) return saved;
    const i = pos.length / 3;
    pos.push((pos[a * 3] + pos[b * 3]) / 2, (pos[a * 3 + 1] + pos[b * 3 + 1]) / 2, (pos[a * 3 + 2] + pos[b * 3 + 2]) / 2);
    if (uv) uv.push((uv[a * 2] + uv[b * 2]) / 2, (uv[a * 2 + 1] + uv[b * 2 + 1]) / 2);
    edges.set(key, i); return i;
  };
  while (stack.length) {
    const [a, b, c] = stack.pop()!;
    const lengths = [length2(a, b), length2(b, c), length2(c, a)], max = Math.max(...lengths);
    if (max > maxEdge ** 2 && count < triangleLimit) {
      const e = lengths.indexOf(max);
      const [x, y, z] = e === 0 ? [a, b, c] : e === 1 ? [b, c, a] : [c, a, b];
      const m = midpoint(x, y); stack.push([x, m, z], [m, y, z]); count++;
    } else out.push(a, b, c);
  }
  const result: MeshData = { ...mesh, positions: new Float32Array(pos), indices: new Uint32Array(out), uvs: uv ? new Float32Array(uv) : undefined };
  result.normals = computeNormals(result); return result;
}

function grilleType(id: string, width: number, height: number, style: string, mirrorable: boolean): FixtureType {
  const params = grilleParams(width, height, style);
  if (mirrorable) {
    const finish = params.find((p) => p.id === 'finish')!; finish.default = 'black';
    params.push(bParam('canopy', 'Scoop canopy', 'Grille frame', false));
  }
  return {
    id, label: mirrorable ? 'Side / bumper intake' : 'Grille', category: 'Intakes', paramDefs: params,
    defaultAnchor: { u: mirrorable ? 0.015 : 0.003, v: 0.08 }, mirrorable, conform: 0.25,
    build(values, scale) {
      const v: Values = { ...resolveParams(params, values), freeformPoints: typeof values.freeformPoints === 'string' ? values.freeformPoints : DEFAULT_GRILLE_POINTS };
      // Explicit density alias helps external / older designer clients without replacing saved count values.
      if (typeof values.density === 'number') v.count = clamp(values.density, 2, 40);
      const k = new Kit('body'); makeGrille(k, v);
      if (mirrorable && v.canopy) extrude(k.m('paint'), roundRectPoly((v.width as number) / 2, 0.02, 0.01, 0, (v.height as number) / 2 + 0.01), 0, 0.04);
      const meshes = k.done(id);
      const total = meshes.reduce((n, m) => n + m.indices.length / 3, 0);
      const spare = Math.max(0, GRILLE_TRIANGLE_BUDGET - total);
      return scaleMeshes(meshes.map((m) => subdivideGrille(m, 0.08, m.indices.length / 3 + Math.floor(spare * (m.indices.length / 3) / Math.max(1, total)))), scale);
    }
  };
}

export const grille = grilleType('grille', 0.6, 0.16, 'mesh', false);
export const side_intake = grilleType('side_intake', 0.3, 0.12, 'honeycomb', true);

/** Full-height conform retains grille depth instead of leaving raised bars floating above a bent base. */
export function resolveGrilleConform(values: Values): number {
  const c = typeof values.curvature === 'number' && Number.isFinite(values.curvature) ? values.curvature : 1;
  return clamp(c, 0, 1) * 0.25;
}

/** Opening dimensions and height use the same cage rules as body/panels.ts. Never modifies saved data. */
export function resolveGrillePlacement(design: CarDesign, surface: BodySurface, inst: FixtureInstance): FixtureInstance {
  if (!['grille', 'side_intake'].includes(inst.type) || inst.values.shape !== 'bodyOpening') return inst;
  const info = buildCage(design.body?.values ?? {}, design.wheels ?? {}).info;
  const p = info.values;
  const g = typeof p['nose.grilleSize'] === 'number' ? p['nose.grilleSize'] : 0.5;
  const h = 0.05 + 0.17 * g;
  const bottom = info.zb(info.yF) + (p['under.frontLip'] as number) + 0.05;
  const low = bottom + 0.12 + h / 2, high = info.heights.hoodFront - 0.05 - h / 2;
  const z = low + (high - low) * (p['nose.grilleHeight'] as number);
  const hit = surface.raycast([0, surface.bounds.min[1] - 1, z], [0, 1, 0]) ?? surface.project([0, surface.bounds.min[1], z]);
  return { ...inst, anchor: inst.values.fitOpening === false ? inst.anchor : { u: hit.u, v: hit.v }, values: { ...inst.values, width: (p['size.width'] as number) * (0.18 + 0.45 * g), height: h } };
}
