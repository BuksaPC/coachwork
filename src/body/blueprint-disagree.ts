/**
 * Cross-view disagreements between the drawn curves: two curves from different views that pin the same place on the body
 * and ask for different positions (side-view sill vs the section's bottom at the same station, belt vs section, plan
 * half-width vs section, top vs section top). Computed from the curve geometry and the cage mapping the fit uses
 * (curveTargets: station -> y, row -> the cage vertex), not from the fitted result, so it works before pressing Fit.
 */
import type { BlueprintCurve, CarDesign, ReferenceView } from '../core/design';
import { buildCage, KH, NS, RING, ROW } from './cage';
import { BLUEPRINT_CURVES, curveDef, evalAt, inSpan, sampleCurve, usableStations } from './blueprint';

type P2 = [number, number];
export const DISAGREE_MM = 10;

export interface DisagreeMark { view: ReferenceView; /** Plane coordinates (h across / along, v up), as drawn in the editor. */ h: number; v: number; curve: string }
export interface Disagreement {
  id: string;
  /** Outline curve (side / top view) and the section curve it disagrees with. */
  outline: string; section: string; station: number;
  /** Outline value minus section value (metres): height (z) or half width (x). */
  diff: number; mm: number; axis: 'z' | 'x';
  message: string;
  marks: DisagreeMark[];
}

const SECTION_NAME: Record<string, [string, string]> = { secF: ['front section', 'at the nose'], secM: ['mid section', 'at the doors'], secR: ['rear section', 'at the tail'] };
const OUTLINE_NAME: Record<string, string> = { top: 'Profile top', shoulder: 'Shoulder line', belt: 'Beltline', rocker: 'Rocker line', rail: 'Roof rail', sill: 'Sill', plan: 'Plan half-width', roofPlan: 'Roof plan half-width' };
const plane = (view: ReferenceView, x: number) => (view === 'rear' ? -x : x);

/** Where a section polyline passes the cage vertex: its other coordinate at `at` on coordinate `ci`, nearest to the vertex. */
function sectionAt(poly: P2[], ci: 0 | 1, at: number, near: number): number | null {
  const oi = 1 - ci;
  let best: number | null = null, bd = Infinity;
  for (let i = 0; i + 1 < poly.length; i++) {
    const a = poly[i][ci], b = poly[i + 1][ci];
    if ((a - at) * (b - at) > 0 || a === b) continue;
    const v = poly[i][oi] + (poly[i + 1][oi] - poly[i][oi]) * ((at - a) / (b - a));
    if (Math.abs(v - near) < bd) { bd = Math.abs(v - near); best = v; }
  }
  return best;
}

export function disagreements(design: CarDesign, threshold = DISAGREE_MM / 1000): Disagreement[] {
  const bp = design.body.blueprint;
  if (!bp) return [];
  const curves = bp.curves.filter((c: BlueprintCurve) => c.visible !== false && c.points.length >= 2);
  const outlines = curves.filter((c) => { const d = curveDef(c.id); return d?.kind === 'outline' && BLUEPRINT_CURVES.some((b) => b.id === c.id); });
  const sections = curves.filter((c) => curveDef(c.id)?.kind === 'section');
  if (!outlines.length || !sections.length) return [];
  const cage = buildCage(design.body.values, design.wheels), P = cage.pos;
  const out: Disagreement[] = [];
  for (const oc of outlines) {
    const def = curveDef(oc.id)!, poly = sampleCurve(oc.points);
    const pi = def.axis === 'z' ? 0 : 1;
    let row = oc.row ?? def.row;
    if (oc.id !== 'plan' && (row === undefined || row < 0 || row >= KH)) continue;
    const ok = row === undefined ? null : usableStations(cage, row);
    for (const sc of sections) {
      const s = sc.station ?? curveDef(sc.id)!.station!;
      if (s < 0 || s >= NS) continue;
      let r = row ?? 1;
      if (oc.id === 'plan') { r = 1; for (let k = 2; k < KH - 1; k++) if (P[(s * RING + k) * 3] > P[(s * RING + r) * 3]) r = k; }
      if ((ok && !ok[s]) || !inSpan(r, s)) continue;
      if (def.axis === 'x' && (s < 3 || s > NS - 4)) continue;
      if (r <= ROW.rocker && r > ROW.sillBottom && (s < 3 || s > NS - 4)) continue;
      const y = P[(s * RING + r) * 3 + 1], cx = P[(s * RING + r) * 3], cz = P[(s * RING + r) * 3 + 2];
      const ov = evalAt(poly, y, pi);
      if (ov === null) continue;
      const sp = sampleCurve(sc.points);
      const sv = def.axis === 'z' ? sectionAt(sp, 0, cx, cz) : sectionAt(sp, 1, cz, cx);
      if (sv === null) continue;
      const diff = ov - sv;
      if (Math.abs(diff) < threshold) continue;
      const mm = Math.round(Math.abs(diff) * 1000), [sn, where] = SECTION_NAME[sc.id] ?? [sc.id, ''];
      const word = def.axis === 'z' ? (diff < 0 ? 'lower' : 'higher') : (diff < 0 ? 'narrower' : 'wider');
      const oName = OUTLINE_NAME[oc.id] ?? oc.id;
      const marks: DisagreeMark[] = def.axis === 'z'
        ? [{ view: oc.view, h: y, v: ov, curve: oc.id }, { view: sc.view, h: plane(sc.view, cx), v: sv, curve: sc.id }]
        : [{ view: oc.view, h: ov, v: y, curve: oc.id }, { view: sc.view, h: plane(sc.view, sv), v: cz, curve: sc.id }];
      out.push({ id: `${oc.id}|${sc.id}`, outline: oc.id, section: sc.id, station: s, diff, mm, axis: def.axis!, marks,
        message: `${oName} is ${mm} mm ${word} than the ${sn}${where ? ' ' + where : ''}` });
    }
  }
  return out.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
}

let cacheKey: unknown[] = [], cacheVal: Disagreement[] = [];
/** Memoised on the identity of what the result depends on (curves, slider values, wheels). */
export function disagreementsOf(design: CarDesign): Disagreement[] {
  const key = [design.body.blueprint?.curves, design.body.values, design.wheels];
  if (key.every((k, i) => k === cacheKey[i])) return cacheVal;
  cacheKey = key; cacheVal = disagreements(design);
  return cacheVal;
}
