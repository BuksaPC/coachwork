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

## Part names (MeshData.part)

The BeamNG generator maps each part to a node group / flexbody. Use these names:

| Part | Contents | Moves with |
|---|---|---|
| `body` | main shell, fixed fixtures, chassis-mounted trim | body structure |
| `hood`, `trunk`, `roof` | opening / separate panels | their panel nodes (hinged) |
| `door_FL`, `door_FR`, `door_RL`, `door_RR` | doors incl. their glass and handles | door nodes (hinged) |
| `bumper_F`, `bumper_R`, `fender_FL` … | bolt-on panels | own nodes (breakable) |
| `glass` | fixed glass: windscreen, rear and fixed side windows | body (breakGroup) |
| `wheel_FL` … `wheel_RR` | tyre (`tire_XX` mesh), rim (`rim_XX`), brake disc — rotating | wheel nodes |
| `hub_FL` … `hub_RR` | caliper, upright — non-rotating, follows suspension | hub/knuckle nodes |
| `suspension_F_<a>_<b>` / `suspension_R_<a>_<b>` | exposed links, pushrods, dampers and halfshafts | endpoint hardpoints and local orientation nodes |
| `cycle_fender_FL` … `cycle_fender_RR` | separate cycle fenders and stays | own breakable cages; front on steering knuckles, rear on body |
| `engine` | combustion assembly or axle electric motor/reducer/inverter units | engine/subframe nodes |
| `interior` | seats, dash, floor, cage | body |
| `steer` | steering wheel (rotates with steering input) | body |
| `aero` | wings, splitters — mounted to body | body |

## Ownership of exported files

- src/beamng: every `.jbeam`, the `.pc` configs, `info.json` and `info_<config>.json`.
- src/export: `.dae` meshes, `main.materials.json`, textures and preview images, the zip / folder packaging.
- Wheel size ids shared between body and parts: src/core/wheels.ts.

## Electric variants and driver aids

`EngineSpec.electric` is an additive optional field; saved variants use the ParamDef `type` choice.
EV curves use aggregate motor-shaft torque/power, but fit dimensions describe one drive unit and total mass
includes the independently floor-mounted battery. `electric-installation.ts` reuses the normal fit solver per axle.
The BeamNG engine part dispatches into `electric.ts`, while `variant-accessories.ts` keeps combustion-only
transmission/tank slots under ICE engine parts. `driver-aids.ts` owns the combined vanilla ESC/TCS controller
and numeric tuning variables. See [engine.md](engine.md) and [beamng.md](beamng.md).

Opt-in body pockets and lamp/grille integration add a pure footprint stage before body panel meshing:
`parts/body-integration.ts` supplies body recess regions / flush covers, sharing local outlines and fixture poses
with the optical/infill builder. `body/recesses.ts` maps a clipped skin to closed floors/return walls. The public
BodySurface and physical panel bounds stay uncut; cosmetic mesh detail does not alter structural nodes or beams.
