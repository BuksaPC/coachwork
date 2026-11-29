/** Explicit fast allow-list: slow physics, mesh/export bakes and multi-fit regressions stay in full.
 * New test files default to slow until their runtime/coverage is reviewed, preventing silent quick-suite creep.
 * The projects are disjoint and exhaustive; plain "vitest run" always runs all projects.
 */
export const FAST_TEST_FILES = [
  'tests/photo-mode.test.ts',
  'tests/reference-calibration.test.ts',
  'tests/blueprint-image-fidelity.test.ts',
  'tests/blueprint-defects.test.ts',
  'tests/blueprint-roles.test.ts',
  'tests/engine-calibration.test.ts',
  'tests/engine-failure-ui.test.ts',
  'tests/engine-induction-calibration.test.ts',
  'tests/engine-real.test.ts',
  'tests/engine-round2.test.ts',
  'tests/engine-sound.test.ts',
  'tests/engine-trends.test.ts',
  'tests/engine-turbo-settings.test.ts',
  'tests/handling-charts.test.ts',
  'tests/ui-face-placement.test.ts',
  'tests/ui-fixture-editor.test.ts',
  'tests/ui-grille-designer.test.ts',
  'tests/ui-line-editor.test.ts',
  'tests/ui-morph-editor.test.ts',
  'tests/ui-param-panel.test.ts',
  'tests/ui-polish.test.ts',
  'tests/ui-store.test.ts'
];
