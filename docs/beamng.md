# BeamNG module: how the physics structure is generated

`src/beamng` turns a design (body surface and layout, panels, engine specs, wheels, meshes) into the files of
`vehicles/<vehicleId>/`. It lints them, and its own 2000 Hz soft-body simulator runs settle, drive and drop tests on
them. Format details and sources are in [beamng-format.md](beamng-format.md).

## Files

| File | Content |
|---|---|
| `<id>.jbeam` | main part: slots, controllers, `$brakebias`/`$brakestrength`, glowMap (lights), cameras |
| `<id>_body.jbeam` | body structure, collision shell, refNodes, driver camera, body/glass/interior/aero flexbodies, `props` (steering wheel, gauge needles; `props.ts`) |
| `<id>_panels.jbeam` | one part per panel (hood, trunk, doors, bumpers, fenders, roof, custom cuts) |
| `<id>_licenseplates.jbeam` | front/rear vanilla plate parts and explicit None choices |
| `<id>_fixtures.jbeam` | one removable part per installed fixture category (slot `<id>_fx_<category>`) |
| `<id>_suspension.jbeam` | front and rear suspension parts incl. steering, ARB, brakes, pressureWheels, wheel/hub flexbodies |
| `<id>_cycle_fenders.jbeam` | optional independent, removable, breakable cycle-fender parts |
| `<id>_engine.jbeam` | **one part per engine variant**, all in slot `<id>_engine` |
| `<id>_drivetrain.jbeam` | transmission (gearbox, diffs, transfer case, shafts), fuel tank (one part per fuel type) |
| `default.pc`, `<variant>.pc` | a config for the active engine and one per other engine variant |
| `info.json`, `info_<config>.json` | name, brand, body style, design paint, drivetrain, performance estimates |

Module layout:
- `params.ts`: sliders.
- `jbeam.ts`: writer and reader/flattener.
- `ctx.ts`: geometry, anchors, mass and stability budget.
- `structure.ts`: body.
- `panels.ts`: panels.
- `chassis.ts`: suspension, steering, wheels.
- `open-wheel.ts`: visible suspension hardpoint meshes, per-link flexbody groups and cycle-fender parts.
- `powertrain.ts`: engines, transmission, fuel tank.
- `build.ts`: orchestration, flexbodies, files.
- `lights.ts`: per-bulb light props, glowMaps and position/brake electrics.
- `licenseplates.ts`: common front/rear plate flexbodies.
- `lint.ts`: linter.
- `sim.ts`: simulator.

## Writing and reading JBeam

`Part` collects rows with per-row property dicts and serialises them like hand-written files. Sticky properties
(`group`, `nodeWeight`, `beamSpring`, `breakGroup`, …) become modifier rows; one-offs become inline dicts; every
section ends with a reset row. Output is strict JSON.

`loadVehicle(files, config)` reads the output back the way BeamNG does:
- walks the slot tree from the main part (or a `.pc`);
- collects variables and applies `.pc` vars;
- evaluates `$var` and `$=` expressions;
- concatenates every table across parts depth-first, so modifiers carry over.

The linter and simulator work only on this flattened result, so they test the files, not an internal model.

## Body structure (`structure.ts`)

- **Stations**: 9–19 stations along the car (≈0.3 m apart), snapped to the axles, the firewall and the rear of the
  cabin.
- **Rings**: each station has a ring of 8 nodes taken from `surface.pointAt(u, v)` at
  v = 0.035 / 0.13 / 0.25 / 0.37 (floor, sill, waist, top) and the mirrored v values, inset 3 cm under the skin.
  Inside a wheel arch, ring nodes below the arch top are pulled inboard of the tyre.
- **Ring beams**: perimeter, cross members (the floor pan and firewall/bulkheads), and diagonals that triangulate
  the ring.
- **Between stations**: longitudinals (floor and sill rows are the "rails", stronger), both shear diagonals of every
  side quad, and station i → i+2 skip beams for bending stiffness. This forms a closed 3D truss.
- **Pillars**: the A/B/C pillars are the waist-to-top segments at the stations they sit on.
- **Zones**:
  - Front crush zone (ahead of the firewall): stiffness × 0.8, deform/strength ramp from 0.35 at the bumper to 1.0
    at the firewall.
  - Rear crush zone (behind the cabin): ramps from 0.4 to 1.0.
  - Safety cell between them: multiplied by the structure type (`tub` strongest).
- **Material** sets stiffness, strength and density. Carbon is brittle: strength is only 1.5× deform, against 3.2×
  for metals. The *Flexibility* and *Crash strength* sliders divide stiffness and multiply deform/strength, and may
  go far beyond realistic.
- **Ladder frame**: adds two frame rails under the floor, tied to every station by breakable body mounts.
  **Spaceframe** adds extra side diagonals.
- **Collision**: outer quads become two triangles each, plus end caps. Each is wound so its front face points
  outward. Triangle centroids inside `body.holes` are omitted (with mirrored holes honoured). Triangles behind a
  removed panel are also omitted, using its cut loop when available and the standard panel region otherwise. The
  beams and ring nodes remain, so any combination of openings leaves the load-bearing structure stable.
- **Mass**: structure + glass + interior + misc. It is spread over the rings with a fore/aft bias slider and heavier
  floor rows for a realistic CG. In manual mode the structure nodes are rescaled to hit the target kerb mass.

## Panels (`panels.ts`)

`body.removedPanels` is enforced again at the BeamNG boundary: even if an older body producer supplies stale
meshes or `PanelInfo`, the exporter filters them before creating slots, parts, nodes, and flexbodies.

- **Nodes**: every non-fixed mesh part becomes its own part. Its PanelInfo bounds (or mesh bounds) give a 3×3 skin
  grid by ray-casting onto the body surface, plus a second layer of one node per grid cell, 6 cm inside. This makes
  a stiff two-layer truss; a single inner node left the panel flapping out of plane.
- **Hinged panels** (doors, hood, trunk):
  - two hinge nodes on the hinge axis (`PanelInfo.hingeAxis`, or an edge from `hinge`), each pinned to three body
    nodes with breakable `…_hinge_a/_b` groups;
  - a breakable latch (`…_latch`) on the two grid nodes farthest from the axis.
- **Bolt-on panels** (bumpers, fenders, roof): every outline node is tied down in a breakable `…_mount` group.
- **Anchors**: all attachments use `anchors()`, which picks the nearest node, a node in another direction, then the
  candidate most out of the plane of those two. Nearest-only picks can be coplanar with the panel and leave a
  zero-stiffness mechanism (it showed up as a roof that never settled).
- **SUPPORT beams** stop panels being pushed into the body.
- **Glass meshes** on a panel (door glass) use the panel's damage deform group; fixed glass uses the body
  greenhouse group. The damaged material is `invis` (shattered).

## Suspension (`chassis.ts`)

### Exposed suspension and cycle fenders

Open-wheel body modes clamp body-side suspension pickups inboard of the narrow tub; knuckles and tyre tracks
remain at their requested widths, producing long arms rather than widening the body. Visible links are derived
by running the same `buildAxle` hardpoint generator as the physics export, including wishbones, track/toe rods,
pushrods, bell cranks, spring/damper barrels, axle housings and driven halfshafts. Each link has its own node group
containing its endpoint nodes and nearby orientation supports, and is exported on the appropriate suspension
part. Uprights use the corner's non-rotating hub group, so they follow suspension travel and front steering,
not wheel spin. No shell arch/fender panels are created in open mode.

Each cycle fender has a separate eight-node triangulated cage, slot and flexbody. Front cages attach exclusively
to their own six steering-knuckle nodes; rear cages attach to the body. Attachment beams share a break group
per fender, leaving the sheet cage intact when the mounts break. Selecting None removes that fender's nodes
and flexbody without removing suspension. Fender masses participate in normal spring preload, ride-height
trim and the 2000 Hz stability budget. Driver camera coordinates use the central seat/eye when selected.

The tests exercise exported slot loading, lint, zero-input settle/drop, steering via hydro factors and a driven
turn, plus enclosed export/mesh hashes. Actual BeamNG flexbody deformation and break-off appearance still
need in-game visual confirmation, as do other generated vehicles.

- **Knuckle**: every corner has six rigidly braced nodes:
  - node1 (outer axle) / node2 (inner axle) — vanilla convention, `wheelDir` = sign(node2.x − node1.x);
  - lower and upper ball joints;
  - a steering-arm/toe node 13 cm behind the axle;
  - a brake-arm node (nodeArm).
- **Links per type** (body-side mounts are anchored by four beams each):

| Type | Knuckle located by |
|---|---|
| double_wishbone | 2 lower + 2 upper links + tie rod / toe link (5 constraints → 1 DOF: travel) |
| multilink | 2 upper links, lower lateral link, lower leading link from the brake-arm node, toe link |
| macpherson | lower wishbone (A-arm); the knuckle's upper node is a vanilla `slidenodes` entry on a `rails` strut axis between two body-fixed nodes (tower top and a lower mount); spring/damper along the axis. Static camber/caster are baked into the knuckle, `$camber`/`$caster` adjust the lower-arm links |
| pushrod | double wishbone; pushrod to a bell crank pivoting on a body axis; spring/damper inboard and horizontal |
| torsion_beam | knuckle rigid with a trailing arm hinged on two body pivots; twist beam = torsionbar between the arms |
| solid_axle_coil | rigid housing joining both knuckles + diff node; 2 trailing links, central upper link, panhard (3-link: heave + roll) |
| solid_axle_leaf | same with long half-leaf links from the spring eyes and extra roll stiffness (torsionbar) |

- **Steered solid axle**: the knuckles rotate about their kingpins. A tie rod across the axle keeps toe, and the
  drag-link hydro runs parallel to the panhard rod to minimise bump steer.
- **Non-steered solid axle**: the knuckles are tied to the housing centre and top nodes. Without that a knuckle
  pinned at two kingpin nodes is free to rotate (the bug that made solid axles hop and roll backwards).

### Springs, dampers and bump stops

- **Spring**: runs from a node that moves 1:1 with the wheel (lower joint, or bell crank for pushrod) to a top
  mount. Its motion ratio MR is computed (projection on z, or a virtual-work bell-crank solve for pushrod). The UI
  wheel rates become beam rates: `$spring = k_wheel / MR²`; dampers likewise.
- **Preload**: `precompressionRange = F/$spring + $springheight`, with F the static corner load / MR from the node
  masses and CG. The car therefore sits at design height whatever spring rate is tuned, as vanilla coilovers do.
- **Ride-height trim**: `buildVehicle` settles the car once (twice if needed) in the built-in simulator. It then adds
  the missing preload per axle (ΔF = k·sag·MR), because the projected MR ignores link geometry. This removed sag
  errors of 20–65 mm. Pass `trimRideHeight: false` in `VehicleBuildInput` to skip it (about 110 ms).
- **Damper**: a BOUNDED beam with bump/rebound damping (variables).
- **Bump stop and droop limiter**: a BOUNDED beam with `shortBoundRange` = bump travel·MR, `longBoundRange` = droop
  travel·MR, and limit spring = factor × spring.
- **Extra settings (per axle)**, all defaulting to the old behaviour so saved designs export unchanged:
  `antiRollBarOn` (off = no torsionbar and no `$arb_spring_*` variable, the rate is kept); `damperFastBump` /
  `damperFastRebound` (× the slow rate; when either differs from 1 the damper beam gets `beamDampFast`,
  `beamDampReboundFast` as `$=$damp_bump_F*ratio`, composed with the adaptive-damper scale, and
  `beamDampVelocitySplit` from the global `dampers.splitSpeed`); `bumpStopStart` (fraction of bump travel at which
  the bump stop engages: `shortBoundRange = travelBump·bumpStopStart·MR`); `progressive` (a second soft BOUNDED beam,
  `beamLimitSpring = kBeam·progressive`, `shortBoundRange` at half the bump-stop distance, `longBoundRange` far
  beyond droop so it never acts in extension: a rising rate); `tirePressureDelta` (psi added to the wheel-tab
  pressure, giving `$tirepressure_F/R`). Existing: spring, bump/rebound, bump stop rate, travel, ride height,
  camber, toe, caster, brake bias/torque/disc size, LSD preload and ramps. Front anti-dive and rear anti-squat tilt the exported
  pivot axes; linkage roll-centre targets move the exported mounts and rigid-axle targets move the Panhard link. Not generated
  (see docs/handling.md): Ackermann, rear anti-lift/front anti-squat force paths, the torsion-beam roll-centre target, or wing angle to downforce.

### Alignment and steering

- **Alignment**: camber on the upper links, caster on the rear lower link, and toe on the tie rods / toe links, all
  as `beamPrecompression` variables computed from the geometry. Rigid axles have camber and toe baked into the node
  positions.
- **Steering**: each rack end is a node held by two short perpendicular beams. These leave it free to first order
  across the car, so it behaves like a rack without rails. A hydro to a centre node moves it with
  `factor = 0.13·sin(lock) / length` and `steeringWheelLock = ratio × lock`.
- **Anti-roll bar**: a torsionbar like vanilla. Arm ends rotate about two body mounts with vertical end links to the
  lower joints; `$arb_spring = k_wheel · arm²`.

### Wheels and brakes

- Every corner gets a `pressureWheels` row with all properties inline (no reliance on cross-part modifiers):
  - size from TireSpec; grip from `TireSpec.grip`; pressure `$tirepressure_F/R`;
  - tyre beams from a vanilla sport tyre with a sidewall slider;
  - mass from tyre/rim size; hub beam stiffness from hub node mass (stability).
- Brakes:
  - torque `$=$brakestrength*T/2*$brakebias` (rear: `1-$brakebias`);
  - disc size, thermals, pad and rotor by power/material;
  - ABS, handbrake on the rear;
  - `axleBeams`, torque coupling for driven wheels, steering axis for the front.

## Powertrain (`powertrain.ts`)

### Engine parts

- **One part per variant**: each EngineSpec becomes its own engine part in a single slot. Variants share node ids
  (only one is ever loaded), so each is built against the registry and removed again.
- **Nodes**: eight engine nodes form a block box derived from the already placed engine mesh bounds (with the spec
  size/bay placement only as a fallback). Thus front/mid/rear placement and transverse rotation use exactly the
  same bounds as the exported geometry. They
  sit on soft mounts to the body (one is named `engine` for `breakTriggerBeam`) and carry `engine_block` /
  `engine_intake` engine groups. The front body nodes form the `radiator` group.
- **Torque table**: EngineSpec torque is net brake torque. The table written is gross:
  net + `friction` + `dynamicFriction`·ω (BeamNG subtracts them itself). It is then divided by (1 + boost bar)
  because the turbocharger/supercharger devices add the boost.
- **mainEngine**:
  - `burnEfficiency` from BSFC: η = 3.6 / (BSFC[kg/kWh] · LHV), LHV = `EngineSpec.fuelLhvMJkg` of the selected fuel
    (43.4 MJ/kg only for older specs without it), so E85/methanol/LPG/CNG keep the model's brake efficiency;
  - thermals (`EngineSpec.blockMaterial`: iron and CGI export as BeamNG `iron`, aluminium and magnesium as `aluminum`;
    oil, coolant, radiator area);
  - damage thresholds scaled by reliability;
  - vanilla sound samples.
- **Turbo**: a native `turbocharger` section with spring/controller tuning, model-derived pressure/engine maps,
  wheel/bearing inertia and friction, turbine-size exhaust power and BOV routing sound (details below).
- **Supercharger**: a `supercharger` section with `$scPressure`. The native device makes pressure linear in engine rpm
  (`pressurePSIPer1kRPM` x rpm/1000; its `boostController` is a throttle map), so neither a positive-displacement blower
  (flat boost from low rpm) nor a centrifugal one (about rpm squared) can be reproduced. `$scPressure` is the
  least-squares line through the origin fitted to `supercharger.boostCurve` over the rev range (`superchargerDevice`),
  and the torque table is divided by this **device** boost, not the editor boost, so the net torque BeamNG produces equals
  the editor curve (tested within 5 %). Only the boost gauge, whine and crank loss follow the fitted line, and the export
  adds a warning when the line is more than 35 % of peak boost off. Editing `$scPressure` in game changes the net torque.
- **Power map**: `$powermap` defaults to the entry of `ecu.activeMap` (the selected map, scale 1 because the table is already
  that map); eco/normal/sport are the alternatives. **Launch control** `rpmLimit` is the model's
  `launchControlRpm` = clamp(requested, idle + 500, redline), one rule for the cards and the export.
- **Nitrous** mass (`nitrousMassKg`, hardware plus filled bottle) is on the removable bottle node only; the engine nodes
  carry `massKg` minus it.

### Transmission, diffs and fuel

- **Chain**:
  - manual/sequential: clutch → gearbox;
  - DCT: gearbox straight on the engine;
  - automatic/CVT: torque converter → gearbox.
- **Drive layout**:
  - FWD/RWD: a differential (final drive `$finaldrive`) → two wheel shafts.
  - AWD: a centre differential (`$difftorquesplit_C` to the rear, output 1) → rear diff, plus a front driveshaft
    (output 2) → front diff.
  - the axle nearest the engine uses the local transaxle path; a named front/rear propshaft is inserted when the
    driven differential is remote. Front-longitudinal RWD therefore has a rear propshaft, while front-transverse
    FWD and rear/mid RWD use a local differential.
- **Diffs**: open / clutch LSD (preload and ramps as variables) / viscous / locked. Torsen is mapped to a native LSD using its torque-bias ratio; electronic LSD and torque vectoring use documented fixed-LSD approximations. The same mapping is used by pure-EV reducer differentials.
- **Gear ratios** are `$gear_N` / `$gear_R` variables (CVT: `$cvt_low`/`$cvt_high`). A gearbox node behind or
  beside the engine carries the transmission mass.
- **Fuel tank**: a five-node fuel tank under the rear seat, with `$fuel` and the `fuel` engine group. Gasoline and
  diesel use native energy types. E85, methanol, LPG, and CNG use the gasoline type with capacity scaled to 72%,
  49%, 75%, and 28% respectively, preserving their approximate energy per design litre; config metadata retains
  the requested fuel label. If variants use different native types or capacity scales there is one tank part per type and
  scale (gasoline, `gasoline_72` for E85, `gasoline_49` for methanol, ...).

### Hybrid systems

- A front/rear e-axle adds a second `electricMotor` root, its own final-drive differential and two wheel shafts.
  It is independent of the combustion layout, so an RWD engine plus a front e-axle drives all four wheels.
- `motorTorqueCurve`, maximum RPM and electrical efficiency are written on `hybridMotor`; `regenTorque` and
  `maxRegenPower` come from `HybridSpec.regen`.
- Every hybrid gets an `electricBattery` named `mainBattery`. Capacity is `batteryKWh × 3.6e6` joules, and four
  low floor nodes carry exactly `batteryMassKg`.
- BeamNG's documented powertrain graph has no torque-summing device for a P1/P2 motor and combustion engine.
  Consequently crank placement is represented by adding the motor curve to the combustion torque table before
  the gearbox. The battery capacity/mass and requested regen metadata remain exported, but this fallback has no
  independently simulated motor or regenerative path.
  - Decision (audit #1): a crank-path `electricMotor` that draws from `mainBattery` was **not** exported. The vanilla
    transmission parts take `mainEngine`/`clutch` as their input, so a motor in the crank path would need a torque-summing
    device the powertrain graph does not provide. Instead the folded assist is limited to what the pack can sustain: the
    motor curve is scaled by `HybridSpec.assistScale` = min(strategy share, usable window x 3600 / 30 s / motor kW), the same
    scale the editor chart, the 0-100 analysis and the e-axle device use. Economy (docs/stats.md) does the real energy
    accounting (assist, EV driving, regen, plug-in utility factor). In game the battery does not deplete from crank assist.
  - The assist map is strategy dependent: max assist 100 %, balanced 82 %, charge-sustaining 55 %, EV priority 75 %, each
    capped by the battery. A separate e-axle uses the same `assistTorqueCurve`.
- **Engine tab output vs export** (hybrids): the Engine tab chart and readout show combustion plus motor (the motor as a shaded share
  and a dashed combined torque/power line); the same assist-scaled motor curve is what the export writes (added to the
  `mainEngine` torque table for a crank motor, a separate `electricMotor` for an axle the combustion drive does not power).
  For an e-axle motor the chart draws the motor torque against engine rpm without its own gearing, so it is an indication, not the
  wheel torque. The head-gasket / block / internals pressure limits only affect the exported damage thresholds
  (`headGasketDamageThreshold` etc.), BeamNG has no separate head gasket material.
- **E-axle mass** (audit #7): the motor, inverter and reducer (`HybridSpec.axleMotorMassKg`, `9 + 0.13 kW + 0.015 Nm`) is
  four `hm1..hm4` nodes at the driven axle of the separate e-axle, not on the engine block, so vehicle mass and weight
  distribution include it. A folded e-axle keeps its mass on the engine nodes.

## Fixtures (`fixtures.ts`)

Installed fixtures are grouped by `fixtureCategoryOf(instance)` (falling back to the fixture type). Each category
becomes its own part in slot `<id>_fx_<category>`, with the installed fixtures as the default, so it can be removed
in BeamNG's parts menu. Meshes are matched by name (`fx_<instanceId>_…`).

- **Aero pieces** (`part: 'aero'`, or spoiler/splitter/canard/diffuser/skirt/flare/bars): each piece, and each mirrored
  half, gets an 8-node box on its bounds. The box is mounted to the nearest supporting body/panel node group with
  breakable `…_mount` beams (so it can be knocked off) and has a drag/collision top face.
- **Other fixtures** (lights, badges, grilles, mirrors, …) flex with the nearest supporting body/panel group; only
  their flexbody rows live in the fixture part. A grille dragged onto a hood follows the hood, for example.
- **Free placement**: attachments are chosen from the final exported mesh position, not the catalogue category or
  old u/v anchor. Distance to the actual surviving body/panel triangles selects the support, avoiding sparse/inset
  physics-node bias. Each mirrored half chooses its support independently, so left/right door fixtures follow the
  correct door. Removed panels are excluded before attachment; a surviving skin supplies the fallback. This also
  applies to aero mount targets and active-wing hydros, while preserving their independent breakable cage groups.
  Lamp emitter references use the same supporting panel (or aero cage) as their lens.

## Flexbodies

Every mesh in `input.meshes` and every mesh of every engine variant gets a flexbody row in the part that owns its
nodes:

| Mesh part | Node group(s) |
|---|---|
| `body`, `glass`, `interior`, `aero` | `<id>_body` |
| panel parts | `<id>_<part>` |
| `wheel_XX` tyre (rubber or `tire*`) | `wheel_XX`, `tire_XX` |
| `wheel_XX` rim, lugs, disc | `wheel_XX`, `wheelhub_XX` |
| `hub_XX` | `<id>_hub_XX` (knuckle nodes) |
| `engine` | `<id>_engine` (in that variant's part; intercoolers included) |
| unknown parts | body, with a warning |

`BeamNGVehicle.flexbodies` maps mesh name → first group.

**Lights**: placed head/tail/indicator lenses use `_L` / `_R` material twins (+X is left), including clipped
full-width lenses. GlowMaps select off, dim `_on`, or bright `_on_intense` materials. Fog lenses have their own
`light_fog` material, and the high-mount brake lamp uses `light_brake` (no position-light glow).

Fixture category parts own their `SPOTLIGHT` props, so removing a category also removes its illumination.
Position-welded connected lens components yield separate bulb/LED positions, including mirrored fixtures. Three
nearby non-collinear body nodes bind each emitter; `baseTranslationGlobal` / `baseRotationGlobal` encode its initial
vehicle-space pose. Headlights point forward (−Y), low beams tilt down; tail/reverse lamps point rearward (+Y).
Inline per-row light and flare settings avoid leaking sticky properties between lamp types. No physics mass or
beams are added. Native `signal_L/R` include hazards, with no steady hazard switch added to the flash signal.
`brakelight` is an ABS-aware alias of native `brakelights`; `parkinglights` follows `lowhighbeam` at dim intensity.
The ParamDef `chassis["lights.wigwag"]` defaults off. When enabled, high beams and their glowMaps bind to native
`highbeam_wigwag_L/R` (normal high beam until BeamNG's police lightbar mode is active), not an overlapping steady beam.

**Licence plates**: `<id>_licenseplate_F/R` slots offer installed and None parts; empty slots also work.
Slots live on their bumper when present (so removing it unloads its plate), otherwise on the main part.
The plate parts use BeamNG's common `licenseplate-52-11` (EU) or `licenseplate` (US/JP-scaled) flexbody, preserving
the common `licenseplate` material/UVs for player text. `licenseplate_design_2_1` exposes vanilla design choices,
with an empty default for the player's default design. Positions come from installed plate lens bounds or the
bumper centre, with body bounds as a fallback when that bumper is removed. Bumper node groups are preferred,
otherwise the body group is used. Coachwork's placeholder plate geometry/characters are preview-only and excluded
from JBeam/DAE/material export, preventing duplicate plates and fixed fake text.

## Stability budget and lint

- **Budget**: BeamNG integrates at 2000 Hz. For each node, `ctx.stabilityIndex` builds Σ k·(1/mᵢ+1/mⱼ)·uuᵀ and the
  same for damping, and takes s = (dt²·λk + 2·dt·λc)/4 (s ≥ 1 diverges for semi-implicit Euler). After building,
  `applyStabilityBudget` scales every unprotected beam (all but springs, dampers, bump stops and hydros) so each node
  stays under s ≈ 0.32. Variants are budgeted against the active car. Props objects are copied per row so scaling one
  beam never touches another.
- **lintVehicle** loads every `.pc` and checks:
  - JSON validity, unresolved slots, duplicate parts and nodes;
  - missing node references, zero-length and very short beams, duplicate beams;
  - per beam ω·dt and c·dt/μ, and the per-node index (error > 0.95, warning > 0.75);
  - flexbody groups exist and have ≥ 3 nodes;
  - wheels: axle nodes, `wheelDir` vs axle direction, even `numRays`, radius > hubRadius, hub beam stiffness;
  - powertrain: one or more roots (hybrids have combustion + electric), inputs exist, outputs unique, everything reachable, diffs have outputs 1 and 2, wheel
    shafts reference wheels, engine torque table covers maxRPM, tanks exist with the right fuel, gearbox ratios
    valid, `vehicleController` present;
  - refNodes orientation;
  - mass and CG plausibility.

  `buildVehicle` returns these issues in `BeamNGVehicle.issues`, together with `massKg`, `frontWeightFraction` and
  `centerOfGravity`.

## Simulator (`sim.ts`)

- **Integration**: semi-implicit Euler at 1/2000 s over the flattened files.
- **Beams**: NORMAL/HYDRO spring-dampers with separate rebound damping; BOUNDED limit springs with boundZone ramp;
  SUPPORT (compression only, breaks past its long bound); plastic deformation (rest length flows at `beamDeform`);
  breaking at `beamStrength` with break groups.
- **Other forces**: torsionbars (exact dihedral gradient, checked against finite differences); gravity; penalty
  ground contact with Coulomb-like friction; fuel mass on the fuel nodes; camera node.
- **Wheels**: each pressure wheel is a tyre disc on its axle nodes. Generated tyre + hub mass is lumped on the axle
  nodes, and a radial spring (pressure-scaled) acts at the lowest point. A spin state with slip-based friction gives
  traction and braking; drive torque goes through `wheelDir`.
- **Tests**:
  - `settleTest` holds the brakes and reports sag vs design ride height (per axle), end speed and broken beams;
  - `driveTest` applies wheel torque after 1 s and reports displacement (forward = −Y) and uprightness;
  - `dropTest` lifts the car 0.5 m.

## Results (mock surface, default chassis; pipeline with the stub body)

| case | nodes | beams | mass kg | front % | settle sag mm (F/R) | end speed m/s | drive Δy m | drop: broken / end speed |
|---|---|---|---|---|---|---|---|---|
| pipeline default | 207 | 1042 | 1016 | 54 | 0.4 / 0.3 | 0.021 | −12.0 | 0 / 0.09 |
| macpherson | 317 | 1580 | 1187 | 58 | 0.6 / 0.3 | 0.061 | −9.5 | 0 / 0.28 |
| double_wishbone | 317 | 1580 | 1187 | 58 | 0.1 / −0.2 | 0.092 | −9.6 | 0 / 0.24 |
| multilink | 321 | 1600 | 1199 | 58 | 0.3 / 0.3 | 0.085 | −10.2 | 0 / 0.30 |
| torsion_beam | 307 | 1554 | 1161 | 59 | 0.8 / 0.4 | 0.065 | −8.7 | 0 / 0.61 |
| solid_axle_coil | 310 | 1563 | 1183 | 59 | 0.1 / −0.0 | 0.038 | −9.4 | 0 / 0.17 |
| solid_axle_leaf | 310 | 1563 | 1183 | 59 | 0.1 / −0.1 | 0.048 | −9.4 | 0 / 0.32 |
| pushrod | 333 | 1636 | 1243 | 58 | 2.8 / 3.5 | 0.163 | −9.2 | 0 / 0.62 |

Drive Δy is after 3 s of 450 Nm per driven wheel. The tests cover every suspension × drive × gearbox combination
(105), mixed axles, every real engine preset as a variant, and extreme slider values.

## Real body module (round 2)

Running the real `src/body` (11 body types) showed panels and floors ringing after impacts. These fixes are in the
structure, not in the test limits:

- **Floor bracing**: flat floors were trampolines. A floor node tied only within its own plane has no first-order
  vertical stiffness. Ring diagonals now run from both floor nodes up to the waist nodes on each side.
- **Separate damping budget**: the stability budget now has separate stiffness and damping allowances (index parts
  0.26 + 0.22). A node limited by stiffness no longer loses its damping too: the old common factor had cut panel
  attachment damping to ~25 N·s/m.
- **More damping**: panel skin, hinge, latch and mount damping were raised, and so were suspension mount and link
  damping.
- **Panel mass**: mass is capped (area factor ≤ 1.3), panel nodes weigh ≥ 1 kg (light nodes get almost no damping
  budget), and bumpers include a reinforcement bar (10 kg).
- **Panel shape**: the second layer is deeper on large panels (5–11 cm). Trunk lids, hatches and tailgates take the
  thinnest axis as their normal (a tailgate is vertical).
- **Latches**: latch nodes are chosen by distance from the hinge *line*. The whole far edge latches, not just two
  nodes. Inner nodes get support beams too.
- **Bolt-on panels**: their inner nodes are bracketed to the body; deep, folded bumpers rang otherwise.
- **Driver camera**: it uses spread anchors (on the convertible it had no roof nodes to stand on).

`tests/beamng-bodies.test.ts` runs every body type × door count (2/4/none) × engine placement (front/mid/rear): lint
clean and settle within ±5 mm. Each type's own door count is also driven and dropped at all three placements. It
also checks that hinge nodes sit on the PanelInfo hinge axis with hinge break groups, latches are on the far side,
bolt-on panels have mounts, and glass maps to the body or to its panel. Full product, all combinations (2 s settle,
2.5 s drive at 450 Nm per driven wheel, 0.5 m drop):

| body type | lint errors | mass kg | max settle sag mm | max settle end speed m/s | drive Δy m (2.5 s) | max drop end speed m/s |
|---|---|---|---|---|---|---|
| coupe | 0 | 1108–1168 | 2.3 | 0.07 | -7.3 … -7.7 | 0.20 |
| hatchback | 0 | 1100–1163 | 0.8 | 0.02 | -7.3 … -7.7 | 0.09 |
| sedan | 0 | 1156–1220 | 0.8 | 0.05 | -7.0 … -7.4 | 0.16 |
| wagon | 0 | 1171–1243 | 0.8 | 0.03 | -6.9 … -7.3 | 0.23 |
| convertible | 0 | 1068–1128 | 1.9 | 0.07 | -7.5 … -7.9 | 0.14 |
| pickup | 0 | 1326–1417 | 0.8 | 0.04 | -6.1 … -6.5 | 0.47 |
| van | 0 | 1349–1448 | 1.0 | 0.03 | -5.9 … -6.4 | 0.13 |
| suv | 0 | 1225–1301 | 0.7 | 0.02 | -6.6 … -7.0 | 0.12 |
| supercar | 0 | 1081–1141 | 0.9 | 0.03 | -7.4 … -7.8 | 0.34 |
| prototype | 0 | 1093–1160 | 0.8 | 0.03 | -7.3 … -7.8 | 0.44 |
| kei | 0 | 1037–1114 | 1.1 | 0.01 | -7.6 … -8.2 | 0.02 |

## Limitations

- **Steering wheel**: does not rotate (static flexbody). A BeamNG prop rotates around its *mesh origin*, and
  `baseTranslation`/`baseRotation` are constant offsets. For a mesh exported in vehicle coordinates no constant
  offset turns "rotate about the origin" into "rotate about the hub": the needed offset c − R·c depends on the
  steering angle. A torsionHydro rig (rim nodes rotated about the column, wheel bound to them as a flexbody) is
  possible in the format. But a steering wheel needs ±8+ rad (≈ ±495°), while a torsion angle measured between node
  levers wraps at ±π, so it was not used. **Fix needed elsewhere**: export the `steering_wheel` meshes with their
  origin at the hub and the column along a local axis (src/parts + src/export). The BeamNG side then writes the
  vanilla prop `["steering", "<mesh>", idRef, idX, idY, baseRotation, {"x":0,"y":0,"z":1}, …, {"baseTranslationGlobal": hub}]`.
- **Lights and plates**: generated and covered by export tests; beam aim/brightness, wigwag switching and plate text still need in-game verification (see `beamng-format.md`).
- **Panels**: hinged panels (doors, hood, trunk) are held by coupler node pairs with an `advancedCouplerControl`
  controller (`doorFLCoupler`, `hoodCoupler`, ...) and a clickable `triggers` quad, so they open in play; bolt-on and
  removed panels get none. Format details unverified in game (see Verify in game 14).
- **Active wing**: spoiler/wing fixtures have an `active` param (none, speed-raise, airbrake) that turns the trailing
  mount beams into hydros driven by electrics, with a `$wingtravel_<id>` tuning variable.
- **MacPherson**: real `rails` + `slidenodes`; the simulator implements the slidenode as a penalty spring onto the rail (nearest segment, clamped at the ends).
- **Leaf springs**: approximated by links + coil-rate spring + roll torsionbar.
- **Simulator**: no differential (constant per-wheel torque) and a simplified tyre, so drive tests are qualitative.
  The ride-height trim relies on it.
- **Turbo maps**: synthesized from EngineSpec, not tuned in game.

## ECU, nitrous and flywheel

`EngineSpec.ecu` maps to rev limiter type/cut time, a `twoStepLaunch` controller (launch control), a `$powermap` variable (power maps) and an
export diagnostic for anti-lag (no confirmed BeamNG mechanism, so no invented flag or tuning toggle).
`EngineSpec.nitrous` becomes the removable `<vid>_n2o` slot (injection + `n2oTank` bottle).
`EngineSpec.inertia` is written to `mainEngine.inertia`. Details and unverified points: `docs/beamng-format.md`, "Verify in game" items 23-25.

### Turbo hardware and in-game tuning

- `EngineSpec.turbo.turboInertia` maps to the real JBeam **`inertia`** field, not a fictional `turboInertia` key.
  Compressor/turbine sizing, billet wheel and bearing/response factors determine it. Bearing drag maps to
  `frictionCoef` (journal 60, ball 49.2); turbine wheel area/count determines `maxExhaustPower`.
- Existing `$wastegateStart` now explicitly tunes **mechanical spring pressure** in psi. With an electronic
  controller, a separate `$boostTarget` tunes its target. Native `wastegateStart` uses
  `max($wastegateStart,$boostTarget)` and `wastegateLimit` uses that value +2 psi; spring-only export uses the
  spring and spring +2 psi, and exposes no controller variable. This approximates regulation with native
  wastegate thresholds, not an invented boost-controller device. Test high-rpm internal-gate creep in game.
- `pressurePSI` is generated from sampled **model flow headroom**, replacing the canned vanilla map.
  Its horizontal axis is turbine/shaft rpm, never engine rpm: approximate speed is
  `200000*sqrt(boost/maxAvailableBoost)`, from compressor head proportional to tip-speed squared.
  Samples are sorted/deduplicated. `engineDef` separately carries the engine-rpm flow envelope and response.
  Keeping hardware headroom independent of the selected target lets players raise as well as lower boost
  within available flow. The maps are synthesized, not measured compressor maps or in-game calibration.
- Both BOV routes use the existing researched `Turbo_04>turbo_bov_race` event: atmospheric volume coefficient
  1, recirculating 0.25. No unconfirmed sound event is invented; BOV disabled omits BOV sound fields.
- Water-meth charge/knock benefits, placement and electric-assist response are reflected in modeled torque,
  boost/flow curves, reliability and mass. There is no exported liquid-depletion or electric shaft-motor
  device. Changing boost in game does not retune the baked-in combustion/knock/fueling model.
- Boost cut is simulated in the source torque curve, but **runtime boost-cut protection is not exported**.
  Anti-lag remains modeled in response curves, with no native on/off toggle; timed overboost/scramble is also
  omitted. These unsupported runtime mechanisms are listed under **Verify in game** in `beamng-format.md`;
  enabled anti-lag or boost cut emits an explicit export warning. No speculative JBeam keys are written.

## Pure EV and driver aids

New implementation lives in `electric.ts`, `variant-accessories.ts`, `driver-aids.ts` and `lint-electric.ts`;
`powertrain.ts` only dispatches electric variants. An EV engine-slot part owns its entire propulsion system:

- One `electricMotor` root per driven axle (`motor_F` / `motor_R`), each with the per-motor torque table,
  efficiency, storage link, reaction nodes, `electricsThrottleFactorName: "throttleFactor"` and regen limits.
- Each motor feeds a differential with the **complete single-speed reduction** as `gearRatio`, then the two
  vanilla wheel shafts. This direct reduction avoids fictitious gearbox device types, clutches and ICE shift logic.
- `vehicleController.shiftLogicName: "electricMotor"`, `motorNames` and PRND select direction and regen. The
  stock controller's `defaultRegen` and `brakeRegenCoef` use `$ev_regen`.
- `electricBattery` / `mainBattery` has `batteryCapacity` and `startingCapacity` in **kWh**, as in the researched
  electric battery parts. Pack mass is on eight floor nodes, drive-unit mass on eight nodes per axle motor.
- `$battery_charge`, `$ev_reduction` and `$ev_regen` tune initial energy, fixed ratio and regeneration.
  `ElectricMotor_02` supplies motor sound; no engine exhaust sound or liquid tank is generated.

Combustion transmission and fuel tank slots now belong to combustion engine parts. Pure EV designs export no
such parts, and mixed ICE/diesel/EV configs select only the appropriate accessories. Changing the engine-slot
part also removes ICE child slots for an EV. Chassis wheel torque-reaction interfaces cover the union of driven
axles across variants. Existing hybrid export remains a separate, unchanged path.

`esc.enabled` / `tcs.enabled` default to true. Their strength and yaw/slip thresholds are chassis parameters.
The vanilla legacy `esc` controller **already implements traction control**, so a second invented `tcs` or
`tractionControl` controller is not added. The generated `esc.configurations` follow the researched Gallardo and
legocar parts: `actionedWheels`, `escEnabled`, `escThreshold`, `escThrottleReduceCoef`, yaw PI gains, and TCS
`slipThreshold`, `minThrottleFactor`, `maxBrakingFactor` and PI gains. Four native configurations support both
aids, either one alone, or both off, selectable with the game's ESC mode control.

Tuning variables `$esc_enabled` and `$tcs_enabled` (integer 0/1) select the initial configuration with
`defaultConfig = 1 + $tcs_enabled + 2*$esc_enabled`. This keeps `escEnabled` a real boolean: Lua would interpret
numeric zero as true. `$esc_strength`, `$esc_threshold`, `$tcs_strength` and `$tcs_slip` tune the interventions.
TCS off has minimum throttle factor 1 and maximum braking factor 0; its integral gain stays positive to avoid a
vanilla anti-windup division by zero. Strength zero likewise neutralises the corresponding intervention.

Regression tests cover EV curve calibration, mutually exclusive controls, geometry/fit bounds, capacity-derived
floor mass, FWD/RWD/AWD graphs, regeneration tuning, mixed-fuel variants, linter corruption cases, whole-pipeline
export, settle/drop tests and independent ESC/TCS toggles. The local simulator tests physical structure, not the
BeamNG electrical/controller runtime; runtime checks remain in the format document's Verify in game list.

The installable `bumper` fixture uses the same independently breakable eight-node cage and mount beams as aero
fixtures. Front/rear instances share the removable bumpers category slot, with separate per-instance groups and
breakGroups. Existing body bumper panels are unchanged. Every bumper material mesh exports as a flexbody on
its fixture cage; no additional material ids or custom BeamNG controllers are required.

`glass_clear` (flush housing covers) participates in the same glass flexbody deform-material handling as glass
and tinted glass. Cosmetic body pockets retain baseline panel bounds/hinges and the uncut structural surface;
no pocket collision nodes or beams are added. Fixture optics/covers use their existing removable category slots.

## Aerodynamics (per-triangle drag and downforce)

BeamNG has no body-level Cd. Every collision triangle gets a drag force from the airflow, its area and its `dragCoef`,
plus a lift force from `liftCoef` and `stallAngle`. The exporter calibrates these so the car matches the analysis
(src/analysis/aero.ts, shared with src/analysis/inputs.ts) instead of using hand-set values. Code: src/beamng/aero.ts
(`estimateBeamngAero`, `calibrateAero`), wired in build.ts just before the files are written.

**What the BeamNG documentation says** (documentation.beamng.com, modding/vehicle triangles section): `dragCoef`
(default 100) is the drag coefficient "as a percentage of a flat plate of the same size", about 10 for exposed body
panels. `liftCoef` defaults to `dragCoef` and is also a percentage of a flat plate; 80-120 is common on spoilers.
`stallAngle` (default 0.58 rad) is the angle of attack after which lift falls. Drag is computed per triangle from airflow
speed, area and the coefficients and applied to the triangle's nodes; triangles do not shadow each other (a triangle at
the back still takes full drag); a triangle tilted up gives lift and down gives downforce. The page gives no equation.

**Formula used (our model, not copied from the game).** With q = rho v^2 / 2 (rho 1.2, as in the analysis), triangle area
A, and a = angle between the flow and the triangle plane (the face the air hits is used, so back faces count):

- drag = q A (dragCoef/100) sin(a), along the flow
- lift = q A (liftCoef/100) sin(2a) for a <= stallAngle, then falling to 30% (assumed), perpendicular to the flow, pushing
  away from the face the air hits. A trailing edge raised above the leading edge gives downforce.

Confidence: the semantics (percent of flat plate, liftCoef defaulting to dragCoef, stall angle, no shadowing, sign by tilt)
are documented. The exact shape (sin(a) projection for drag, sin(2a) for lift, stall roll-off) and whether 100% means
q A or 2 q A are assumptions. Because the calibration is ratio-based, an overall factor error in the drag law cancels
for drag (the target Cd*A is hit under the model) but would scale the real downforce. Treat in-game numbers as unverified
(see "Verify in game" in beamng-format.md, item "Aerodynamics").

**Calibration** (`calibrateAero`):

1. Each aero fixture half (`aeroBox`, a node box with a top face of two triangles) gets its share of the fixture's analysis
   drag area and downforce area (`fixtureAero`). The top face is tilted (trailing edge up, 6-25 degrees, from the
   fixture's `angle`; splitters 8, canards 10) because a horizontal triangle has no angle of attack and so no lift. `liftCoef`
   and `stallAngle` (1.5x the incidence, 0.58-1.2 rad) are solved so the predicted downforce equals the analysis
   clA (bounds 5-800, warning if capped); `dragCoef` likewise from the fixture's drag area (1-400). Spoilers, ducktails
   and diffusers load the rear axle; splitters and canards the front axle. Lift is split to the axles by triangle position.
2. All other triangles (structure, panels, glass) keep their relative dragCoef pattern, scaled so the predicted total
   Cd*A at 100 km/h equals the analysis (body Cd by template x 0.8 w h, plus fixtures). Each coefficient stays within 1-60,
   and a build warning is issued if the scale leaves 0.4-2.5.
3. Triangles without aero fixtures never get `liftCoef` (BeamNG's default of lift = drag applies; this gives a small
   body lift that the estimator also reports). Wheel nodes' `dragCoef: 5` is node drag and is not modelled.

Mirrored fixtures split the share over both halves. A wing between the axles loads both, per the position split. The
export is deterministic. Exported jbeam bytes changed deliberately: every default car's triangle `dragCoef` values
(rescaled) and cars with spoiler/splitter/diffuser/canard fixtures (tilted top face, `liftCoef`/`stallAngle`).
