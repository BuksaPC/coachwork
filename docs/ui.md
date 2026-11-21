# Coachwork UI

Preact + three.js front end in `src/ui`. Everything generic is driven by `ParamDef`s; no module param ids are hard-coded
(the only heuristics are loose label/id matches for door options and gear ratios, see below).

## Structure

| Path | Role |
|---|---|
| `src/ui/state/store.ts` | `Store<T>` + `useStore` hook; `DesignStore` (immutable design, undo/redo, keyed coalescing, dirty flag, `load` via `normalizeDesign`). No DOM, unit-tested. |
| `src/ui/state/design-ops.ts` | Pure design transforms (`withValue`, fixtures, `newCar`, cuts). |
| `src/ui/state/app.ts` | Singletons: `designStore`, `ui` (tab, selection, view toggles, brush, cage selection), `buildStore`, `builder` (debounced latest-wins rebuild), autosave to localStorage, `window.__coachwork` test hook. |
| `src/ui/build/*` | `host.ts` runs `buildCar` and answers queries (brush, cage move, project, package, settle, preview) about the last build; `worker.ts` hosts it in a module Web Worker; `service.ts` talks to it and falls back to the main thread. The BodySurface cannot cross the worker boundary, so queries that need it are RPCs. Mesh buffers are transferred. |
| `src/ui/viewport/scene.ts` | three.js scene (Z-up, PMREM room environment, orbit controls, in-place geometry updates, selection overlay, cage lines and points, brush cursor). |
| `src/ui/viewport/Viewport.tsx` | Overlay buttons and pointer interaction: select, brush strokes, cage point drag, fixture placement. |
| `src/ui/viewport/morph-editor.ts` | Visible fine/coarse selection, depth-aware falloff dots, TransformControls gizmo and transient shaded shell preview. |
| `src/ui/state/morph-ops.ts` | Shared one-commit numeric/gizmo path, no-op and stale-design guards, latest-transform capture. |
| `src/ui/components/ParamPanel.tsx` | Generic slider panel (groups, search, advanced, `visible()`, soft-range badge, reset, numeric entry). `ValuesPanel` binds it to a design value set. |
| `src/ui/tabs/*` | One component per tool tab. |
| `e2e/`, `playwright.config.ts` | Browser tests (`npm run test:browser`, dev server on 5180). |

## Adding a panel / tab

1. Create `src/ui/tabs/MyTab.tsx`. For a plain parameter set: `<ValuesPanel defs={myParamDefs} target={{ kind: 'paint' }} />`
   (extend `ValuesTarget` in `design-ops.ts` if the values live somewhere new).
2. Add an entry to `TABS` in `state/app.ts` (id, label, key) and an icon path in `components/icons.tsx`.
3. Map the id in `TAB_VIEW` in `App.tsx` (add to `WIDE` for chart-heavy tabs).
4. Read build results with `useStore(buildStore, s => s.car)` (a `BuiltLite`); change the design only through
   `designStore.update(fn, key)`. Pass the same `key` for repeated edits of one control so they coalesce into one undo step.

## Interaction notes

- Sculpt (brush): left-drag on the body paints; the camera does not move. Orbit with right-drag or by dragging empty space.
  Grab uses the camera view plane through the grabbed point. Strokes sample along the pointer path (coalesced events),
  one brush request per frame, symmetric across x=0 via `BrushStroke.symmetric`. One stroke is one undo step.
- Sculpt (cage points): shows the `BodyResult.cage` points as handles. Click / shift-click / box-select, drag in the view
  plane, X/Y/Z lock an axis. Uses `moveCagePoints(design, bodyResult, indices, delta, symmetric)` from `src/body` if it
  exists (return a `SculptLayer` or a `CarDesign`); otherwise one grab stroke per point is applied.
- Sculpt (pillars): shows A/B/C/(D) handles from optional `pillarHandles`. Drags are worker RPCs to optional
  `movePillar`, use view-plane movement and X/Y/Z locks, and coalesce to one undo step. Older body modules get
  surface-derived handles and conservative pillar-param edits. Pillar-related body sliders remain available below.
- Sculpt (**Select & Morph**): paint, box or lasso the visible level-2 shell; the coarse toggle samples cage
  parameters. A point under the pointer never starts a transform: only a gizmo handle does. Paint has a pixel-radius
  cursor. Shift adds and Ctrl/Command subtracts; unmodified gestures replace. Right-drag orbits. Grow/Shrink,
  Invert and Clear operate on topology; named feature selection supports L/R/both and the same add/subtract modifiers.
  Pointer selection always tests the underlying shell, even in wireframe/X-ray; deliberate smart/grow/invert
  selections may include the hidden side. Gold dots mark the core, dim teal the geodesic soft falloff.
  Choose translate/rotate/scale/Normal, lock X/Y/Z with buttons or keys, or Apply a signed numeric amount (mm,
  degrees, percent; Z is the default). Normal inflates/deflates along each affected vertex normal. Mirror L/R
  defaults on through the shared Symmetry checkbox. A drag uses a shaded uncut-shell proxy, frame-throttled on the
  main thread; panel details return on release and the regular build worker rebuilds the car. Each release/Apply
  creates one undo step, not one per preview frame. Escape, pointer cancellation, tool changes or stale-design
  replies discard unfinished gizmo edits. Keyboard axis shortcuts do not intercept text/numeric fields.
- In Select & Morph, enter a name and **Save selection** to persist topology-bound ids. Click a saved name to
  reselect (Shift/Ctrl modifiers also work); × deletes it. **Save latest transform as slider** extracts only the last
  committed transform delta, restores its base and creates a −1…1 slider at 1, preserving the visible result.
  Zero disables that delta; the other sliders remain independent. Slider changes coalesce for undo. Saved
  selections/sliders are optional design fields, included in JSON/autosave; morph geometry participates in normal
  preview/export builds. Wheel-clearance corrections (maximum mm) and possible severe-fold warnings appear in the
  tool. See [body.md](body.md#select--morph) for storage and the conservative warning heuristic.
- Panels can be removed into `body.removedPanels` and restored later. Delete removes the selected viewport panel.
- Holes are placed and dragged through worker-side surface projection. Their optional `holeOutline` is displayed in
  the viewport; a surface-following circle/rectangle/slot outline is used until that body export is present.
- Fixture meshes are matched to `FixtureInstance.id` by `mesh.name.includes(id)` for click selection and highlight.
- Front and rear light categories are stackable even when an older catalogue marks them exclusive.
- Optional exports are feature-detected: `parts.defaultFixtures(template)`, `export.writeObj(meshes)`, `export.modFiles(built)`
  (used for the default.png preview), the body pillar/hole functions above, and `engine.convertFuel(values, fuel)`.

## Engine installation

The Engine tab owns an Installation block for body-side placement and drivetrain-side orientation. It reports the
pipeline fit result and exposes contextual hood-length, cabin-position and track-width fixes. Hybrid simulations add
motor, battery, EV-range and combined-output cards. Preset reference figures are shown with percentage deltas, while
fuel conversion buttons appear only when the engine module exports `convertFuel`.

### Engine sound preview

The existing Play/Stop, rpm and throttle controls drive a crank-angle gas-flow renderer. Combustion previews
prefer a separately bundled AudioWorklet, with ScriptProcessor fallback; EV previews retain the electric whine.
The controller remains synchronous while the worklet loads, preserving the latest controls and cancelling pending
startup on stop/tab unmount. Hardware changes recreate the preview through the existing `spec` effect. See
[engine sound implementation and offline checks](engine.md#in-app-combustion-sound).

### Detailed dyno

In the Engine tab, **Run detailed dyno** requests a sweep from the existing build worker (the same main-thread fallback
is used when workers fail). The button has busy/error feedback; it never runs on slider movement. Dashed detailed torque
and power overlay the solid fast curves on shared axes, including the selected kW/hp unit and cursor readout. The panel
reports detailed peak kW/Nm and their signed differences from the fast peaks, plus a VE-versus-rpm plot. Select **Pressure
trace speed** to inspect the final-cycle p-V loop and pressure-versus-crank-angle plot; axes show absolute bar, cm³ and
crank degrees, with firing TDC at 0°/720°. Cycle count, convergence status/error and warnings appear beside the traces.
Rotary and electric engines keep the fast curve and display why piston traces do not apply.

**Use detailed curve for export** is optional and off by default. Results and the toggle belong to the edited engine
variant, persist in saved JSON/autosave, and participate in undo/redo. Hardware edits invalidate the stored result;
the overlay disappears, a stale notice appears, and export uses the fast curve until rerun. Late worker replies for
changed/deleted/reloaded variants are ignored. Switching the edited variant displays only that variant's saved result.
The quick chart and statistics continue to evaluate the fast model, even while a detailed sweep is running. No browser
server or Playwright is needed for the cycle-model/worker/persistence unit tests.

## UI polish (info icons, live readouts, essentials)

- Every parameter row has an (i) button (`ParamPanel`): click, tap or Enter opens a note with what the setting does, typical values and what it affects. Texts live in `src/ui/help-text.ts` (param id to `{what, typical, effect}`; fixture params share generic ids). `helpFor(def)` prefers a long `def.help`, else that table. `tests/ui-polish.test.ts` fails when any param has neither, so new params must add an entry.
- Engine tab: a summary line (layout, cylinders, displacement, kW, Nm, redline, gearbox with a link to Drivetrain), a live top/side preview built from the real engine meshes, a pinned "Essentials" group (`ENGINE_ESSENTIALS`, applied by the tab via `ParamPanel essentials`, param defs untouched), and a displacement/bore/stroke readout under the size inputs (`engineSizeReadout`). The viewport shows the 3D engine automatically while the Engine tab is open (toggle in the tab).
- The filter box shows a match count and a Clear button; groups with hits are expanded.
- Drivetrain tab: gearbox type is picked from tiles (`GearboxTiles`) that edit `gearbox.type`. The gear chart simulates the engine directly instead of waiting for the car build.
- Charts: the Engine tab chart simulates synchronously from the edited values on every input; there is no debounce in that path (only the 3D car rebuild is debounced).
## Handling panel and Summary tab

The Chassis tab starts with a live `HandlingPanel` (key figures plus collapsible charts: understeer/oversteer, balance vs
speed, yaw gain, ride table, tractive force, acceleration, gearing, g-g). The Summary tab (`SummaryTab.tsx`, key `=`) is the
recap and spec sheet: render, dimensions, mass, engine, drivetrain, suspension, performance, key charts, warnings. Buttons:
Print / save as PDF (`window.print()`, the `@media print` block in `styles.css` hides everything but the sheet), download
the preview PNG, copy a plain-text spec sheet. Charts live in `components/handling-charts.tsx` (separate from `charts.tsx`)
and are pure functions of an `Analysis` from `src/analysis`; `useAnalysis(car)` memoises the analysis (about 10 ms) per build.
## Body silhouette gallery

**New car** opens a native modal gallery, replacing the text menu. The same `BodyGallery` is available from
**Body → Change body type**. All 25 `BODY_TYPES` have a compact rendered tile, label and description, grouped as
Cars, Sports, Utility/Trucks, Open-wheel and Special. Hover or keyboard focus updates a sticky larger preview;
Escape/Close dismisses and the native dialog supplies focus containment. Small screens use two columns without
the enlarged pane. PNGs in `public/body-types/` are generated once with the Node software rasteriser, not on hover:
`npm run thumbnails:body` rebuilds all 320×180 files (each below 30 KB). It starts no browser or listening server.

Changing an existing body asks for confirmation and creates one undo step. It applies only the body preset and
body-style metadata, clearing old sculpt, morphs, selections, lines, holes, custom cuts and removed panels. Engine
variants, active engine, wheels, chassis, drivetrain, paint, interior and installed fixtures are retained. Existing
fixtures keep their surface anchors and therefore follow the replacement shell; review their fit after switching.

## Sculpt → Lines

`BodyLines.tsx`, `state/line-ops.ts` and `viewport/line-editor.ts` own the editable feature-line UI. **Draw new line**
starts an empty line; click the surface to append UV points, then **Finish drawing** or Escape. Select a line and
drag its gold points, or edit/delete individual UV points numerically. Right-drag still orbits. The list supports
show/hide, selection, rename and delete; quick presets create editable geometry, not permanent baked stamps.
Per-line controls expose ridge/groove/step/swage, signed depth (mm), width (mm), sharpness, falloff and L/R mirror.
Lines have their own mirror setting rather than inheriting the brush toggle. Hidden lines remain saved but do not
reshape the shell. A drag is a transient, frame-throttled preview and one undo commit on release; Escape and pointer
cancellation restore the original. Changed/deleted/reloaded designs reject stale releases. The final build continues
through the standard worker and export pipeline. Browser/BeamNG visual verification is separate from headless tests.
## Free fixture movement and grille designer

Fixtures can be selected and dragged directly in the 3D view, without entering Place mode. The cursor ray tests
only the underlying visible body panels (never the fixture itself); worker projection supplies a surface anchor and
its tangent frame, so the part slides across panels from the current camera view. Installing a catalogue item
arms **Place on body** for a click at the desired location. Right-drag still orbits. **Alt-drag** keeps the anchor
and moves in the camera plane, saving a tangent-frame `localOffset` rather than a fixed world position. The local
**Offset / Rotate / Scale gizmo** supports three independent axes; every transform also has editable numeric fields.
The mirror half receives an exact reflection of the primary transform, including free offsets and XYZ rotation;
either half can be grabbed. Duplicate copies all transform data; Delete retains its existing undoable path.

`viewport/fixture-editor.ts` handles transient matrix previews. A gesture commits just once on release, including
the final cursor sample, irrespective of how long the drag lasts. Escape, pointer cancellation, tool/selection
changes and stale asynchronous projection results discard the preview. `state/fixture-ops.ts` rejects stale and
no-op commits. Build workers expose optional `BuiltLite.fixtureFrames` and projected tangent frames; old build
producers lacking them leave numeric editing available. `scene.pickShell` excludes fixture and aero meshes.

The grille and side/bumper-intake parameter panels use `components/GrilleDesigner.tsx`: SVG outline and pattern
preview tiles, shared frame/material/density controls, and a normalized freeform polygon editor. Drag polygon
handles or edit individual coordinates; add/remove points on edges. Invalid or self-crossing outlines are rejected.
The **Body opening** outline follows the nose opening's size and, while **Fit position to body opening** is enabled,
its anchor as nose sliders change. Surface dragging or numeric anchor edits disable that position fit; re-enable it
to return to the opening. Local offsets, rotation and scale work in either mode.

Headless tests cover transforms, mirroring, persistence, one-commit undo, gizmo XYZ rotation/nonuniform scale,
final cursor sampling, free movement, cancellation/stale replies and polygon-edit helpers. Browser/WebGL pointer
interaction and BeamNG runtime behaviour still require manual verification; no dev server is needed for these tests.
### Engine failure status and destruction sweep

`components/EngineFailure.tsx` is a small Engine-tab-only panel; styling is isolated in `engine-failure.css`.
It shows OK / marginal / will fail / impossible, first failed rpm/actual boost/full throttle, and repair findings
grouped into destructive and wear severities. All reserves and the model's WOT/g-load/contact assumptions are
available in a details disclosure. Existing engine/NVH warning strings remain in a separate collapsible list.

The dyno shades the red failure region and marks its boundary, with an accessible SVG title/label and cursor
failure readout. Torque, power, crank-hybrid overlay and saved detailed overlay all stop after destruction; a
healthy chart is unchanged. The failure panel precedes the chart so the red marker has a text explanation.
**Dyno to destruction** runs a bounded virtual rpm/boost ramp only on click, reports the first event, and never
edits the design or starts a real-time simulation. Changing hardware clears its stale result. EVs omit the panel.
See `engine.md` for capacities and assumptions, and `beamng-format.md` for the native damage approximations.
Unit tests exercise status, fixes, button/reset and chart markers with a minimal DOM; no dev server/Playwright
or visual browser verification was run for this change.
## Paint editor

The Paint tab (`tabs/PaintTab.tsx`) has a part picker, inherited/override colour and seven finishes,
**Apply to all similar**, and **Restore inherited paint**. Select mode also picks a paint target directly
in 3D, including rims, calipers and fixture instances. Global paint/trim controls remain below.

Body-panel charts support Brush, Eraser, Stripe, Fill, Text and uploaded PNG/SVG decals. Width, hardness,
opacity, ink colour, scale, rotation and mirror are editable. Twin racing-stripe and side-stripe shortcuts
add vector layers. Select a layer in the list to edit its properties; Move repositions a selected text/image
on the hit panel; × removes a layer. Drawing is clipped to a panel (release and start another gesture to
cross a mechanical panel seam). Fill/stripe shortcuts require a chart; rim/fixture painting is colour/finish
only. Text uses the documented signwriter alphabet, rather than browser-dependent fonts.

`state/paint.ts` owns transient tool settings. `viewport/paint-editor.ts` captures left gestures before
orbit controls; right-drag and empty space retain orbit. Each gesture previews at most once per animation
frame via `SceneController.previewPaint`, without rebuilding geometry or touching history. Release commits
one artwork layer/update; cancellation, Escape, leaving Paint or a concurrent design edit discards the
transient result. Layer property changes use keyed ordinary undo coalescing. Pointer selection and draw
hits read the rendered UVs, so painting does not require a worker projection round-trip.

Export quality is saved in the Export tab: Standard L3 / 2048 atlas, High L4 / 4096 atlas. Live meshes are
L2 (L3 for active crisp lines); live paint stays 1024. PNG/SVG image imports need browser image decoding/canvas; no browser/dev
server was started for this change. The headless pointer-adapter tests cover selection, single-commit undo,
frame throttling, stripe endpoints, orbit passthrough and stale/cancelled gestures.

## Reference images (tracing underlay)

The viewport toolbar has a **Reference** button (and an **Ortho** toggle) that opens `components/ReferencePanel.tsx`.

- Load PNG/JPEG blueprints or photos, one or more per view (Side, Front, Rear, Top; the view is guessed from the file name and can be changed). Each image has show/hide, opacity, flip left/right and up/down, "over the car / behind it", width in metres, H/V offset in cm and **Drag in view** (dragging the viewport moves the image instead of orbiting).
- **Calibrate...** shows the image; click the front and rear wheel centres (Side), the front and rear axle centres (Top) or the two wheels (Front/Rear). The length defaults to the design's wheelbase (track for Front/Rear) and can be typed. `calibrateTwoPoints` in `src/ui/reference/reference.ts` gives metres per pixel, flips the image when the car faces the wrong way and sets the offset so the points land at the axle positions and wheel-radius height.
- Plane coordinates per view (screen-right R, screen-up U): side R=+Y U=+Z (car faces left), front R=+X, rear R=-X, top R=+X U=+Y (front of the car at the bottom; use Flip up/down for a blueprint with the front at the top). The image sits on the plane through the car centre; "behind the car" moves it 6 m back along the view axis.
- By default an image only shows when the camera looks along its view axis ("Only in matching view" off: always visible as a plane in 3D). **Orthographic** is a 1.5 degree field of view at a proportionally larger distance, so all editors keep working on the same perspective camera. It switches on when the first image is added.
- Storage: optional `design.references` (see `ReferenceImage` in `src/core/design.ts`), saved in the .coachwork.json and normalised on load (bad entries dropped). Images are data URLs; the panel warns above 4 MB total. They are stripped from every request to the build worker (`stripReferences`), so they never reach the BeamNG export, and autosave falls back to saving without them if the browser quota is exceeded.

## Sculpt tab layout

Modes (Brush, Cage points, Pillars, Select & Morph, Lines) are a strong top segmented control (`.mode-seg`, role radiogroup "Sculpt mode"). Brush types (Grab, Smooth, Inflate, Flatten, Crease, Pinch) only render in Brush mode, under their own "Brush type" heading.

## Engine fit notice

`components/EngineFitNotice.tsx` shows "Engine doesn't fit: 1 cm too tall - fix" (text from `engineFitNotice` in `src/ui/warnings.ts`, derived from the active engine's build warning) at the top of the Body tab and in the status bar. Clicking calls `goToSection('engine', 'engine-installation')`: it switches to the Engine tab, scrolls to Installation and flashes it, where the one-click fixes are.

## Status-bar warnings

The warnings count opens `components/WarningsList.tsx`: warnings grouped by area (`groupWarnings`: Engine, Wheels & tyres, Drivetrain, Chassis, Fixtures, Panels, Interior, Paint, Body, Other) with an "Open <Tab> tab" button per group; engine "doesn't fit" lines jump to the installation section. Add a rule to `RULES` in `src/ui/warnings.ts` to classify new warning kinds.

## Visual choice tiles

`components/choice-tiles.tsx` maps a choice param id to SVG previews (`rim.style`, `tire.type`); `ChoiceControl` in ParamPanel renders those params as a tile grid instead of a drop-down. Add an entry to `CHOICE_TILES` to give another choice param tiles.
### Fixture face-local placement and era wheels

Fixtures show **Across / Height above ground** on front/rear faces, or **Along / Height above ground** on sides,
in metres. Across is signed vehicle X (+ left), Along starts at the front axle and increases rearward. These
controls use directional surface queries in the build worker and update the existing u/v anchor, preserving
normal offsets and rotations. A missed ray leaves the anchor unchanged; stale asynchronous replies are ignored.
Advanced surface coordinates remain available for placement on any panel (including roof/hood). Moving a fitted
body-opening grille switches it to manual anchoring as with viewport dragging.

The Wheels tab has explicit era preset buttons; applying one is a single undoable edit. The ordinary Rim style
choice includes 1970s steel with a domed hubcap alongside existing rim styles. Older saves retain their choices.
### Body surfacing additions

Generic body parameters expose independent roof-end anchoring, opt-in Distinct tail profiles, an auto/numeric
C-pillar angle, V-nose/centre height and front/rear shell bumper volumes. Legacy modes preserve loaded shapes;
body warnings explain ignored/limited inputs. In Body Lines, **Crisp profile (fine export)** selects the sharper
profile, L3 preview meshes and L4 export sampling. New quick presets are seeded from hood/door/beltline/arch cage roles, including
**Hood V into centre point**; existing saved points are untouched. See [body surfacing](body.md#real-car-surfacing-controls-and-compatibility).

### Closed pockets and fixture housings

Panels offers **Add recess** alongside Add hole. Both share selection/dragging and undoable `withHole` operations;
a recess is an optional `BodyHole.recess`, not a separate collection requiring save migration. The editor adds
floor depth/angle, edge width/style, wall draft and inner material, plus face-local placement. Polygon outline
points can be inserted, removed or edited numerically; resizing/moving also transforms those points.

Lights expose **Recessed housing with flush lens**, outline/optics/depth/edge controls and a normalized polygon
editor when the freeform housing is selected. Grille Designer's normal parameter panel now includes **Cut into
body**, depth and optional hood-ridge termination. Its outline tiles include the deep triangular scudetto.
## Body form slider groups

**Nose face**, **Rounded tail**, **Greenhouse** and **Fender shoulder** are generated from the body ParamDefs
like the existing sections. Each of the 18 controls includes clickable reference marks, display units and
plain-language help. Zero means the saved shape (all additions are neutral by default). Daylight height and
upper-line shape no longer require changing beltline height; quarter-glass growth requires Rear quarter window.
See [body-forms.md](body-forms.md) for the full control map and form/fixture placement interactions.
