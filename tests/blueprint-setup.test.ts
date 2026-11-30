import { describe, expect, it } from 'vitest';
import { applyProportions, archSeeds, PROPORTION_PRESETS, proportionsOf, rearOverhang, setupGuides } from '../src/body/blueprint-setup';
import { inferBlueprintGlobals } from '../src/body/blueprint-infer';
import { startFromBlank } from '../src/body/blueprint-start';
import { createDefaultDesign } from '../src/core/pipeline';
import { tireDims } from '../src/core/wheels';
import { seedArchLines } from '../src/ui/state/blueprint-ops';

const blank = () => startFromBlank(createDefaultDesign());

describe('proportions setup', () => {
  it('maps onto the body size sliders and the tyre size of both axles', () => {
    const d = applyProportions(blank(), { wheelbase: 2.9, tyreDiameter: 0.7, trackFront: 1.6, trackRear: 1.62, length: 4.9, frontOverhang: 0.95, height: 1.5 });
    const v = d.body.values;
    expect(v['size.wheelbase']).toBe(2.9); expect(v['size.length']).toBe(4.9); expect(v['size.frontOverhang']).toBe(0.95);
    expect(v['size.trackFront']).toBe(1.6); expect(v['size.trackRear']).toBe(1.62);
    expect(Number(v['size.height']) + Number(v['size.rideHeight'])).toBeCloseTo(1.5, 3);
    for (const a of ['front', 'rear'] as const) expect(tireDims(d.wheels, a).radius * 2).toBeCloseTo(0.7, 2);
    const back = proportionsOf(d);
    expect(back.wheelbase).toBe(2.9); expect(back.height).toBeCloseTo(1.5, 3); expect(back.tyreDiameter).toBeCloseTo(0.7, 2);
  });
  it('keeps a positive rear overhang and the slider limits', () => {
    const d = applyProportions(blank(), { ...proportionsOf(blank()), wheelbase: 3.2, frontOverhang: 1.0, length: 3.0 });
    expect(rearOverhang(proportionsOf(d))).toBeGreaterThanOrEqual(0.3 - 1e-9);
    expect(applyProportions(blank(), { ...proportionsOf(blank()), wheelbase: 9 }).body.values['size.wheelbase']).toBeLessThanOrEqual(4.5);
  });
  it('does not rewrite the tyre when only another number changes', () => {
    const base = blank(), d = applyProportions(base, { ...proportionsOf(base), wheelbase: 2.8 });
    expect(d.wheels).toEqual(base.wheels);
  });
  it('presets are valid proportions', () => {
    for (const p of PROPORTION_PRESETS) {
      const d = applyProportions(blank(), p.p);
      expect(rearOverhang(proportionsOf(d)), p.id).toBeGreaterThan(0.25);
      expect(tireDims(d.wheels, 'front').radius * 2, p.id).toBeCloseTo(p.p.tyreDiameter, 2);
    }
  });
  it('arch-lip seeds sit at the set wheel centres and the fitter reads the same wheelbase and tyre size back', () => {
    const d = seedArchLines(applyProportions(blank(), PROPORTION_PRESETS[1].p));
    const g = setupGuides(d), cs = d.body.blueprint!.curves;
    const mid = (id: string) => { const h = cs.find((c) => c.id === id)!.points.map((p) => p.h); return (Math.min(...h) + Math.max(...h)) / 2; };
    expect(mid('archF')).toBeCloseTo(g.wheelF.h, 3); expect(mid('archR')).toBeCloseTo(g.wheelR.h, 3);
    const seeds = archSeeds(d);
    expect(Math.max(...seeds.archF.map((p) => p.v))).toBeCloseTo(2 * g.wheelF.r + 0.035, 3);
    const inf = inferBlueprintGlobals(d);
    expect(inf.values['size.wheelbase']).toBeCloseTo(g.wheelbase, 2);
    expect(inf.wheels['front.rimDiameterIn']).toBeUndefined(); // tyre size already matches: nothing to change
  });
  it('seeding keeps lines the user drew unless asked to replace them', () => {
    const d1 = seedArchLines(blank());
    const moved = { ...d1, body: { ...d1.body, blueprint: { ...d1.body.blueprint!, curves: d1.body.blueprint!.curves.map((c) => c.id === 'archF' ? { ...c, points: c.points.map((p) => ({ ...p, h: p.h - 0.2 })) } : c) } } };
    expect(seedArchLines(moved).body.blueprint!.curves.find((c) => c.id === 'archF')).toEqual(moved.body.blueprint!.curves.find((c) => c.id === 'archF'));
    expect(seedArchLines(moved, true).body.blueprint!.curves.find((c) => c.id === 'archF')!.points[0].h).toBeCloseTo(d1.body.blueprint!.curves.find((c) => c.id === 'archF')!.points[0].h, 6);
  });
});
