import { describe, expect, it } from 'vitest';
import { fitHandles, regionOutline, silhouette, sideProfile, snapPlane, type Gray } from '../src/ui/reference/image-trace';
import { planeToPixel } from '../src/ui/reference/image-trace';
import { pixelToPlane } from '../src/ui/reference/reference';
import { autoTrace } from '../src/ui/state/blueprint-trace-ops';
import type { ReferenceImage } from '../src/core/design';
import { createDefaultDesign } from '../src/core/pipeline';
import { startFromTemplate } from '../src/ui/state/blueprint-ops';

const W = 420, H = 170;
const place = { width: W, height: H, scale: 0.01, offset: [0, 0.8] as [number, number], flipX: false, flipY: false };
function canvas(): Gray { return { w: W, h: H, d: new Uint8Array(W * H).fill(255) }; }
function line(g: Gray, x0: number, y0: number, x1: number, y1: number, t = 1) {
  const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2);
  for (let i = 0; i <= n; i++) {
    const x = x0 + (x1 - x0) * i / n, y = y0 + (y1 - y0) * i / n;
    for (let j = -t; j <= t; j++) for (let k = -t; k <= t; k++) { const px = Math.round(x + k), py = Math.round(y + j); if (px >= 0 && py >= 0 && px < W && py < H) g.d[py * W + px] = 0; }
  }
}
const poly = (g: Gray, p: number[][], t = 1) => p.forEach((q, i) => { const n = p[(i + 1) % p.length]; line(g, q[0], q[1], n[0], n[1], t); });
function sideCar(): Gray {
  const g = canvas();
  poly(g, [[20, 110], [20, 80], [100, 70], [140, 30], [260, 30], [310, 70], [390, 85], [390, 110]]);
  line(g, 230, 30, 230, 6, 0); // aerial
  for (const cx of [90, 310]) for (let a = 0; a < 360; a += 2) { const r = a * Math.PI / 180; line(g, cx + 22 * Math.cos(r), 110 + 22 * Math.sin(r), cx + 22 * Math.cos(r), 110 + 22 * Math.sin(r), 1); }
  poly(g, [[170, 50], [250, 50], [250, 66], [170, 66]]); // window
  poly(g, [[5, 150], [60, 150], [60, 160], [5, 160]]); // label
  return g;
}

describe('image tracing', () => {
  it('snaps to the nearest dark line and not across empty paper', () => {
    const g = sideCar();
    const target = pixelToPlane(place, { x: 200, y: 30 });
    const near = snapPlane(g, place, { h: target.h, v: target.v + 0.04 }, 0.08)!;
    expect(near).toBeTruthy();
    expect(Math.abs(near.v - target.v)).toBeLessThan(0.012);
    expect(snapPlane(g, place, { h: target.h, v: target.v - 0.6 }, 0.08)).toBeNull();
    const px = planeToPixel(place, near);
    expect(Math.abs(px.y - 30.5)).toBeLessThan(1.5);
  });
  it('extracts the side silhouette without aerial, label or wheels', () => {
    const sil = silhouette(sideCar(), place)!;
    expect(sil).toBeTruthy();
    const { top, bottom } = sideProfile(sil, [[-1.9, -1.1]]);
    const roof = top.find((p) => Math.abs(p.h - pixelToPlane(place, { x: 230, y: 0 }).h) < 0.01)!;
    expect(Math.abs(roof.v - pixelToPlane(place, { x: 0, y: 30 }).v)).toBeLessThan(0.025); // aerial (to y=6) is gone
    const label = bottom.filter((p) => p.h < pixelToPlane(place, { x: 70, y: 0 }).h);
    expect(label.every((p) => p.v > pixelToPlane(place, { x: 0, y: 125 }).v)).toBe(true);
    const handles = fitHandles(top, { maxPoints: 14 });
    expect(handles.length).toBeGreaterThanOrEqual(5);
    expect(handles.length).toBeLessThanOrEqual(14);
    expect(handles.filter((p) => p.corner).length).toBeGreaterThanOrEqual(2);
  });
  it('outlines the closed region around a click and refuses an open one', () => {
    const g = sideCar();
    const r = regionOutline(g, place, pixelToPlane(place, { x: 210, y: 58 }));
    expect(r.points!.length).toBeGreaterThanOrEqual(4);
    expect(r.points!.length).toBeLessThanOrEqual(8);
    const xs = r.points!.map((p) => planeToPixel(place, p).x);
    expect(Math.min(...xs)).toBeGreaterThan(168); expect(Math.max(...xs)).toBeLessThan(253);
    expect(regionOutline(g, place, pixelToPlane(place, { x: 200, y: 140 })).error).toMatch(/not closed/);
  });
  it('auto-trace stores top and sill curves on a template blueprint', () => {
    const d = startFromTemplate(createDefaultDesign('coupe'), 'sedan');
    const ref: ReferenceImage = { id: 'r', name: 'r', view: 'side', dataUrl: '', opacity: 1, visible: true, ...place } as ReferenceImage;
    const r = autoTrace(d, { side: { ref, gray: sideCar() } }, { wheelbase: 2.2, wheelRadiusFront: 0.22, wheelRadiusRear: 0.22 });
    expect(r.traced).toEqual(expect.arrayContaining(['top', 'sill']));
    const top = r.design.body.blueprint!.curves.find((c) => c.id === 'top')!;
    expect(top.points.length).toBeLessThanOrEqual(14);
  });
});

import { guideIn, worldOf } from '../src/ui/reference/linked-views';
import { readFileSync } from 'node:fs';
import { fitDesign } from '../src/ui/state/blueprint-ops';
import { normalizeDesign } from '../src/core/pipeline';

describe('linked views', () => {
  it('a side handle (y, z) guides the top (y) and the front / rear (z)', () => {
    const w = worldOf('side', -1.2, 0.9);
    expect(guideIn('side', w)).toBeNull();
    expect(guideIn('top', w)).toEqual({ v: -1.2 });
    expect(guideIn('front', w)).toEqual({ v: 0.9 });
    expect(guideIn('rear', w)).toEqual({ v: 0.9 });
  });
  it('a front handle (x, z) guides side (z), top (x, mirrored) and the rear (-x in the rear plane)', () => {
    const w = worldOf('front', 0.6, 1.1);
    expect(guideIn('side', w)).toEqual({ v: 1.1 });
    expect(guideIn('top', w)).toEqual({ h: 0.6, hMirror: -0.6 });
    expect(guideIn('rear', w)).toEqual({ h: -0.6, hMirror: 0.6, v: 1.1 });
    const r = worldOf('rear', -0.6, 1.1);
    expect(r.x).toBeCloseTo(0.6);
    expect(guideIn('front', r)).toEqual({ h: 0.6, hMirror: -0.6, v: 1.1 });
  });
});

describe('faster live fit', () => {
  it('the memoised cabin solve and the quick drag fit agree with the full fit', () => {
    const d = normalizeDesign(JSON.parse(readFileSync('tests/golf-blueprint-fixture.json', 'utf8')));
    delete d.references;
    const full = fitDesign(d), again = fitDesign(d), quick = fitDesign(d, true);
    expect(again.design.body.values).toEqual(full.design.body.values);
    expect(again.result!.residual).toBeCloseTo(full.result!.residual, 9);
    expect(quick.result!.residual).toBeLessThan(0.012);
    expect(quick.result!.fit.strength).toBe(full.result!.fit.strength);
  });
});
