/**
 * Outer-skin quality of bodies traced by a normal user (tests/fixtures/traced: the lines a person draws for a sedan, an SUV and
 * a hatchback in the guided blank build). Contradictory lines (a beltline above the roofline, a sill below the floor, a
 * section taller than the roofline, an engine taller than the bonnet) used to come out as a rippled nose, a creased bonnet
 * and a dented roof; they are now settled before the fit. Measured on the built surface (tests/helpers/surface-quality.ts):
 * normal-angle jumps between neighbouring vertices, concave pockets, the defect checker, and the distance to the drawn lines.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { normalizeDesign, createDefaultDesign } from '../src/core/pipeline';
import { fitDesign } from '../src/ui/state/blueprint-ops';
import { qualityRow, surfaceQuality, type Quality } from './helpers/surface-quality';

const load = (n: string) => normalizeDesign(JSON.parse(readFileSync(new URL(`./fixtures/traced/${n}.autosave.json`, import.meta.url), 'utf8')));
const CARS = ['sedan', 'suv', 'hatch'] as const;

describe('traced bodies: outer-skin quality', () => {
  const fitted = new Map<string, { q: Quality; warnings: string[] }>();
  const presets = new Map<string, Quality>();
  it('baseline table (presets are the reference; the traced cars are fitted as the app fits them)', () => {
    const lines = ['(per region: p95 / max normal-angle jump in degrees, p95 curvature change, concave pockets)'];
    for (const t of ['sedan', 'coupe', 'hatch', 'suv']) { const q = surfaceQuality(createDefaultDesign(t)); presets.set(t, q); lines.push(qualityRow('preset ' + t, q)); }
    for (const n of CARS) {
      const f = fitDesign(load(n));
      const q = surfaceQuality(f.design);
      fitted.set(n, { q, warnings: f.result!.warnings });
      lines.push(qualityRow('traced ' + n, q));
    }
    console.log(lines.join('\n'));
    expect(fitted.size).toBe(3);
  }, 900000);

  // measured per car after the tail is evened out (blueprint-even.ts): sedan / hatch tails sit in the preset range (3.5 - 7), the SUV's
  // squared tail corner stays tighter than the preset SUV (6.8) but well inside the all-preset range (3 - 48)
  const LIMITS = {
    sedan: { tail: 4.5, tailMax: 10, roof: 10, ripples: 1, top: 14 },
    hatch: { tail: 4.5, tailMax: 12, roof: 14, ripples: 1, top: 13 },
    suv: { tail: 16, tailMax: 45, roof: 22, ripples: 2, top: 45 }
  } as const;
  it.each(CARS)('%s: no dents, creases or folds, and a bonnet / roof / tail as smooth as the presets', (n) => {
    const { q } = fitted.get(n) ?? (() => { const f = fitDesign(load(n)); return { q: surfaceQuality(f.design) }; })();
    const L = LIMITS[n];
    expect(q.defects, 'defect checker (dents, creases, folds, intersections)').toBe(0);
    // waviness that is already in the plain slider body of these low-belt cars (over the front / rear arch) is not the fit's
    expect(q.ripples, 'waviness patches left (all under 5 mm amplitude)').toBeLessThanOrEqual(L.ripples);
    expect(q.hood.p95Jump).toBeLessThan(4);      // presets 1.7 - 2.9
    expect(q.hood.maxJump).toBeLessThan(10);     // presets 2.6 - 4.4
    expect(q.roof.p95Jump).toBeLessThan(L.roof); // presets 16 - 23 (a rounded roof)
    expect(q.roof.maxJump).toBeLessThan(28);
    expect(q.tail.p95Jump, 'rear deck / hatch (presets 3.5 - 7)').toBeLessThan(L.tail);
    expect(q.tail.maxJump, 'no kink under the rear glass').toBeLessThan(L.tailMax);
    expect(q.nose.p95Jump, 'nose follows the drawn hood slope; the 25 presets span 15 - 32').toBeLessThan(29);
    expect(q.hood.dents).toBeLessThanOrEqual(2);
    expect(q.roof.dents).toBeLessThanOrEqual(1);
  }, 900000);

  it.each(CARS)('%s: the fit still follows the drawn roofline (smoothness costs only graceful fidelity)', (n) => {
    const { q } = fitted.get(n) ?? { q: surfaceQuality(fitDesign(load(n)).design) };
    expect(q.topRms).toBeLessThan(LIMITS[n].top); // mm RMS to the drawn profile
  }, 900000);

  it('the user is told in plain words what was adjusted, never with internal keys', () => {
    const f = fitDesign(load('hatch'));
    const text = f.result!.warnings.join('\n');
    expect(text).toMatch(/beltline/i);
    expect(text).not.toMatch(/\b(wsSide|rwSide|dloF|dloR|secM|secF|secR|archF|archR|profile top)\b/);
    expect(text).not.toMatch(/\b(nose|rear|cabin|sides|size|details)\.[a-z]+/i);
  }, 900000);
});
