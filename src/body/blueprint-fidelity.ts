/**
 * Blueprint fidelity: how far the BUILT car is from every drawn blueprint curve.
 *
 * For each curve the drawn line is resampled every 5 mm and each sample's distance to the corresponding feature of
 * the built shape is taken in the curve's view plane: the governed surface row (outline curves) or station section
 * (section curves), the glass opening edge (windows, windscreen, rear window), the door cut, or the arch lip row.
 * Reported as RMS and max in millimetres; green under 10 mm RMS, amber under 25 mm, red above.
 */
import type { BlueprintCurve, CarDesign, PanelCut } from '../core/design';
import type { GlassPane } from './mesher';
import { ALL_BLUEPRINT_CURVES, curveDef } from './blueprint';
import { archLip3D, builtFeaturePolyline, loop3D, planEnvelope, resample, sampleAny, type BuiltFeatures } from './blueprint-features';
import { buildShape, SCULPT_LEVEL, type ShapeBuild } from './build';
import { KH, ROW, ST } from './cage';
import { computeLayout2D, expandCuts, Probe } from './panels';
import { panelLineDef } from './panel-line-defs';
import { isOpeningId } from './blueprint-opening-defs';
import { denseLine } from './panel-lines';

type P2 = [number, number];

export interface CurveFidelity {
  id: string;
  label: string;
  view: string;
  /** RMS / max distance in millimetres (Infinity when the car has no such feature). */
  rms: number;
  max: number;
  samples: number;
  grade: 'good' | 'fair' | 'poor';
}

export const fidelityGrade = (rmsMm: number): CurveFidelity['grade'] => (rmsMm < 10 ? 'good' : rmsMm < 25 ? 'fair' : 'poor');

function segDist(p: P2, a: P2, b: P2): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1e-12;
  const t = Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dy * t));
}

/** RMS and max (metres) of the distances from the drawn samples to a built polyline. */
export function polylineDistance(drawn: P2[], built: P2[]): { rms: number; max: number; n: number } {
  if (built.length < 2 || !drawn.length) return { rms: Infinity, max: Infinity, n: drawn.length };
  let s2 = 0, mx = 0;
  for (const p of drawn) {
    let d = Infinity;
    for (let i = 0; i + 1 < built.length; i++) d = Math.min(d, segDist(p, built[i], built[i + 1]));
    s2 += d * d;
    mx = Math.max(mx, d);
  }
  return { rms: Math.sqrt(s2 / drawn.length), max: mx, n: drawn.length };
}

/** The built shape plus its openings, door cuts and arch lips (as the build lays them out). */
export function builtFeatures(design: CarDesign, sb: ShapeBuild = buildShape(design, SCULPT_LEVEL)): { sb: ShapeBuild; features: BuiltFeatures; panes: GlassPane[]; cuts: PanelCut[] } {
  const { U, V, us, vs } = sb.grid;
  const probe = new Probe({ U, V, pos: sb.base, nrm: sb.grid.nrm, us, vs }, sb.cage.info);
  const userCuts = Array.isArray(design.body.cuts) && design.body.cuts.length ? design.body.cuts : null;
  const l2 = computeLayout2D(probe, userCuts, design.body.blueprint);
  const cuts = expandCuts(l2.used);
  const features: BuiltFeatures = { holes: {}, cuts: {}, arches: {} };
  for (const p of l2.panes) {
    const r = p.region as { loops?: [number, number][][] };
    if (r.loops?.[0]) features.holes[p.name] = loop3D(sb.grid, r.loops[0]);
  }
  for (const c of cuts) if (c.kind === 'door') features.cuts[c.id] = loop3D(sb.grid, c.loop as [number, number][]);
  if (!sb.cage.info.openWheels) for (const id of ['archF', 'archR'] as const) features.arches[id] = archLip3D(sb.grid, id);
  return { sb, features, panes: l2.panes, cuts };
}

/** Built polyline that a cage curve (outline row / station section) governs, in its view plane. */
function builtCagePolyline(c: BlueprintCurve, sb: ShapeBuild): P2[] | null {
  const def = curveDef(c.id);
  if (!def) return null;
  const { U, V, pos } = sb.grid, f = Math.round((U - 1) / 41);
  const pt = (i: number, j: number): [number, number, number] => { const k = (i * V + j) * 3; return [pos[k], pos[k + 1], pos[k + 2]]; };
  const out: P2[] = [];
  if (def.kind === 'outline') {
    const row = c.row ?? def.row;
    if (row === undefined) return null;
    // the plan outline is what the top view shows: the widest point of each station line
    if (c.id === 'plan') return planEnvelope(sb.grid);
    for (let i = 0; i < U; i++) { const [x, y, z] = pt(i, row * f); out.push(def.axis === 'z' ? [y, z] : [x, y]); }
  } else if (def.kind === 'section') {
    const s = c.station ?? def.station!;
    for (let j = 0; j <= (KH - 1) * f; j++) { const [x, , z] = pt(s * f, j); out.push([x, z]); }
  } else return null;
  return out;
}

/** y spans of the front and rear arch stations (lip row) on the built grid. */
function archSpans(sb: ShapeBuild): [number, number][] {
  const { V, pos, U } = sb.grid, f = Math.round((U - 1) / 41);
  const y = (s: number, k: number) => pos[((s * f) * V + k * f) * 3 + 1];
  return [[ST.fArch0, ST.fArch1], [ST.rArch0, ST.rArch1]].map(([s0, s1]) => [Math.min(y(s0, ROW.lip), y(s0 - 1, ROW.rocker)), Math.max(y(s1, ROW.lip), y(s1 + 1, ROW.rocker))] as [number, number]);
}

/** Fidelity of every visible curve of the design's blueprint on the built car. Empty without blueprint curves. */
export function blueprintFidelity(design: CarDesign): CurveFidelity[] {
  const bp = design.body.blueprint;
  if (!bp?.curves.length) return [];
  const { sb, features, cuts } = builtFeatures(design);
  const out: CurveFidelity[] = [];
  const order = new Map(ALL_BLUEPRINT_CURVES.map((d, i) => [d.id, i]));
  for (const c of [...bp.curves].sort((a, b) => (order.get(a.id) ?? 99) - (order.get(b.id) ?? 99))) {
    const def = curveDef(c.id);
    if (!def || c.visible === false || c.points.length < 2 || isOpeningId(c.id)) continue; // opening outlines drive fixtures (blueprint-openings.ts), not the body
    const built = def.kind === 'outline' || def.kind === 'section' ? builtCagePolyline(c, sb) : builtFeaturePolyline(def, features);
    let drawn = resample(sampleAny(c), 0.005);
    // low outline rows are not fitted inside the wheel arches (the arch shapes them): leave those spans out
    if (def.kind === 'outline' && def.axis === 'z' && (c.row ?? def.row)! <= ROW.rocker) {
      const spans = archSpans(sb);
      drawn = drawn.filter(([y]) => !spans.some(([a, b]) => y > a && y < b));
    }
    const d = built ? polylineDistance(drawn, built) : { rms: Infinity, max: Infinity, n: drawn.length };
    const rms = d.rms * 1000, max = d.max * 1000;
    out.push({ id: c.id, label: def.label, view: def.view, rms, max, samples: d.n, grade: fidelityGrade(rms) });
  }
  // panel lines (bonnet, boot lid, bumpers): the drawn seam against the panel's cut as built, in the line's view
  for (const c of bp.panelLines ?? []) {
    const def = panelLineDef(c.id);
    if (!def || c.visible === false || c.points.length < 2) continue;
    const loops = cuts.filter((x) => x.id === def.panel || x.id.startsWith(`${def.panel}_`) || x.id === `${def.panel}L`);
    const plane = (p: [number, number, number]): P2 => (def.view === 'side' ? [p[1], p[2]] : def.view === 'top' ? [p[0], p[1]] : [p[0], p[2]]);
    const built = loops.map((x) => { const l = loop3D(sb.grid, x.loop as [number, number][]); return [...l, l[0]].map(plane); });
    const drawn = resample(denseLine(c), 0.005);
    let s2 = 0, mx = 0;
    for (const p of drawn) { const dd = Math.min(Infinity, ...built.map((b) => polylineDistance([p], b).max)); s2 += dd * dd; mx = Math.max(mx, dd); }
    const rms = built.length ? Math.sqrt(s2 / drawn.length) * 1000 : Infinity, max = built.length ? mx * 1000 : Infinity;
    out.push({ id: c.id, label: def.label, view: def.view, rms, max, samples: drawn.length, grade: fidelityGrade(rms) });
  }
  return out;
}

