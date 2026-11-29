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
(and so its gearbox/accessory slots and the engine's own variables such as `$boostTarget`) and sets "vars" for every tuning
variable its overrides change.

How the vars are computed (`applyTrimVars` in `src/core/pipeline.ts`): each trim is built standalone as its own design, and the
defaults of its variables are compared with the shared build's defaults for the same config. Differences become the .pc vars, so
the values come from the export's own conversions (no duplicated formulas). That covers `$spring_`, `$springheight_`,
`$damp_bump_/_rebound_`, `$arb_spring_`, `$camber_/$caster_/$toe_`, tyre grip/softness/load sensitivity/pressure, `$brakebias`,
`$tcs_*`/`$esc_*`, `$gear_N`, `$finaldrive`, `$cvt_low/high`, `$lsd*`, `$difftorquesplit_C`. Brake torque has no variable of its
own, so it maps to `$brakestrength` (trim torque / base torque, clamped to 0.6-1.4).

Shared (no variable), so a trim's .pc cannot change them and BeamNG uses the base; the editor, Summary and comparison still do:
- suspension type, spring type, damper type; anti-roll bar on/off; suspension geometry angles, travel, bump stops, progressive rate,
  damper fast ratios and adaptive-damper settings (front/rear)
- chassis: structure type/material/flexibility/crash strength, mass mode and bias, brake disc scale, brake/rotor types, ABS, handbrake,
  steering ratio/lock/power, tank size, lights
- drivetrain: gearbox type, number of gears, drive layout, engine orientation, AWD system, differential types, clutch/converter/
  shift-time/friction settings, low range
- wheels: rim style and finish, widths, diameters, aspect ratios, brake disc/caliper look
- the interior and fixture lists (geometry), quality sliders (analysis only everywhere)
If a trim changes a suspension or driveline type, the variables of that axle or driveline are left at the base too.
The trim banner shows "Affects analysis only; BeamNG uses the base" when the active trim overrides such a key.
