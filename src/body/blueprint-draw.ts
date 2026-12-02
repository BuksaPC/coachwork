/**
 * Drawing helpers of the Blueprint editor: straight lines, circular arcs and tangent overrides, all expressed as ordinary
 * handles ({h, v, corner?, t?}) so nothing downstream (fit, fidelity, save files) needs to know which tool made them.
 */
import type { BlueprintCurve, BlueprintHandle } from '../core/design';

type P2 = [number, number];
const r5 = (x: number) => { const n = Math.round(x * 1e5) / 1e5; return Object.is(n, -0) ? 0 : n; };

export type DrawingSnapKind = 'point' | 'anchor' | 'axis' | 'grid' | 'angle' | null;
export interface DrawingPoint { h: number; v: number }
export interface DrawingSnapCandidate extends DrawingPoint { kind?: 'point' | 'anchor'; label?: string }
export interface DrawingSnapOptions {
  /** Previous point of a segment; required for Shift angle locking. */
  previous?: DrawingPoint;
  candidates?: DrawingSnapCandidate[];
  /** Maximum model-space distance for point / axis / grid snapping. */
  radius: number;
  /** Grid pitch in metres; omitted or zero disables the grid. */
  grid?: number;
  /** Vertical and horizontal construction axes to snap to. */
  axes?: { h?: number[]; v?: number[] };
  angleSnap?: boolean;
  angleStepDeg?: number;
}
export interface DrawingSnapResult { point: DrawingPoint; kind: DrawingSnapKind; label?: string }

/**
 * CAD-like geometry snap used by both the SVG editor and the 3D viewer. Exact handles / wheel anchors win, then
 * construction axes, Shift angle lock, and finally the grid. Image-line snapping is view-specific and happens before this.
 */
export function snapDrawingPoint(raw: DrawingPoint, o: DrawingSnapOptions): DrawingSnapResult {
  let best: DrawingSnapCandidate | null = null, bd = o.radius + 1e-12;
  for (const p of o.candidates ?? []) {
    const d = Math.hypot(raw.h - p.h, raw.v - p.v);
    if (d < bd) { bd = d; best = p; }
  }
  if (best) return { point: { h: r5(best.h), v: r5(best.v) }, kind: best.kind ?? 'point', label: best.label };

  let ah: number | undefined, av: number | undefined, dh = o.radius + 1e-12, dv = o.radius + 1e-12;
  for (const h of o.axes?.h ?? []) if (Math.abs(raw.h - h) < dh) { dh = Math.abs(raw.h - h); ah = h; }
  for (const v of o.axes?.v ?? []) if (Math.abs(raw.v - v) < dv) { dv = Math.abs(raw.v - v); av = v; }
  if (ah !== undefined || av !== undefined) return { point: { h: r5(ah ?? raw.h), v: r5(av ?? raw.v) }, kind: 'axis', label: ah !== undefined && av !== undefined ? 'axes' : ah !== undefined ? 'centre line' : 'ground / axis' };

  if (o.angleSnap && o.previous) {
    const dx = raw.h - o.previous.h, dy = raw.v - o.previous.v, len = Math.hypot(dx, dy);
    if (len > 1e-9) {
      const step = ((o.angleStepDeg ?? 15) * Math.PI) / 180;
      const a = Math.round(Math.atan2(dy, dx) / step) * step;
      return { point: { h: r5(o.previous.h + len * Math.cos(a)), v: r5(o.previous.v + len * Math.sin(a)) }, kind: 'angle', label: `${Math.round((a * 180) / Math.PI)}°` };
    }
  }

  if ((o.grid ?? 0) > 0) {
    const g = o.grid!, p = { h: r5(Math.round(raw.h / g) * g), v: r5(Math.round(raw.v / g) * g) };
    if (Math.hypot(raw.h - p.h, raw.v - p.v) <= o.radius) return { point: p, kind: 'grid', label: `${Math.round(g * 1000)} mm grid` };
  }
  return { point: { h: r5(raw.h), v: r5(raw.v) }, kind: null };
}

/** Position and the segment leading into it, for the live drawing readout. */
export function drawingMeasurement(point: DrawingPoint, previous?: DrawingPoint): { hMm: number; vMm: number; lengthMm?: number; angleDeg?: number } {
  const out: { hMm: number; vMm: number; lengthMm?: number; angleDeg?: number } = { hMm: Math.round(point.h * 1000), vMm: Math.round(point.v * 1000) };
  if (previous) {
    const dx = point.h - previous.h, dy = point.v - previous.v;
    out.lengthMm = Math.round(Math.hypot(dx, dy) * 1000);
    out.angleDeg = Math.round((Math.atan2(dy, dx) * 180) / Math.PI * 10) / 10;
  }
  return out;
}

/** Reflection in a blueprint view's centre line, including custom tangent direction. */
export const mirrorHandles = (pts: BlueprintHandle[]): BlueprintHandle[] => pts.map((p) => ({ ...p, h: r5(-p.h), ...(p.t ? { t: [r5(-p.t[0]), r5(p.t[1])] as P2 } : {}) }));

/** Straight polyline: every handle a corner, so each segment is exactly straight. Two points get a midpoint (lines need 3 handles). */
export function lineHandles(pts: BlueprintHandle[]): BlueprintHandle[] {
  const p = pts.map((q) => ({ h: q.h, v: q.v, corner: true }));
  if (p.length === 2) p.splice(1, 0, { h: r5((p[0].h + p[1].h) / 2), v: r5((p[0].v + p[1].v) / 2), corner: true });
  return p;
}

/**
 * Circular arc from the first point through the second to the third, as handles with exact Bezier tangents (4/3 tan(a/4) r
 * per segment of at most 45 degrees): the Hermite curve stays within a few micrometres of the circle. Three nearly
 * collinear points give a straight line instead.
 */
export function arcHandles(a: BlueprintHandle, b: BlueprintHandle, c: BlueprintHandle): BlueprintHandle[] {
  const [ax, ay, bx, by, cx, cy] = [a.h, a.v, b.h, b.v, c.h, c.v];
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  const chord = Math.hypot(cx - ax, cy - ay) || 1;
  const sag = Math.abs((cx - ax) * (ay - by) - (ax - bx) * (cy - ay)) / chord;
  if (Math.abs(d) < 1e-12 || sag < 0.0005) return lineHandles([a, c]);
  const a2 = ax * ax + ay * ay, b2 = bx * bx + by * by, c2 = cx * cx + cy * cy;
  const ox = (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d, oy = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d;
  const r = Math.hypot(ax - ox, ay - oy);
  const ang = (x: number, y: number) => Math.atan2(y - oy, x - ox);
  const TAU = 2 * Math.PI, wrap = (x: number) => ((x % TAU) + TAU) % TAU;
  const a0 = ang(ax, ay), toB = wrap(ang(bx, by) - a0), toC = wrap(ang(cx, cy) - a0);
  const dir = toB < toC ? 1 : -1, total = dir > 0 ? toC : toC - TAU;
  const n = Math.max(2, Math.ceil(Math.abs(total) / (Math.PI / 4) - 1e-9)), step = total / n;
  const k = (4 / 3) * Math.tan(Math.abs(step) / 4) * r;
  const out: BlueprintHandle[] = [];
  for (let i = 0; i <= n; i++) {
    const th = a0 + i * step;
    const h = i === 0 ? ax : i === n ? cx : ox + r * Math.cos(th), v = i === 0 ? ay : i === n ? cy : oy + r * Math.sin(th);
    out.push({ h: r5(h), v: r5(v), t: [r5(-Math.sin(th) * dir * k), r5(Math.cos(th) * dir * k)] });
  }
  return out;
}

/** Sets (or with null clears) the tangent override of handle `i`; a tangent replaces a corner flag. */
export function setTangent(c: BlueprintCurve, i: number, t: [number, number] | null): BlueprintCurve {
  return { ...c, points: c.points.map((p, j) => {
    if (j !== i) return p;
    const { t: _old, ...rest } = p;
    return t ? { ...rest, t: [r5(t[0]), r5(t[1])] as P2 } : rest;
  }) };
}

/** Handles in reverse order; tangents flip because they follow the point order. */
export const reverseHandles = (pts: BlueprintHandle[]): BlueprintHandle[] =>
  [...pts].reverse().map((p) => (p.t ? { ...p, t: [-p.t[0], -p.t[1]] as P2 } : p));

/** A line drawn as straight segments: every handle (ends included) is an explicit corner and none has a tangent override. */
export const isStraightLine = (pts: BlueprintHandle[]): boolean => pts.length >= 3 && pts.every((p) => p.corner && !p.t);

/**
 * The surface fit sees straight lines with their corners rounded (a fillet of at most 0.3 of each neighbouring segment and
 * 0.12 m), because a sharp kink in a profile folds the cage into the crumpled nose / tail the clean-first rule forbids.
 * The stored and drawn line stays straight; this is only the copy handed to the fit.
 */
export function softenStraightLine(pts: BlueprintHandle[]): BlueprintHandle[] {
  if (!isStraightLine(pts)) return pts;
  const out: BlueprintHandle[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1], p = pts[i], b = pts[i + 1];
    const da = Math.hypot(a.h - p.h, a.v - p.v), db = Math.hypot(b.h - p.h, b.v - p.v);
    const cos = ((p.h - a.h) * (b.h - p.h) + (p.v - a.v) * (b.v - p.v)) / ((da * db) || 1);
    if (cos > 0.9994) { out.push({ h: p.h, v: p.v }); continue; } // collinear: nothing to round
    const ka = Math.min(0.3, 0.3 / (da || 1)), kb = Math.min(0.3, 0.3 / (db || 1));
    out.push({ h: r5(p.h + (a.h - p.h) * ka), v: r5(p.v + (a.v - p.v) * ka) }, { h: r5(p.h + (b.h - p.h) * kb), v: r5(p.v + (b.v - p.v) * kb) });
  }
  out.push(pts[pts.length - 1]);
  return out;
}
