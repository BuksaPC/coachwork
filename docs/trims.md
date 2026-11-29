# Trims

A design (model) can hold several named trims (Base / Sport / Luxury). The body, paint and panels are shared. The top-level
design fields are the **base trim**; each other trim (`design.trims`) stores only **overrides**: `engines`/`activeEngine`,
and changed keys of `drivetrain`, `chassis`, `wheels`, `interior`, `quality`, plus a whole `fixtures` list. A design without
`trims` is a model with one implicit trim and loads, builds and exports exactly as before. Code: `src/core/trims.ts`.

- The editor works on the active trim's resolved design (`design.activeTrim`, `resolveTrim`). `DesignStore.commit` folds any
  edit back into that trim's overrides (`foldEdit`), so every tab keeps editing plain `design.chassis` etc. History, saving and
  autosave use the stored design (`designStore.raw`), so undo/redo spans trim switches, adds and deletes.
- Deleting a trim removes its overrides; the base trim cannot be deleted. "Reset to base" drops one section's overrides.
- Summary: "Trims compared" (`src/stats/trim-compare.ts`) builds each trim and shows 0-100, top speed, lap time (first test
  track), economy, price, mass and key ratings.

## BeamNG export
The export builds the base trim with the union of every trim's engines (`exportDesign`) and writes one extra
`trim_<id>.pc` + `info_trim_<id>.json` per trim, next to `default.pc` (the base trim). A trim's config selects its engine part
(and so its engine-dependent gearbox/accessory slots) and sets the `$brakebias` tuning variable when its brake bias differs.

Limitation: chassis, drivetrain, wheel, interior and fixture overrides change the shared jbeam, which one vehicle can only
have once. Those overrides are in the editor, Summary and spec comparison, but a trim's .pc does not change them in BeamNG
(only the engine and brake bias vary). Per-trim fixture part slots (like the fixture slots in `build.ts`) are not implemented.
