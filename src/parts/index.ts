/**
 * Parts module: wheels/tyres/brakes, fixtures (lights, grilles, aero ...), interior and paint looks.
 * See docs/parts.md.
 */
export { wheelParamDefs, buildWheels } from './wheels';
export { interiorParamDefs, buildInterior } from './interior';
export { paintParamDefs, materialLook } from './paint';
export { FIXTURE_TYPES, buildFixtures, defaultFixtures, fixtureFrame, type FixtureType, type FixtureFrame } from './fixtures';
