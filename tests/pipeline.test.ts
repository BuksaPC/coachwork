import { describe, expect, it } from 'vitest';
import { buildCar, createDefaultDesign, normalizeDesign } from '../src/core/pipeline';
import { assertValidMesh } from '../src/core/mesh';

describe('pipeline', () => {
  it('builds a car from the default design with valid, uniquely named meshes', () => {
    const car = buildCar(createDefaultDesign());
    expect(car.meshes.length).toBeGreaterThan(0);
    for (const mesh of car.meshes) assertValidMesh(mesh);
    const names = car.meshes.map((m) => m.name);
    expect(new Set(names).size).toBe(names.length);
    expect(car.engineVariants).toHaveLength(1);
  });

  it('round-trips a design through JSON', () => {
    const design = createDefaultDesign();
    const again = normalizeDesign(JSON.parse(JSON.stringify(design)));
    expect(again).toEqual(design);
  });

  it('rejects files that are not designs', () => {
    expect(() => normalizeDesign({ hello: 1 })).toThrow(/Not a Coachwork design/);
  });
});
