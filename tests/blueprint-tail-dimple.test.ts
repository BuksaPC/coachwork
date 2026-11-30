/**
 * The round dimple (a bullseye in Zebra) at the top centre of a traced hatchback's tailgate, just under the rear glass. The fit
 * lifted the tailgate rows but left the tail cap pole at the slider body's height, so the centre profile fell ~6 cm into the pole
 * and turned rearwards in one vertex (a 60 degree concave step) and every ring of the surface fanned out of that point. The
 * normal-direction Laplacian of the centre profile (its turn per vertex, tailCapConcavity) is measured on the fitted bodies; the
 * plain presets turn convexly there (0 concave).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { normalizeDesign, createDefaultDesign } from '../src/core/pipeline';
import { fitDesign } from '../src/ui/state/blueprint-ops';
import { buildShape } from '../src/body/build';
import { tailCapConcavity } from '../src/body/surface-metrics';

const load = (n: string) => normalizeDesign(JSON.parse(readFileSync(new URL(`./fixtures/traced/${n}.autosave.json`, import.meta.url), 'utf8')));
/** Old values: hatch 60, sedan 30, suv 14 degrees; the fix brings all three to about 10 or less. */
const LIMIT = 15;

describe('traced bodies: no dimple at the tail cap pole', () => {
  it.each(['hatch', 'sedan', 'suv'])('%s: the centre profile into the tail cap has no concave step', (n) => {
    const turn = tailCapConcavity(buildShape(fitDesign(load(n)).design, 2).grid);
    expect(turn, `concave turn at the tail cap pole (${n})`).toBeLessThan(LIMIT);
  }, 900000);

  it('the plain presets stay clear of it (the metric reads 0 on a rounded deck edge)', () => {
    for (const t of ['sedan', 'coupe', 'hatch', 'suv']) expect(tailCapConcavity(buildShape(createDefaultDesign(t), 2).grid), t).toBeLessThan(2);
  });
});
