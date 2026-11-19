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
- Fixture meshes are matched to `FixtureInstance.id` by `mesh.name.includes(id)` for click selection and highlight.
- Optional exports are feature-detected: `parts.defaultFixtures(template)`, `export.writeObj(meshes)`, `export.modFiles(built)`
  (used for the default.png preview).
