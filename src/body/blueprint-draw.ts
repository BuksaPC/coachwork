/**
 * Drawing helpers of the Blueprint editor: straight lines, circular arcs and tangent overrides, all expressed as ordinary
 * handles ({h, v, corner?, t?}) so nothing downstream (fit, fidelity, save files) needs to know which tool made them.
 */
import type { BlueprintCurve, BlueprintHandle } from '../core/design';

type P2 = [number, number];
const r5 = (x: number) => Math.round(x * 1e5) / 1e5;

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
