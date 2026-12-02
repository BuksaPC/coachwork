import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { canRemoveHandle, insertHandle, normalizeBlueprint, removeHandle, sampleCurve } from '../src/body/blueprint';
import { arcHandles, drawingMeasurement, lineHandles, mirrorHandles, setTangent, snapDrawingPoint } from '../src/body/blueprint-draw';
import { disagreements } from '../src/body/blueprint-disagree';
import { addDrawnLine, curveOfRole, startFromBlank } from '../src/ui/state/blueprint-ops';
import { HELP_TEXT } from '../src/ui/help-text';
import type { BlueprintCurve, CarDesign } from '../src/core/design';
import { createDefaultDesign } from '../src/core/pipeline';

const golf = (): CarDesign => JSON.parse(readFileSync('tests/fixtures/designs/golf1-blueprint.coachwork.json', 'utf8'));

describe('straight and arc tools', () => {
  it('straight segments are exact, two points get a midpoint', () => {
    const hs = lineHandles([{ h: 0, v: 0.2 }, { h: 1, v: 0.5 }]);
    expect(hs).toHaveLength(3);
    for (const [h, v] of sampleCurve(hs)) expect(Math.abs(v - (0.2 + 0.3 * h))).toBeLessThan(1e-12);
  });
  it('an arc through three points stays within 1 mm of the circle (quarter, semicircle, reflex, both senses)', () => {
    const cases: [number, number, number, number][] = [[0.35, 0, Math.PI / 2, 1], [0.4, -0.3, Math.PI + 0.1, 1], [0.5, 0.2, Math.PI * 1.5, -1], [3, 1, 1, 1]];
    for (const [r, cx, sweep, dir] of cases) {
      const at = (f: number) => ({ h: cx + r * Math.cos(dir * sweep * f), v: 0.3 + r * Math.sin(dir * sweep * f) });
      const hs = arcHandles(at(0), at(0.5), at(1));
      let worst = 0;
      for (const [h, v] of sampleCurve(hs, 24)) worst = Math.max(worst, Math.abs(Math.hypot(h - cx, v - 0.3) - r));
      expect(worst).toBeLessThan(0.001);
      expect(hs.length).toBeGreaterThanOrEqual(3);
    }
  });
  it('collinear arc points fall back to a straight line', () => {
    expect(arcHandles({ h: 0, v: 0 }, { h: 1, v: 0 }, { h: 2, v: 0 }).every((p) => p.corner)).toBe(true);
  });
  it('arcs keep their tangents through role assignment, also in a flipped order', () => {
    const d = startFromBlank(createDefaultDesign());
    const arc = arcHandles({ h: 1.0, v: 0.3 }, { h: 0.7, v: 0.7 }, { h: 0.4, v: 0.3 }); // drawn right to left
    const r = addDrawnLine(d, 'archF', arc, 'side', true);
    expect(r.error).toBeUndefined();
    const c = curveOfRole(r.design.body.blueprint, 'archF')!;
    expect(c.points[0].h).toBeLessThan(c.points[c.points.length - 1].h);
    expect(c.points.every((p) => p.t)).toBe(true);
    let worst = 0;
    const pts = sampleCurve(c.points, 24);
    // all samples equidistant from the circle through the three clicks
    const [ax, ay, bx, by, cx, cy] = [1.0, 0.3, 0.7, 0.7, 0.4, 0.3];
    const dd = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
    const ox = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / dd;
    const oy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / dd;
    const rad = Math.hypot(ax - ox, ay - oy);
    for (const [h, v] of pts) worst = Math.max(worst, Math.abs(Math.hypot(h - ox, v - oy) - rad));
    expect(worst).toBeLessThan(0.001);
  });
});

describe('precision drawing helpers', () => {
  it('snaps to exact points before axes and grid, with Alt handled by the caller', () => {
    const r = snapDrawingPoint({ h: 1.018, v: 0.991 }, { radius: 0.04, candidates: [{ h: 1, v: 1, label: 'belt #2' }], axes: { h: [0] }, grid: 0.05 });
    expect(r).toEqual({ point: { h: 1, v: 1 }, kind: 'point', label: 'belt #2' });
    expect(snapDrawingPoint({ h: 0.018, v: 0.413 }, { radius: 0.03, axes: { h: [0] }, grid: 0.05 }).point.h).toBe(0);
    expect(snapDrawingPoint({ h: 0.123, v: 0.277 }, { radius: 0.04, grid: 0.05 })).toMatchObject({ point: { h: 0.1, v: 0.3 }, kind: 'grid' });
  });
  it('Shift locks a segment to the nearest 15 degree angle and reports its dimensions', () => {
    const r = snapDrawingPoint({ h: 0.97, v: 0.22 }, { previous: { h: 0, v: 0 }, radius: 0.01, angleSnap: true, angleStepDeg: 15 });
    expect(r.kind).toBe('angle');
    expect(Math.atan2(r.point.v, r.point.h) * 180 / Math.PI).toBeCloseTo(15, 2);
    expect(drawingMeasurement({ h: 0.3, v: 0.4 }, { h: 0, v: 0 })).toEqual({ hMm: 300, vMm: 400, lengthMm: 500, angleDeg: 53.1 });
  });
  it('mirrors positions and custom tangents without mutating the source', () => {
    const a = [{ h: 0.4, v: 1, t: [0.2, -0.1] as [number, number] }, { h: 0, v: 1.2, corner: true }];
    expect(mirrorHandles(a)).toEqual([{ h: -0.4, v: 1, t: [-0.2, -0.1] }, { h: 0, v: 1.2, corner: true }]);
    expect(a[0].h).toBe(0.4);
  });
  it('inserts at the projected location and keeps straight segments straight', () => {
    const c: BlueprintCurve = { id: 'wsSide', view: 'side', points: lineHandles([{ h: 0, v: 0 }, { h: 2, v: 1 }]) };
    const n = insertHandle(c, 0.8, 0.9);
    expect(n.points).toHaveLength(4);
    const p = n.points[1];
    expect(p.v).toBeCloseTo(p.h / 2, 4);
    expect(p.corner).toBe(true);
    for (const [h, v] of sampleCurve(n.points)) expect(v).toBeCloseTo(h / 2, 8);
  });
  it('deletes any point of a closed outline but protects open endpoints and the minimum three points', () => {
    const loop: BlueprintCurve = { id: 'dloF', view: 'side', points: [{ h: 0, v: 0 }, { h: 1, v: 0 }, { h: 1, v: 1 }, { h: 0, v: 1 }] };
    expect(canRemoveHandle(loop, 0)).toBe(true);
    expect(removeHandle(loop, 0).points).toHaveLength(3);
    expect(canRemoveHandle(removeHandle(loop, 0), 0)).toBe(false);
    const open: BlueprintCurve = { ...loop, id: 'wsSide' };
    expect(canRemoveHandle(open, 0)).toBe(false);
    expect(canRemoveHandle(open, 2)).toBe(true);
  });
});

describe('tangent override', () => {
  const base: BlueprintCurve = { id: 'top', view: 'side', points: [{ h: 0, v: 0 }, { h: 1, v: 0.4 }, { h: 2, v: 0.1 }, { h: 3, v: 0.5 }] };
  it('output is unchanged without a tangent and differs with one', () => {
    const a = sampleCurve(base.points);
    const same = sampleCurve(setTangent(setTangent(base, 1, [0.2, 0.1]), 1, null).points);
    expect(same).toEqual(a);
    const b = sampleCurve(setTangent(base, 1, [0.3, 0.3]).points);
    expect(b).not.toEqual(a);
    expect(b.length).toBe(a.length);
  });
  it('the override is the Bezier handle: end tangent of the first segment points along t', () => {
    const c = setTangent(base, 1, [0.3, 0]);
    const s = sampleCurve(c.points, 100);
    // flat tangent at the handle: neighbouring samples have equal v
    expect(Math.abs(s[100][1] - s[99][1])).toBeLessThan(2e-3);
  });
  it('round-trips through normalizeBlueprint and JSON', () => {
    const bp = { enabled: true, curves: [setTangent(base, 2, [0.1, -0.05])] };
    const n = normalizeBlueprint(JSON.parse(JSON.stringify(bp)))!;
    expect(n.curves[0].points[2].t).toEqual([0.1, -0.05]);
    expect(n.curves[0].points[1].t).toBeUndefined();
    expect(normalizeBlueprint({ enabled: true, curves: [{ ...base, points: base.points.map((p) => ({ ...p, t: [NaN, 1] })) }] })!.curves[0].points[0].t).toBeUndefined();
  });
});

describe('cross-view disagreements', () => {
  const lowerSill = (d: ReturnType<typeof golf>, dz: number) => { const bp = d.body.blueprint!; return { ...d, body: { ...d.body, blueprint: { ...bp, curves: bp.curves.map((c) => (c.id === 'sill' ? { ...c, points: c.points.map((p) => ({ ...p, v: p.v + dz })) } : c)) } } }; };
  it('Golf as traced reports nothing (roof edge, belt and plan sit on the glass / flank of the section within a few mm)', () => {
    expect(disagreements(golf())).toEqual([]);
  });
  it('a sill drawn 4 cm low is reported with marks in both views; list sorted', () => {
    const list = disagreements(lowerSill(golf(), -0.04));
    const sill = list.find((x) => x.outline === 'sill' && x.section === 'secM');
    expect(sill).toBeTruthy();
    expect(sill!.mm).toBeGreaterThan(25); expect(sill!.mm).toBeLessThan(60);
    expect(sill!.diff).toBeLessThan(0);
    expect(sill!.message).toMatch(/lower than the mid section/);
    expect(sill!.marks.map((m) => m.view).sort()).toEqual(['front', 'side']);
    for (let i = 1; i < list.length; i++) expect(Math.abs(list[i - 1].diff)).toBeGreaterThanOrEqual(Math.abs(list[i].diff));
    expect(list.every((x) => x.mm >= 10)).toBe(true);
  });
  it('moving the sill onto the section removes the disagreement', () => {
    const d = lowerSill(golf(), -0.04), s = disagreements(d).find((x) => x.outline === 'sill' && x.section === 'secM')!;
    expect(disagreements(lowerSill(d, -s.diff)).some((x) => x.outline === 'sill' && x.section === 'secM')).toBe(false);
  });
});

describe('help text', () => {
  it('every new control has help', () => {
    for (const k of ['blueprint.lineTool', 'blueprint.arcTool', 'blueprint.tangent', 'blueprint.disagree']) expect(HELP_TEXT[k]?.what.length, k).toBeGreaterThan(30);
  });
});
