# Drivetrain model

Code: `src/analysis/drivetrain.ts` (pure functions), UI in `src/ui/components/drivetrain-ui.tsx` and `src/ui/tabs/DrivetrainTab.tsx`, export in `src/beamng/powertrain.ts`. Every number is an estimate; BeamNG simulates the real beams, tyres and diffs.

## Options and their consequences

| Option | Effect in the model |
| --- | --- |
| Gearbox type | Per-gear mesh efficiency (manual 95.5 %, sequential 95 %, DCT 95 %, automatic 93 %, CVT 88 %; the direct gear gains up to 2.5 points, high torque multiplication loses 0.4 point per unit above 2:1), shift time (0.30 / 0.08 / 0.08 / 0.25 / 0.02 s), torque delivered during a shift (0 / 0 / 100 % / 35 % / 100 %), gearbox mass and input inertia. |
| Axle | Final drive and diff efficiency: FWD 97.5 %, RWD 96.5 %, AWD 94.5 %, minus about 0.2-0.4 point for a locking diff. |
| Clutch (manual, sequential) | Single or twin plate. Capacity defaults to 1.3x (twin 1.7x) peak **system** torque, including crank-mounted hybrid assist but excluding a separate e-axle. Wheel force is capped by capacity; below 1.05x peak torque the UI warns about slip and offers a one-click capacity fix. Twin: +3 kg, lower inertia (0.045 vs 0.06 kg m2). |
| Torque converter (automatic, CVT) | Stall speed fixes the pump capacity: the engine torque curve meets `c(nu)*w^2`, with `c(0)` set so the engine reaches the stall rpm against a stopped turbine. Torque ratio falls linearly from the stall value to 1 at speed ratio 0.85. The lock-up closes once the turbine reaches 90 % of pump speed (not in 1st of a stepped box); without it the converter keeps about 2 % slip. |
| CVT | Ratio is chosen to hold peak-power rpm inside the low/high range; launches through the converter. Its chart is one continuous force envelope and its table shows the low/high range ends, not sampled ratios presented as fake gears. |
| Flywheel | Scales engine inertia (default 1x). |
| Shift time | Overrides the type default. |

Rotating inertia: engine side (crank/flywheel x scale + clutch or converter + gearbox input) acts through the total ratio squared, the post-gearbox shafts through the final drive squared, each wheel and tyre is `0.6 m r^2` with `m = 5 + 48 r` kg. All are reflected to the wheels as an effective mass `m + sum(I (G/r)^2)`. While the clutch slips the engine inertia is not dragged along; in a converter it counts as `nu^2`. A typical 1st gear adds 30-50 % to the car's mass, top gear 5-8 %.

## Differentials and AWD

`lockTorque(spec, T)` is the cross-torque a diff holds between its outputs (capped at the input torque T):

* open: 0
* clutch LSD: `preload + ramp * T`, with separate power and coast ramps (coast 0 = 1-way, below power = 1.5-way, equal = 2-way)
* Torsen: `(TBR-1)/(TBR+1) * T`, so the torque bias ratio is constant
* viscous: 70 % of the coupling's saturation torque (`coef * 40` Nm)
* locked: T
* electronic LSD: the brake/clutch limit; torque vectoring: 1.25x that (analysis-only logic)

The bias ratio is `(T + lock)/(T - lock)`. `splitMuTraction` gives the share of an axle's traction kept with one wheel on 30 % grip. In the launch, `allocateTraction` splits the demanded force between the axles: permanent AWD holds its base split until an axle saturates, then the grippier axle may take `base ratio * weak axle force + centre lock`; on-demand drives the primary axle and the clutch capacity feeds the other; part-time splits by grip (locked). Dual-motor EVs and through-the-road hybrids keep independent axle demand paths: they do not gain an imaginary centre differential that can move motor torque to the other axle. A hybrid's engine branch and e-axle each use their own tyre radius and motor-speed limit.

## Straight-line simulation (`simulateDrivetrain`)

10 ms time steps at full throttle. Each step: engine state (rpm, wheel force) for the current gear (clutch slip floor at launch rpm in 1st, idle floor above; converter solve; CVT ratio), shift decision (up when the next gear pulls harder, at 98.5 % of redline, or at the limiter; held while traction-limited below 97 % of redline), shift as a torque interruption of `shiftTime` with the delivered share `shiftTorque`, acceleration `(F - road load)/m_eff` capped by the traction limit (`axleLimits`: peak tyre force per axle with longitudinal weight transfer and downforce, iterated), road load = `0.5 rho CdA v^2 + Crr m g`. Outputs: 0-100, 0-60 mph, 0-200, quarter mile and trap speed, a 10 Hz trace (speed, rpm, gear, g, rear share), shift events with rpm before/after, per-gear tractive force with the road-load, traction-limit and best-gear envelope curves, wheel torque, per-gear effective-mass factor and efficiency, and each gear's usable maximum with its drag/rev limiting cause.

Top speed: scan speed for the best gear that still beats the road load. It is **rev-limited** when the last gear hits the redline while still out-pulling the road load, otherwise **drag-limited**. 100-0 comes from the existing braking model (`analyseBraking`).

Ratio helper: `geometricRatios` (constant step), `progressiveRatios` (steps shrink towards top, exponent `1 + 3 p`), `gearForSpeed` (top gear for a speed at redline or at the power peak), `powerBalancedTopSpeed` (speed where peak power at the wheels equals road load, and the top gear that puts the power peak there).

The older `analysePerformance` (Summary/Chassis tabs) shares the efficiency and shift-time tables through `inputFromCar` but keeps its own simpler inertia factor; the numbers agree within about 5 % on the presets.

## BeamNG export

Exported: `converterStiffness` (from stall speed, `10 (2200/stall)^2`, an approximation), `stallTorqueRatio`, lock-up torque (0 when lock-up is off), `maxClutchTorque` (only when a capacity is set), clutch mass and inertia (twin), `gearChangeTime` (automatic, DCT), gearbox `friction` and `torqueLossCoef`, engine `inertia` x flywheel scale, diff types open/lsd/viscous/locked, Torsen as an LSD with lock ratio `(TBR-1)/(TBR+1)`, electronic LSD and torque vectoring as approximate LSDs, part-time as a locked centre, on-demand as a centre LSD with a 5/95 % base split to the primary axle, gearbox mass (twin plate). Pure-EV reducer differentials use the same native mappings; unsupported `torsen`/`ediff`/`tvec` strings are never written as BeamNG `diffType` values.

Analysis-only: manual, sequential and CVT shift times, the active control logic of the electronic diff and torque vectoring, split-grip traction figures and effective-mass factors.

Old designs: every new param has a default that reproduces the previous export (single clutch, stall 2200, ratio 1.9, lock-up on, shift time 0 = type default, friction 4, loss 0.01, flywheel 1, permanent AWD).
