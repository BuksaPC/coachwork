/**
 * "Body: Sharp" of the Blueprint tab. The body follows the drawn straight lines as closely as the fixed cage allows: every
 * corner of a drawn line becomes a crisp crease at the cage station (or row) nearest to it, and the panels between two
 * corners stay flat. The rounding passes of the smooth body (softened line corners, soft cabin creases, tail-cap fairing) are
 * skipped; only the checks for real defects (folds, dents, ripples, self-intersection) still run.
 */
import type { SurfaceGrid } from './grid';
import type { BlueprintCurve, BodyBlueprint, CarDesign } from '../core/design';
import { KH, NS, RING, ROW, ST, ringIndex, type Cage } from './cage';
import { curveDef } from './blueprint';

/** Sharpness of a drawn corner: above the subdivision depth, so the crease stays fully crisp at every refinement level. */
export const SHARP_CREASE = 5;
/** A handle whose two segments turn by less than this (degrees) is not a corner (a collinear point on a line). */
const MIN_TURN = 9;

export const isSharp = (bp: BodyBlueprint | undefined | null): boolean => bp?.bodyStyle === 'sharp';

/** Indices of the handles of a drawn line that really are corners (flagged corner, interior, turning by at least MIN_TURN degrees). */
export function cornerHandles(c: BlueprintCurve): number[] {
  const out: number[] = [];
  for (let i = 1; i < c.points.length - 1; i++) {
    const p = c.points[i], a = c.points[i - 1], b = c.points[i + 1];
    if (!p.corner || p.t) continue;
    const ux = p.h - a.h, uy = p.v - a.v, vx = b.h - p.h, vy = b.v - p.v;
    const turn = Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / ((Math.hypot(ux, uy) * Math.hypot(vx, vy)) || 1)))) * 180 / Math.PI;
    if (turn >= MIN_TURN) out.push(i);
  }
  return out;
}

interface Crease { kind: 'U' | 'V'; at: number; from: number; to: number }

const nearest = (n: number, dist: (i: number) => number, lo: number, hi: number): number => {
  let best = lo, bd = Infinity;
  for (let i = lo; i <= hi; i++) { const d = dist(i); if (d < bd) { bd = d; best = i; } }
  return best;
};

/** The creases the corners of the drawn lines ask for: cross creases at stations, row creases along the car. */
export function sharpCreaseList(cage: Cage, bp: BodyBlueprint): Crease[] {
  const out: Crease[] = [];
  const yAt = (s: number, row: number) => cage.pos[(s * RING + row) * 3 + 1];
  const { cowl } = ST;
  for (const c of bp.curves) {
    if (c.visible === false) continue;
    const def = curveDef(c.id);
    if (!def || (def.kind !== 'outline' && def.kind !== 'section')) continue;
    const corners = cornerHandles(c);
    if (!corners.length) continue;
    if (def.kind === 'outline') {
      const row = c.row ?? def.row ?? ROW.char;
      for (const i of corners) {
        const p = c.points[i];
        if (def.view === 'side') {
          // a corner of a height line: the station nearest in y, creased across the whole upper body from the beltline up
          const s = nearest(NS, (q) => Math.abs(yAt(q, row) - p.h), 1, NS - 2);
          if (c.id === 'top') out.push({ kind: 'U', at: s, from: ROW.belt, to: KH - 1 });
          else if (c.id === 'shoulder' || c.id === 'belt') out.push({ kind: 'U', at: s, from: row, to: row });
        } else if (c.id === 'plan') {
          // a corner of the plan outline: a crease ring at the nearest station over the flank
          const s = nearest(NS, (q) => Math.abs(yAt(q, ROW.char) - p.v), 1, NS - 2);
          out.push({ kind: 'U', at: s, from: ROW.rocker, to: KH - 1 });
        }
      }
    } else {
      const s = c.station ?? def.station!;
      for (const i of corners) {
        const p = c.points[i];
        // a corner of a cross-section: the row nearest to it runs as a crease along the car where this section governs
        const k = nearest(KH, (r) => Math.hypot(cage.pos[(s * RING + r) * 3] - p.h, cage.pos[(s * RING + r) * 3 + 2] - p.v), 2, KH - 2);
        const span: [number, number] = s < cowl ? [3, cowl] : s <= ST.roofEnd ? [cowl, ST.roofEnd] : [ST.roofEnd, NS - 4];
        out.push({ kind: 'V', at: k, from: span[0], to: span[1] });
      }
    }
  }
  return out;
}

/** Stations carrying a cross crease of the drawn corners (the fit basis lets the offsets kink there). */
export function sharpStations(cage: Cage, bp: BodyBlueprint): number[] {
  return [...new Set(sharpCreaseList(cage, bp).filter((c) => c.kind === 'U').map((c) => c.at))].sort((a, b) => a - b);
}

/** Tags the creases of the drawn corners on the cage (fully sharp), for the fit and the build alike. */
export function applySharpCreases(cage: Cage, bp: BodyBlueprint): void {
  for (const c of sharpCreaseList(cage, bp)) {
    // a crease that stops in the middle of a panel fades out over two rows (an abrupt end dents the panel beside it)
    if (c.kind === 'U') for (let k = Math.max(1, c.from - 2); k <= c.to; k++) for (const side of [1, -1]) { const i = c.at * RING + ringIndex(k, side); cage.sharpU[i] = Math.max(cage.sharpU[i], SHARP_CREASE * (k >= c.from ? 1 : (k - c.from + 3) / 3.5)); }
    else for (let s = c.from; s <= c.to; s++) for (const side of [1, -1]) { const i = s * RING + ringIndex(c.at, side); cage.sharpV[i] = Math.max(cage.sharpV[i], SHARP_CREASE); }
  }
}

export const isSharpDesign = (d: CarDesign): boolean => isSharp(d.body.blueprint);

/**
 * Vertices of a built surface within two stations (or two rows) of a crease the user drew: the corner turns sharply there on
 * purpose, so the dent / crease checks (which compare the turn with the plain body) must not call it a defect.
 */
export function drawnCreases(sb: { grid: SurfaceGrid; cage: Cage }): (i: number, j: number) => boolean {
  const { grid, cage } = sb, f = (grid.U - 1) / (NS - 1), V = grid.V, cells = new Uint8Array(grid.U * V);
  const mark = (i0: number, j0: number, di: number, dj: number) => {
    for (let i = Math.max(0, Math.round(i0 - di)); i <= Math.min(grid.U - 1, Math.round(i0 + di)); i++)
      for (let j = Math.round(j0 - dj); j <= Math.round(j0 + dj); j++) cells[i * V + ((j % V) + V) % V] = 1;
  };
  for (let s = 0; s < NS; s++) for (let m = 0; m < RING; m++) {
    if (cage.sharpU[s * RING + m] >= SHARP_CREASE) mark(s * f, m * f, 2 * f, 1.5 * f);
    if (cage.sharpV[s * RING + m] >= SHARP_CREASE) mark(s * f, m * f, 1.5 * f, 2 * f);
  }
  return (i, j) => cells[i * V + j] === 1;
}

/**
 * Slider values of a square-ended body for the sharp style: flat nose and tail faces leaning like the first / last segment of
 * the profile line, nothing eased. (The inferred corner radius and plan taper come from the plan outline as in the smooth style.)
 */
export function boxEndValues(bp: BodyBlueprint): Record<string, number> {
  // flat panels: no crown on the bonnet, fenders or deck, and little undercut under the end faces
  const out: Record<string, number> = { 'nose.bluntness': 1, 'rear.bluntness': 1, 'nose.hoodBulge': 0, 'nose.hoodCamber': 0, 'nose.fenderPeak': 0, 'rear.deckCamber': 0, 'rear.ducktail': 0, 'nose.chin': 10, 'rear.chin': 10 };
  const top = bp.curves.find((c) => c.id === 'top')?.points;
  if (top && top.length >= 3) {
    const lean = (dy: number, dz: number) => Math.max(-20, Math.min(70, Math.round(Math.atan2(dy, dz) * 180 / Math.PI * 10) / 10));
    const a = top[0], b = top[1], y = top[top.length - 2], z = top[top.length - 1];
    if (b.v - a.v > 0.05) out['nose.faceLean'] = lean(b.h - a.h, b.v - a.v);
    if (y.v - z.v > 0.05) out['rear.faceLean'] = lean(z.h - y.h, y.v - z.v);
  }
  return out;
}

/**
 * Square end faces. The slider body narrows the nose / tail face stations to a rounded face with a chamfer back to the flank
 * (the plan outline is not a function of y there, so the fit does not govern them). A box has a flat face that runs out to the
 * full width and meets the flank in a crisp vertical edge: each face station takes the width of the first fitted station behind
 * it (never narrower than it already is).
 */
export function boxEnds(cage: Cage, offsets: number[], strength: number): void {
  if (strength <= 0) return;
  for (const [ref, faces] of [[4, [1, 2, 3]], [NS - 5, [NS - 2, NS - 3, NS - 4]]] as const) {
    for (let k = 1; k < KH - 1; k++) {
      const x = (s: number) => cage.pos[(s * RING + k) * 3] + offsets[(s * KH + k) * 3] * strength;
      const want = x(ref);
      for (const s of faces) if (want > x(s)) offsets[(s * KH + k) * 3] = (want - cage.pos[(s * RING + k) * 3]) / strength;
    }
  }
}
