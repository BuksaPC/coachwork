/**
 * Straight-line mode: a body built from lines drawn as straight segments (every handle a corner) must be as clean as one built
 * from smooth lines. Corners are rounded for the fit only (blueprint-draw.ts softenStraightLine); the stored lines stay straight.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { normalizeDesign } from '../src/core/pipeline';
import type { BlueprintCurve, CarDesign } from '../src/core/design';
import { isStraightLine, softenStraightLine } from '../src/body/blueprint-draw';
import { fitDesign } from '../src/ui/state/blueprint-ops';
import { surfaceQuality } from './helpers/surface-quality';

const load = (n: string) => normalizeDesign(JSON.parse(readFileSync(new URL(`./fixtures/traced/${n}.autosave.json`, import.meta.url), 'utf8')));
const straighten = (c: BlueprintCurve): BlueprintCurve => ({ ...c, points: c.points.map((p) => ({ h: p.h, v: p.v, corner: true })) });
const straightDesign = (d: CarDesign): CarDesign => ({ ...d, body: { ...d.body, blueprint: { ...d.body.blueprint!, fit: undefined, curves: d.body.blueprint!.curves.map((c) => (c.points.length >= 3 ? straighten(c) : c)) } } });

/** Ranges of the presets (tail 3.5 - 7, nose 15 - 32): a straight-line body must stay inside them with no defect. */
const expectClean = (q: ReturnType<typeof surfaceQuality>, ripples = 3, tail = 7) => {
  expect(q.defects, 'defect checker').toBe(0);
  expect(q.ripples).toBeLessThanOrEqual(ripples);
  expect(q.hood.p95Jump).toBeLessThan(4);
  expect(q.tail.p95Jump).toBeLessThan(tail);
  expect(q.tail.maxJump).toBeLessThan(16);
  expect(q.nose.p95Jump).toBeLessThan(32);
};

describe('straight lines', () => {
  it('softening rounds corners but leaves a 2-point / collinear line alone', () => {
    const pts = [{ h: 0, v: 0, corner: true }, { h: 1, v: 0, corner: true }, { h: 2, v: 0, corner: true }];
    expect(softenStraightLine(pts).length).toBe(3);
    const kink = [{ h: 0, v: 0, corner: true }, { h: 1, v: 0, corner: true }, { h: 1.5, v: 0.5, corner: true }];
    expect(isStraightLine(kink)).toBe(true);
    expect(softenStraightLine(kink).length).toBe(4);
  });
  it.each(['sedan', 'hatch'])('%s traced with straight segments: clean body, lines stored straight', (n) => {
    const d = straightDesign(load(n));
    const f = fitDesign(d);
    const q = surfaceQuality(f.design);
    expect(q.defects, 'defect checker').toBe(0);
    expectClean(q);
    for (const c of f.design.body.blueprint!.curves) if (c.points.length >= 3) expect(c.points.every((p) => p.corner), c.id).toBe(true);
  }, 900000);

  it('a sparse, kinked straight roofline on a sedan (the Straight-mode drawing) builds a clean body', () => {
    const d = load('sedan');
    const kinked = [[-2.2, 0.55], [-1.9, 0.72], [-1.2, 0.82], [-0.5, 0.9], [-0.2, 1.3], [0.6, 1.34], [1.3, 1.0], [2.2, 0.75]].map(([h, v]) => ({ h, v, corner: true }));
    const bp = d.body.blueprint!;
    const curves = bp.curves.map((c) => (c.id === 'top' ? { ...c, points: kinked } : c));
    const f = fitDesign({ ...d, body: { ...d.body, blueprint: { ...bp, fit: undefined, curves } } });
    expectClean(surfaceQuality(f.design), 4, 8); // only the roof is replaced: the tail slope now drops 0.25 m in 0.9 m, steeper than the traced sedan's
    expect(f.design.body.blueprint!.curves.find((c) => c.id === 'top')!.points).toEqual(kinked);
  }, 900000);
});
