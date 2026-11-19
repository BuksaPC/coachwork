# Coachwork

Design a car in 3D, its body, engine, chassis and drivetrain, then export it as a drivable BeamNG.drive mod.

- **Body:** 11 body types (hatchback, sedan, wagon, coupe, convertible, pickup, van, SUV, supercar, prototype, kei).
  112 sliders change the proportions, nose, cabin, rear, sides, arches and underbody. You can also sculpt the body
  directly in the 3D view (grab, smooth, inflate, flatten, crease, pinch, with left/right symmetry) or drag its
  control cage. Limits are wide on purpose: unrealistic shapes are allowed, and only warned about.
- **Panels:** the hood, trunk, doors, bumpers and fenders are separate panels with gaps and hinges (normal,
  gullwing, scissor). In BeamNG each panel dents and breaks off on its own.
- **Fixtures:** 28 types (lights, grilles, mirrors, vents, scoops, wings, splitters, plates, badges, exhausts and
  accessories), placed on the surface. They follow the body when you change sliders.
- **Wheels:** 9 rim styles, 5 tyre types and compounds, brakes with drilled or slotted discs and calipers.
- **Engines:** inline, V, flat, W, VR, rotary and single-cylinder layouts, with 53 settings: bore and stroke,
  materials, valvetrain, VVT and VVL, cams, intake (carburettors or individual throttle bodies), turbos (single,
  twin, twin-scroll, sequential, compound or quad), superchargers, intercoolers, fuel and octane, exhaust.
  A physics-based model computes the torque and power curves, boost, knock limit, reliability, mass and size.
  Each engine is also built in 3D, and there is a sound preview. A car can have several engine variants; each one
  becomes a selectable engine part in BeamNG.
- **Chassis:** monocoque, ladder, spaceframe or tub construction in several materials. Suspension per axle:
  MacPherson, double wishbone, multilink, torsion beam, solid axle with coils or leaves, or pushrod, with springs,
  dampers, anti-roll bars and alignment. Brakes, ABS, steering.
- **Drivetrain:** FWD, RWD or AWD. Manual, sequential, DCT, automatic or CVT gearboxes with up to 10 gears.
  Open, limited-slip, viscous or locked differentials.
- **Export:** a mod zip, or written straight into BeamNG's mods folder. It contains the jbeam physics structure,
  the Collada meshes, materials, configs with tuning variables and a preview image. There is also an OBJ export
  for Blender.

## Run it

You need Node 22 or newer.

```sh
npm install
npm run dev            # editor at http://127.0.0.1:5180 (use Chrome or Edge)
npm test               # type-check and unit tests
npm run test:browser   # Playwright end-to-end tests
```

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
