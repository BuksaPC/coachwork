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
