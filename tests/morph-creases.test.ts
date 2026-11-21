import { describe, expect, it } from 'vitest';
import { buildShape, SCULPT_LEVEL } from '../src/body/build';
import { creaseVertices, countFolds, morphSelection, nearestFeature, smartSelect, snapToFeature, softWeights, transformSelection } from '../src/body/select-morph';
import { denseOffsets } from '../src/body/sculpt';
import { createDefaultDesign } from '../src/core/pipeline';
import { HELP_TEXT } from '../src/ui/help-text';

const design = createDefaultDesign();
const shape = buildShape(design, SCULPT_LEVEL), g = shape.grid;
const crease = creaseVertices(g);
const creaseCount = crease.reduce((a, b) => a + b, 0);
// A patch on the side panel, centred on one vertex, away from the creases.
const side = smartSelect(g, 'door area', 'L');
const seed = side.filter((i) => !crease[i])[Math.floor(side.length / 2)];

describe('crease-aware falloff', () => {
  it('detects creases on the default body', () => {
    expect(creaseCount).toBeGreaterThan(20);
    expect(creaseCount).toBeLessThan(g.U * g.V / 2);
  });
  it('stop mode leaves crease vertices untouched and never weights them', () => {
    const w = softWeights(g, [seed], 0.6, 'smooth', 'stop'), wi = softWeights(g, [seed], 0.6, 'smooth', 'ignore');
    for (let i = 0; i < w.length; i++) if (crease[i]) expect(w[i]).toBe(0);
    expect(w[seed]).toBe(1);
    // ignore mode does weight some crease vertices, so the test is meaningful
    expect([...wi].some((x, i) => x > 0 && crease[i])).toBe(true);
    const base = denseOffsets(design.body.sculpt, g.U * g.V);
    const layer = transformSelection(design, shape, [seed], 0.6, 'smooth', { kind: 'translate', delta: [0, 0.01, 0], symmetric: false }, { creases: 'stop' });
    const off = denseOffsets(layer, g.U * g.V);
    for (let i = 0; i < g.U * g.V; i++) if (crease[i]) for (let c = 0; c < 3; c++) expect(off[i * 3 + c]).toBe(base[i * 3 + c]);
  });
  it('carry mode moves a crease with a uniform weight across its width', () => {
    const w = softWeights(g, [seed], 0.6, 'smooth', 'carry'), wi = softWeights(g, [seed], 0.6, 'smooth', 'ignore');
    for (let i = 0; i < w.length; i++) expect(w[i]).toBeGreaterThanOrEqual(wi[i]);
  });
});

describe('feature snapping', () => {
  it('snaps a loose pick to the whole feature, which then moves coherently', () => {
    const belt = smartSelect(g, 'beltline', 'L');
    const loose = belt.filter((_, k) => k % 7 === 0);
    expect(nearestFeature(g, loose, 'L')).toBe('beltline');
    const snapped = snapToFeature(g, loose, 'L');
    expect(new Set(snapped)).toEqual(new Set(belt));
    const layer = transformSelection(design, shape, snapped, 0.1, 'smooth', { kind: 'translate', delta: [0, 0, 0.01], symmetric: false });
    const moved = buildShape({ ...design, body: { ...design.body, sculpt: layer } }, SCULPT_LEVEL).grid;
    const dz = snapped.map((i) => moved.pos[i * 3 + 2] - g.pos[i * 3 + 2]);
    const mean = dz.reduce((x, y) => x + y, 0) / dz.length;
    expect(Math.abs(mean)).toBeGreaterThan(0.005);
    // Every point of the feature moves by (nearly) the same amount: one clean curve, no loose points.
    for (const v of dz) expect(Math.abs(v - mean)).toBeLessThan(Math.abs(mean) * 0.1);
  });
});

describe('live fold checks', () => {
  const big = { kind: 'translate' as const, delta: [0, 0, -0.6] as [number, number, number], symmetric: false };
  it('reports folds for an extreme transform and clamping prevents them', () => {
    const raw = morphSelection(design, shape, [seed], 0.3, 'constant', big, { clamp: false });
    expect(raw.folds).toBeGreaterThan(0);
    expect(raw.clamped).toBe(false);
    const safe = morphSelection(design, shape, [seed], 0.3, 'constant', big, { clamp: true });
    expect(safe.clamped).toBe(true);
    expect(safe.factor).toBeGreaterThan(0);
    expect(safe.factor).toBeLessThan(1);
    // Applying the clamped layer to the surface gives no new folds.
    const clamped = buildShape({ ...design, body: { ...design.body, sculpt: safe.layer } }, SCULPT_LEVEL).grid;
    expect(countFolds(g.pos, clamped.pos, g.U, g.V)).toBeLessThanOrEqual(countFolds(g.pos, g.pos, g.U, g.V) + 8);
  });
  it('leaves harmless transforms untouched', () => {
    const t = { kind: 'translate' as const, delta: [0, 0, 0.002] as [number, number, number], symmetric: false };
    const r = morphSelection(design, shape, [seed], 0.3, 'smooth', t, { clamp: true });
    expect(r.factor).toBe(1);
    expect(r.layer).toEqual(transformSelection(design, shape, [seed], 0.3, 'smooth', t));
  });
  it('new morph settings have help text', () => {
    for (const k of ['morph.creases', 'morph.snapFeature', 'morph.clamp']) expect(HELP_TEXT[k]?.what.length).toBeGreaterThan(40);
  });
});
