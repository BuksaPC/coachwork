# BeamNG feature gaps: what Coachwork does not generate yet

Method: grep over the 794 `.jbeam` files in `coachwork-build/beamng-research/` (counts are files containing the
key; the sample is dominated by a few modded cars, so treat counts as relative), plus a grep of
`src/beamng/*.ts` and `docs/beamng*.md`. Items marked (docs) are not in the sample and come from BeamNG
documentation knowledge, not verified against a downloaded file. Effort: S under a day, M a few days, L a week or more.

Sample counts worth knowing: flexbodies 743, quads 611, collision 432, slots 376, triangles 279, props 115,
variables 94, sounds 63, pressureWheels 59, torsionbars 46, mainEngine 45, slidenodes 31, controller 27,
powertrain 24, rails 23, vehicleController 18, torsionHydros 18, camerasInternal 16, soundConfig 13,
energyStorage 11, supercharger 9, licenseplate 9, radiator 7, turbocharger 6, cameraExternal 5, cameraChase 5,
triggers 4, glowMap 4, events 4, soundscape 3, nitrousOxideInjection 2, esc 3, tcs 1.
Powertrain device types seen: shaft 62, differential 28, frictionClutch 7, rangeBox 6, manualGearbox 5,
torqueConverter 3, combustionEngine 3, torsionReactor 2, sequentialGearbox 2, dctGearbox 2, automaticGearbox 2,
electricMotor 1, cvtGearbox 1, clutch 1.

## Powertrain

| feature | what BeamNG uses | status | effort | value |
|---|---|---|---|---|
| Combustion engine, clutch, manual/auto/DCT/CVT/sequential gearboxes | `powertrain` devices `combustionEngine`, `frictionClutch`, `torqueConverter`, `*Gearbox` | done | - | - |
| Turbo / supercharger / nitrous | `turbocharger`, `supercharger`, `nitrousOxideInjection` sections | done (maps synthesized, untested in game) | - | - |
| Open/LSD/viscous/locked diffs | `differential` types, `lsd`, `viscous` | done | - | - |
| Selectable high/low range transfer case | `rangeBox` (6 files) | done (`transfer.lowRange` + `transfer.lowRatio` for AWD and solid-axle cars; controller/UI switch unverified, see beamng-format.md item 26) | - | - |
| Switchable / driver-adjustable diff lock | `differential` with `diffLock` electrics, `torsionReactor` | missing | M | med |
| Real hybrid torque-summing (P1/P2 motor) | `torsionReactor` (2 files) joining motor and engine | partial (motor curve added to engine table, no regen) | M | med |
| Pure EV (no combustion engine) | `electricMotor` + `electricBattery` energyStorage, single-speed gearbox | partial (hybrid e-axle only) | M | high |
| Multi-motor EV torque vectoring | several `electricMotor` roots, `torqueVectoring` controller (docs) | missing | L | low |
| Engine thermals: radiator fan, oil/coolant | `radiator` (7), `thermals`, `radiatorFanLoopEvent` | partial (radiator group and thermal fields, no fan model) | S | low |
| Engine damage: piston rings, head gasket, oil starvation | `mainEngine` `*DamageThreshold`, `deformGroups_*` | partial (thresholds scaled by reliability) | S | low |
| Turbo damage / overboost | `deformGroups_turbo`, `damageThresholdTemperature` (5 files) | partial | S | low |
| Fuel types incl. electric/hydrogen | `energyStorage` `fuelTank`, `electricBattery`, `n2oTank` | partial (alt fuels as scaled gasoline) | S | low |
| Manual-gearbox gear grinding / sequential shift model | gearbox `gearGrindingSFX`, `shiftLogic` (docs) | missing | S | low |
| Launch control, two-step, rev limiter | `twoStepLaunch` controller, `revLimiter*` | done | - | - |

## Chassis / suspension

| feature | what BeamNG uses | status | effort | value |
|---|---|---|---|---|
| Multi-link, double wishbone, torsion beam, solid axle, leaf | beams, `torsionbars` (46), `hydros` | done (leaf approximated) | - | - |
| MacPherson struts done properly | `rails` (23) + `slidenodes` (31) for the strut slide | done (`rails` + `slidenodes`; sim implements the slide constraint) | - | - |
| Air suspension / ride-height adjust | `hydros` on spring beams + `$springheight`, `airbag` controller (docs) | missing | L | med |
| Adaptive / switchable dampers | `variables` + `controller` `adaptiveDamper` (docs), electrics-driven `beamDamp` | partial (`dampers.adaptive`: `$damp_mode_F/R` Comfort/Sport tuning variable; no electrics-driven live switching) | - | - |
| Active aero (adjustable wing, active spoiler) | `hydros` on wing beams, slot `legocar_wing_adjustable` (3 files) | missing | M | med |
| Sway bar tuning, camber/toe/caster variables | `variables`, `torsionbars` | done | - | - |
| Steering wheel rotation | `props` func `steering`, `torsionHydros` (18) | missing (static flexbody, documented) | M | high |
| Rack steering with power steering | `hydros` `input: steering`, `powerSteering` | done | - | - |
| Rear steering (4WS) | `hydros` with `input` steering and factor on rear (docs) | missing | M | low |
| Sub-frames as swappable slots | slots `legocar_subframe_L/R` (3) | missing | M | low |

## Electronics and driver aids

| feature | what BeamNG uses | status | effort | value |
|---|---|---|---|---|
| ABS | `vehicleController` (18 files; `absSlipRatioTarget` in 14), `enableABS` on brakes | done (brakes.abs flag) | - | - |
| ESC | `esc` controller, `escEnabled`, `escThreshold`, `escThrottleReduceCoef` (7 files) | missing | M | high |
| Traction control | `tcs` controller (1 file), `vehicleController` tcs params | missing | M | high |
| Drive modes (eco/sport/etc.) | `driveModes` controller (2 files) | missing | M | med |
| Cruise control | `cruiseControl` in `vehicleController` (docs) | missing | S | low |
| Launch/shift assist, rev-match | `revMatchThrottle` (8 files) gearbox flag | missing | S | low |
| Brake bias / split | `$brakebias`, `brakeInputSplit`, `brakeSplitCoef` | partial (check bias variable) | S | low |
| Brake thermals and fade | `brakeType`, `brakeMass`, `brakeDiameter` (42), `brakeVentingCoef` (42), `thermals` | partial (disc scale only) | S | med |
| Parking brake | `parkingbrake` electrics, `parkingBrakeTorque` | missing | S | low |

## Body and damage

| feature | what BeamNG uses | status | effort | value |
|---|---|---|---|---|
| Body beams, panels, break groups, deform groups | `beams`, `breakGroup`, `deformGroup`, `flexbodies` | done | - | - |
| Collision triangles | `triangles` (279), `quads` (611) | done | - | - |
| Door/hood/trunk latches that open in play | `couplers` / `triggers` + `latch` electrics | missing (panels open only when latches break) | M | med |
| Glass break and damaged-material swap | `deformMaterialBase/Damaged` | done | - | - |
| Mirrors with fold/breakable mounts | mirror slots and flexbodies | partial (mirror meshes as fixtures) | S | low |
| Tow hitch / trailer coupling | `couplers` + `attachPoints`, `coupler` tags (docs) | missing | M | med |
| Cargo / roof racks, spare wheel slot | slots `legocar_sparewheel`, `roof_accessory`, `trunk_accessory` | partial (fixtures cover accessories) | S | low |
| Ropes / chains / winch | `ropes` (docs) | missing | M | low |
| Water damage, fuel leaks, tank puncture | `waterDamage` (4 files), `energyStorage` leak groups | missing | S | low |

## Lights and sound

| feature | what BeamNG uses | status | effort | value |
|---|---|---|---|---|
| Emissive lights via material swap | `glowMap` (4 files) with `simpleFunction` | done | - | - |
| Real light cones and flares | `props` mesh `SPOTLIGHT`, `flares` (fixtures only mention) | missing (lights glow but do not illuminate) | M | high |
| Separate L/R indicator materials | `signal_L` / `signal_R` glowMaps | partial (one indicator material) | S | med |
| Hazard, wigwag highbeam, fog, parking lights | electrics `highbeam_wigwag_L/R` (42), `lowbeam` (80), `hazard`, `fog` | partial (low/high/tail/reverse/indicator) | S | med |
| Light bars, beacons, sirens, underglow | slots `legocar_lightbar_R` (7), `beaconlight_*_bulb` (20+), `underglow_*` (9) | missing | M | low |
| Horn | `horn` electrics + sound event (docs) | missing | S | low |
| Engine sound config | `soundConfig`, `soundscape` (3), `events`, `sounds` (63), `whineLoopEvent` (14) | partial (vanilla sample names only) | M | med |
| Turbo whine, blow-off, afterfire | `whineLoopEvent`, `bovSoundFileName`, `shiftAfterFireSound` | partial | S | low |
| Wipers | `props` func `wiper` + `windshield wiper` electrics (docs) | missing | S | low |

## Interior and cameras

| feature | what BeamNG uses | status | effort | value |
|---|---|---|---|---|
| Chase, external, internal (driver) cameras | `cameraChase`, `cameraExternal`, `camerasInternal` (16) | done | - | - |
| Dashboard gauges (speedo, tacho, fuel, temp) | `props` funcs `speedo`, `tacho`, `fuel`, `temp`, `gear` + dial meshes | missing | M | high |
| Digital dash / screens | `dashboard` UI apps (docs) | missing | L | low |
| Seats, seatbelts, driver mesh | `props` driver, `seat` nodes, `refNodes` (3) | partial (check) | M | med |
| Steering wheel, pedals, shifter rotation | `props` funcs `steering`, `gas`, `brake`, `shifterAngle` | missing | M | med |
| Mirror cameras | `mirrors` section (docs) | missing | M | low |

## Wheels and tyres

| feature | what BeamNG uses | status | effort | value |
|---|---|---|---|---|
| Pressure wheels | `pressureWheels` (59), `$tirepressure_F/R` | done | - | - |
| Tyre tuning variables (tread, softness, load coefs) | `$treadCoefF/R`, `$softnessCoefF/R`, `$noLoadCoef*`, `$fullLoadCoef*` (20 each) | done (per axle `$tiregrip`, `$tiresoftness`, `$tirestiffness`, `$tireloadsens`, `$tirenoload`, `$tirefullload`; names differ from vanilla `$treadCoef` etc.) | - | - |
| Swappable wheel/tyre slots, centerlug, staggered fitment | slots `wheel_F_centerlug`, `legocar_wheelaxles_F/R` (14) | partial | S | med |
| Tyre wear, flat spots, puncture | `pressureWheels` `wearRate` and `deformGroups` (docs) | missing | M | low |
| Track width variables | `$trackoffset_F/R` (17) | done (moves the hub nodes via `$=` node positions) | - | - |

## Configs and tuning

| feature | what BeamNG uses | status | effort | value |
|---|---|---|---|---|
| `.pc` configs, info.json, paints | `.pc` `format 2`, `paints` | done | - | - |
| Tuning variables | `variables` (94 files); `$strength` (1926 refs), `$drag` (112), `$weight` (24) | done for suspension/gearing/power | - | - |
| Global `$strength` / `$drag` / `$weight` variables | `variables` on main part | partial (check) | S | low |
| Multiple factory trims, parts-library variants | several `.pc` per model | partial | S | med |
| Skins (alternate liveries) | `skin` slots and `skins` materials (docs) | missing | M | med |
| License plate slot and text | `licenseplate` (9), slots `licenseplate_F/R_*` | missing | S | med |
| UI thumbnails / preview images | `ui` assets | partial | S | low |

## Misc

| feature | what BeamNG uses | status | effort | value |
|---|---|---|---|---|
| Triggers and event links | `triggers` (4), `triggerEventLinks` (4) | missing | M | low |
| Particles on damage / scraping | `particles`, material pairs (docs) | missing | M | low |
| Jato / rocket thrusters | `jato` (3 files) | missing | S | low |
| Bot / AI tuning (traffic roles) | `info.json` `Type`, AI params | missing | S | low |

## Recommended next 10

1. Real light sources: `SPOTLIGHT` props and flares for head/tail/reverse/indicators, and separate L/R indicator glowMaps (M, high).
2. Steering wheel rotation by exporting the mesh with origin at the hub and writing the vanilla `steering` prop (M, high).
3. ESC and TCS controllers in `vehicleController` (`escThreshold`, `tcs`), exposed as config options (M, high).
4. Pure EV powertrain (`electricMotor` + battery, single-speed box, regen) as a first-class option (M, high).
5. Dashboard gauges via `speedo`, `tacho`, `fuel`, `temp` props (M, high).
6. (done) Tyre tuning variables (`$treadCoef`, `$softnessCoef`, `$noLoadCoef`, `$fullLoadCoef`, `$trackoffset`) (S, med).
7. (done) MacPherson with `rails` + `slidenodes`, replacing the approximation (M, med).
8. Hazard, fog, wigwag and parking light electrics, plus license plate slots and text (S, med).
9. Latches via `couplers`/`triggers` so doors, hood and trunk open in play (M, med).
10. (done, adaptive dampers via a tuning variable only) `rangeBox` selectable transfer case, plus adaptive dampers / active wing via `hydros` (M, med).
