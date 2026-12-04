import { describe, expect, it } from 'vitest';
import { bodyParamDefs } from '../src/body';
import { BODY_SECTIONS, GRILLE_IDS, isPanelParam, EXPORT_IDS, SCULPT_IDS, sectionDefs, sectionOf } from '../src/ui/tabs/body-sections';
import { regionForParam } from '../src/ui/viewport/param-region';

describe('Body tab sections', () => {
  it('puts Size first and every non-grille param in exactly one section', () => {
    expect(BODY_SECTIONS[0].id).toBe('size');
    const seen = new Map<string, string>();
    for (const s of BODY_SECTIONS) for (const d of sectionDefs(bodyParamDefs, s.id)) { expect(seen.has(d.id)).toBe(false); seen.set(d.id, s.id); }
    for (const d of bodyParamDefs) expect(seen.has(d.id)).toBe(!(GRILLE_IDS.includes(d.id) || isPanelParam(d) || EXPORT_IDS.includes(d.id) || SCULPT_IDS.includes(d.id)));
  });
  it('keeps the grille and intake sliders out of Body (they live in Panels) but still defined', () => {
    for (const id of GRILLE_IDS) { expect(bodyParamDefs.some((d) => d.id === id)).toBe(true); expect(sectionOf(bodyParamDefs.find((d) => d.id === id)!)).toBeNull(); }
  });
  it('lists the headline dimensions first in Size', () => {
    expect(sectionDefs(bodyParamDefs, 'size').slice(0, 4).map((d) => d.id)).toEqual(['size.length', 'size.width', 'size.height', 'size.wheelbase']);
  });
});

describe('setting highlight regions', () => {
  it('maps every body param to a region inside the body box', () => {
    for (const d of bodyParamDefs) {
      const r = regionForParam(d.id);
      expect(r, d.id).not.toBeNull();
      for (const x of r!) { expect(x.u[0]).toBeLessThan(x.u[1]); expect(x.h[0]).toBeLessThan(x.h[1]); expect(x.u[0]).toBeGreaterThanOrEqual(0); expect(x.u[1]).toBeLessThanOrEqual(1); }
    }
    expect(regionForParam('sculpt:fair')).not.toBeNull();
  });
  it('shades the nose for nose settings and the tail for rear settings', () => {
    expect(regionForParam('nose.hoodSlope')![0].u[0]).toBeLessThan(0.1);
    expect(regionForParam('rear.deckHeight')![0].u[1]).toBe(1);
  });
});
