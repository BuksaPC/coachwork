# BeamNG vehicle format: research notes

What the BeamNG module relies on, learned from the official documentation and from real vehicle files. BeamNG is
not installed on the development machine, so everything here comes from these sources. Assumptions that could not
be confirmed are collected in **Verify in game** at the end.

## Sources

Official documentation (documentation.beamng.com; the old wiki.beamng.com pages now redirect there):

- Coordinate systems: https://documentation.beamng.com/modding/vehicle/coordinate_systems/
- JBeam section index: https://documentation.beamng.com/modding/vehicle/sections/
- Nodes: https://documentation.beamng.com/modding/vehicle/sections/nodes/
- Beams, bounded and support beams: https://documentation.beamng.com/modding/vehicle/sections/beams/, `.../beams/bounded/`, `.../beams/support/`
- Triangles: https://documentation.beamng.com/modding/vehicle/sections/triangles/
- Hydros: https://documentation.beamng.com/modding/vehicle/sections/hydros/
- Pressure wheels: https://documentation.beamng.com/modding/vehicle/sections/wheels/
- Variables: https://documentation.beamng.com/modding/vehicle/sections/variables/
- Flexbodies: https://documentation.beamng.com/modding/vehicle/sections/flexbodies/
- Props: https://documentation.beamng.com/modding/vehicle/sections/props/
- Light electrics: https://documentation.beamng.com/modding/vehicle/vehicle_system/electrics/
- Custom electrics: https://documentation.beamng.com/modding/vehicle/sections/electrics/
- Licence plates: https://documentation.beamng.com/modding/vehicle/sections/licenseplates/
- Configs and info files: https://documentation.beamng.com/modding/vehicle/tutorials/configs/

Powertrain devices (engine, gearboxes, differentials, forced induction) have no current documentation page, so their
format comes from real files:

- BeamNG's own Blender JBeam Editor test vehicle `agenty_legocar` (complete car: CVT, 4/5-speed automatic, DCT,
  sequential, manual, supercharger, fuel systems):
  https://github.com/BeamNG/Blender-JBeam-Editor/tree/master/tests/vehicle_import_modify_export/vehicles
- A full road-car mod whose parts are mostly `"authors":"BeamNG"` (Gallardo): body, doors, hood, glass, double
  wishbone / multilink suspension, coilovers, sway bars, steering rack, wheels, tyres, brakes, V10 engine, twin
  turbo, 6-speed manual / semi-auto transaxle, AWD transfer case, LSD differentials, fuel tank, radiator, info files:
  https://github.com/Paletti123/https-github.com-jojos38-lamborghini-gallardo-improved/tree/main/vehicles/gallardo
- GitHub code search over `.jbeam` files (`pressureWheels`, `camerasInternal`, `dctGearbox`, `cvtGearbox`) to
  confirm the patterns appear across many vanilla-derived vehicles (e.g. the RLS career-overhaul repository).

## Coordinates (verified)

The docs say: "**Forward** (direction of travel) is **−Y**", "In vehicle space: **+X = left**, **+Y = backward**",
"**+Z** … Up", and "the `left:` node lies on **+X**, the `back:` node on **+Y**, and the `up:` node on **+Z** from the
`ref:` node". Real files agree. The Gallardo's refNodes are:

```
"refNodes":[ ["ref:", "back:", "left:", "up:", "leftCorner:", "rightCorner:"],
             ["f1r", "f2r", "f1l", "f5r", "f15ll", "f15rr"] ],
["f1r", -0.33000, -0.95000, 0.14000 …]   ["f1l", 0.33000, -0.95000, 0.14000 …]   ["f2r", -0.33000, -0.11000, 0.14000 …]
```

Nodes ending in `l` have positive x, `back:` has larger y, and the LHD driver camera sits at x = +0.36. **The
project convention (+Z up, car faces −Y, +X = car's left) is correct.**

## File and part structure

- A vehicle is `vehicles/<model>/` with any number of `.jbeam` files (each a JSON object of parts), `.pc` configs,
  `info.json` and `info_<config>.json`. JBeam is lenient JSON (comments, missing or trailing commas); strict JSON is
  a valid subset and is what we write.
- Every part has `information` (`authors`, `name`, `value`) and a `slotType`. Exactly one part has
  `"slotType" : "main"`. Parts offer child slots:
  ```
  "slots": [ ["type", "default", "description"],
             ["gallardo_body", "gallardo_body", "Body"{"coreSlot":true}],
             ["wheel_F_5","hirochi_wheel_05a_18x8_F", "Front Wheels", {"nodeOffset":{"x":"$=…", "y":-1.28, "z":0.33}}] ]
  ```
  An empty default (`""`) leaves the slot empty. `.pc` `parts` override the defaults per slot.
- Tables (`nodes`, `beams`, `triangles`, `pressureWheels`, `flexbodies`, `powertrain`, `camerasInternal`, …) start
  with a header row. A dict row is a *modifier*: it sets properties for every following row until changed. A
  trailing dict on a row sets properties for that row only. Real files reset modifiers at the end of a section
  (`{"beamPrecompression":1, "beamType":"|NORMAL", "beamLongBound":1.0, "beamShortBound":1.0}`) because tables of
  the same section are concatenated across parts. The Gallardo relies on this: its tyre and brake parts contain
  `pressureWheels` sections that are *only* modifier rows (`{"brakeTorque":2300}`, `{"radius":0.325}` …), and they
  apply to the wheel rows defined later in the `wheeldata` part. The concatenation is depth-first, parent before
  children, in slot order.

## Nodes

`["id", "posX", "posY", "posZ"]`. Documented defaults: `nodeWeight` **25 kg** (since 0.40.2.0), `collision` true,
`selfCollision` false, `frictionCoef` 1. `nodeMaterial` (`|NM_METAL`, `|NM_RUBBER`, `|NM_PLASTIC`) only affects sound
and particles. `group` (string or list) names node groups for flexbodies. `engineGroup` (`engine_block`,
`engine_intake`, `radiator`, `fuel`) links nodes to powertrain damage and thermals. Real cars use 1.4–7.3 kg body
nodes (Gallardo floor `{"nodeWeight":7.2}`, quarter panels `1.43`), hood nodes 0.7 kg, and engine nodes 17.5 kg.

## Beams

`["id1:", "id2:"]`. Documented defaults: `beamSpring` 4 300 000 N/m, `beamDamp` 580 N/m/s, `beamDeform` 220 000 N,
`beamStrength` FLT_MAX. Further properties:
- `beamPrecompression`: spawn length as a multiple of the original.
- `precompressionRange`: spawn length change in metres; overrides `beamPrecompression`.
- `beamPrecompressionTime`: ramps the precompression in.
- `breakGroup`: all beams in a group break together. `breakGroupType` 1 means the beam breaks with the group but
  does not trigger it.
- `deformGroup` + `deformationTriggerRatio`: trigger flexbody material swaps and powertrain damage.
- `deformLimitExpansion`, `dampCutoffHz`, `optional`, `name` (looked up by e.g. `breakTriggerBeam`).

On stability the docs say only "Excessively high stiffness compared to node weight can cause the beam to vibrate
and cause instability issues" (the same for damping), with no number. Real values range from body beams of 0.25–2.5 MN/m
on 1.5–7 kg nodes to hub beams of 13 MN/m on 5 kg nodes. The latter gives ω·dt ≈ 1.1 at 2000 Hz.

Beam types (`beamType`):
- **|NORMAL**.
- **|BOUNDED**: switches to `beamLimitSpring` / `beamLimitDamp` (`beamLimitDampRebound`) past `beamShortBound` /
  `beamLongBound` (fractions of the spawned length: "0.5 would mean that the beam can contract to 50%") or
  `shortBoundRange` / `longBoundRange` in metres. `boundZone` (m, default 1) ramps the limit in. It also carries
  velocity-dependent damping: `beamDampRebound`, `beamDampFast`, `beamDampReboundFast`, `beamDampVelocitySplit`.
  Real dampers and bump stops are bounded beams:
  ```
  {"beamPrecompression":1.0, "beamType":"|BOUNDED","beamLongBound":1.0, "beamShortBound":1.0},
  {"beamSpring":0,"beamDamp":"$damp_bump_F"}, {"beamLimitSpring":0,"beamLimitDamp":0},
  ["fh1r","fs1r"{"beamDampFast":"$=$damp_bump_F/3","beamDampRebound":"$damp_rebound_F", …,"dampCutoffHz":500}],
  …  //soft bump stop
  {"beamLimitSpring":151000,"beamLimitDamp":2000},
  ["fh1r","fs1r"{"longBoundRange":0.02,"shortBoundRange":0.05,"boundZone":0.04,"beamLimitDampRebound":0,…}],
  ```
- **|SUPPORT**: "only resist to forces in compression"; it breaks when stretched beyond `beamLongBound` (fraction).
  It is used to keep hoods and doors from sinking into the body (`{"beamType":"|SUPPORT", "beamLongBound":8}`).
- **|PRESSURED**, **|ANISOTROPIC**, **|LBEAM** exist (the docs list them) but are not used by the generator.

## Triangles

`["id1:","id2:","id3:"]` "chosen in a counter clockwise order". The front face (shown green in debug view) should
be exposed. `dragCoef` defaults to 100 (% of a flat plate; body panels use about 10). `liftCoef`, `stallAngle`,
`groundModel` (e.g. `metal`), `breakGroup`, `triangleType` (`NORMALTYPE`, `NONCOLLIDABLE`), and `pressureGroup` are
also available.

## Hydros (steering)

The docs say: "With a factor of 1, sending a command of 1 to a beam will cause it to double in length." So
L = L₀·(1 + factor·input). `inputSource` defaults to `steering`, `inRate`/`outRate` default to 2, and
`steeringWheelLock` is the lock-to-centre steering-wheel angle (≈450–500°). The docs' rack example (also in the
Gallardo):
```
["fh6r","fx5l", {"factor": 0.14,"steeringWheelLock":510,"inRate":1.25,"outRate":1.25}],
["fh6l","fx5r", {"factor":-0.14,…}]
```
The Gallardo moves its rack ends on a `rails` / `slidenodes` rail (`"steeringrack"`). Toe is a tie-rod beam with
`"beamPrecompression":"$=$toe_FR-$steer_center_F"`.

## Pressure wheels

Header `["name","hubGroup","group","node1:","node2:","nodeS","nodeArm:","wheelDir"]`. Real rows:
```
["FR", "wheel_FR", "tire_FR", "fw1rr", "fw1r", 9999, "fw2r", 1, {"torqueCoupling:":"fh1r", "torqueArm:":"fh4r",
  "torqueArm2:":"fw1rr","steerAxisUp:":"fh4r","steerAxisDown:":"fh1r"}],
["FL", "wheel_FL", "tire_FL", "fw1ll", "fw1l", 9999, "fw2l", -1, {…}]
```
- `node1` is the outer axle node (`fw1rr`) and `node2` the inner (`fw1r`). `wheelDir` is 1 on the right and −1 on
  the left. `nodeS` = 9999 disables the legacy stabiliser. `nodeArm` takes the brake reaction (≥ ~2 kg).
  `axleBeams` names the half-shaft beams.
- Shape: `radius`, `hubRadius`, `tireWidth`, `hubWidth`, `wheelOffset`, `numRays` (even; vanilla uses 16).
- Tyre beams: `wheelSideBeamSpring "$=$tirepressure_F*1167"`, `wheelTreadBeam*`, `wheelPeripheryBeam*`, reinforcement
  beams, `enableTireLbeams` and similar flags.
- Grip: `frictionCoef`, `slidingFrictionCoef`, `noLoadCoef` 1.6, `loadSensitivitySlope` 0.000161, `fullLoadCoef`
  0.5, `softnessCoef`, `treadCoef`, `stribeckExponent`.
- Mass: `nodeWeight` per tyre node, `hubNodeWeight`. Pressure: `pressurePSI`.
- Brakes: `brakeTorque`, `parkingTorque`, `brakeSpring`, `enableBrakeThermals`, `brakeDiameter`, `brakeMass`,
  `brakeType` (vented-disc, carbon-ceramic-vented-disc, disc, drum), `rotorMaterial`, `padMaterial`,
  `brakeVentingCoef`, `enableABS`, `absSlipRatioTarget`.
- Wheels flex their meshes with `[ "mesh", ["wheel_FR","wheelhub_FR"] ]` (rim) and `["wheel_FR","tire_FR"]` (tyre),
  where `wheelhub_FR` is the group of the two axle nodes.

## Suspension construction (from real files)

- **Double wishbone** (Gallardo front): hub nodes `fh1` (lower joint), `fh4` (upper joint), `fh3` (tie-rod end),
  `fh5`/`fw2` (brake arm) are rigidly cross-braced with the axle nodes. The lower arm links `fx1`/`fx2` → `fh1` and
  the upper arm links `fx3`/`fx4` → `fh4` attach to body-side mounts. Camber is
  `"beamPrecompression":"$camber_FR"` on an upper link, caster `"$caster_FR"` on a lower link.
- **Coilover**: a spring beam (`"beamSpring":"$spring_F"`, preloaded with
  `"precompressionRange":"$=…($springheight_F + 0.015)*0.65"`), a bounded damper and bounded bump stops between the
  lower arm and the shock top.
- **Sway bar**: `torsionbars` (`["id1:", "id2:", "id3:", "id4:"]`, `{"spring":4246, "damp":10, …}`, Nm/rad; the comments
  list 23 mm → 1933 … 30 mm → 5596). The arm-end nodes rotate about the axis between two body mounts, with end
  links to the suspension.
- **Multilink rear** (Gallardo): lower links, trailing link, upper wishbone, toe link.

The docs index also lists *Slidenodes and Rails* (used for steering racks and struts), *Torsion Hydros* and
*Thrusters*.

## Powertrain

`"powertrain": [["type", "name", "inputName", "inputIndex"], …]`, one device per row with an optional property
dict. The root is `["combustionEngine", "mainEngine", "dummy", 0]`. Real chains:
```
["frictionClutch", "clutch", "mainEngine", 1],      ["manualGearbox" | "sequentialGearbox", "gearbox", "clutch", 1],
["dctGearbox", "gearbox", "mainEngine", 1],
["torqueConverter", "torqueConverter", "mainEngine", 1], ["automaticGearbox" | "cvtGearbox", "gearbox", "torqueConverter", 1],
["differential", "transfercase", "gearbox", 1, {"diffType":"lsd", "lsdPreload":…, "lsdLockCoef":…, "lsdRevLockCoef":…,
   "diffTorqueSplit":"$difftorquesplit_C", "friction":5, "uiName":"Center Differential","defaultVirtualInertia":0.1}],
["differential", "differential_R", "transfercase", 1, {"diffType":"lsd", "gearRatio": 3.6, …}],
["shaft", "driveshaft", "transfercase", 2, {…}],
["shaft", "wheelaxleFL", "differential_F", 1, {"connectedWheel":"FL", "breakTriggerBeam":"axle_FL", …}],
["shaft", "wheelaxleFR", "differential_F", 2, {"connectedWheel":"FR", …}]
```
- Wheel diffs: output 1 is left, output 2 is right.
- AWD transfer case: output 1 goes to the rear diff, output 2 to the front driveshaft. `diffTorqueSplit` is
  documented in the variable title as "Percent torque to rear wheels", so it is the fraction for output 1.
- `diffType` is `open`, `lsd`, `viscous` (`viscousCoef`, `viscousTorque`) or `locked` (a list switches modes).
- `torsionReactor` passes the final drive and reaction nodes to the front diff in the Gallardo.

Device sections:
- **gearbox**:
  - manual/sequential/DCT/automatic take `"gearRatios":[-2.81, 0, 3.31, 2.05, 1.46, 1.14, 0.94, 0.78]`, i.e.
    reverse (negative), neutral, then forwards. The legocar writes them as variables:
    `"gearRatios":["$=-$gear_R", 0, "$gear_1", …]`.
  - Common keys: `friction`, `dynamicFriction`, `torqueLossCoef`, `"gearboxNode:":["tra1"]`.
  - Automatic/DCT: `parkLockTorque`, `oneWayViscousCoef`, `gearChangeTime`.
  - CVT: `minGearRatio` / `maxGearRatio`.
- **clutch**: `additionalEngineInertia`, `clutchMass`, `clutchFreePlay`, `lockSpringCoef`.
- **torqueConverter**: `converterDiameter`, `converterStiffness`, `couplingAVRatio`, `stallTorqueRatio`.
- **vehicleController** (merged across parts):
  - shift points: `calculateOptimalLoadShiftPoints`, `highShiftUpRPM`, `lowShiftUpRPM`, …
  - launch: `clutchLaunchStartRPM`.
  - modes: `automaticModes` (`"PRND21"` automatic, `"PRNDSM"` DCT, `"PRNDS"` CVT).
  - CVT: `cvtHighRPM`, `cvtLowRPM`, `torqueConverterLockupRPM`.

### mainEngine (combustionEngine)

From the Gallardo:
```
"torque":[["rpm","torque"],[0,0],[700,210],…,[8500,360],[9000,160],[10000,0]],
"idleRPM":850, "maxRPM":8500, "revLimiterType":"soft", "inertia":0.11, "friction":12, "dynamicFriction":0.024,
"burnEfficiency":[[0,0.11],[0.05,0.26],[0.4,0.48],[0.7,0.48],[1,0.34]],
"torqueReactionNodes:":["e1l","e2l","e4r"], "energyStorage":"mainTank", "requiredEnergyType":"gasoline",
"thermalsEnabled":true, "engineBlockMaterial":"aluminum", "oilVolume":7,
"cylinderWallTemperatureDamageThreshold":160, "headGasketDamageThreshold":1500000, "pistonRingDamageThreshold":1500000,
"connectingRodDamageThreshold":2000000, "maxTorqueRating":880, "maxOverTorqueDamage":2000,
"waterDamage":{"[engineGroup]:":["engine_intake"]}, "radiator":{"[engineGroup]:":["radiator"]},
"engineBlock":{"[engineGroup]:":["engine_block"]}, "breakTriggerBeam":"engine",
"soundConfig":"soundConfig", "soundConfigExhaust":"soundConfigExhaust"
```
- The radiator part adds `radiatorArea`, `radiatorEffectiveness` (16000), `coolantVolume`, `radiatorFanType`,
  `radiatorFanTemperature` and `thermostatTemperature`. The oil pan part adds `oilpanNodes:`.
- ECU parts add `revLimiterRPM`, `revLimiterType` (`soft`, `timeBased`) and `torqueModMult`.
- Sound uses `soundConfig` sections with a `sampleName`. The legocar uses the vanilla samples `V6` and
  `V8_cross_engine`.
- **EngineSpec torque is NET** (friction already subtracted). BeamNG subtracts `friction` and
  `dynamicFriction`·ω itself, so the table we write is net + friction + dynamicFriction·ω (gross).

### Forced induction

- **Turbocharger** (Gallardo twin turbo, one device): `"mainEngine":{"turbocharger":"turbocharger"}` and a section
  with:
  - pressure: `wastegateStart` (psi, `"$wastegateStart"`), `wastegateLimit`,
    `pressurePSI` (turbine rpm → psi), `pressureRatePSI`.
  - turbine: `engineDef` (engine rpm → efficiency, exhaustFactor), `maxExhaustPower`, `backPressureCoef`,
    `frictionCoef`, `inertia`.
  - damage and sound: `damageThresholdTemperature`, `bovSoundFileName`, `hissLoopEvent`, `whineLoopEvent`.
- **Supercharger** (legocar): `"mainEngine":{"supercharger":"supercharger"}` and a section with:
  - `type` (`"roots"`), `lobes`, `twistedLobes`.
  - drive: `gearRatio`, `clutchEngageRPM`.
  - pressure: `pressureRatePSI`, `pressurePSIPer1kRPM` (variable `$scPressure`), `crankLossPer1kRPM`,
    `boostController`.
  - sound: `whineLoopEvent`.

### Energy storage

```
"energyStorage": [["type", "name"], ["fuelTank", "mainTank"]],
"mainTank": {"energyType":"gasoline", "fuelCapacity": 50, "startingFuelCapacity": "$fuel",
             "fuel": {"[engineGroup]:":["fuel"]}, "breakTriggerBeam": "fuelTank"}
```
The fuel-tank nodes have `"engineGroup":["fuel"]`.

Electric storage and motors use the same named-section pattern:
```
"energyStorage": [["type", "name"], ["electricBattery", "mainBattery"]],
"mainBattery": {"energyType":"electricEnergy", "energyCapacity":64800000,
                "startingEnergyCapacity":64800000},
"powertrain": [["type","name","inputName","inputIndex"],
               ["electricMotor","hybridMotor","dummy",0],
               ["differential","hybridDifferential_F","hybridMotor",1], ...],
"hybridMotor": {"torque":[["rpm","torque"],[0,260],...], "maxRPM":14000,
                 "energyStorage":["mainBattery"], "regenTorque":169, "maxRegenPower":71500}
```
Battery energy capacity is joules. An e-axle is a separate root and separate differential. The researched device
list contains no general two-input torque combiner, so a crank/P1/P2 hybrid is exported by blending its motor
torque into the combustion-engine table rather than inventing a section name.

Known native liquid energy types used here are `gasoline` and `diesel`. The generator represents E85, methanol,
LPG and CNG with gasoline storage whose capacity is scaled for approximate energy content; engine and tank still
use matching `gasoline` types, while info metadata identifies the requested fuel.

## Panels, glass, lights, cameras, props

- **Doors / hood / trunk** are separate parts with their own nodes and group. Hinges are breakable beam groups from two
  panel nodes on the hinge line to several body nodes (`{"breakGroup":"doorhinge_a_R"}`, `…_b_R`). The latch is a
  separate breakable group (`"doorlatch_R"`). SUPPORT beams keep panels out of the body.
- **Glass**: flexbody modifier
  `{"deformGroup":"windshield_break", "deformMaterialBase":"gallardo_glass", "deformMaterialDamaged":"gallardo_windshield_dmg"}`,
  triggered by frame beams with `{"deformGroup":"windshield_break","deformationTriggerRatio":0.01}`.
- **Flexbodies**: `["mesh", "[group]:", "nonFlexMaterials"]`; rows are `[meshName, [groups], [], {pos/rot/scale}]`.
  Vertices bind to nodes of the listed groups, and the docs say the mesh "will not be generated" if `VX`/`VY` nodes
  can't be found.
- **Lights**: `glowMap` swaps a mesh material by `simpleFunction`, e.g.
  `"gallardo_taillight_L":{"simpleFunction":{"lowhighbeam":0.49,"signal_L":0.49,"brake":0.49}, "off":"…", "on":"…", "on_intense":"…"}`.
  Actual light sources are `props` with mesh `"SPOTLIGHT"` and light options (`lightRange`, `lightColor`,
  `flareName`, `baseTranslation`).
- **Cameras**:
  - `cameraExternal` (`distance`, `distanceMin`, `offset`, `fov`) and `cameraChase`.
  - `camerasInternal` header `["type","x","y","z","fov","id1:",…,"id6:"]`. The row creates a camera node beamed to
    six nodes, using modifiers for `nodeWeight` and `beamSpring`. Types include `hood` and `dash`.
- **Props**: `["func","mesh","idRef:","idX:","idY:","baseRotation","rotation","translation","min","max","offset","multiplier"]`.
  A prop rotates around its *mesh origin* in the frame of the three nodes. The steering wheel is
  `["steering", "steer_04a", "f1l","f1r","f6l", {"x":-78,…}, {"x":0,"y":0,"z":1}, …]`.
- **Controllers**: `"controller": [["fileName"], ["vehicleController", {}], …]`, plus `powerSteering`
  (`strengthFast`, `strengthSlow`, `speedSlow`, `speedFast`, `constantOffset`) on steering parts.

## Variables (tuning menu)

```
"variables": [["name", "type", "unit", "category", "default", "min", "max", "title", "description"],
              ["$spring_F", "range", "N/m", "Suspension", 200000, 50000, 250000, "Spring Rate", "Spring stiffness",
               {"stepDis":500, "subCategory":"Front"}]]
```
- `range` is the only type. Options: `subCategory`, `stepDis`, `minDis`/`maxDis` (display only), `hideInUI`.
- Values refer to a variable as `"$name"`, or compute an expression with `"$=…"`.
- Real variable names: `$camber_FR`, `$caster_FR`, `$toe_FR`, `$spring_F`, `$springheight_F`, `$damp_bump_F`,
  `$damp_rebound_F`, `$arb_spring_F`, `$brakebias`, `$tirepressure_F`, `$fuel`, `$gear_N`, `$wastegateStart`,
  `$lsdpreload_C`, `$difftorquesplit_C`.

## .pc and info files

- `.pc`: `{"format":2, "model":"…", "parts":{slot: part}, "vars":{…}, "paints":[…]}`. The docs advise removing
  `paints` and `licenseName` so player defaults apply.
- `info.json`:
  - documented: `brand`, `name`, `default_pc`, and a list of paints with a `defaultPaintName`.
  - the Gallardo also has `Name`, `Brand`, `Author`, `Country`, `Body Style`, `Type`, `Years`, `default_pc`,
    `default_color` and `colors` ("r g b metallic" strings).
- `info_<config>.json`:
  - identity: `Configuration`, `Description`, `Config Type`, `Value`, `Years`.
  - drivetrain: `Drivetrain` (FWD/RWD/AWD/4WD), `Transmission` (Manual/Automatic/DCT/Sequential/CVT),
    `Fuel Type`, `Induction Type` (NA/SC/Turbo/…), `Propulsion`.
  - paint: `defaultPaintName1..3`.
  - performance: `Power`, `PowerPeakRPM`, `Torque`, `TorquePeakRPM`, `Weight`, `Weight/Power`, `Top Speed` (m/s),
    `0-100 km/h`, …

## Verify in game

Assumptions that could not be confirmed without BeamNG:

1. **Triangle front face**: we wind triangles CCW seen from outside (normal outward). The docs only say "counter
   clockwise".
2. **pressureWheels mass**: we assume `2·numRays` tyre nodes × `nodeWeight` plus `2·numRays` hub nodes ×
   `hubNodeWeight` when computing total mass and CG.
3. **Inline wheel properties**: our wheel rows carry every property in an inline dict, not modifiers spread over
   parts. Check that inline dicts are honoured for all wheel keys (brake thermals, `enableABS`, tyre beams).
4. **Steering direction**: positive steering input = right turn. This is derived from the Gallardo rack hydro sign;
   check that the car steers the right way and `steeringWheelLock` matches the wheel lock.
5. **Precompression on hydros and `precompressionRange` with expressions**: used for toe/camber links and spring
   preload (`"$=F/$spring_F+$springheight_F"`).
6. **Torsionbar units**: Nm/rad; ARB `spring` = wheel-rate × arm².
7. **Turbo mapping**:
   - `pressurePSI` now comes from the model's opened-target flow envelope, not a vanilla pressure table.
     Its x-axis is **shaft rpm**: inferred as `200000*sqrt(boost/maxAvailableBoost)`, sorted and deduplicated.
     `engineDef` separately carries engine-rpm efficiency/exhaust factors from that envelope. Verify inferred
     shaft speed, map interpolation and combined pressure/engineDef response against the model's regulated curve.
   - Torque table divided by (1 + boost bar), assuming BeamNG adds boost torque on top of the NA table.
   - One native device aggregates multiple turbos; topology already shapes the simulated flow/response curves.
     Confirm physical wheel/bearing `inertia`, `frictionCoef` and turbine-area `maxExhaustPower` scaling.
     `turboInertia` is an EngineSpec property only; the confirmed native field is `inertia`.
   - `$wastegateStart` tunes spring pressure; electronic builds add `$boostTarget`. Both native gate thresholds
     follow `max(spring,target)` (limit = start +2 psi). Verify these expressions, target adjustment above/below
     spring, available flow headroom, low/high-rpm target shaping and internal-gate creep. These are approximations
     using native wastegate fields, not a confirmed electronic-controller API.
   - BOV recirculation reuses the researched BOV sound event with volume 0.25 versus atmospheric 1; verify audibility.
   - No confirmed **boost-cut, timed overboost/scramble, water-meth depletion, or electric turbo shaft-motor**
     fields exist in this research set. They are not emitted. Investigate real native/controller support before
     adding runtime protection, timed bursts or resource depletion; source-model boost cut is baked into torque
     only and is not runtime protection after in-game retuning. Water-meth and e-assist effects likewise reside in
     the generated curves/mass rather than native tank/motor devices. In-game tuning does not recalculate knock.
8. **Supercharger `type` `centrifugal` / `twinScrew`** support and the `pressurePSIPer1kRPM` semantics.
9. **Engine sound samples** `V6` / `V8_cross_engine` exist in the vanilla common folder.
10. **info files**: `paints` + `defaultPaintName1..3`, and `Power` in hp.
11. **`invis` material** for shattered glass (used by vanilla glowMaps as "off").
12. **Generated lighting and plates** (implemented, not yet tested in BeamNG):
    - Confirm SPOTLIGHT `baseTranslationGlobal` / `baseRotationGlobal` bind the initial world-space lens pose to
      the three nearest non-collinear body nodes, including deformation. Headlight/fog aim is −Y, reverse/tail +Y;
      check the negative X tilt on low/fog beams points down, and tune brightness, ranges, cookies and flare scales.
    - Check glowMap weights choose the dim `_on` / bright `_on_intense` correctly. Verify fog independently of
      headlights, position lamps on low/high beam, ABS-aware `brakelight` alias from `brakelights`, and the
      `parkinglights` alias from `lowhighbeam`. Third brake light should remain dark on position lights alone.
    - Verify both turn signals/hazards blink in sync under hazards but independently otherwise, including
      integrated and centreline-clipped full-width lamps. Native `signal_L/R` already include hazard flashing.
    - `lights.wigwag` selects native `highbeam_wigwag_L/R`, activated by BeamNG's police lightbar mode; confirm
      normal high beams work with lightbar off, and that lightbar-mode switching is available on the generated car.
    - Front/rear plate slots use common `licenseplate-52-11` / `licenseplate` meshes, `licenseplateFormat`,
      position/rotation/scale flexbody modifiers and the common `licenseplate` material. Check player text, empty
      `licenseplate_design_2_1` default, design selection, None/empty choices, bumper-group deformation and JP scaling.
      Plate fixtures currently contribute position/size; arbitrary fixture rotation is not reproduced on common plates.
13. **Locked diff `lockTorque`** and viscous `viscousTorque` scaling.
14. **Openable panels** (src/beamng/latches.ts): latch coupler nodes carry `couplerTag` / `couplerStrength` /
    `couplerRadius` / `couplerLock` / `breakGroup` as node properties, with a partner node of the same `couplerTag`
    on the body side. Check that: this pairing convention couples (vs. a `tag` on the partner), the per-panel
    `advancedCouplerControl` parameters (`couplerNodes`, `groupType`, force magnitudes, `electricsName`), the
    `triggers` row props (`triggerEventId`, `triggerSize`) and the `triggerEventLinks` columns, and that clicking
    toggles the panel. Our simulator reads each pair as one strong breakable beam (always closed).
14b. **Active wing** (src/beamng/activeaero.ts): hydros use `inputSource` `wheelspeed` (speed-raise, `inputFactor`
    0.025) or `brake` (airbrake) read from electrics, `factor` `$=$wingtravel_<id>*k`. Check that `wheelspeed` is a
    valid hydro input, the sign (trailing edge rises), and that the travel is sensible on the mount-beam lengths.
15. **Steering wheel and gauge needles** (`src/beamng/props.ts`): each is its own Collada mesh (origin at the hub / dial centre, local +Z =
    column / dial normal toward the driver, tilted about X by the column pitch) with a `props` row on the body part:
    `["func","mesh","idRef:","idX:","idY:","baseTranslation","baseRotation","rotation","min","max","offset","multiplier"]`.
    Unverified: (a) the frame built from idRef/idX/idY (we assume x = idX-idRef toward +x, y = idY-idRef toward +y, z = x cross y) and that
    `baseTranslation` is the pivot position in it; (b) `baseRotation` is degrees about X and is applied before `rotation`;
    (c) `rotation` {0,0,1} spins about the mesh's local Z; (d) the **sign**: we assume positive = counter-clockwise seen by the driver, so
    `multiplier` is negative for steering right and for rising needles; flip the multiplier if the wheel or needles turn the wrong way;
    (e) func `steering` yields wheel degrees (we clamp to +-ratio x road-wheel lock); if it is normalised (-1..1) the multiplier must be
    the lock in degrees; (f) func units: `wheelspeed` m/s, `rpm` rpm, `fuel` 0..1, `watertemp` degrees C (dial 0..120, no offset used);
    (g) one prop row per material mesh of the wheel (rim, spokes, hub, chrome) is fine.
16. **MacPherson rails/slidenodes**: `rails` is written as an object `{"strutrail_FL": {"links:": [bottomMount, topMount], "looped": false, "capped": true}}`
    and `slidenodes` as `["nodeID","railName","attached","fixToRail","tolerance","spring","strength","capStrength"]` with spring 2.5e6, strength/capStrength FLT_MAX
    (column names and values from memory of vanilla files, not diffed against the game). Check the knuckle node (`fh4l` etc.) really slides, nothing binds at
    full bump/droop, and that the camber (`$camber_*` on the lower-arm front link) and caster (`$caster_*` on the rear link) adjustments move in the
    labelled direction (their sign is not verified).
17. **Stability at 2000 Hz**: our index (per-node 3×3 stiffness/damping estimate) is not BeamNG's integrator.
    Check that nothing jitters at spawn, especially pushrod bell cranks and panel hinges.
18. **Tyre beam values**: copied from a vanilla 235/35R19 sport tyre for every size (only pressure, mass and
    sidewall scale).
19. **Solid axles**: they tramp a little under drive in our simulator; check high-speed straight-line stability.
20. **Ride height**: tyre deflection differs between our tyre model and BeamNG's pressure tyre, so ride height may
    differ by about ±1 cm.
21. **`paint_design` slot**: an empty slot with no parts should be harmless.
22. **powerSteering controller** parameters copied from the Gallardo race steering.
23. **ECU export** (`EngineSpec.ecu`):
    - Rev limiter on `mainEngine`: `soft` -> `revLimiterType: "soft"`; `time` -> `"timeBased"` + `revLimiterCutTime` 0.15; `hard` -> `"timeBased"` + 0.03
      (`timeBased`/`revLimiterCutTime` seen in the Gallardo ECU parts; there is no confirmed vanilla "hard" type, so a very short cut is our approximation).
    - Launch control: engine part adds controller `["twoStepLaunch", {"rpmLimit": N}]` (form copied from the Gallardo ESC part; the key set of that
      controller beyond `rpmLimit` is unverified).
    - Anti-lag: no vanilla JBeam key found in the research files. No `mainEngine.antiLag` flag or nonfunctional
      `$antiLag` toggle is emitted. Response effects remain in modeled curves; enabled anti-lag produces an export
      diagnostic. Verify a real native/controller mechanism before adding an in-game on/off tuning control.
    - Power maps: one tuning variable `$powermap` (range = min..max `torqueScale`, default = first map) feeding `mainEngine.torqueModMult`
      (`[["rpm","torque"],[0,"$powermap"],[maxRPM+1500,"$powermap"]]`, table form from the Gallardo ECUs). Whether a `$var` string is accepted as a
      `torqueModMult` value is unverified; maps are not separate switchable parts.
24. **Nitrous** (`EngineSpec.nitrous`): own slot `<vid>_n2o` (default `""` when the active engine has none, so it can be removed in a .pc), one part per
    engine variant with nitrous. Layout copied from the Gallardo `n2o_system`/`n2o_bottle`/`n2o_shot_*` parts, merged into one part:
    `mainEngine.nitrousOxideInjection: "n2o"`, `n2o {cutInRPM, minimumGear:1, addedPower (kW), purgeValves:}`, controller `nitrousOxideInjection`,
    `energyStorage n2oTank mainBottle {capacity, startingCapacity}` (bottleKg used directly as capacity; the Gallardo 10 lb bottle is 4.54),
    `mainEngine.energyStorage ["mainTank","mainBottle"]`, and one `n2o` bottle node behind the seats. Unverified: the capacity unit, that `kind`
    (dry/wet/direct_port) has no BeamNG equivalent (ignored), that the part-level `mainEngine.energyStorage` override replaces rather than merges
    (as in the Gallardo), and that a bottle with no mesh is fine.
25. **Inertia / friction**: `spec.inertia` -> `mainEngine.inertia` (flywheel included); the torque table is gross (net + friction + dynamicFriction*omega).
26. **Tyre tuning variables and track offset**: `frictionCoef`, `slidingFrictionCoef` (`$=$tiregrip*0.97`), `softnessCoef`, `noLoadCoef`, `fullLoadCoef`,
    `loadSensitivitySlope` and the tyre carcass spring rates (`$=<rate>*$tirestiffness_F`) are variable references in the pressureWheels row. Check the game accepts
    variable/`$=` values for all of them. `$trackoffset_F/R` is written as `$=<x>+(<side>)*$trackoffset_F` in the two axle-node positions only (the rest of the
    knuckle stays), which lengthens the axle-to-knuckle beams; check that large spacers do not break or deform them at spawn.
27. **rangeBox** (`transfer.lowRange`): `["rangeBox","rangebox","gearbox",1,{"gearRatios":["$rangebox_low",1],"friction":2,"dynamicFriction":0.0004,"torqueLossCoef":0.01,"defaultVirtualInertia":0.1}]`
    inserted between gearbox and transfercase (AWD) or propshaft/differential (solid-axle RWD/FWD). Unverified: the field names and ratio order (low first),
    which range is selected at spawn, and how the player switches range (vanilla has a range-shift binding / controller that we do not generate).
28. **Adaptive dampers** (`dampers.adaptive`): only a `$damp_mode_F/R` tuning variable (0 = comfort, 1 = sport) used as
    `$=$damp_bump_F*(1+$damp_mode_F*(sportScale-1))` in the damper beams; it is set in the tuning menu, not switched live. The vanilla electrics-driven
    adaptive damper approach is not implemented and unverified.
29. **Fast/slow dampers** (`<axle>.damperFastBump/Rebound`, `dampers.splitSpeed`): the damper beam gets `beamDampFast`, `beamDampReboundFast` and
    `beamDampVelocitySplit` (names taken from the vanilla examples listed above). Verify the split speed is a beam extension speed in m/s, that the
    default 0.1 m/s is sensible for beams (not wheel speed), and that fast values below the slow ones are accepted.
30. **Rising rate** (`<axle>.progressive`): a second `|BOUNDED` beam, `beamLimitSpring` only, with `shortBoundRange` at half the bump-stop distance,
    `longBoundRange` = (droop + 1 m)·MR and `boundZone` 0.04. Verify the limit spring ramps in smoothly over `boundZone` and does not add force in
    extension, and that it does not upset the bump-stop beam (same node pair).
31. **Bump stop engagement** (`<axle>.bumpStopStart`) only shortens `shortBoundRange` of the existing bump-stop beam; the hard stop of the physical
    travel then moves with it. Verify ride height and droop are unchanged.
32. **Tyre pressure offset** is added to the wheel-tab pressure before it is written to `$tirepressure_F/R`; the tyre beams scale with it
    (`wheelSideBeamSpring`). Verify very low pressures (<8 psi) do not make the tyre collapse.
33. **Not generated (analysis only)**: Ackermann, anti-dive/anti-squat, roll-centre height, motion-ratio tuning and wing angle to downforce. BeamNG's
    own aero comes from triangle `dragCoef` / `liftCoef`; the generator now calibrates both against the analysis Cd*A and downforce
    (docs/beamng.md "Aerodynamics"), but only under an assumed force law, so it can still disagree with the game.
34. **Aerodynamics**: check in game that drag matches the analysis (coast-down or top speed vs `analyseCar`), and that a spoiler / splitter / diffuser
    gives downforce (not lift) with the right axle: use the physics debug aero view or compare front/rear ride height at 200 km/h. Confirm 100% is
    q·A and the lift shape (sin 2a), and that inline `liftCoef`/`stallAngle` row options apply only to their own triangle.

### Pure EV conventions and driver aids (gap items 4 and 3)

Pure EV output uses the researched `legocar_electric_motor.jbeam` / `legocar_electric_battery_M.jbeam`
named-section convention, with native **`batteryCapacity` / `startingCapacity` in kWh**, not the legacy joule
fields shown in the earlier hybrid example. Each `electricMotor` root drives a differential carrying the complete
fixed `gearRatio`, followed by two wheel shafts. There is no fictitious generic `gearbox` device or combustion
transmission in this path.

The controller uses the official [electric motor shift logic](https://documentation.beamng.com/modding/vehicle/vehicle_system/controller/main/vehiclecontroller/shiftlogic-electricmotor/):
`vehicleController {shiftLogicName:"electricMotor", motorNames:[...], automaticModes:"PRND", defaultRegen, brakeRegenCoef}`.
Motor sections include `electricsThrottleName:"throttle"`, `electricsThrottleFactorName:"throttleFactor"`,
`maximumWantedRegenTorque` (seen in the research motor), plus `maxRegenTorque` / `regenTorque` compatibility
hints. Motor sound references `ElectricMotor_02`, with no `soundConfigExhaust`.

ESC/TCS uses the combined vanilla legacy `esc` controller and its named `esc.configurations`, not speculative
vehicleController TCS fields. Configuration field names and baseline gains come from `gallardo_esc.jbeam` and
`legocar_esc.jbeam` in the research set. Four configurations retain actual boolean `escEnabled` values; numeric
0/1 tuning variables select their sorted initial index. This also avoids treating numeric zero as false in Lua.

#### Additional Verify in game checks

29. **Pure EV controls and regen**: spawn single-front, single-rear and dual-axle variants; check PRND, reverse,
    torque reaction, rpm limiting, coasting/brake regeneration, zero regen, battery depletion/full-pack regen
    limiting and actual recharge. Confirm `maximumWantedRegenTorque` and `electricsThrottleFactorName` with the
    installed game's motor device; `maxRegenTorque` / `regenTorque` may be runtime/internal or ignored keys.
    Pack voltage is exported metadata, not a simulated voltage-dependent electrical network. Check the legacy
    hybrid joule storage fields independently; pure EVs use the native kWh fields.
30. **EV sound and multiple motors**: confirm stock `ElectricMotor_02` availability and mixing gain for two roots.
    Check that axle motor flexbodies deform locally despite sharing the engine group; there is no visual pack mesh.
31. **ESC/TCS runtime**: confirm sorted configuration indices and variable-driven `defaultConfig` on the installed
    version. Test all four modes and independent Tuning toggles, ESC strength/yaw threshold, TCS strength/slip
    threshold, zero-strength interventions and off-mode warning lamps, on both ICE and dual-motor EV designs.
    Verify `throttleFactor` reaches every EV root and the baseline yaw calibration suits each wheelbase/tyre setup.
    The local settle/drop simulator does not exercise these Lua controllers.

### Engine failure / damage conventions

`src/beamng/engine-damage.ts` maps the model's capacity envelopes to **existing native inputs**, never to runtime
counters named like damage. The distinction between `maxRPM` (damage onset) and `revLimiterRPM` (ECU cut) is
confirmed by BeamNG vehicle-systems staff in [Separate Max RPM and over-rev damage](https://www.beamng.com/threads/solved-separate-max-rpm-and-over-rev-damage.54303/).
`maxOverRevDamage` is the cumulative budget, default 1500 in the native source excerpt reproduced in
[Overrev without damage](https://www.beamng.com/threads/overrev-without-damage.52146/); it is not an rpm setting.
That historic excerpt needs rechecking against the installed game version.

- `mainEngine.maxRPM` receives the independent weakest mechanical speed (mean piston speed/TDC inertia,
  valve float, long-crank torsion). Healthy/marginal builds never receive a lower value than the old exported
  limit. `revLimiterRPM` keeps the selected ECU limit, so fitting a high limiter does not strengthen stock springs.
  Destructive mechanical setups receive the researched `maxOverRevDamage:1500` budget. Healthy builds leave
  that budget omitted exactly as before (inheriting the installed game's default). The torque table extends past both limits.
- Healthy/marginal engines retain the old torque and all existing torque/thermal damage thresholds unchanged.
  Failed configurations export their **intact** curve so the native engine can reach damage, rather than exporting
  the editor's post-destruction zero curve. Impossible configurations export zero **gross combustion** torque,
  without adding friction back, so they have no self-sustaining combustion output.
- `maxTorqueRating` / `maxOverTorqueDamage` provide a coarse load-triggered damage proxy for PCP/weak pistons,
  detonation, lean-out, bearing/oil load and belt overload. For a failed mode the rating is bounded by 90% of
  intact torque at its first failed sample, with the prior rating as an upper bound; damage budget is at most 200.
  This is **not** a native per-cylinder-pressure, knock, oil slosh or belt simulation.
- `cylinderWallTemperatureDamageThreshold`, `headGasketDamageThreshold`, `pistonRingDamageThreshold`, and
  `connectingRodDamageThreshold` are the researched Gallardo fields above. Thermal-risk overload reduces their
  heat/damage accumulation reserves; failed gasket pressure also reduces the gasket's accumulation reserve as
  a coarse fragility proxy. The numeric thresholds are **not pressure in bar**. Radiator area/coolant
  still follow actual cooling hardware. Zero cooling gets zero area and a 0.1 L residual film allowance in native
  coolant volume to avoid a zero-volume thermal calculation.
- Native turbo `damageThresholdTemperature` retains 1400 for healthy hardware and drops (bounded below at 650)
  with a failed compressor envelope. This is a thermal-risk proxy, **not** verified shaft-speed damage support.
- No `overRevDamage`, `headGasketDamage`, `pistonRingDamage`, `rodBearingDamage`, `connectingRodDamage`,
  `knockDamage`, `detonationDamage`, invented engine-block temperature key, or turbo overspeed flag is emitted.
  Direct knock, high-g starvation and belt-slip inputs are not confirmed in the local vanilla research. An export
  warning names these limitations. Retuning native boost does not recompute the source model's combustion margins.

#### Verify in game — engine failure damage

1. Check the installed version's `combustionEngine` still separates physical `maxRPM` from `revLimiterRPM` and
   accepts the 1500 `maxOverRevDamage` budget. Test stock springs/high limiter and a long inline-12 under load,
   then a money shift; compare onset rpm with the reported 250 rpm envelope, not an exact destruction time.
2. Compare healthy presets with previous exports: normal-limit driving must not incur additional damage.
   Confirm zero-g/normal oil and adequate radiator operation, and test cooling = 0 under sustained load.
3. Test weak cast pistons/high boost and undersized injectors/pump against `maxTorqueRating` / thermal damage.
   Confirm actual over-torque damage accumulation uses the intact curve and the lowered thresholds. Native modes
   may label damage differently from Coachwork's cause; generic load/thermal proxies are not exact mode matching.
4. Inspect gasket/ring/rod thermal threshold units and temperature accumulation in the installed thermal Lua.
   Check the residual 0.1 L no-cooling volume, radiator-area-zero behaviour and fan airflow at idle/road speed.
5. Check turbo thermal damage at the reduced threshold. Establish a real native shaft-speed limit, knock damage,
   oil-pan/pickup high-g starvation and supercharger belt support before adding any direct keys/controllers for them.
6. Confirm impossible zero-gross-torque engines stall / cannot propel the car, including variants with saved
   detailed dynos. Verify native repairs/reset restore the intact curve and clear accumulated damage.
#### Paint/export quality — additional Verify in game checks

32. **Palette and part paint**: change all three paint slots on a car with inherited paint, an independently
    coloured hood/rim/caliper/fixture, a two-tone roof and white/black artwork. Confirm fixed part colours and
    opaque decals stay fixed, inherited primary/secondary regions track the picker, and soft/partly opaque ink
    blends correctly. The exported finish factors are fixed by the design (palette PBR multipliers disabled);
    in-game paint sliders change colour, not the authored finish. Verify the initial `.pc` paints load. Atlas materials explicitly use UV0 (`colorPaletteMapUseUV: 0`); there is no second UV set.
33. **PBR comparison**: compare gloss, metallic, pearl, matte, satin, chrome and carbon under daylight and tunnel
    lighting with vanilla vehicles. Check clearcoat roughness, glass transparency from both sides, chrome
    reflections, rubber response and independent dim/bright light-material swaps. Carbon is currently a dark
    clearcoated finish, not a woven surface; pearl is an approximate PBR factor look, not an interference shader.
34. **Texture orientation/filtering**: inspect asymmetric text/image decals, mirrored door artwork, narrow stripes
    and chart boundaries at close range and in distant mips. Confirm `paint.color.png` and RGBA palette PNG are
    cooked/loaded correctly, with no upside-down images, texture bleeding, purple checkerboards or stale cache.
35. **Standard/High geometry**: compare L3/L4 on a strongly sculpted car; inspect smooth panel seams, crease hard
    edges, door opening/detachment and wheel clearance through steering/suspension travel. Check spawn/load
    time and frame rate with L4 (~550k raw shell triangles before panel edges and fixtures). No LODs yet.
36. **Vehicle selector**: verify 500×281 `default.png` and per-config thumbnails are not cropped or distorted on
    the installed game version. Local software previews are supersampled, but are not BeamNG-rendered images.
