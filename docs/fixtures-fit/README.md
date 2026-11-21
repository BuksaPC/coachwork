# Real-car fixture previews

Updated task reference specs, rendered by `renderPreview` at 640×330 using the task-provided recreation harness
(copied temporarily into `tests/`, removed after verification). The body slider values and body lines are unchanged.
`spec.json` records the new catalogue variant ids and explicit size overrides. Installation now resolves anchors on
the actual body instead of using the old guessed cap u/v coordinates. The Golf grille is centred at headlamp height;
its round lamps use `overGrille`. Both cars have separate front/rear bumper and plate fixtures.

| | Front | Rear | Three-quarter | Side |
|---|---|---|---|---|
| Golf | [PNG](golf-front.png) | [PNG](golf-rear.png) | [PNG](golf-q34.png) | [PNG](golf-side.png) |
| Alfa 159 | [PNG](alfa159-front.png) | [PNG](alfa159-rear.png) | [PNG](alfa159-q34.png) | [PNG](alfa159-side.png) |

The Golf uses 175/70 R13 steel wheels with broad chrome hubcaps, single round lamps, a full-width slatted grille,
segmented rectangular taillights and chrome-blade bumpers. The Alfa uses triple round headlights, a mesh scudetto,
round-in-rectangle rear clusters, 17-inch multi-spoke wheels and sculpted bumpers. All eight views were inspected.
These images show preview-quality geometry, not a BeamNG runtime screenshot.

The Golf build has no warnings. The unchanged Alfa body/engine combination still reports a roughly 1 cm engine
hood-clearance warning and a wheel-clearance correction (recorded in `alfa159.log`). Both builds report no JBeam
errors. Body silhouette fidelity and those pre-existing body/engine fit settings are outside this parts change.
Actual break-off behaviour and lighting still need confirmation in BeamNG; browser interaction was tested with
Vitest's dependency-free Preact DOM fixture, not a running browser/dev server.

The requested external scratch directory is outside the writable sandbox roots. These small preview deliverables
are therefore stored here in the worktree; no files in the original recreation directory were changed.

## Verification

`npx tsc --noEmit && npx vitest run --configLoader runner --maxWorkers 2` completed successfully:
52 test files passed; 2,115 tests passed and 26 expected-failure cases. This includes all-body fixture/coordinate
checks, every new mesh style, bumper JBeam lint plus settle/drop checks, and existing wheel-clearance tests.
Two workers avoid the unrelated body-bay loop's 30-second timeout under full parallel contention.

## Body pocket revision

The new [Alfa pocket spec](alfa159-pockets-spec.json) is also installed in `artifacts/spec.json`. It retains the
supplied body-form sliders/lines and 18-inch wheels, adds swept teardrop headlight housings with three recessed
round optics and flush clear covers, almond rear housings with twin red/reverse/indicator centres, a deep cut-in
scudetto with chrome frame and vertical bars, and mirrored honeycomb lower intakes. The shield enables hood-ridge
termination. Separate raised bumper fixtures were removed so the openings read as cuts in the shell; the number
plate sits off-centre beside the shield, not over its point.

| Front | Rear | Three-quarter | Side |
|---|---|---|---|
| [PNG](alfa159-pockets-front.png) | [PNG](alfa159-pockets-rear.png) | [PNG](alfa159-pockets-q34.png) | [PNG](alfa159-pockets-side.png) |

All four images were inspected after iteration. The corresponding local paths are
`artifacts/alfa159-{front,rear,q34,side}.png`; the loadable complete design is `artifacts/alfa159-design.json`.
The [build log](alfa159-pockets.log) has no JBeam errors. Its wheel-clearance warning now explains that all
3,182 adjusted L4 vertices / 23.1 mm maximum are baseline slider/cage envelope corrections: the lower scallop
and hood ridge add no correction in feature-off comparisons. Body-form silhouette fidelity remains limited by
the existing sliders; this change deliberately leaves the separate nose/tail/greenhouse controls alone.

To reproduce, copy `artifacts/zz-recreate-v2.test.ts` temporarily to `tests/zz-recreate-v2.test.ts`, then run
`RD="$PWD/artifacts/" npx vitest run tests/zz-recreate-v2.test.ts --configLoader runner --maxWorkers=1` and delete
the temporary test afterward. The harness asserts that all requested fixtures really installed and produced
body pockets; missed face placements are errors, not silent fallbacks. It uses Node zlib compression and the
software preview renderer, no dev server or browser. Browser pointer interactions, lens appearance under real
lighting and BeamNG's removal/damage behaviour still need interactive/in-game verification.

Pocket revision verification: `npx tsc --noEmit && npx vitest run --configLoader runner --maxWorkers=2` completed
successfully: **55 test files passed; 2,265 tests passed plus 26 expected-failure cases**. The temporary recreation
harness was removed from `tests/`. The new pocket tests include exact node/beam/panel-bound invariance and
positive/negative clearance attribution; the complete suite retains the existing wheel-clearance and simulator
checks. The final local verification log is `artifacts/verification.log`.
