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
