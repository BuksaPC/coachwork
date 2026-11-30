import { describe, expect, it } from 'vitest';
import { applyProportions, PROPORTION_PRESETS } from '../src/body/blueprint-setup';
import { blueprintDefects } from '../src/body/blueprint-defects';
import { GUIDE_STEPS, roleTool } from '../src/body/blueprint-guide';
import { createDefaultDesign } from '../src/core/pipeline';
import type { ReferenceView } from '../src/core/design';
import { addDrawnLine, fitDesign, seedArchLines, startBlankKeepingParts } from '../src/ui/state/blueprint-ops';
import { lineHandles } from '../src/body/blueprint-draw';
import { engineMissOf, fitEngineUnderBonnet, keptFixtureNames, raiseBonnetLine, removeAllFixtures } from '../src/ui/state/blueprint-finish';
import { buildCar } from '../src/core/pipeline';

// A sedan traced by a newcomer in the guided order (plane coordinates), the way the Playwright walkthrough draws it.
const SEDAN: [string, ReferenceView, number[][]][] = [
  ['top', 'side', [[-2.35, 0.6], [-1.9, 0.74], [-1.2, 0.82], [-0.9, 0.93], [-0.15, 1.42], [0.5, 1.44], [1.0, 1.18], [1.6, 1.02], [2.35, 0.92]]],
  ['belt', 'side', [[-2.3, 0.62], [-1.0, 0.78], [-0.85, 0.9], [1.2, 0.93], [2.3, 0.88]]],
  ['rocker', 'side', [[-2.3, 0.3], [-1.2, 0.22], [1.2, 0.22], [2.3, 0.3]]],
  ['wsSide', 'side', [[-0.9, 0.93], [-0.2, 1.4]]],
  ['rwSide', 'side', [[0.5, 1.42], [1.1, 0.95]]],
  ['dloF', 'side', [[-0.8, 0.95], [-0.25, 1.36], [0.45, 1.38], [0.95, 0.95]]],
  ['plan', 'top', [[0, -2.35], [0.55, -2.28], [0.82, -1.7], [0.92, -1.4], [0.92, 1.4], [0.85, 1.9], [0.6, 2.28], [0, 2.35]]],
  ['secM', 'front', [[0, 0.3], [0.88, 0.35], [0.92, 0.8], [0.75, 1.2], [0, 1.42]]],
  ['secF', 'front', [[0, 0.35], [0.84, 0.4], [0.86, 0.65], [0, 0.8]]],
  ['secR', 'rear', [[0, 0.3], [0.85, 0.35], [0.86, 0.7], [0.7, 0.9], [0, 0.98]]]
];

describe('blueprint polish', () => {
  it('the two-point glass edges are drawn with the straight-line tool', () => {
    const glass = GUIDE_STEPS.find((s) => s.id === 'glass')!;
    expect(roleTool(glass, 'wsSide')).toBe('line'); expect(roleTool(glass, 'rwSide')).toBe('line');
    expect(roleTool(glass, 'dloF')).toBeUndefined();
    expect(roleTool(GUIDE_STEPS.find((s) => s.id === 'wheels')!, 'archF')).toBe('arc');
  });
  it('a sedan traced from a blank start fits without a dent, crease, fold or intersection', () => {
    let d = seedArchLines(applyProportions(startBlankKeepingParts(createDefaultDesign()), PROPORTION_PRESETS[1].p));
    for (const [id, v, pts] of SEDAN) {
      const handles = (id === 'wsSide' || id === 'rwSide') ? lineHandles(pts.map(([h, vv]) => ({ h, v: vv }))) : pts.map(([h, vv]) => ({ h, v: vv }));
      const r = addDrawnLine(d, id, handles, v, true); expect(r.error, id).toBeUndefined(); d = r.design;
    }
    const fit = fitDesign(d);
    const hard = blueprintDefects(fit.design).defects.filter((x) => x.kind !== 'ripple');
    expect(hard.map((x) => `${x.kind} ${x.area}`)).toEqual([]);
    expect(fit.design.body.blueprint!.fit!.strength).toBeGreaterThan(0.5);
  }, 120000);
  it('the finish card fixes a bonnet drawn lower than the engine, and lists / removes kept fixtures', () => {
    let d = seedArchLines(applyProportions(startBlankKeepingParts(createDefaultDesign()), PROPORTION_PRESETS[1].p));
    for (const [id, v, pts] of SEDAN) {
      const handles = (id === 'wsSide' || id === 'rwSide') ? lineHandles(pts.map(([h, vv]) => ({ h, v: vv }))) : pts.map(([h, vv]) => ({ h, v: vv }));
      d = addDrawnLine(d, id, handles, v, true).design;
    }
    d = fitDesign(d).design;
    const miss = (x: typeof d) => engineMissOf(buildCar({ ...x, fixtures: [] }, { quality: 'preview' }).warnings, x);
    const before = miss(d);
    expect(before).toBeGreaterThan(0.01);
    const after = fitEngineUnderBonnet(d);
    expect(raiseBonnetLine(d).body.blueprint!.curves.find((c) => c.id === 'top')!.points[1].v).toBeGreaterThan(d.body.blueprint!.curves.find((c) => c.id === 'top')!.points[1].v);
    expect(miss(fitDesign(after).design)).toBeLessThan(before);
    expect(keptFixtureNames(d).length).toBe(new Set(d.fixtures.map((f) => f.type)).size);
    expect(removeAllFixtures(d).fixtures).toEqual([]);
  }, 180000);
});
