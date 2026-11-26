import { describe, expect, it } from 'vitest';
import { calibrateAxis, calibrationConsistency, dimensionAxis, planeToPixel, referenceScales, viewDimensions, type DimensionObservation } from '../src/core/reference-calibration';
import { normalizeDesign, createDefaultDesign } from '../src/core/pipeline';
import type { ReferenceImage } from '../src/core/design';
import { newReference, pixelToPlane } from '../src/ui/reference/reference';
import { HELP_TEXT } from '../src/ui/help-text';

const ref = (): ReferenceImage => ({ ...newReference({ name: 'test', view: 'side', dataUrl: 'data:image/png;base64,AA', width: 1000, height: 500 }, 'a'), scale: 0.004, offset: [0.1, 1] });
const obs = (kind: DimensionObservation['kind'], axis: 'x' | 'y', span: number, metres: number): DimensionObservation => ({
  kind, axis, a: { x: 100, y: 400 }, b: axis === 'x' ? { x: 100 + span, y: 400 } : { x: 100, y: 400 - span }, metres
});

describe('independent reference axes and cross-view evidence', () => {
  it('keeps legacy scale as fallback and inverts both axes with flips and offsets', () => {
    for (const flipX of [false, true]) for (const flipY of [false, true]) {
      const r = { ...ref(), flipX, flipY, scaleX: 0.005, scaleY: 0.008 };
      const p = { x: 123.45, y: 301.2 }, q = pixelToPlane(r, p);
      const back = planeToPixel(r, q.h, q.v);
      expect(back.x).toBeCloseTo(p.x, 10); expect(back.y).toBeCloseTo(p.y, 10);
    }
    expect(referenceScales(ref())).toEqual({ x: 0.004, y: 0.004 });
  });
  it('two horizontal clicks do not change vertical alignment/scale; vertical clicks preserve horizontal', () => {
    const r = ref(), horizontal = calibrateAxis(r, obs('wheelbase', 'x', 600, 2.4))!;
    const h = { ...r, ...horizontal };
    expect(referenceScales(h).x).toBeCloseTo(0.004);
    expect(referenceScales(h).y).toBe(r.scale);
    expect(h.offset[1]).toBe(r.offset[1]); expect(pixelToPlane(h, { x: 100, y: 400 }).h).toBeCloseTo(-1.2);
    const vertical = { ...h, ...calibrateAxis(h, obs('height', 'y', 200, 1.6)) };
    expect(vertical.scaleY).toBeCloseTo(0.008); expect(vertical.scaleX).toBe(h.scaleX);
    expect(vertical.offset[0]).toBe(h.offset[0]);
    expect(pixelToPlane(vertical, { x: 100, y: 400 }).v).toBeCloseTo(0);
    expect(pixelToPlane(vertical, { x: 100, y: 200 }).v).toBeCloseTo(1.6);
  });
  it('flips a reversed pair and rejects bad/degenerate input without mutating the reference', () => {
    const r = ref(), before = JSON.stringify(r), d = obs('width', 'x', -100, 1.8);
    expect(calibrateAxis(r, d)?.flipX).toBe(true);
    for (const span of [0, 0.1, NaN]) expect(calibrateAxis(r, obs('width', 'x', span, 1.8))).toBeNull();
    for (const metres of [0, -1, Infinity]) expect(calibrateAxis(r, obs('height', 'y', 100, metres))).toBeNull();
    expect(JSON.stringify(r)).toBe(before);
  });
  it('round trips optional metadata, sanitizes malformed saves, and leaves old references unchanged', () => {
    const old = ref(), design = { ...createDefaultDesign(), references: [old] };
    expect(normalizeDesign(design).references).toEqual([old]);
    const r = { ...old, ...calibrateAxis(old, obs('width', 'x', 100, 1.8)), measurementMask: { crop: [1, 2, 300, 200] as [number, number, number, number], exclude: [[12, 8, 30, 10] as [number, number, number, number]] } };
    expect(normalizeDesign({ ...design, references: [r] }).references).toEqual([r]);
    const bad = normalizeDesign({ ...design, references: [{ ...r, scaleX: -1, scaleY: Infinity, dimensions: [null], measurementMask: { crop: [-1, 0, -2, 4], exclude: [null] } }] }).references![0];
    expect(bad.scaleX).toBeUndefined(); expect(bad.scaleY).toBeUndefined(); expect(bad.dimensions).toEqual([]);
    expect(bad.measurementMask?.crop).toBeUndefined();
  });
  it('warns front view 3% wider than top view, checks roof/length/wheel centres, missing data is unchecked', () => {
    const front: ReferenceImage = { ...ref(), id: 'front', view: 'front', scaleX: 0.0103, dimensions: [obs('width', 'x', 100, 1)] };
    const top: ReferenceImage = { ...ref(), id: 'top', view: 'top', scaleX: 0.01, dimensions: [obs('width', 'x', 100, 1)] };
    const warnings = calibrationConsistency([front, top]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0].message).toBe('front view 3.0% wider than top view (width)');
    expect(calibrationConsistency([front, ref()])).toEqual([]);
    for (const kind of ['height', 'length', 'wheelbase', 'track'] as const) {
      const a = { ...front, dimensions: [obs(kind, 'y', 100, 1)], scaleY: 0.011 };
      const b = { ...top, dimensions: [obs(kind, 'y', 100, 1)], scaleY: 0.01 };
      expect(calibrationConsistency([a, b])[0].kind).toBe(kind);
    }
  });
  it('maps printed dimensions to the correct image axes and provides control help', () => {
    expect(viewDimensions('side')).toEqual(['wheelbase', 'length', 'height']);
    expect(dimensionAxis('top', 'wheelbase')).toBe('y');
    expect(dimensionAxis('top', 'width')).toBe('x'); expect(dimensionAxis('front', 'height')).toBe('y');
    for (const key of ['reference.axisCalibration', 'reference.axisScales', 'reference.consistency', 'reference.checkOnly', 'reference.measurementMask']) expect(HELP_TEXT[key]?.what.length).toBeGreaterThan(30);
  });
});
