/**
 * The plain slider body at overhang and length extremes. A front or rear overhang shorter than the wheel arch used to put the
 * arch-edge station beyond the nose / tail tip: the end stations folded back over the fender (hood and nose normals turning
 * through 180 degrees, 90-degree 95th-percentile nose jumps) and every preset crumpled at the front corner when its overhang was
 * pulled short. buildCage now keeps a run of corner in front of (behind) each arch, whatever the sliders ask for.
 * (Known and not asserted: the plain body of some presets, e.g. wagon, van, supercar, still carries 1 - 2 mm waviness patches over the
 * wheel arches where the belt line sits close to the well ceiling; the ripple detector is a fit check. See blueprint-ripple.ts.)
 */
import { describe, expect, it } from 'vitest';
import { createDefaultDesign } from '../src/core/pipeline';
import { BODY_TYPES } from '../src/body/params';
import { buildCage, ST } from '../src/body/cage';
import { surfaceQuality } from './helpers/surface-quality';

const PRESETS = ['hatchback', 'kei', 'sedan', 'suv', 'wagon', 'microcar'];
const at = (type: string, v: Record<string, number>) => { const d = createDefaultDesign(type); d.body.values = { ...d.body.values, ...v }; return d; };

describe('slider body at overhang / length extremes', () => {
  it.each(PRESETS)('%s: front overhang from the slider minimum to maximum keeps a clean, unfolded nose', (type) => {
    for (const oh of [0.25, 0.35, 0.45, 1.25, 2.0]) {
      const d = at(type, { 'size.frontOverhang': oh });
      const q = surfaceQuality(d);
      const label = `${type} front overhang ${oh}`;
      expect(q.defects, `${label}: defects`).toBe(0);
      expect(q.hood.maxJump, `${label}: a fold shows as a 180 degree normal turn`).toBeLessThan(15);
      expect(q.nose.p95Jump, `${label}: nose 95th-percentile normal change (presets 15 - 32)`).toBeLessThan(33);
      const cage = buildCage(d.body.values, d.wheels);
      const y = (s: number) => cage.info.yLow[s];
      expect(y(ST.hoodFront), `${label}: nose corner ahead of the arch`).toBeLessThan(y(ST.fSupF));
      expect(y(ST.fSupF) - cage.info.yF, `${label}: the arch edge is behind the nose tip`).toBeGreaterThanOrEqual(0.049);
    }
  }, 300000);

  it.each(PRESETS)('%s: length from short to long keeps both ends clear of the arches', (type) => {
    for (const len of [3.0, 4.0, 5.5, 6.5]) {
      const d = at(type, { 'size.length': len });
      const q = surfaceQuality(d);
      const label = `${type} length ${len}`;
      expect(q.defects, `${label}: defects`).toBe(0);
      expect(q.hood.maxJump, `${label}: fold`).toBeLessThan(15);
      expect(q.nose.p95Jump, label).toBeLessThan(33);
      const cage = buildCage(d.body.values, d.wheels);
      expect(cage.info.yR - cage.info.yLow[ST.rSupR], `${label}: the rear arch edge is ahead of the tail tip`).toBeGreaterThanOrEqual(0.049);
    }
  }, 300000);

  it('every preset keeps a smooth nose (the cab-over truck used to fold at its short overhang)', () => {
    for (const t of BODY_TYPES) {
      const q = surfaceQuality(createDefaultDesign(t.id));
      expect(q.nose.p95Jump, `${t.id} nose`).toBeLessThan(33);
      expect(q.hood.maxJump, `${t.id} hood`).toBeLessThan(15);
    }
  }, 300000);

  it('an overhang shorter than the arch is lengthened and the user is told', () => {
    const cage = buildCage(at('hatchback', { 'size.frontOverhang': 0.25 }).body.values, createDefaultDesign('hatchback').wheels);
    expect(cage.info.warnings.join(' ')).toMatch(/shorter than the wheel arch needs/i);
  });
});
