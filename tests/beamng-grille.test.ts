import { describe, expect, it } from 'vitest';
import { buildVehicle, lintVehicle } from '../src/beamng';
import type { FixtureInstance } from '../src/core/design';
import { buildFixtures } from '../src/parts/fixtures';
import { GRILLE_PATTERNS, GRILLE_SHAPES } from '../src/parts/grille';
import { mockInput } from './beamng-fixtures';

// Reuse the same body/physics inputs: the full matrix tests grille geometry + exported flexbody ownership,
// without 100 redundant body subdivision or ride-height settle runs.
const input = mockInput();
describe('grille designer BeamNG export matrix', () => {
  for (const [shape] of GRILLE_SHAPES) for (const [style] of GRILLE_PATTERNS) {
    it(`${shape} × ${style} exports every material mesh as a lint-clean removable flexbody`, () => {
      const fixture: FixtureInstance = { id: 'grilledesign', type: 'grille', values: { shape, style, material: 'carbon', frameStyle: 'chrome', badge: true },
        anchor: { u: .01, v: .3 }, offset: .01, localOffset: [.02, 0, .01], rotation: 0, rotation3: [4, -5, 12], scale: [1.2, .8, 1.1], mirror: false };
      const design = { ...input.design, fixtures: [fixture] };
      const meshes = buildFixtures(design, input.body.surface, input.body.panels);
      expect(meshes.length).toBeGreaterThan(0);
      const vehicle = buildVehicle({ ...input, design, meshes: [...input.meshes, ...meshes], trimRideHeight: false });
      expect(lintVehicle(vehicle).filter((issue) => issue.level === 'error')).toEqual([]);
      expect(vehicle.files['cw_mock_fixtures.jbeam']).toBeTruthy();
      for (const mesh of meshes) expect(vehicle.flexbodies[mesh.name]).toBeTruthy();
    });
  }
});
