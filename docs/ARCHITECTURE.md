# Coachwork architecture

A browser/desktop app (Vite + TypeScript + Preact + three.js, later wrapped with Tauri) for designing a car body,
engine and chassis in 3D and exporting it as a drivable BeamNG.drive mod.

## Data flow

```
CarDesign (src/core/design.ts, plain JSON — saved, undone, shared)
   │  src/core/pipeline.ts buildCar(design)
   ├─ src/body    buildBody      → body panel meshes + BodySurface (u/v queries) + CarLayout + PanelInfo
   ├─ src/engine  simulateEngine → EngineSpec (torque curve, mass, size, boost ...)   per engine variant
   │              buildEngineMeshes → 3D engine (placed in the bay by the pipeline)
   ├─ src/parts   buildWheels / buildFixtures / buildInterior → meshes; materialLook for colours
   └─ src/beamng  buildVehicle   → jbeam files (nodes/beams/triangles/flexbodies/powertrain/suspension) + issues
BuiltCar ─ src/export  → Collada .dae, main.materials.json, info.json, .pc configs → zip / mods folder
        └─ src/ui      → viewport, sliders, sculpt tools, engine designer, export dialog
```

## Rules for every module

- Coordinates: BeamNG convention, metres. +Z up, ground z=0, car faces −Y, y=0 mid-wheelbase, +X = car's left.
- Generators are pure functions of the design: no DOM, no three.js imports outside src/ui. They must run in Node
  (vitest) and in a Web Worker.
- Sliders are `ParamDef`s (src/core/params.ts). Hard limits are wide on purpose — unrealistic designs are allowed;
  `softMin`/`softMax` only produce warnings.
- Interfaces between modules live in src/core/contracts.ts and src/core/design.ts. Change them only additively.
- Each module owns its folder and its tests (tests/<module>*.test.ts). `npm test` must pass (it type-checks too).
