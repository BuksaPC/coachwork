# Coachwork

Design a car in 3D, its body, engine, chassis and drivetrain, then export it as a drivable BeamNG.drive mod.

- **Body:** 25 body types (hatchback, sedan, wagon, coupe, convertible, pickup, van, SUV, supercar, prototype, kei, minibus,
  cab-over truck, muscle coupe, roadster, shooting brake, off-roader, limousine, microcar, hot hatch, coupe utility,
  formula, dune buggy, hot rod and cycle-fender roadster). Open-wheel bodies have narrow tubs and visible
  suspension; cycle fenders steer with the front uprights and export as removable, breakable parts.
  112 sliders change the proportions, nose, cabin, rear, sides, arches and underbody. You can also sculpt the body
  directly in the 3D view (grab, smooth, inflate, flatten, crease, pinch, with left/right symmetry) or drag its
  control cage. Limits are wide on purpose: unrealistic shapes are allowed, and only warned about.
- **Pillars:** move the A, B, C and D pillars with 3D handles or sliders. There is also a pillarless hardtop option.
- **Panels:** the hood, trunk, doors, bumpers and fenders are separate panels with gaps and hinges (normal,
  gullwing, scissor). In BeamNG each panel dents and breaks off on its own. You can remove any panel completely,
  for example to show the engine or to leave the doors off.
- **Holes:** cut circles, rectangles, slots or freeform outlines through the body anywhere, with a rolled edge.
  They can be mirrored to the other side and follow the body when you change sliders.
- **Body pockets:** closed circle, rectangle, slot or polygon recesses, with depth, tilted floors, rounded/chamfered
  edges, drafted walls and body/black/chrome interiors. Use the Panels editor to place, move, resize or mirror them.
  Lamps can use recessed housings with flush clear covers; grilles and lower intakes can cut into the body,
  including a deep chrome-framed triangular scudetto.
- **Fixtures:** new cars start bare, and you install parts yourself from a catalogue of about 135 variants in 17
  categories: front and rear lights, indicators and fog lights, grilles, front lips and splitters, spoilers and
  wings, diffusers, side skirts, fenders (flares, arch trims, vents), hood (scoops, vents, louvres), mirrors,
  exhausts, roof, bumpers and guards, plates and badges, and details. Each part is placed on the body for you,
  as a mirrored pair where it makes sense. Then you can move it in 3D and adjust its settings. Parts follow the
  body when you change sliders. In BeamNG each installed category is its own part that can be removed in the
  parts menu, and aero parts can break off.
- **Engine installation:** front, mid or rear, transverse or longitudinal. The engine is checked against the real
  body: the hood, the nose or tail, the body sides, the wheels and the firewall. It is placed as low as ground
  clearance allows and slid toward the cabin if needed. If it still doesn't fit, you see where and by how much,
  with one-click fixes: raise the hood bulge, lengthen the hood, move the cabin back or widen the track. Six
  engine-bay sliders make room for bigger engines. Each new car starts with an engine that fits.
- **Wheels:** 10 rim styles (including 1970s steel wheels with hubcaps), era presets, 5 tyre types and compounds, brakes with drilled or slotted discs and calipers.
- **Pure EVs:** single-motor FWD/RWD or dual-motor AWD, PMSM/induction motors, NMC/LFP floor batteries,
  fixed reduction and regenerative braking. Five production-class presets, electric dyno curves and drive-unit meshes.
- **Engines:** the combustion presets are calibrated against about 20 real production engines, each within ±10 % of its peak
  kW and Nm, and every engine shows its real-world reference. Engines can have a hybrid system (mild 48 V, full or
  plug-in), with the motor on the crank or on its own front or rear axle, battery capacity and voltage, chemistry
  and regenerative braking. Fuels are petrol (by octane), diesel, LPG, CNG, E85 and methanol, with one-click
  conversion between petrol, diesel and gas. Layouts are inline, V, flat, W, VR, rotary and single-cylinder,
  with a direct displacement slider and these settings: bore and stroke,
  materials, valvetrain, VVT and VVL, cams, intake (carburettors or individual throttle bodies), turbos (single,
  twin, twin-scroll, sequential, compound or quad), superchargers, intercoolers, fuel and octane, exhaust.
  A physics-based model computes the torque and power curves, boost, knock limit, reliability, mass and size.
  Each engine is also built in 3D, and there is a sound preview. A car can have several engine variants; each one
  becomes a selectable engine part in BeamNG.
- **Chassis:** monocoque, ladder, spaceframe or tub construction in several materials. Suspension per axle:
  MacPherson, double wishbone, multilink, torsion beam, solid axle with coils or leaves, or pushrod, with springs,
  dampers, anti-roll bars and alignment. Brakes, ABS, steering, and independent ESC/traction control with in-game tuning.
- **Drivetrain:** FWD, RWD or AWD. Manual, sequential, DCT, automatic or CVT gearboxes with up to 10 gears.
  Open, limited-slip, viscous or locked differentials.
- **Handling analysis:** live understeer/oversteer, balance and yaw-gain charts, ride and damping, tractive force, 0-100, top speed and braking estimates on the Chassis tab, and a printable Summary tab ([docs/handling.md](docs/handling.md)). Extra suspension settings: anti-roll bar switch, fast/slow damping, rising rate, bump stop gap, per-axle tyre pressure.
- **Paint:** independent panel, rim, caliper and fixture colours/finishes, with similar-part application. Draw
  brush strokes, erase, add stripes, fill panels or place editable text and PNG/SVG decals directly on the body.
  Non-mirrored panel UV charts and paint textures are shared by the editor and export.
- **Export:** Standard L3 or High L4 subdivision, PBR materials and a supersampled 500×281 preview. A mod zip, or written straight into BeamNG's mods folder. It contains the jbeam physics structure,
  the Collada meshes, materials, configs with tuning variables and a preview image. There is also an OBJ export
  for Blender.

## Run it

You need Node 22 or newer.

```sh
npm install
npm run dev            # editor at http://127.0.0.1:5180 (use Chrome or Edge)
npm run test:fast      # type-check + quick checks (target < 2 minutes)
npm run test:full      # type-check + all tests, including slow physics/fit/export
npm run test:slow      # just the slow project
npm test               # type-check + full suite (default Vitest worker count)
npm run test:browser   # Playwright end-to-end tests
```

Tests use disjoint, exhaustive Vitest projects. The fast allow-list is in
**scripts/test-suites.ts**; new files default to slow, which contains expensive
physics, repeated fits, mesh/export and texture bakes. Plain
**npx vitest run --maxWorkers=6 --testTimeout=180000** still runs everything.
Engine/texture wall-clock assertions run first in separate ordered timing
projects, without competing with physics/fit workers; their budgets are unchanged.
The fast project measured **30.25 s** (21 files, 373 passes + 26 expected failures)
on the development runner; it is not a substitute for full release checks.

See [blueprint measurement and calibration](docs/blueprint-measurement.md) for
image fidelity, surface markers, axis calibration, limits, mask inspection and
Golf/Alfa reproduction commands.

The desktop app (Tauri) can find BeamNG's mods folder on its own (Windows, Linux native or Steam Proton) and
write the mod into it:

```sh
npm run desktop:dev    # development window
npm run desktop:build  # .deb and AppImage installers
```

Building the desktop app needs Rust and, on Linux, the WebKitGTK development packages
(`libwebkit2gtk-4.1-dev`). The Rust build output goes to the path in `src-tauri/.cargo/config.toml`. On this
machine that is the larger Windows drive; change it or delete the file on another machine.

## Get your car into BeamNG

1. Open the **Export** tab and check the list. Fix anything red; yellow items are only warnings.
2. Optionally run **Settle test**. It drops the car onto the ground in Coachwork's own physics simulation, which
   runs at 2000 steps per second like BeamNG, and reports sag, stability and broken beams.
3. Choose one:
   - **Download mod (.zip)** and put the zip in the `mods` folder of BeamNG's user folder. To find the user folder,
     open BeamNG's launcher and choose "Open user folder". It is usually `%LOCALAPPDATA%\BeamNG.drive\<version>` on
     Windows; with Steam Proton it is inside `steamapps/compatdata/284160/pfx/`.
   - **Write to BeamNG mods folder**. The desktop app writes the mod to `mods/unpacked/<vehicle id>/`; in Chrome or
     Edge you pick the folder yourself. In the game, press Ctrl+R to reload, or restart.
4. In BeamNG, open the vehicle selector and find your brand and model. Other engines and the tuning settings
   (springs, dampers, gear ratios, boost and more) are in the Parts and Tuning menus.

Coachwork was built and tested without BeamNG installed. Everything follows the documented format and real vehicle
files, and is checked by Coachwork's linter and simulator. A few details can only be confirmed in the game; they
are listed under "Verify in game" in [docs/beamng-format.md](docs/beamng-format.md) and
[docs/export.md](docs/export.md).

## Project layout

| Folder | What it does |
|---|---|
| `src/core` | Design data model, shared types, the build pipeline |
| `src/body` | Body cage, creased Catmull-Clark subdivision, sliders, sculpting, panels, glass, layout |
| `src/engine` | Engine parameters, performance model, 3D engine, sound |
| `src/parts` | Wheels, fixtures, interior, paint and materials |
| `src/beamng` | jbeam generator (structure, panels, suspension, powertrain), linter, soft-body simulator |
| `src/export` | Collada, materials, preview renderer, OBJ, zip and folder output |
| `src/ui` | The editor (Preact and three.js); car builds run in a Web Worker |
| `src/desktop`, `src-tauri` | Desktop shell |

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and the per-module documents in `docs/`.

## Coordinates

All modules use BeamNG's vehicle convention, in metres: +Z is up, the ground is at z = 0, the car faces −Y, y = 0 is
the middle of the wheelbase, and +X is the car's left.
