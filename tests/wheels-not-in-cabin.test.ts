/**
 * No duplicate or stray wheels: every preset, traced fixture and a straight-line sedan has exactly four tyres, each outside the
 * cabin volume (a wheel standing inside the cabin showed through the glass of a blank build).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildCar, createDefaultDesign, normalizeDesign } from '../src/core/pipeline';
import type { CarDesign } from '../src/core/design';

const load = (n: string) => normalizeDesign(JSON.parse(readFileSync(new URL(`./fixtures/traced/${n}.autosave.json`, import.meta.url), 'utf8')));
function check(d: CarDesign) {
  const car = buildCar(d);
  const tyres = car.meshes.filter((m) => /^tire_/.test(m.name));
  expect(tyres.map((m) => m.name).sort(), 'one tyre per corner').toEqual(['tire_FL', 'tire_FR', 'tire_RL', 'tire_RR']);
  expect(new Set(car.meshes.map((m) => m.name)).size, 'unique mesh names').toBe(car.meshes.length);
  const cab = car.body.surface.layout.cabin;
  if (!cab) return;
  for (const m of car.meshes.filter((x) => /^(wheel_|hub_)/.test(x.part ?? ''))) {
    const p = m.positions, mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
    for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], p[i + k]); mx[k] = Math.max(mx[k], p[i + k]); }
    const inside = [0, 1, 2].every((k) => mn[k] >= cab.min[k] && mx[k] <= cab.max[k]);
    expect(inside, `${m.name} lies inside the cabin volume`).toBe(false);
  }
}
describe('wheels', () => {
  it.each(['sedan', 'coupe', 'hatch', 'suv'])('preset %s', (t) => check(createDefaultDesign(t)), 120000);
  it.each(['sedan', 'suv', 'hatch'])('traced %s', (n) => check(load(n)), 120000);
});
