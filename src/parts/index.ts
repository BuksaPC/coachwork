/**
 * Parts module: wheels/tyres/brakes, fixtures (lights, grilles, aero ...), interior and paint looks.
 * See docs/parts.md.
 */
export { wheelParamDefs, buildWheels } from './wheels';
export { interiorParamDefs, buildInterior } from './interior';
export { paintParamDefs, materialLook } from './paint';
export { FIXTURE_TYPES, buildFixtures, fixtureIsCutAway, defaultFixtures, fixtureFrame, type FixtureType, type FixtureFrame } from './fixtures';
export {
  FIXTURE_CATEGORIES,
  FIXTURE_VARIANTS,
  installFixture,
  installFixtureAt,
  fixtureCategoryOf,
  variantPreviewMeshes,
  type FixtureCategory,
  type FixtureVariant
} from './catalog';

export { GRILLE_SHAPES, GRILLE_PATTERNS, DEFAULT_GRILLE_POINTS, GRILLE_TRIANGLE_BUDGET, grilleOutline, parseGrillePoints, grilleParams, resolveGrillePlacement, resolveGrilleConform } from './grille';

export { facePlacement, facePlacementAnchor, type FixtureFace, type FacePlacement } from './face-placement';
export { WHEEL_ERA_PRESETS } from './wheels';
