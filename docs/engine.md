# Engine module (src/engine)

Public API (`src/engine/index.ts`): `engineParamDefs`, `ENGINE_PRESETS`, `simulateEngine(values) -> EngineSpec`,
`buildEngineMeshes(values, spec) -> MeshData[]`, `createEngineSound(ctx, spec, values)` (sound.ts), plus helpers
`engineDetails`, `engineMass`, `resolveCfg`, `buildFiringWaveform`.

Files: `params.ts` (sliders, with `visible()` rules), `config.ts` (typed config, layout rows, firing orders, fuels),
`sim.ts` (performance model), `geo.ts` + `build.ts` (procedural 3D), `sound.ts`, `presets.ts`.

## Conventions

Lengths stored in metres (shown in mm), volumes in litres. Hard `min`/`max` are wide; `softMin`/`softMax` and the
`warnings` array flag unrealistic designs. Cylinder count is snapped per layout (V even 2-16, flat even 2-12, W 8/12/16/18,
VR 5-8, inline 2-8); a warning says so. Rotary reports rotors as `cylinders`; `displacementL` is the nominal chamber volume.
The torque curve is **net brake torque** (what a dyno shows), 0 rpm to above `maxRPM` in 250 rpm steps. The friction
fields describe coasting / engine braking only.

## Performance model (0-D, evaluated per 250 rpm)

1. **Volumetric efficiency**: `0.97 * cam * flow * resonance * intake/exhaust factors`. `cam` is a log-gaussian around a
   cam-profile rpm (scaled by stroke) with a floor; VVT widens it, VVL takes the better of a mild and a wild cam. `flow` is
   a valve-Mach choke `1/(1+(Z/0.7)^6)` with `Z = Sp/c/(valve area ratio * Cd)` (valves, cam lift). `resonance` is a runner
   tuned to `rpm = 2040/(L+0.04)` plus a half-order bump, weighted by plenum size. Carb capacity, filter, header type,
   exhaust gas velocity (pipe diameter), cats and muffler multiply in.
2. **Forced induction**: turbo compressor flow capacity `0.26*(D/50mm)^2.1` kg/s per turbo gives a choke-limited pressure
   ratio; spool is a smoothstep of exhaust flow / capacity against an onset set by A/R (twin-scroll, sequential, compound,
   external wastegate, anti-lag move it); wastegate caps boost. Positive-displacement blowers solve flow balance
   (`blower L/rev * ratio` against engine swallowing, with slip), centrifugal is `PR-1 ~ (ratio*rpm)^2`; twincharge fades the
   blower out as the turbo spools. Compressor heating `T2` and intercooler effectiveness/pressure drop set charge
   temperature; blower parasitic power is `m cp T (PR^0.286-1)/eta`.
3. **Indicated mean pressure** `IMEP = eta_i * rho * VE * f(phi) * LHV/AFR`. `eta_i = (1 - r^(1-gamma)) * eta_rel * ignition
   * flame-speed(rpm) * tune`, with gamma 1.3 (1.35 diesel), eta_rel 0.78 (diesel 0.72, rotary 0.66, +direct injection).
4. **Knock**: required octane `90 + 4.5(r-10) + 17 ln(PR) + 0.12(T3-318K) + bore, rpm, mixture and timing terms`; if the fuel's
   RON (E85/methanol effectively higher, direct injection +) is lower, timing is retarded ~0.9 deg per point (max 18),
   costing `1 - 0.0018*theta^2`, and the reliability model penalises heavy retard. Diesel has no knock; smoke limit sets
   lambda, peak cylinder pressure is checked against block/piston/rod/crank limits.
5. **Losses**: FMEP `= f0 + f1*Sp + f2*Sp^2 + 0.03*IMEP` (valvetrain, valve count, VVT/VVL, balance shafts, dry sump, rod ratio,
   tune, diesel/rotary factors), WOT pumping, turbine back-pressure. `torque = BMEP*V/(4 pi) - P_blower/omega`.
6. **Limits & reliability**: valve float from valvetrain/springs/valves/cam, piston-speed limit from crank/rods/pistons,
   mechanical limit = min of both; reliability combines redline vs limit, peak pressure vs materials, knock retard, lean boost,
   cooling ratio (peak power vs capacity), anti-lag, tune quality.
7. **Mass** from block volume * effective density (iron/Al/CGI/Mg), crank/rods/pistons by size and material, heads by valvetrain,
   intake, exhaust, accessories, flywheel, pan, turbos, blower, intercooler. **Size** is the bounding box of the actual mesh
   (the builder is cached per resolved configuration so `simulateEngine` and `buildEngineMeshes` share one build).
   Inertia = flywheel disc + crank. BeamNG friction = FMEP at 0 rpm, dynamicFriction = slope to 6000 rpm,
   engineBrakeTorque = friction at 3000 rpm plus closed-throttle pumping.
8. **Firing order/intervals** per layout (sum 720 crank degrees; rotary lists two firings per rotor): inline, V (2/4/6/8/10/12 with
   odd-fire and cross-/flat-plane), flat, VR, W.

## Meshes

Engine-local: crank along Y, front (belt end) at -Y, bbox centred on x/y, bottom at z=0, `part: 'engine'`. Mesh names are
`engine_<group>_<material>` (groups: block, head, cover, pan, drive, bell, intake, exhaust, turbo, charge, blower). Layouts:
inline/VR/single (one bank), V/W/flat (banks at the bank angle), rotary (epitrochoid housings). Heads/covers change with valvetrain
(OHV, SOHC, DOHC, desmo, pneumatic), intake with throttle arrangement (plenum + runners, ITB stacks, carbs), headers per cylinder
(cast log, short, long, 4-2-1 equal), turbo snails with downpipes, charge piping, front intercooler or top water-air core,
top-mounted Roots/twin-screw blower, centrifugal blower, belt drive, oil pan or dry-sump tank, flywheel housing and starter.
Typical triangle count 4-20k.

## Sound

`buildFiringWaveform` turns the firing intervals into a PeriodicWave (DFT of one 720 degree cycle of pressure pulses, with header
length offsets for multi-bank engines). `createEngineSound` layers exhaust (muffler-dependent filtering), intake roar (ITB/carbs),
combustion noise, turbo whistle and blow-off/surge flutter, supercharger whine, pops (anti-lag, race exhausts) and a rev limiter cut.

## Limitations

0-D steady-state model (no transient lag besides the spool curve), no exhaust-pulse tuning beyond header class, torque table
at full throttle only, geometry is schematic (no part collisions), BeamNG's own turbo model will use `spoolFactor` loosely.
