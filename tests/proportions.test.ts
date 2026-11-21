import { describe, expect, it } from 'vitest';
import { createDefaultDesign, normalizeDesign } from '../src/core/pipeline';
import { BODY_TYPES, applyEraStyle, bodyParamDefs, eraOf } from '../src/body';
import { PROPORTION_CLASSES, measureProportions, realismScore } from '../src/core/proportions';
import { HELP_TEXT } from '../src/ui/help-text';
import { buildCar } from '../src/core/pipeline';

const edit = (d: ReturnType<typeof createDefaultDesign>, v: Record<string, number | string>) => ({ ...d, body: { ...d.body, values: { ...d.body.values, ...v } } });

describe('proportions', () => {
  it('every body type has a class', () => { for (const t of BODY_TYPES) expect(PROPORTION_CLASSES[t.id], t.id).toBeTruthy(); });
  for (const t of BODY_TYPES) it(`preset ${t.id} scores >= 80`, () => {
    const r = realismScore(createDefaultDesign(t.id));
    expect(r.score, r.hints.join('; ')).toBeGreaterThanOrEqual(80);
  });
  it('a built car scores like its design', () => {
    const d = createDefaultDesign('sedan');
    expect(realismScore(buildCar(d, { quality: 'preview' })).score).toBe(realismScore(d).score);
  });
  it('hints fire on deliberately bad designs', () => {
    const hatch = createDefaultDesign('hatchback');
    expect(realismScore(edit(hatch, { 'size.length': 5.4 })).hints.join()).toMatch(/rear overhang long|wheelbase short/);
    expect(realismScore(edit(hatch, { 'size.height': 1.9 })).hints.join()).toMatch(/wheels small/);
    expect(realismScore(edit(hatch, { 'sides.beltline': 0.45 })).hints.join()).toMatch(/greenhouse unusually tall/);
    const bad = realismScore(edit(hatch, { 'size.length': 5.4, 'size.height': 1.9, 'sides.beltline': 0.45 }));
    expect(bad.score).toBeLessThan(realismScore(hatch).score - 20);
    expect(measureProportions(hatch).wheelbase).toBeGreaterThan(0.5);
  });
  it('era styles apply on top of a preset, reversibly', () => {
    const base = createDefaultDesign('sedan');
    const a = applyEraStyle(base, '70s'), b = applyEraStyle(base, '90s'), m = applyEraStyle(base, 'modern');
    expect(eraOf(a)).toBe('70s');
    expect(a.body.values['details.cornerFront']).toBeLessThan(b.body.values['details.cornerFront'] as number);
    expect(a.body.values['arches.shape']).toBe('square');
    expect(a.body.values['cabin.windscreenAngle']).toBeGreaterThan(m.body.values['cabin.windscreenAngle'] as number);
    expect(a.wheels['rim.style']).toBe('steel_hubcap');
    expect(applyEraStyle(applyEraStyle(a, 'modern'), 'modern').body.values).toEqual(m.body.values);
    const none = applyEraStyle(a, 'none');
    expect({ ...none.body.values, 'style.era': 'none' }).toEqual(base.body.values);
    for (const x of [a, b, m]) expect(realismScore(x).score).toBeGreaterThanOrEqual(70);
  });
  it('old designs load with era none and the param has help', () => {
    const d = createDefaultDesign('coupe');
    const old = JSON.parse(JSON.stringify(d)); delete old.body.values['style.era'];
    expect(eraOf(normalizeDesign(old))).toBe('none');
    expect(HELP_TEXT['style.era']).toBeTruthy();
    expect(bodyParamDefs.some((p) => p.id === 'style.era')).toBe(true);
  });
});
