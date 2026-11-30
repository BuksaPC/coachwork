# Engine module (src/engine)

Public API (`src/engine/index.ts`): `engineParamDefs`, `ENGINE_PRESETS`, `simulateEngine(values) -> EngineSpec`,
`buildEngineMeshes(values, spec) -> MeshData[]`, `createEngineSound(ctx, spec, values)` (sound.ts), plus helpers
`engineDetails`, `engineMass`, `resolveCfg`, `syncBoreStroke`, `convertFuel`, `FUELS`, and `buildFiringWaveform`.

Files: `params.ts` (sliders, with `visible()` rules), `config.ts` (typed config, layout rows, firing orders, fuels),
`custom.ts` (expert hardware controls and typed settings), `sim.ts` (sweep/metadata), `model/` (physical sub-models), `geo.ts` + `build.ts` (procedural 3D), `sound.ts`, `presets.ts`.

## Conventions

Lengths stored in metres (shown in mm), volumes in litres. Hard `min`/`max` are wide; `softMin`/`softMax` and the
`warnings` array flag unrealistic designs. Reciprocating cylinder counts are integers up to 24, including odd/unequal banks. Only
degenerate multi-bank singletons are raised to two, with a warning; the single-cylinder alias stays at one. Rotary reports rotors as `cylinders`; `displacementL` is the nominal chamber volume.
The torque curve is **net brake torque** (what a dyno shows), 0 rpm to above `maxRPM` in 250 rpm steps. The friction
fields describe coasting / engine braking only.

## Sizing, fuel and induction controls

Reciprocating engines can be sized either by total `bottom.displacement` (litres) plus `bottom.ratio` (bore/stroke), or
by the advanced bore and stroke fields. `resolveCfg` derives bore and stroke in displacement mode. The exported
`syncBoreStroke(values, mode?)` helper is intended for UI mode switches and advanced-field edits: it derives the other
pair without changing displacement. Rotary engines retain chamber volume per rotor.

Induction is a single explicit choice: naturally aspirated, single/twin/twin-scroll/sequential/compound/quad turbo,
Roots/twin-screw/centrifugal supercharger, or twincharged. The shared boost control is gauge bar; compressor size,
A/R, pulley ratio and intercooling controls appear only where relevant.

### Turbo hardware and regulation

All of these controls have help text and `visible()` rules for the seven turbo aspirations (including
twincharge), never NA, supercharger-only or pure electric engines. Existing saved values for `ind.trim`,
`ind.wastegateSpring` and `ind.controller` keep their IDs; these controls are now grouped with the basic turbo
hardware. Defaults preserve existing preset/production calibration: trim 55, cast wheel, journal bearings,
standard placement, controller on, spring 0.5 bar, no water-meth/e-assist/boost cut, atmospheric BOV.

- **Compressor trim** (`ind.trim`) is `100*(inducer/exducer)^2`, typically 42–62 (hard range 35–75 retained for
  existing designs). The nominal map scales with `sqrt(trim/55)`; map-width/speed-line headroom contributes another `(trim/55)^0.6`. The larger wheel also increases response demand. **Billet** (`ind.billet`)
  gives 4% more compressor choke capacity and a 4% reduction in response demand, with 0.15 kg less wheel mass
  per reference-size turbo. The separate compressor ceiling still bounds boost from a large turbine.
- **Turbine diameter** (`ind.turbineSize`, metres displayed in mm) is separate from the compressor inducer.
  Default **0 = matched** follows the current compressor diameter, so old presets with different wheel sizes
  remain unchanged. The turbine/compressor diameter ratio `r` is bounded to 0.35–3 for this coarse model.
  Nozzle/response demand scales as `r^1.25`; nozzle flow and expansion set back-pressure, with a residual pumping term scaling as `r^-1.4`.
  Larger wheels shift spool/torque later, retain high-rpm boost and add housing/wheel mass. Sequential and
  compound sets retain their existing relative wheel sizing, with this ratio applied to each stage.
- **Bearing** (`ind.bearing`): ball versus journal reduces response demand/shaft friction to 82% and slightly
  reduces the turbine drive loss (97%). There is no guaranteed reliability bonus: cartridge cost, clean oil
  and cooling requirements are noted in help/diagnostics.
- **Placement** (`ind.placement`): close-coupled / standard / remote rear-mount response factors are
  0.9 / 1 / 1.38. Under boost, close coupling adds up to 6 K charge heat and one point of thermal-exposure
  reliability penalty; remote piping removes up to 6 K and adds `7+0.5*turboCount` kg. This is a transport-volume/
  exhaust-energy proxy, not a transient fluid solver or a relocation of the procedural turbo mesh.
- **Regulation**: `ind.boost` (Max boost) is the electronic target, shaped by existing low/high-rpm target
  multipliers. `ind.wastegateSpring` is the mechanical floor. With `ind.controller` off, Max boost is ignored;
  boost follows the spring, with up to 8% high-rpm creep for small internal gates, ramping only above 4500 rpm.
  External gates have no creep. Targets remain limited by spool, turbine flow and compressor choke.
- **Protection** (`ind.boostCut`): gauge-pressure limit at the compressor/combined twincharge outlet, before
  intercooler pressure loss. Default 0 disables it for legacy compatibility. Above the limit the sampled point
  has zero fuel, nitrous and delivered torque, no combustion knock, and compression-only peak pressure.
  This is an algebraic protection envelope; cut/recovery oscillation and hysteresis are not time-simulated.
- **Water-meth** (`ind.waterMeth`) progressively supplies up to 22 K evaporative cooling and 6 RON-equivalent
  knock headroom under boost. The filled 3 L tank, pump and plumbing add 4.9 kg. More timing/boost can be used
  before knock; an empty tank or failed pump on a dependent tune is a diagnostic note, not a depletion model.
- **E-turbo motor** (`ind.eAssist`, kW) adds actual low-speed shaft power in watts,
  fading from 1800 to 4000 rpm as exhaust energy takes over. It adds no crank torque directly. Motor/inverter
  mass is `2+0.18*kW` kg when fitted. A **48 V minimum supply** is required; a suitable standalone supply is
  assumed if the hybrid system is absent/low-voltage. Battery depletion and electrical networking are not solved.
- **BOV routing** (`ind.bovType`, shown when a BOV is fitted): atmospheric vent versus quieter recirculation.
  This only changes exported sound; shift drivability is described in help, with identical steady WOT curves.

`EngineSpec.turbo` retains the regulated `boostCurve` and adds `flowBoostCurve` (the model's available hardware
envelope with target opened to the 5 bar parameter ceiling) for in-game target tuning. It also carries
`turboInertia`, bearing `frictionCoef`, turbine `maxExhaustPower`, controller/target/cut settings and BOV routing.
Relative shaft inertia includes the diameter-to-fifth wheel scaling. Optional scramble/timed overboost is not
implemented: no native BeamNG mechanism is confirmed in the local format research.

Trend and export coverage: `tests/engine-turbo-settings.test.ts` and `tests/beamng-turbo-settings.test.ts`.

Fuel choices are four gasoline octanes plus race gasoline, diesel, LPG, CNG, E85 and methanol. `convertFuel(values,
fuel)` preserves geometry while choosing sensible compression, injection, cam, induction and redline baselines; the
special `gasoline` destination means 95-octane pump gasoline. LPG/CNG use their gaseous stoichiometric ratios and
octane resistance, while alcohol fuels include charge-cooling and flame-speed effects.

## Multi-parameter performance model

`sim.ts` now orchestrates the sweep, mechanical diagnostics, mass/geometry, hybrid systems and export metadata.
The per-rpm solver lives in `src/engine/model/`:

| File | Physical state / responsibility |
|---|---|
| `state.ts` | Resolve geometry, valve/spring packages, component speed ratings, nominal compressor capacity |
| `breathing.ts` | Valve area-time, IVC/overlap, inlet Mach index, runner/header waves and gas-exchange restrictions |
| `induction.ts` | Compressor map, turbine nozzle and shaft-power solve, controller/bypass, charge cooling and blower work |
| `combustion.ts` | Fuel delivery, fuel-air cycle, wall/burn losses, knock phasing, smoke/pressure-limited diesel fuel |
| `friction.ts` | Chen–Flynn pressure/speed-dependent FMEP, rings/skirt/oil/valvetrain and windage |
| `point.ts` | Couple retained air, boost, combustion and pumping; return net brake torque and physical intermediates |

### 1. Breathing, timing and acoustic tuning

Intake valve diameter follows bore and the number of inlet valves (52/37/31% of bore for one/two/three inlet valves).
A named cam supplies duration at .050 inch, lift relative to bore and lobe separation; measured custom dimensions take
precedence. Effective flow area is the smaller of integrated curtain area and throat area, with discharge and duration
corrections. The inlet index is Taylor/Fukutani-style `Z = Ap / (Ai * Ci) * Sp / a`; the effective area includes `Ci`.
The quartic sonic loss becomes appreciable above roughly Z=.5; the index is based on effective area-time, not local instantaneous throat Mach. Large multi-valve heads retain flow where a two-valve head chokes.
Three-valve heads also account for their single, smaller exhaust valve.

Seat timing is estimated from checking-height duration (+40 degrees). IVC determines low-speed backflow from piston
travel and the inlet ram-speed scale. Early closing loses high-speed filling; overlap causes low-speed reversion but
recovers charge with a tuned exhaust at high speed. Intake phasing advances closing at low speed; dual phasing controls
residual gas independently. Zero phaser travel removes the benefit. Switched lift blends actual low/high profiles over
a 500 rpm window; measured VVL dimensions describe the high lobe. Named sport/race packages infer spring acceleration
reserve and supported sport lobes gain up to 12 degrees of duration; explicit measured lobes do not. A switched
race profile no longer gets a second blanket high-lobe family upgrade. Large single inlets use a 10% curtain
shrouding allowance, avoiding the old simultaneous undersizing and 16.5% curtain derate. Stock springs can lose charge before full mechanical float. High-CR,
economy, dual-phased packages include a small late-closing Miller/Atkinson retained-volume correction. None of these
filling calculations depends on the requested rev limiter.

Runner resonance is `30*a/(5*(L+.04))` rpm: a quarter-wave fifth-order intake excitation, plus a lower-order response.
Plenum volume/ITBs control coherence; short runners with long-overlap lobes can recover additional inertial ram filling.
Non-switched ITBs retain a weak upper mode at 1.35 times the reference resonance. Three-valve heads explicitly
lose filling through their single exhaust valve at high speed. Stock spring deflection starts gradually before full float.
Header primary length/diameter, collector type and equal-length pulses similarly move exhaust rarefaction tuning.
Off-resonance dips remain. Runner/throttle/carb flow restriction scales with velocity; the real boosted exhaust mass
flow separately produces a `rho*v²*K/2` pressure drop through the pipe, catalysts, DPF and muffler.

### 2. Combustion and fuel energy

`eta_Otto = 1 - CR^(1-gamma)`, with effective gamma 1.30 (SI) / 1.35 (diesel). Wall-area/volume, injection type, bore,
flame speed, rpm/burn window, phasing and build quality determine the fraction recovered as indicated work.
Every fuel retains its own LHV, stoichiometric AFR, octane and evaporation/flame properties. Injector and pump capacities
cap delivered fuel; nitrous enrichment uses the same fuel accounting. No name, reference rating or preset selects an
output correction.

Required octane depends on compression, manifold PR, charge temperature, bore, rpm, mixture and spark advance. DI fuel
cooling/intercooling reduces charge temperature; phased DI purges hot residuals, and water-meth adds evaporation and
knock headroom. Sensor-controlled retard moves combustion away from optimum phasing and costs efficiency. High rpm
eases knock but eventually limits burn completion. Diesels have no spark-knock calculation.

### 3. Friction and pumping

Chen–Flynn uses **peak firing pressure**, not an output multiplier:
`FMEP[bar] = A + .0045*Pmax[bar] + C*Sp + D*Sp²`.
The baseline and speed coefficients include valvetrain, valve count, VVT/VVL, rings, piston skirt/material, oil viscosity,
rod side load, balance shafts, accessory/pump load and build quality. Wet oil entrainment grows with crank size and speed;
dry-sump scavenging recovers high-speed windage but retains pump friction. The additional large-bore wet-sump
entrainment coefficient is reduced from .0012 to .0006: the existing Sp² film term already carries most of the
speed-dependent loss. The C/D film coefficients themselves stay unchanged and FMEP stays positive.

Turbine expansion/back-pressure above the intake manifold creates pumping loss. Pipe/substrate/muffler pressure loss
is calculated from **actual boosted exhaust flow** and deducted from IMEP as well. Blower adiabatic drive power is
subtracted from crank power. Net `T = (IMEP - FMEP - PMEP)*Vd/(4*pi) - Pblower/omega`.
Existing coast-friction/engine-brake fields remain separate from the net dyno curve, preserving BeamNG's loss handling.

### 4. Turbo shaft-power balance

The starting point was the supplied `sim.balance-model.ts` draft: its nozzle expansion and wastegate power balance,
not its target-dependent matched turbine geometry. Compressor nominal corrected choke capacity is
`.36*(D/50mm)^2.1*sqrt(trim/55)` kg/s per wheel. Corrected inlet flow, a surge boundary, an efficiency island and a
pressure-dependent choke line are compared with this engine's displacement × rpm × retained VE × charge density.
Compressor heating, intercooler effectiveness and fuel evaporation feed back into the mass balance.

At each candidate PR, turbine mass flow and representative full-load EGT (930 K diesel / 1150 K SI) supply expansion
enthalpy. Nozzle size follows turbine diameter, A/R, topology, pulse recovery and plumbing. VGT schedules nozzle area
within its travel; sequential and compound sets use effective staged nozzle/flow capacities, while twin/quad sets split
flow across the installed wheels. Bearing drag and e-assist are shaft watts, not crank-torque bonuses. A bounded 20-step
power solve plus an 18-step choke solve finds available boost; the wastegate bypasses surplus shaft work. The compressor
and turbine powers are exposed for balance checks. A smaller engine supplies less exhaust flow to the same wheel, so it
spools later, but reaches compressor choke later too.

Road control limits trapped air per cycle, yielding a broad torque plateau; it does not specify a power-peak rpm. Its
map/speed reserve depends on the named hardware package and requested boost (especially compact frames); race fuel uses
the unrestricted speed-line assumption. This **inferred ECU policy** is an approximation, not a claim that fuel changes
compressor geometry. The optional internal hardware-envelope evaluation bypasses these road reserves for BeamNG tuning.
High-speed taper comes from corrected flow, shaft work and back-pressure. The road speed-line envelope is
curved (`sqrt(1-((PR-1)/3.5)^2)` of reserved corrected choke flow) rather than an almost rectangular flow ceiling.
Sequential road sets reserve 28% of their combined nominal flow for transfer/plumbing and speed-line headroom;
high-boost switched-lobe road packages can use up to 16% more of the base speed reserve. These are explicit
inferred control policies, not changes to compressor hardware; race and hardware-envelope queries bypass them. Existing explicit low/high boost targets,
controller-off spring pressure, high-speed internal-gate creep and boost-cut behavior remain intact. `spool` is a bounded
flow/shaft-response metric, not elapsed seconds or a fixed spool rpm.

### 5. Superchargers

PD inlet volume/revolution × drive ratio × speed × ambient density gives supplied **mass**, which is compared with
the engine’s actual per-point air demand, not a fixed .95 VE. Eight damped pressure/leakage/charge-temperature
iterations close the balance after intercooling; a bypass caps requested boost. Falling engine VE therefore recovers
manifold pressure rather than artificially losing blower boost. Roots efficiency includes displacement/surface-leakage
effects; internal-compression twin-screw efficiency is .78 with less pressure/low-speed leakage. Centrifugal pressure rise follows shaft speed squared and its
flow envelope. Actual charge mass, PR, temperature and adiabatic efficiency determine crank drive power. Twincharge
fades the PD contribution as turbine response takes over. There is no blanket supercharger power multiplier. A PD blower’s pressure head without a driven turbine also
reduces low-speed hot-residual reversion in the knock model; compression/boost/charge-temperature octane demand remains.

### 6. Diesel and mechanical limits

Diesel fuel is bounded by available air / minimum smoke AFR (rail pressure affects atomisation), injector/pump delivery
and a 220 bar combustion-pressure governor. Compression pressure alone can still exceed that governor on an extreme
design. The inferred injection schedule allows low-compression VGT common-rail packages to use up to 15% more oxygen
than the .72 equivalence-ratio base schedule, while larger low-temperature bowls require additional excess air for mixing.
VGT is a hardware-package/ECU-policy proxy, not an added mechanical efficiency multiplier. Both smoke and PCP caps
remain independent and unchanged. Injection/mixing completion contracts with piston speed and only a sublinear
bore correction: `window = 16.45*(.085/bore)^.4 m/s`, avoiding the previous double size penalty on long-stroke truck
engines. Low-speed heat-release phasing still recovers common-rail efficiency. The detailed Wiebe/p*dV solver shares
only the oxidation half of that combined mixing/late-work envelope (`sqrt(completion)`), because it already
integrates late expansion work; it never consumes fast-model torque. Block/piston/rod/crank material pressure envelopes and weakest-component piston-speed ratings
remain independent diagnostics. Failure envelopes below now make destructive configurations lose their dyno output;
the old warning strings and every existing parameter ID are retained.

### Debugging and performance

`EngineSpec.debug` is additive/optional in the contract and populated for the fast ICE sweep. Each sample carries rpm,
VE, gauge boost bar, AFR (0 for fuel cut), spark retard degrees, FMEP bar, inlet Mach index, IVC degrees, cylinder pressure,
air kg/s, pumping/back-pressure bar, and compressor/turbine watts. `engineDetails()` retains its previous fields and adds
Mach/AFR/IVC to its point results. EV and detailed-cycle interfaces are unchanged.

The solver has fixed iteration bounds, no I/O and no engine-specific lookup. The report benchmarks a warmed turbo sweep;
the sensitivity suite also enforces a mean <5 ms interactive budget. Geometry/mass caching is unchanged.

## Production validation

All 55 hardware fixtures and all preset inputs/reference outputs remain unchanged. Added power-peak speed metadata for
the first twelve comes from the existing production table; the 12% rpm check is now applied to **all** 55 engines, not
just the second set's turbo/diesel rows. Tolerances remain ±10% kW/Nm, >85% torque throughout the supplied band, and ±12%
power-peak rpm. The original five first-set plateau samples (start+250 rpm) are separately retained.

Round 2 raises the hardware result from **210/245 to 219/245**, with **41/55 engines passing every reported check**.
Nine healed checks were removed from `KNOWN_GAPS`: peak-power speed for 2JZ, K20C1, S58, EA288, EA211 and 3S-GTE;
Power Stroke torque; LS7 power and peak-power speed. No new gaps were added. All 23 combustion presets stay within
±10% of both original references with no warnings. **No fixture/preset inputs, hardware data, or tolerances changed.**

The remaining 26 checks stay explicit expected failures, including regulation-capped kei turbos, compact-engine
factory output limits/ECU schedules, the large truck diesel, some turbo peak speeds and the small Roots-blower torque
gap. The supplied hidden engines were described only by class; this report does not claim to have tested that hidden set.
Generic regression coverage in `tests/engine-round2.test.ts` checks valve geometry, flow-dependent taper, PD inlet mass
conservation and adiabatic drive work, relative Roots/screw losses, diesel oxygen use and truck mixing completion.

Reproduce the complete table and timings without importing the AudioWorklet entry point:

```sh
node --experimental-transform-types --import ./scripts/engine-node.mjs scripts/engine-validation.ts
npx tsc --noEmit
npx vitest run --configLoader runner
```

The runner loader avoids Vite writing its bundled config through a shared/read-only `node_modules` symlink. No dev server
or Playwright is needed. `--gaps` on the report prints the remaining check names as JSON, but never edits tests.

### Final real versus model table

| Engine | Real kW/Nm | Model kW/Nm | Error % kW/Nm | Peak rpm real/model | Band minimum | Gaps |
|---|---:|---:|---:|---:|---:|---|
| Toyota 2JZ-GTE 3.0 I6 (US Supra) | 239/427 | 241/429.4 | 0.8/0.6 | 5600/6000 | — |  |
| Honda K20C1 2.0T (Civic Type R FK8) | 228/400 | 242.2/415.8 | 6.2/4.0 | 6500/6000 | — |  |
| Mazda SkyActiv-G 2.0 (MX-5 ND2) | 135/205 | 128.6/215.9 | -4.7/5.3 | 7000/6250 | — |  |
| Ford 5.0 Coyote Gen 3 (Mustang GT 2018) | 343/569 | 340.8/525.8 | -0.6/-7.6 | 7000/6750 | — |  |
| BMW S58 3.0 twin-turbo I6 (M3 Competition) | 375/650 | 407/663.7 | 8.5/2.1 | 6250/6750 | — |  |
| Porsche 4.0 flat-6 (992 GT3) | 375/470 | 395.7/462.8 | 5.5/-1.5 | 8400/8750 | — |  |
| VW 2.0 TDI EA288 150 PS | 110/340 | 116.4/350.8 | 5.8/3.2 | 3500/3750 | — |  |
| Mercedes-AMG M139 2.0T (A45 S) | 310/500 | 287.1/478.1 | -7.4/-4.4 | 6750/6250 | — |  |
| Lamborghini 5.2 V10 (Huracán EVO) | 470/600 | 442.7/588.5 | -5.8/-1.9 | 8000/7750 | — |  |
| Nissan VR38DETT 3.8 V6 (GT-R 2017) | 419/632 | 382/586.4 | -8.8/-7.2 | 6800/7000 | — |  |
| Honda F20C 2.0 (S2000 AP1) | 177/208 | 161.2/221.8 | -8.9/6.6 | 8300/7750 | — |  |
| Toyota 1GD-FTV 2.8 diesel (Hilux) | 150/500 | 135.2/470.1 | -9.9/-6.0 | 3400/3250 | — |  |
| VW 1.4 TSI EA211 150 PS I4 | 110/250 | 112.5/239.4 | 2.3/-4.2 | 5500/5000 | 89.0% |  |
| Ford 1.5 EcoBoost 182 PS I4 | 134/240 | 132.9/268.6 | -0.8/11.9 | 6000/5250 | 100.0% | Nm, rpm |
| Peugeot EB2DT 1.2 PureTech 110 I3 | 81/205 | 109.8/191.1 | 35.6/-6.8 | 5500/6000 | 86.2% | kW |
| PSA/BMW EP6DTS 1.6 THP (Mini Cooper S R56) | 128/240 | 128.8/253.9 | 0.6/5.8 | 5500/5250 | 99.1% |  |
| Hyundai Gamma 1.6 T-GDI (Veloster Turbo) | 150/265 | 141.2/257.2 | -5.9/-2.9 | 6000/5750 | 91.8% |  |
| Hyundai Theta II 2.0 T-GDI (Sonata 2011) | 204/365 | 197.9/333.8 | -3.0/-8.5 | 6000/6500 | 86.2% |  |
| GM LNF 2.0T (Cobalt SS) | 191/353 | 204.1/359.2 | 6.9/1.8 | 5300/6250 | 95.0% | rpm |
| Mazda SkyActiv 2.5T (CX-9) | 170/420 | 215.9/404.7 | 27.0/-3.6 | 5000/6000 | 90.7% | kW, rpm |
| BMW B58 3.0T I6 (M340i) | 275/500 | 261.7/511.3 | -4.8/2.3 | 5500/5750 | 94.1% |  |
| Audi 4.0 TFSI twin-turbo V8 (RS6 C7) | 412/700 | 400.1/698.5 | -2.9/-0.2 | 6000/6500 | 91.6% |  |
| Porsche 996 Turbo M96/70 flat-6 | 309/560 | 323.5/515.8 | 4.7/-7.9 | 6000/6750 | 89.4% | rpm |
| Toyota 3S-GTE 2.0T (ST205 Celica GT-Four) | 183/304 | 172.9/280.6 | -5.5/-7.7 | 6000/6500 | 91.4% |  |
| Nissan SR20DET 2.0T (S15 Silvia) | 184/275 | 168.5/274.6 | -8.4/-0.1 | 6400/6750 | 96.4% |  |
| Nissan RB26DETT 2.6 twin-turbo I6 | 206/363 | 218/333.2 | 5.8/-8.2 | 6800/7500 | 89.5% |  |
| Subaru EJ257 2.5T (WRX STI 2008) | 227/393 | 224.4/371.7 | -1.1/-5.4 | 6000/6250 | 93.7% |  |
| Suzuki K6A 660 turbo I3 (Jimny JB23) | 47/103 | 60.7/80.9 | 29.1/-21.5 | 6000/7500 | 74.7% | kW, Nm, band, rpm |
| Honda S07A 660 turbo I3 (S660) | 47/104 | 57.2/85 | 21.7/-18.3 | 6000/7000 | 78.9% | kW, Nm, band, rpm |
| Mercedes OM651 2.1 diesel (C220 CDI) | 125/400 | 124.9/394 | -0.1/-1.5 | 3800/3750 | 95.2% |  |
| PSA DW10 2.0 HDi 136 hp | 100/320 | 111.5/323 | 11.5/0.9 | 4000/4000 | 99.4% | kW |
| BMW M57 3.0d I6 (330d) | 170/500 | 171/511.6 | 0.6/2.3 | 4000/3750 | 100.0% |  |
| Ford 6.7 Power Stroke V8 diesel (2011) | 291/997 | 278.6/1041.2 | -4.3/4.4 | 2800/3000 | 100.0% |  |
| Volvo D13K500 12.8 diesel I6 (truck) | 368/2500 | 331/2098.5 | -10.1/-16.1 | 1600/1750 | 58.7% | kW, Nm, band |
| BMW S65B40 4.0 V8 (M3 E92) | 309/400 | 332.9/434.1 | 7.7/8.5 | 8300/8250 | — |  |
| BMW S85B50 5.0 V10 (M5 E60) | 373/520 | 407.2/556.4 | 9.2/7.0 | 7750/8000 | — |  |
| Honda B18C 1.8 Type R (USDM) | 145/178 | 138.1/192.5 | -4.8/8.1 | 8000/7500 | — |  |
| Honda F22C1 2.2 (S2000 AP2 USDM) | 177/218 | 160.5/236.2 | -9.3/8.3 | 7800/7250 | — |  |
| Porsche 997.1 GT3 3.6 flat-6 (M97/76) | 305/405 | 290.7/365 | -4.7/-9.9 | 7600/8250 | — |  |
| Yamaha YZF-R1 (2009) 998 cc crossplane I4 | 133/115 | 138.3/105.8 | 4.0/-8.0 | 12500/13000 | — |  |
| Ducati 1098 V-twin desmo | 119/122 | 109.9/112.2 | -7.6/-8.0 | 9750/10000 | — |  |
| Honda K24Z 2.4 I4 (Accord 2008) | 132/218 | 121.6/226.2 | -7.9/3.8 | 6500/5750 | — |  |
| Toyota 2AR-FE 2.5 I4 (Camry 2010) | 133/232 | 127.5/238.8 | -4.1/2.9 | 6000/5750 | — |  |
| Nissan VQ35DE 3.5 V6 (350Z 2005) | 214/371 | 216.6/339.4 | 1.2/-8.5 | 6200/6500 | — |  |
| GM LS1 5.7 V8 (Corvette C5 1997) | 257/475 | 271/524.6 | 5.4/10.4 | 5600/5500 | — | Nm |
| Chrysler 5.7 Hemi V8 (Charger R/T 2009) | 276/535 | 269.6/517.5 | -2.3/-3.3 | 5000/5500 | — |  |
| VW Type 1 1600 dual-port flat-4 (carb) | 44/108 | 43.1/113.8 | -2.0/5.4 | 4400/4250 | — |  |
| Mercedes M113K 5.5 SC V8 (SL55 AMG) | 350/700 | 381.5/695.7 | 9.0/-0.6 | 6100/6000 | — |  |
| Ford 5.4 Shelby GT500 V8 (Roots TVS 2300) | 373/651 | 343.7/675.9 | -7.9/3.8 | 6000/5500 | — |  |
| Audi 3.0 TFSI supercharged V6 (S4 B8) | 245/440 | 265.7/426.4 | 8.4/-3.1 | 5800/6500 | — | rpm |
| Mercedes M271 1.8 Kompressor I4 (C200K) | 120/240 | 130/212.5 | 8.3/-11.5 | 5500/6000 | — | Nm |
| Subaru FA24 2.4T flat-4 (WRX 2022) | 202/350 | 199.6/389.9 | -1.2/11.4 | 5600/5500 | 100.0% | Nm |
| GM LS7 7.0 V8 (Corvette Z06 C6) | 376/637 | 356.1/611 | -5.3/-4.1 | 6300/6000 | — |  |
| Audi 2.5 TFSI I5 (RS3 8V) | 294/480 | 283.5/463.3 | -3.6/-3.5 | 6000/6500 | 85.7% |  |
| Ford 3.5 EcoBoost V6 (F-150 2017) | 280/637 | 334.1/569.1 | 19.3/-10.7 | 5000/6000 | 89.3% | kW, Nm, rpm |

**Hardware checks: 219/245 (89.4%)** (five first-set plateau checks are additional).

### Preset sweep

All 23 combustion presets retain their original inputs and references (kW/Nm and relative error):

```text
OK i3_turbo_1_0 91.9/196.8 8.1/-1.6%
OK i4_na_1_6 98/159.1 8.9/2.6%
OK i4_na_highrev_2_0 169.7/227.9 9.5/6.0%
OK i4_turbo_2_0 175.1/354.4 -2.7/-4.2%
OK flat4_turbo_2_5 225.2/384.4 2.4/-1.4%
OK i6_twinturbo_3_0 266.4/514.3 -6.5/2.9%
OK v6_na_3_5 230/377.2 9.5/4.8%
OK v6_twinturbo_3_0 316.9/576.3 5.6/4.8%
OK v8_cross_5_0 323.7/568.8 7.9/7.3%
OK v8_pushrod_6_2 344.8/591.5 7.8/3.8%
OK v8_supercharged_6_2 492.8/792.8 -5.2/-9.9%
OK v8_flat_tt_4_0 514.6/765.8 -2.9/-0.5%
OK v8_flat_na_4_5 436.1/523.2 3.8/-3.1%
OK v12_na_6_5 576.4/726.9 2.9/5.3%
OK rotary_1_3 191.9/315.2 -6.8/7.2%
OK w16_quad_8_0 1072.6/1758.3 -2.5/9.9%
OK i4_diesel_2_0 110.1/329.3 0.1/-3.1%
OK i6_diesel_3_0 179.2/547.7 -8.1/-2.2%
OK v8_diesel_4_4 258/792.8 3.2/4.3%
OK i6_truck_diesel_6_7 329.8/1414.6 9.9/8.8%
OK i4_mild_hybrid_1_5 113.7/238.5 -1.1/-4.6%
OK i4_full_hybrid_2_0 101.8/203.8 -7.5/7.3%
OK i4_plugin_hybrid_2_0 183.2/392.8 -8.4/-1.8%
Mean turbo simulateEngine: 0.402 ms
```

Verification: `npx tsc --noEmit && npx vitest run --configLoader runner` passed: **28 files, 982 passing tests
and 26 explicit expected failures** (1008 total). Detailed dyno, sensitivity, turbo settings and BeamNG export
checks are included. No dev server or Playwright was run.

## Hybrid systems

`hybrid.kind` selects none, 48 V mild, full, or plug-in hybrid. Placement is crank/gearbox input (P2), front e-axle,
or rear e-axle; mild systems are always crank-mounted. Motor power, torque and maximum rpm form a constant-torque then
constant-power `motorTorqueCurve`. Battery capacity, voltage and chemistry determine pack mass; usable capacity gives
EV range (zero for mild systems). Regen and assist/balanced/charge/EV strategies are retained, and combined output is
reported as `systemPeakKw`/`systemPeakNm`. ICE `peakPower` and `peakTorque` stay combustion-only so BeamNG can combine
the two devices without double-counting.

The strategy sets a real assist map: `assistScale` is the share of the motor curve available at full throttle (max assist
100 %, balanced 82 %, charge-sustaining 55 %, EV priority 75 %), limited so the usable battery window (mild 25 %, full 40 %,
plug-in 60 %) sustains 30 s of full assist. `assistTorqueCurve` is the motor curve times that scale; the chart, 0-100
analysis, economy and BeamNG export all use it. System peak power is taken from the motor torque curve (an unreachable
rating such as 800 kW / 20 Nm / 2000 rpm adds only the few kW it can reach and warns "rated power is not reached"). An
e-axle motor carries its own mass (`9 + 0.13 kW + 0.015 Nm`, the crank motor estimate is lighter) placed at its axle in the
export. Pack current is P / V: warnings above 1000 A (amber) and 1500 A (red), and inverter/cable mass grows by 2 g per amp.
Electric (pure) induction motors lose up to 12 % constant power toward maximum speed; PMSM does not.

Crank/P2 systems add a motor disc between block and bellhousing, an inverter with cooling fins, and amber/orange HV
cabling to the actual mesh bounds. E-axle motors are packaged by the chassis rather than on the engine assembly.

## Meshes

Engine-local: crank along Y, front/timing/belt end at -Y, bellhousing/gearbox end at +Y, bbox centred on x/y, bottom at
z=0, `part: 'engine'`. `EngineSpec.size` is computed from these final mesh bounds, including P2 hardware. Mesh names are
`engine_<group>_<material>` (groups: block, head, cover, pan, drive, bell, intake, exhaust, turbo, charge, blower,
hybrid motor/inverter/cable). Layouts:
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

0-D steady-state model (no transient lag besides the spool curve), exhaust/runner tuning is an empirical resonance approximation rather than a gas-dynamics solver. Torque tables are
full-throttle sweeps, geometry is schematic (no part collision solver), and the exported spool factor is a response hint,
not a transient turbine simulation. Reference consumption and emissions/vacuum diagnostics are comparative estimates,
not vehicle-specific cycle or laboratory predictions.


## Detailed hardware controls (round 3)

The extra controls live in `custom.ts` and are merged into `engineParamDefs` in subsystem order. Expert controls are
`advanced`; fuel-, layout- and hardware-dependent controls use `visible()`. Inactive cam/rod controls retain saved values
but have no effect until their custom mode is selected. Rotary engines ignore reciprocating rod/piston/cam controls;
diesels ignore spark coils, knock sensing and nitrous. Defaults preserve the common production calibration, not a
per-preset correction multiplier. The V12 uses 46 mm intake runners and the plug-in turbo preset uses 1.4 bar boost.
Every preset is tested against both reference peaks and an empty warning list.

### Bottom end and rotating assembly

- `bottom.crankPreset`: standard is the entered/derived stroke, stroker multiplies it by 1.10, destroked by 0.90.
  Bore stays fixed, so swept volume, mean piston speed, crank mass, torque and rpm capability follow the actual stroke.
  This is applied once during resolution; it never compounds when a design is rebuilt.
- `bottom.customRod` / `bottom.rodLength`: normal mode derives rod length from deck minus half-stroke minus piston
  compression height (`32 mm * bore/86 mm`). Explicit rods require that same stack height; the deck grows if needed,
  enlarging block mass and the visible block. A short stack in an existing tall deck warns that a taller piston is needed.
  `rodRatio = rodLength/stroke`. Longer rods increase TDC dwell (small high-speed filling benefit), reduce side-loading
  friction and raise the piston-speed/material rpm limit. Mean speed is still exactly `stroke*rpm/30`; it is not falsely
  reduced by fitting a longer rod. `engineDetails.peakPistonSpeed` uses the first-harmonic slider-crank estimate
  `stroke*pi*rpm/60 * sqrt(1 + (1/(2*rodRatio))²)`.
- `bottom.pistonType`: full-skirt/slipper/racing scale piston mass by 1/.90/.83 and skirt-related FMEP by 1/.96/.93.
  `bottom.pistons` still selects material/strength independently. `bottom.ringTension` scales friction by
  `1 + .14*(tension-1)`; very low tension reduces sealing/protection reliability. Existing crank/rod/piston materials
  retain their independent mass, mean-speed and peak-pressure limits. Rod mass also follows rod length.
- Balance shafts add mass and .04 bar baseline FMEP, with a small durability benefit from smoother running.
- `misc.flywheel` adds disc inertia `0.5*m*(.145 m)²`, never dyno power. `misc.lightPulley` removes 0.8 kg and
  .002 kg·m²; neither changes steady-state torque. The front pulley and blower pulley geometry reflect the selected hardware.

### Cam lobes, VVT and VVL

`top.customCam` enables separate `top.intakeDuration` and `top.exhaustDuration`, both crank degrees at 0.050 inch lift.
Their mean selects the continuous cam family index `(meanDuration-192)/30`, clamped to 0..4.5. More duration closes the inlet later, shifting useful ram filling upward and increasing low-speed backflow. The standard economy/road/sport/race/extreme selector remains
available when custom lobes are off. Duration measurements at this checking height are not advertised seat durations.

- `top.lsa`: signed overlap at the checking height is `(intakeDuration+exhaustDuration)/2 - 2*LSA`. More overlap reduces
  low-speed trapped charge, vacuum and combustion stability; idle speed rises by 3 rpm per positive overlap degree.
  At high rpm the reversion penalty fades. Negative overlap does not imply reverse exhaust flow.
- `top.lift`: effective curtain area grows with lift until the throat becomes the limit. The float limit falls with the inverse square root
  because lift increases spring acceleration demand. Existing soft/stock/stiff/race springs scale the float limit;
  desmo/pneumatic mechanisms retain their corresponding limits.
- `top.vvtRange`: scales actual closing/overlap travel and residual-gas recovery relative to 40 crank degrees;
  zero range means no useful phasing, even with a phaser fitted. OHV/rotary controls remain inactive.
- `top.vvlRpm`: chooses the actual mild/wild transition, with a smooth ±250 rpm crossover rather than selecting the best
  lobe independently at every sample. A poorly chosen switch point therefore costs torque.
- `engineDetails` includes overlap, idle vacuum depression (kPa below ambient) and a dimensionless comparative emissions
  index. Overlap increases unburned-fuel losses and part-load BSFC. Diesel vacuum is zero; the emissions index is only
  a trend proxy combining cam residuals, richness and treatment, not a specific pollutant mass measurement.

### Intake and exhaust

- Existing runner length tunes `2040/(length+.04)` rpm with a half-order resonance. Plenum volume damps the resonance
  when far from a displacement-matched volume; ITBs have no common plenum. `intake.runnerDiameter` controls velocity
  and quadratic restriction (`velocity²`, hence diameter⁻⁴). The loss ratio is normalised to the established 40 mm
  production runner model. Oversized runners also lose a little low-speed velocity benefit. Runner mass and visible
  tube diameter track the hardware. `intake.throttleDiameter` applies the same restriction principle to throttle area
  (one area per cylinder for ITBs), referenced to 72 mm for compatibility with existing calibration.
- `intake.manifold` is active only on a shared-plenum V8: dual-plane gains 4% at low speed and gradually trades it for
  a 6% high-speed loss. A partition is visible in the manifold. `intake.stacks` adds flared stack lips and 1.8% filling
  through improved entry recovery, on ITBs/carbs only. Paper/foam/cone/open filters retain progressively less restriction.
- `intake.temperature` sets ambient charge temperature in °C. `intake.coldAir` ducts reduce inlet temperature by 8 K.
  Density follows the ideal gas law, and compressor heating/knock follow the new temperature too.
- `exh.primaryLength` and `exh.primaryDiameter` tune a reflected rarefaction around
  `5000*(.55 m/length)^.65*(diameter/.04 m)^1.3` rpm. Shorter/larger primaries favour higher rpm; long/narrow ones favour
  midrange, with filling falling above the tuned band. Tubular primary mass and geometry follow both dimensions.
  Cast logs ignore these tubular-header controls.
- `exh.collector`: 4-1 uses a narrow high-speed resonance; 4-2-1 and tri-Y broaden it and shift its centre to .85/.80 of
  that rpm. Meshes show individual converging primaries or paired secondary tubes (tri-Y changes pairing). Collectors
  and primary diameter also change pulse decay in the generated sound waveform.
- `exh.crossover`: X-pipe gives a high-speed scavenging benefit (up to 2.5%) and blends unequal-bank pulses strongly;
  H-pipe gives up to 1.8% low/midrange benefit and milder pulse blending. Single-bank engines ignore this setting.
  Both have explicit joining pipes. Header length changes bank pulse delay and primary length/diameter change tonal decay (cast logs ignore the tubular-primary controls).
- Existing exhaust pipe diameter controls velocity/back-pressure; mufflers impose stock/sport/straight/open flow losses
  and sound filtering. `exh.catType` selects OEM/high-flow/no substrate; at each existing catalyst count, high-flow
  carries .35 of the OEM filling penalty and no substrate removes it. `engineDetails.points[].backPressureBar` includes
  turbine pumping plus a quadratic exhaust restriction estimate using catalyst and muffler loss coefficients. The VE
  penalties already account for this pumping loss; the diagnostic is not subtracted a second time.

### Fuel delivery, ignition and diesel

- `fuel.injectorSize` is cc/min per injector at a 3 bar differential, with an 85% duty ceiling. `fuel.injectorCount=0`
  chooses one per cylinder or two staged injectors per rotor; a positive count is rounded to an integer. Carburettors
  ignore injector controls but still need pump capacity. Flow scales with `sqrt(fuel.pressure/3 bar)` (direct-injection
  flow is a rated liquid-equivalent metering capacity, not an assertion that its rail operates at 3 bar).
- `fuel.pump` is total L/h. Metering volume is converted to fuel mass using gasoline .745, diesel .835, E85 .785,
  methanol .792 and LPG .54 kg/L; CNG metering uses a .72 kg/L liquid-equivalent reference and consumption stays in kg.
  Delivered fuel is limited by the lesser pump/injector capacity, including power-map and nitrous fuel demand. Torque
  is hard-capped by delivered/demanded fuel, with a lean-delivery warning and reliability penalty. It never gains power
  by inventing unlimited lean fuel. `fuelDelivery` and `fuelFlowKgS` are available per rpm in `engineDetails`.
- `fuel.lambda` multiplies WOT lambda relative to existing richness: actual spark lambda is `lambda/mixture`, and
  WOT AFR is `fuel.stoichiometricAFR*lambda/mixture`. Diesel uses an additional baseline equivalence ratio .78.
  Rich mixtures cool/protect knock, improve power to about phi 1.15, then lose power; fuel use rises. Lean targets
  reduce available heat release and knock margin. The BSFC computation uses actual fuel mass and brake output.
- Existing `fuel.timing` controls spark advance relative to MBT. `ignition.knockSensor` enables protective retard;
  disabling it eliminates that retard but applies unprotected-knock warnings and a substantial reliability cost.
  `ignition.coil` models distributor/wasted-spark energy falloff at high rpm/boost versus coil-on-plug stability. Distributor/coil-pack hardware and leads reflect the coil choice; metering hardware shows injector count and size.
- Diesel `diesel.railPressure` improves atomisation/filling and raises metering capability with square-root pressure
  scaling relative to 1800 bar. `diesel.timing` offsets injection phasing; near +2° is optimal, large advance/retard
  costs efficiency. `ind.vgt` reduces turbo onset and improves response (`diesel.vgt` remains a compatibility alias).
  `diesel.egr` is part-load EGR, reducing the
  comparative emissions index at a small cruise efficiency cost; it is closed at WOT. `diesel.dpf` reduces the index
  and adds mass, back-pressure/filling loss and a regeneration fuel-use allowance, plus an explicit filter canister; VGT actuators and EGR pipes/coolers also appear when fitted.

### Boost, nitrous and ECU

- Existing compressor inducer diameter sets flow and visible turbo size. `ind.trim` scales flow capacity by
  `sqrt(trim/55)` and increases spool demand; larger wheels need more exhaust energy. Turbine A/R trades onset against
  high-speed swallowing. External wastegates improve flow/control. `ind.wastegateSpring` is the spring floor; with
  `ind.controller` off, boost is the lesser of spring and existing max-boost setting. With it on, `ind.lowBoost` and
  `ind.highBoost` are target/max-boost multipliers at 2000 and 6500 rpm, smoothly interpolated between them and bounded
  below by spring pressure. Actual boost remains compressor-flow-limited; target boost is not guaranteed boost.
- Intercooler type, size and `ind.icEfficiency` determine heat rejection and pressure loss; size also changes core mass
  and visible dimensions. `ind.chargeVolume` changes pipe dimensions/mass and exported response/spool factor, not steady
  compressor power. Existing BOV relieves lift-off surge; disabling it adds a wear penalty and changes lift-off sound.
  Anti-lag improves onset/response but adds thermal wear, life penalties and a warning. Blower pulley ratio drives actual
  blower flow/boost, drive power and pulley diameter, not just a torque multiplier.
- `nitrous.kind` supports none/dry/wet/direct_port. `nitrous.shotKw` is rated added crank power (hp × .7457 converts to kW),
  and `nitrous.minRpm` gates it at WOT up to redline. Added torque is `shotKw*1000/omega`; fuel shortfall and protective
  retard derate the shot. Dry delivery uses main injectors (2% distribution loss), wet/direct-port have dedicated fuel
  nozzles but share pump capacity. Extra fuel assumes 30% brake efficiency. Nitrous increases cylinder pressure/knock
  demand and reduces reliability; poor timing/enrichment produces a detonation warning. Direct-port has lower mixture
  maldistribution risk. The simulated WOT curve includes the active shot; consumers must not add it a second time.
- `nitrous.bottleKg` adds fill/shell mass and changes bottle size, not instantaneous power. `EngineSpec.nitrous` contains
  kind, rated shot, fill and activation rpm. `engineDetails.nitrousDurationSeconds` estimates continuous duration from
  `.00065 kg/s per kW` nitrous draw. Bottle, valve, solenoids, nozzle and individual port lines are explicit meshes.
- `ecu.limiter` exports hard/soft/time. Hard cuts torque at `maxRPM`, soft rolls it off near redline, time-cut retains an
  8% average firing duty after the limit. This is a steady-state duty proxy, not a time-stepped ECU. Existing redline
  sets rated rpm; maxRPM includes a 3% (at least 150 rpm) overspeed margin, rounded to 50 rpm. Launch control rpm is
  clamped to redline and exported in `EngineSpec.ecu`; it does not alter a fully loaded running dyno sweep.
- `ecu.map` selects eco/normal/sport WOT command envelopes .85/1/1.03 with corresponding fuel demand. All three ECU maps
  are exported as multipliers relative to the active curve, preventing double scaling. Build/tune quality affects
  combustion efficiency, friction, knock uncertainty and durability independently of maps.

### Lubrication, cooling and reference fuel use

`misc.oilViscosity` is the hot SAE grade; friction changes by `1+.0018*(grade-30)` and very thin oil reduces protection,
particularly with high thermal load. Dry sump reduces high-speed windage with the speed-dependent recovery term above, but adds pump
friction, plumbing and oil; its shallow pan lowers the engine's mounting height, with a visible scavenge pump/drive/line.
`misc.oilCooler` adds a finned core, lines, 2.2 kg dry hardware and .4 L oil and raises heat capacity by 8%.

`misc.radiator` multiplies the existing cooling-capacity scale: heat rejection is
`cooling*radiator*(100+70*displacementL)` kW, radiator area follows that product, coolant volume its square root.
Peak output above 105% of capacity warns of overheating. `misc.electricFan` provides low-road-speed airflow: removing it
warns of traffic/idle overheating and reduces reliability; it does not artificially reduce road-speed cooling. Radiator
and fan remain chassis-mounted thermal hints rather than enlarging the engine assembly bounds.

`EngineSpec.fuelUse` uses a 1400 kg reference car, Crr .011, CdA .65 m², air density 1.2 kg/m³, 90% driveline efficiency
and 1 kW accessories. At 100 km/h, wheel rolling/aero load is converted to crank kW. Best brake efficiency over the rpm
samples supplies the BSFC map minimum; cruise part-load BSFC multiplies it by `1.15+.06*ln(1+dispL/2)+.002*overlap`.
The mixed cycle uses 18 kW for 1.55 h per 100 km plus `.25*dispL` kg equivalent idling loss; richness, EGR/DPF and map
allowances follow. Mass consumption is divided by liquid density for L/100 km; CNG stays kg/100 km. Nitrous is off during
these ordinary cycles and hybrid electricity is not treated as free fuel: these are ICE reference estimates, not complete
charge-depleting hybrid vehicle consumption. An engine too weak to sustain the reference speed warns that consumption is
an extrapolation. All attached hardware contributes to actual mesh bounds; `EngineSpec.size` comes from those bounds.

## Pure electric variants

`type` selects `combustion` (including hybrids, the backward-compatible default) or `electric`.
`electric.*` parameters describe one or two motors, driven axle for a single motor (two means front + rear AWD),
per-motor kW/Nm, maximum rpm, PMSM/induction technology, single-speed reduction, regeneration, battery kWh,
pack voltage and NMC/LFP chemistry. Combustion, hybrid, nitrous, fuel and ECU controls are hidden and ignored for
pure EVs. The drivetrain's combustion gearbox, final drive and centre coupling controls are also hidden/ignored;
the EV reduction is the **total** motor-to-wheel ratio. Front/rear differential choices still apply.

`EngineSpec.electric` is additive and optional. Its motor curve and ratings are per motor; the ordinary torque,
power and peak fields are the combined system at motor-shaft speed, so the existing dyno works without an ICE.
The model holds constant torque up to `P / torque`, then constant power to maximum rpm and zero above it. A
requested base speed above the speed limit produces a warning and genuinely lower peak power. EVs have zero
displacement, idle, firing events and BSFC, and no combustion fuel-use estimate. PMSM/induction efficiencies are
estimated as 95%/92%; this is a simple envelope model, not an electromagnetic, battery thermal or voltage-sag model.

Pack mass uses estimated **pack-level** specific energy of 180 Wh/kg for NMC and 140 Wh/kg for LFP, including
housing/cooling. Drive-unit mass per motor is `42 + 0.23*kW` kg (PMSM), or `42 + 0.27*kW` kg (induction).
`EngineSpec.massKg` includes all drive units and the pack, but `size` bounds **one compact drive unit only**.
The mesh is a cylindrical motor, offset reducer, finned inverter and HV cables, not a combustion block. Each
unit is installed at its driven axle with the existing body/wheel/hood fit solver. Exported motor nodes follow
those placed mesh bounds; eight separate low cabin-floor pack nodes carry exactly the battery mass (apart from
milligram node rounding). The pack is deliberately excluded from the bay fit check. Sound preview uses a quiet
rotor/inverter whine without firing pulses or exhaust.

### EV preset references

All five presets reproduce their stated peak kW and Nm within ±10% (tested, including saved-design round trips).
They are comparable classes, not digital twins. Battery voltage, motor maximum rpm, mass and reduction are
packaging estimates unless stated in the source; equal front/rear motor ratings approximate unequal factory
machines. In particular, the Taycan's rear two-speed transmission is approximated by one fixed reduction and its
launch-control peak is the reference, not its continuous rating.

| Preset | Combined kW / Nm | Motors / drive | Battery kWh | Reference |
|---|---|---|---|---|
| 2018 Nissan Leaf class | 110 / 320 | 1 / FWD | 40 | [Nissan launch specifications](https://europe.nissannews.com/en-GB/releases/the-new-nissan-leaf-launched-for-europe-raising-the-bar-for-mass-market-electric-vehicles); [8.193:1 reducer](https://usa.nissannews.com/en-US/releases/2018-nissan-leaf-specifications) |
| 2021 Hyundai Ioniq 5 RWD class | 160 / 350 | 1 / RWD | 72.6 | [Hyundai launch press kit](https://www.hyundai.news/eu/models/electrified/ioniq-5/press-kit/the-new-hyundai-ioniq-5.html) |
| 2021 Hyundai Ioniq 5 AWD class | 225 / 605 | 2 / AWD | 72.6 | [Hyundai launch press kit](https://www.hyundai.news/eu/models/electrified/ioniq-5/press-kit/the-new-hyundai-ioniq-5.html) |
| 2020 Porsche Taycan 4S class | 390 / 640 | 2 / AWD | 79.2 | [Porsche technical data](https://newsroom.porsche.com/dam/jcr%3A9b80e8a3-bf73-4ed0-aa69-3afddcb361e8/PAG-Taycan_4S_Digital_NR.pdf) |
| 2021 Ford Mustang Mach-E SR RWD class | 198 / 430 | 1 / RWD | 68 usable | [Ford German-market 2021 specifications](https://media.ford.com/content/dam/fordmedia/Europe/de/Produkte/PKW/Mach-E/Ford_Mustang_Mach-E_2021_DE.pdf) |

## In-app combustion sound

`createEngineSound` and `EngineSoundController` retain their synchronous UI API. Combustion audio now uses
an engine-sim-derived gas-flow approximation, not a PeriodicWave oscillator. Electric previews still use
`electric-sound.ts`. Attribution and the complete MIT licence are in `THIRD_PARTY_NOTICES.md` and each ported source.

- `sound-model.ts` compiles resolved configuration into serializable 4096-step, 720° tables. Bore, stroke,
  connecting-rod ratio and compression give slider-crank chamber volume. Named cams approximate matched lobes;
  custom duration, lift and LSA directly determine valve curtain area/events. A normalized Wiebe heat-release
  curve supplies a finite combustion pressure rise, with fuel-specific energy, timing and diesel burn duration.
  `EngineSpec.firingOrder` and `firingIntervalsDeg` phase individual chambers; cylinder IDs map to actual config rows.
  Rotary uses virtual ported chambers (two events per rotor per 720°), with smooth volume and port timing rather
  than pretending to have a connecting rod. This is a sound surrogate, not a Wankel geometry/thermodynamics solver.
- `sound-core.ts` owns per-cylinder mass, internal energy and prior volume. At up to 12 kHz it applies adiabatic
  piston work, heat release, pressure-driven intake/exhaust orifice flow with a sonic cap, and wall heat loss.
  Mass/energy flow is bounded for numerical stability. Exhaust-valve outflow is the acoustic source; noise is
  a small modulation of that flow, not the firing note. Smoothed rpm/throttle drive the solver continuously.
- Every primary has a fractional time delay using length / 520 m/s (hot gas). Cast, short, long and equal-length
  headers use different routing lengths; opposed unequal headers include the sump crossing. Primaries merge
  into bank collectors with their own delay/loading, optional bank crossover and microphone mixing. Pipe area
  changes pressure-wave amplitude. Bank-dependent radiation and collector loading preserve the cross-plane
  V8's half-orders; alternating flat-plane bank firings do not acquire that pattern. Intake flow has its own
  runner delay and throttle-dependent roar. Collector variants are reduced to effective lengths, not full
  multi-junction wave networks. Muffler, catalyst substrate/count and diesel DPF are low-pass losses.
- Turbo boost curves/spool response drive compressor whine and boost-dependent lift-off BOV or surge flutter.
  Blower pulley/type set mechanical whine order (also present on twincharged engines). The ECU limiter gates
  heat release at the specified limit. These auxiliary sounds use the audio sample rate.
- The output stage adapts engine-sim's jittered sampling, DC removal, air-noise modulation, low-pass, convolution
  and bounded peak-leveling approach. The sparse 12 ms impulse response is generated procedurally; no engine-sim
  wav assets are shipped. A limited-gain leveler plus rpm/load gain preserves increasing loudness, followed by a
  bounded soft limiter. Linear interpolation and a 4.8 kHz maximum exhaust cutoff match the reduced physics rate.

`AudioWorklet` is preferred. Vite emits `sound-worklet.ts?worker&url` as a separate self-contained bundle;
`audioWorklet.addModule` is cached per context. Controls sent while loading are retained, stop during loading
prevents late playback, and a worklet load/processor failure switches to a 1024-frame ScriptProcessor fallback.
Both backends execute **the same** core. Stop fades the master, then disconnects nodes and closes the worklet port;
the existing Engine tab owns/tears down the context. No dev server is needed for offline tests.

### Offline rendering and checks

```ts
import { createSoundModel } from './sound-model';
import { EngineSoundCore, renderEngineSound } from './sound-core';

const model = createSoundModel(spec, values);
const samples = renderEngineSound(model, { rpm: 3000, throttle: 0.7 }, 48000);
// Streaming / automation: retain one core and reuse caller-owned output arrays.
const core = new EngineSoundCore(model, 48000, { rpm: 900, throttle: 0.1 });
core.setControls({ rpm: 4000, throttle: 1 });
core.render(block);
```

`renderEngineSound` is device-free; its seed defaults to a fixed value. `noise`, `jitter`, `seed` and
`smoothControls` options permit reproducible measurements. Render some warm-up samples before measuring a
steady spectrum. `buildFiringWaveform` remains a compatibility diagnostic: it Fourier-transforms one settled
cycle at 3000 rpm, with noise/jitter/forced-induction tones disabled, and returns unit-peak-normalized coefficients.
Its pulse metadata reports nominal ignition plus primary transport delay at that diagnostic rpm, not live valve
opening time. Actual live pulse timing comes from the gas/valve solver.

`tests/engine-sound-offline.test.ts` checks FFT firing peaks for I4/I5/V10/V12/single/rotary, cross-plane half-orders,
boxer rumble and odd-fire V6, loudness, hardware changes, finite bounded output, deterministic block rendering,
induction/lift-off sounds, worklet/core parity, and the warmed 16-cylinder 48 kHz render budget (<150 ms per second
of audio, or 15% of one core). The benchmark excludes compilation/construction and takes the best of three passes
to avoid unrelated scheduler stalls. This is a comparative browser preview, not an acoustic measurement or a
replacement for engine-sim's full gas/flame-front solver.

Run `npx tsc --noEmit && npx vitest run`. If shared read-only node_modules prevents Vite's temporary config bundle,
use `npx vitest run --configLoader runner` (same config and test suite, no temporary config write).

## On-demand detailed dyno

`simulateCycle(values)` in `src/engine/cycle/` is a deterministic, device-free full-load piston-cycle solver.
It does **not** replace or change `simulateEngine`. The build worker handles a separate `detailed-dyno` RPC;
normal slider edits never launch a sweep. Units in the API are SI (Pa absolute, m³, K, kg, J). Torque is net Nm,
power kW; VE is trapped fresh-air mass divided by swept volume and **manifold** boundary density (not boost-multiplied).

- Slider-crank geometry uses actual rod length, bore, stroke and clearance volume. The solver advances in 0.5°
  crank steps over 720°. Firing TDC is 0°/720°, exchange TDC 360°. Piston work is an exact adiabatic volume update.
- Finite cylinder, runner, plenum, primary and collector volumes hold ideal-gas mass, internal energy and a fresh-air
  tracer. Bidirectional valve flow uses the engine-sim choked/unchoked isentropic nozzle equations, exchanging donor
  enthalpy and species conservatively. Donor CFL and valve pressure-equilibrium limits prevent explicit-step overshoot.
- Runner and primary mass flows integrate pressure-gradient acceleration against quadratic losses. Their inertance
  and volume compliance produce length-dependent pressure waves and tuning peaks; no rpm-centred resonance curve is
  multiplied onto torque. Header type sets effective primary length/loss; collector type sets effective compliance.
- Cam lift is sampled from smooth cosine-squared lobes. Named profiles infer duration/lift from the existing cam and
  spring package; measured durations at .050 inch are converted to seat duration. Lobe separation sets centres, VVT
  phases those centres with speed, and VVL switches low/high lobes at the configured rpm. Measured lobes are not
  silently upgraded by spring selection. Valve curtain area is limited by throat area and a global discharge factor.
- A periodic Wiebe release burns trapped fresh charge after intake closing. Fuel LHV/AFR, timing, flame speed and
  protective knock retard set energy/phasing; pressure/temperature/piston-speed-dependent heat transfer rejects heat
  to walls. Constant effective gamma (1.32) and a global load-dependent hot-gas release correction approximate
  dissociation/rich-charge cooling, not detailed chemical kinetics. No per-engine or per-rpm target torque is fitted.
- `engineDetails` supplies only established boundary/hardware information: manifold pressure and charge temperature
  from the turbo/blower model, blower parasitic work, knock retard, the ECU full-load fuelling schedule/delivery ceiling (including the diesel
  smoke limit) and FMEP. The full fast-model friction law is reused, adjusting its pressure term to the integrated trace’s peak firing pressure.
  Net torque comes from integrated cycle work minus friction and blower load, not from scaling fast-model torque. Fuel is the lesser of the trapped-charge demand and that ECU schedule;
  the shared fuel schedule still carries some fast-model air-demand assumptions, especially for NA fuelling.
- Identical cylinders/banks share one representative cycle. Shared bank plenums/collectors include the mean demand
  of phase-staggered neighbours; individual firing-order pulse interference is not resolved. This is a lumped acoustic
  network, not a 1-D CFD solver. ITBs have separate intake volumes. Full-load throttle/feed geometry is retained.

Each rpm point (250 rpm grid, from 750 rpm) runs at least three cycles, stopping below 1% periodic error in work,
trapped charge, gas states and normalized pipe flows. The cap is 24 cycles; points that hit it are marked unconverged
and reported in warnings, not presented as converged. Final-cycle samples every 2° include both endpoints, pressure,
volume, temperature, mass and runner pressures. `points` permits p-V and pressure/crank plots at every simulated rpm.
The sweep includes a zero-rpm anchor and a zero-torque limiter tail. Rotary and electric requests return the exact fast
curve with an explicit fallback mode and no invented piston pressure traces.

`tests/engine-cycle.test.ts` checks all 12 published-engine fixtures against ±15% peak kW/Nm, finite ideal-gas traces,
convergence, work integration and step refinement, cam/runner/compression trends, header pressure-wave sensitivity,
gas conservation/choking/inertia, diesel fuel caps, boost cut, blower load, fallbacks, worker dispatch, persistence and
the <3 s V8 sweep budget. The fast model's new firing-pressure FMEP is corrected using the integrated trace's actual Pmax, replacing the old
IMEP-based friction correction. Named VVL high-lift area is kept consistent with the fast model, while cycle filling is
still integrated independently. SI Wiebe CA50 is placed near 8° ATDC before knock retard, heat transfer uses sublinear
piston-speed scaling, and load-dependent dissociation/diesel injection duration remain explicit cycle approximations.
These shared-physics updates retain the original ±15% detailed-dyno tolerances without copying fast torque.

### Saved curves and export

`EngineVariant.detailedDyno` stores the complete versioned result in ordinary design JSON. A canonical key containing the physical-model revision and resolved
engine parameters ties it to its inputs; edits make it stale. `useDetailedCurve` is opt-in. Normalization validates saved
curves/traces and discards stale/corrupt results. The pipeline uses a valid opted-in result as the variant's EngineSpec
curves/peaks, so the existing BeamNG gross-friction/boost conversion consumes those net torques unchanged. Export never
runs the slower solver implicitly. Missing/stale results fall back to the fast curve; the Engine tab identifies stale
results and offers rerun. Undo/redo restores the saved result and toggle along with the variant.

Limitations: inferred named lobes/port dimensions and wall/combustion coefficients are engineering approximations,
not measured engine maps. The cycle solver does not model individual bank firing-order interactions, detailed turbine
transients, flame-front geometry or a separate nitrous combustion chemistry. Hybrid assist remains separate from ICE
cycle torque. Reliability/thermal/BSFC/debug metadata remains the fast model's estimate even when detailed export is selected.

## Optional measured inputs, Auto and beginner reference points

The fast WOT model accepts partial specifications: leave unknown fields on **Auto**. Every added numeric field
has 2–4 labelled slider marks, realistic soft ranges, and plain-language help; these are reference points, not
restrictions on an expert build. All measured controls are advanced. `engineGroupPresets` is exported from
`src/engine/index.ts`: Cams Economy/Road/Sport/Race, Induction Quick-spool/Balanced/Big top-end, Exhaust
Stock/Sport/Race, ECU Factory/Tuned, and starting points for every other measured-input group. Group presets
merge onto current values, reset the group's measured fields to Auto, and preserve unrelated groups. They are
hardware starting points, not engine-specific power targets. The existing coarse choices remain the easy path.

Missing optional keys and the literal `'auto'` are equivalent. Existing numeric hardware keys retain their old
meaning and fallbacks; saved non-custom-cam seeds still do not activate a custom cam. Independent measured inlet
lift and LSA use **new** keys so old saved designs remain bit-for-bit compatible. Explicit new 1 mm durations take
precedence over legacy `.050 inch` custom durations; independent measured geometry takes precedence over named
cam packages. Do not confuse advertised/seat duration with duration measured at 1 mm.

`EngineSpec.derived` reports every optional field still on Auto, in **stored units**. For speed-dependent inputs
it reports redline geometry/demand; VVL low/high inputs report the respective fully engaged lobes. Inapplicable
(hidden) fields, including ICE controls on EVs, report neutral slider seeds and have no effect. Explicit fields are
absent from `derived`. Active derived values are not clamped to the slider to conceal a model mismatch. These are
engineering estimates rather than claims about a manufacturer's measured hardware.

### Inputs table

Dimensions below are shown in mm for readability; stored lengths are **metres**. Percentages below are stored as
percentage points (80 = 80%), not fractions. Existing plenum, runner length, turbine A/R, wastegate spring/control,
blower displacement/pulley, fuel pressure/pump and ECU rev limiter remain available alongside these fields.

| id | Meaning | Auto derivation / legacy fallback | Typical values (display units) |
|---|---|---|---|
| `top.intakeValveDiameter` | Each inlet valve head | Bore × .52/.37/.31 for 1/2/3 inlet valves | 28–38 mm multi-valve; 50–56 mm pushrod |
| `top.exhaustValveDiameter` | Each exhaust valve head | Bore × .44 (2-valve), .31 (3-valve), .32 otherwise; neutral exhaust-area reference | 24–34 mm multi-valve; 39–42 mm pushrod |
| `top.intakeDuration1mm` | Inlet duration above 1 mm | Named/spring-supported or legacy custom duration + 6°; low lobe with VVL | Economy 194°, Road 216°, Sport 240°, Race 290° |
| `top.exhaustDuration1mm` | Exhaust duration above 1 mm | Named or legacy exhaust duration + 6° at redline | 194–290° |
| `top.maxIntakeLift` | Independent maximum inlet lift | Named bore-scaled lift / legacy custom lift; low lobe with VVL | 7 / 10 / 14 mm |
| `top.exhaustLift` | Maximum exhaust lift | Bore × .11, or legacy custom lift; neutral exhaust-area reference | 7 / 10 / 14 mm |
| `top.intakeCentreline` | Installed inlet centre, ° ATDC | Effective LSA, before VVT movement | Advanced 100°, Road 110°, retarded 120° |
| `top.lobeSeparation` | Independent measured LSA | 114 − 2 × effective cam index, or legacy custom LSA | Race 104°, Sport 110°, Road 114° |
| `top.highCamDuration` | VVL high inlet duration above 1 mm | Fully engaged named/legacy high lobe + 6° | 230 / 270 / 300° |
| `top.highCamLift` | VVL high inlet lift | Fully engaged named/legacy high lobe | 10 / 12 / 16 mm |
| `top.lift` | Legacy custom-cam inlet lift | 10 mm; only used with `top.customCam` | 7 / 10 / 14 mm |
| `top.lsa` | Legacy custom-cam LSA | 112°; only used with `top.customCam` | 104–114° |
| `top.vvtRange` | Phaser travel in crank degrees | Existing 40° authority; ignored with fixed cams/OHV | 0 / 40 / 60° |
| `top.vvlRpm` | Switched-lobe transition speed | Existing 5000 rpm; ignored without VVL | 3500 / 5000 / 6500 rpm |
| `intake.runnerDiameter` | Internal diameter per runner | Existing 40 mm | 30 / 40 / 50 mm |
| `intake.throttleDiameter` | Single throttle diameter, or each ITB | Existing 72 mm; carburettors use barrel flow instead | 50 / 72 / 90 mm |
| `intake.filterLoss` | Filter/airbox full-load pressure loss | Paper 1.5%, foam .8%, cone .4%, none 0%; replaces filter-choice loss | 0–1.5%; 8% restrictive |
| `exh.primaryLength` | Primary tube length | Existing 550 mm; cast manifolds ignore it | 300 / 550 / 900 mm |
| `exh.primaryDiameter` | Primary tube internal diameter | Existing 40 mm; cast manifolds ignore it | 32 / 40 / 50 mm |
| `exh.backPressure` | Downstream pressure at nominal redline flow | Pipe velocity² × catalyst/DPF/muffler loss coefficient; excludes turbine | .03 / .1 / .3 bar; 1 bar restrictive |
| `ind.boost2000` | ECU gauge boost target at 2000 rpm | Existing max-boost × low/high-rpm multiplier schedule, with spring floor | .3 / .8 / 1.5 bar |
| `ind.boost4000` | ECU gauge boost target at 4000 rpm | Same schedule at 4000 rpm | .5 / 1 / 1.5 / 2.5 bar |
| `ind.boostRedline` | ECU gauge boost target at redline | Same schedule at redline | .5 / 1 / 1.5 / 2.5 bar |
| `ind.compressorFlow` | Per-compressor maximum corrected mass flow | Existing inducer-area power law, trim, billet and wastegate flow corrections | .15 / .36 / .7 / 1.2 kg/s (lb/min × .00756) |
| `ind.compressorEfficiency` | Compressor map peak air efficiency | Existing 76% map peak, with flow/surge penalties | 60 / 72 / 78% |
| `ind.exducerDiameter` | Compressor wheel large diameter | Inducer / √(trim/100); explicit exducer replaces inferred trim | 50 / 70 / 100 mm |
| `ind.intercoolerEffectiveness` | Compressor temperature rise removed | Existing air/air or water/air size law × efficiency multiplier (0 without cooler) | 60 / 80 / 90% |
| `ind.intercoolerDrop` | Fraction of gauge boost lost | Existing 4% air/air, 2.5% water/air, 1% other, divided by max(.5,size)^.6 | 1 / 4 / 10% of boost |
| `ind.driveEfficiency` | Blower belt/gear mechanical efficiency | 100%, matching the old parasitic-work calculation | 85 / 95 / 100% |
| `fuel.injectorSize` | Per-injector flow at reference pressure | Existing 700 cc/min, 85% maximum duty and fuel density | 250 / 700 / 1500 cc/min |
| `fuel.injectorCount` | Total injector count | One/cylinder, two/rotor; explicit legacy 0 also infers count | 4 / 8 / 12 |
| `fuel.lambda` | WOT lambda multiplier | Existing 1; actual SI lambda = this / mixture setting | .8 rich / .9 boosted / 1 stoichiometric |
| `diesel.railPressure` | Injection rail pressure | Existing 1800 bar; delivery, smoke and mixing laws retained | 1000 / 1800 / 2500 bar |
| `diesel.maxFuelling` | Fuel per cylinder firing cycle (not per revolution) | 0 = no additional cap beyond existing injector/pump/smoke/220 bar diesel policy | 50 car / 100 tuned / 250 truck mg/stroke |
| `ignition.octaneRequirement` | Knock octane demand before DI cooling credit | Existing CR/boost/temperature/bore/rpm/mixture/timing demand, shown at redline | 91 / 95 / 98 / 110 RON |
| `fuel.peakPressureLimit` | Additional firing-pressure fuel policy | 0 = no additional cap; retain original pressure model | 120 petrol / 180 performance / 220 diesel bar |
| `ecu.torqueLimit` | Net ICE crank torque cap | 0 = no additional flat cap | 250 / 500 / 1000 Nm |
| `ecu.powerLimit` | Net ICE crank power cap | 0 = no additional cap | 100 / 250 / 500 kW |
| `misc.frictionMultiplier` | Complete Chen–Flynn friction multiplier | 1 = unchanged; independent of oil viscosity | .8 / 1 / 1.3 |
| `misc.oilViscosity` | Hot SAE oil grade | Existing SAE 30 and viscosity loss law | 20 / 30 / 50 |
| `misc.accessoryLoad` | Extra constant crank power demand | 0 kW **additional** to legacy friction/accessories | 1 light / 3 A/C / 8 heavy kW |

### Physical interpretation and precedence

- Inlet diameter/lift change curtain/throat area and Mach choking. Duration, centreline and LSA change closing,
  overlap, reversion and ram filling, so bigger cams are not automatically stronger everywhere. The 1 mm ↔ .050-inch
  conversion is a stated **6° approximation**, not measured ramp geometry. Independent exhaust diameter/lift/duration
  apply a velocity-squared restriction normalized to the legacy exhaust reference. They do not silently upgrade inlet cams.
- Low/high VVL overrides operate on their own lobes; specifying one leaves the other auto-derived. VVT uses the existing
  rpm-dependent advance schedule and authority. Legacy custom-cam controls continue to require their switch.
- Runner and throttle pressure losses vary with velocity squared; primaries move the reflected-wave resonance. Explicit
  downstream back-pressure replaces the pumping-loss coefficient at reference mass flow
  `1.165 × displacement_m3 × redline / 120 × .95 kg/s`, scaling with actual air flow squared. It does not remove acoustic,
  muffler/filter filling factors or turbine drive pressure, which remain separate effects.
- Any explicit boost point activates linear interpolation through the three rpm knots (sorted for low-redline diesels).
  Unspecified knots use the old target schedule. All-auto retains the original smooth schedule **exactly**. Mechanical
  spring pressure, controller enable, spool/shaft work, compressor choke, load governor and boost cut still apply; entering
  a target cannot force an oversized turbo to spool. The hardware-envelope/export query retains physical flow limits.
- Explicit compressor flow replaces geometric maximum-flow inference; exducer still affects trim/nozzle matching, but
  does not multiply a measured flow ceiling a second time. Off-design efficiency and road speed-line reserves remain.
  Intercooler effectiveness acts on heat, pressure drop on boost, and blower drive efficiency on parasitic crank work.
- Injector size/count/pressure/pump define an energy-delivery ceiling. Diesel mg/stroke converts to kg/s using cylinders
  × rpm / 120, then competes with the existing caps. Extra PCP protection reduces firing-pressure rise and fuel energy;
  motoring compression is an irreducible floor, so a limit below it cannot be achieved by fuel reduction. Nitrous uses a
  second added-heat pressure check. This is a steady-state pressure proxy, not a closed-loop combustion trace controller.
- ECU torque and power caps act on net **ICE** torque after fuel delivery, blower/accessory losses and the active map;
  the lower of both caps wins. Hybrid motor assistance remains separate and may raise combined system output above an
  ICE cap. Friction and accessory controls reduce brake work, never multiply indicated combustion output.

### Regression and partial-spec accuracy evidence

`tests/engine-auto-baseline.json` contains SHA-256 captures of the **entire pre-change EngineSpec**, excluding the newly
added `derived` field, for all 28 presets (including EVs) and all 43 additional real engines. New tests compare those
captures against both missing/Auto fields and old saved numeric hardware defaults. No prior engine inputs or tolerances
were edited. Additional tests cover every optional input's direction or cam/header band shift, marks, group preset ids,
auto reset, unit caps, fuel/pressure limits, and finite in-range derived values.

Six examples from `tests/engine-real-more.ts` enter **only** known inlet valve head diameters, leaving every other new
input on Auto. This deliberately isolates partial-data use, not a fully specified digital twin. Peak accuracy metric:
`100 × max(abs(predicted_kW/rated_kW − 1), abs(predicted_Nm/rated_Nm − 1))`, matching the worst-peak nature of the existing
±10% envelope. No per-engine correction factors or output targets enter the model.

| Engine | Inlet mm | Rated kW / Nm | Auto kW / Nm | Measured-input kW / Nm | Worst error Auto → measured |
|---|---:|---:|---:|---:|---:|
| GM LS7 | 56 | 376 / 637 | 356.1 / 611.0 | 361.4 / 612.1 | 5.293% → 3.909% |
| Toyota 3S-GTE ST205 | 33.5 | 183 / 304 | 172.9 / 280.6 | 173.1 / 280.6 | 7.697% → 7.697% |
| Nissan SR20DET S15 | 34.15 | 184 / 275 | 168.5 / 274.6 | 168.8 / 274.6 | 8.424% → 8.261% |
| Nissan RB26DETT | 34.65 | 206 / 363 | 218.0 / 333.2 | 218.2 / 333.2 | 8.209% → 8.209% |
| Nissan VQ35DE | 37.15 | 214 / 371 | 216.6 / 339.4 | 217.7 / 339.4 | 8.518% → 8.518% |
| Ducati 1098 | 42 | 119 / 122 | 109.9 / 112.2 | 113.0 / 112.8 | 8.033% → 7.541% |

Mean worst-peak error: **7.696% → 7.356%**. Each curve changes and each worst-peak error is no worse; this is not a
claim that every individual kW error improves (RB26/VQ35 power error grows while torque remains the worst error), or that
entering all published geometry must overcome the model's other approximations.

Sources: LS7 56 mm from [GM Powertrain's Dale A. Gerard, January 2008, p. 33](https://www.pff.de/wcf/file-download/709393/).
Toyota standard 33.5 mm is **inferred** from the 34 mm (+.5) 3SGTE valve in the
[Supertech manufacturer catalog](https://www.supertechperformance.com/dl-400298/2026-Catalog_WEB-sprd.pdf).
SR20/RB26 standard 34.15/34.65 mm are from the [Supertech 2023 catalog, NIVN-1005/NIVN-1030](https://www.epartrade.com/uploads/contents/7e0a71a6-6415-11e8-be4b-560001755c9c/2022/11/6362e546ecdfd_supertech23.pdf).
VQ35 standard 37.15 mm is **inferred** from 38.15 (+1.0) in the [RSE manufacturer catalog](https://rs-e.co.jp/catalogue/20170310_RSE_cata_ss.pdf).
Ducati 42 mm is from the [Ducati MY2007 workshop manual, C1.1](https://eucurtomoto.com.br/download_arquivos/Downloads/Ducati/1098/Manual%20de%20Servico%201098%202007.pdf).

Scope: these overrides feed the normal fast WOT curve and its exported torque/boost data. The opt-in cycle dyno and
sound preview retain their own inferred cam/port geometry for the new independent valve keys; existing shared hardware
keys (runner, header, fuel supply, etc.) still feed those paths. Re-run any saved detailed dyno after changing inputs.


## Unusual layouts and their drawbacks

Cylinder count is no longer rounded to a catalogue of production configurations. Inline 1–24, V/flat/W 2–24,
and VR 1–24 are represented directly. `single` remains an alias for one cylinder; rotary still uses its separate
1–4 rotor control. V7 has **4+3** real cylinder records, integer cylinder IDs, a longer and a shorter bank,
and longitudinally aligned journals plus the existing rod offsets. W uses two staggered rows (four effective
sub-banks, with any remainder allocated to the longer row); VR uses one staggered row/shared head. The Engine
parameter panel displays the resolved cylinder count even for a rejected multi-bank singleton; the original
request is retained for the explanatory warning, not silently lost.

`model/layout.ts` calculates the following from those same cylinder positions and crank events:

- **Free forces and rocking couples:** the slider-crank expansion is
  `Fi = mi*r*omega²*[cos(theta-ti) + (r/l)*cos(2*(theta-ti))]`, directed along each bore.
  `ti` is that cylinder's compression TDC from the firing pattern, `r=stroke/2`, `l=rod length`.
  Physical staggered bore axes are the row angle ±7.5°. Reciprocating mass is piston mass plus one-third rod
  mass, scaled by bore, rod length and material. Sum vector forces and `position × force` about the crank
  centre. For each harmonic, RMS vector magnitude is `sqrt(sum(cosCoefficients²+sinCoefficients²)/2)`.
  This retains I3/I5 rocking couples, I4 secondary shake, odd-bank residual forces/couples, and cancellation
  in I6/V12/flat-6. The method follows the slider-crank force decomposition described by
  [EPI's reciprocating-component analysis](https://www.epi-eng.com/piston_engine_technology/forces_on_recip_components.htm).
- **NVH:** let `u=(F1+F2+2*(C1+C2)/L)/(N*mi*r*omega²)`, where `L` is crank length. The reported
  roughness score is `100*(1-exp(-3*u))` (0 smooth, 100 rough). Shafts leave 35% of primary forces,
  15% of secondary forces and 50% of couples in this coarse model; they do not cancel combustion torque.
  Vibration-related reliability cost additionally scales with reciprocating load per projected bearing area
  (`mi*r*rpm²/bore²`, relative to a reference 86 mm cylinder), capped at three times reference load.
  These cancellation fractions and the score conversion are engineering proxies, not measured mount responses.
  `EngineSpec.nvh` includes raw RMS forces (N) and couples (Nm) at **3000 rpm**, pre/post-shaft scores,
  firing unevenness, crank length, torsional critical speed, inertia advice, relative hardware cost index and
  plain-language warnings. Raw loads scale with rpm squared. The Engine tab shows the score and deduplicated
  layout warnings; original top-level warnings remain available.
- **Actual firing events:** established orders are retained. For a newly supported V/W count, start with the
  longer bank's inline crank sequence and add each common-journal partner at `360-bankAngle` degrees;
  omit the missing shorter-bank cylinders. Boxer partners use opposed throws, reach TDC together and fire
  one revolution apart. Sort the compression-TDC events and difference adjacent angles, including the wrap
  to 720°. Coincident events have zero intervals, rather than being spread artificially. V8 bank-angle changes
  move the second bank's events relative to its 90° crank; odd-fire V6/V10 also follow bank angle instead of
  fixed 150/90 or 90/54 lists. Existing even-fire V6/V10 and staggered VR use **split pins**, retaining even
  firing. Existing W packages retain their inferred even-fire split-pin construction. Even long inlines use
  mirrored crank phases; odd long inlines use the documented sequential fallback. This is one explicit,
  buildable crank choice, not a claim that every count/angle has a unique or optimal crank design.
- **Pulse shock:** firing unevenness is the coefficient of variation of the intervals. Recommended rotating
  inertia is `0.035*displacementL*(1+CV)*maxInterval/180` kg·m². Low actual flywheel inertia raises the
  CV-based drivetrain/bearing reliability penalty; it does not silently fit a larger flywheel or change mean
  indicated torque. Sound-model voices consume the exact order, intervals and unequal-bank IDs.
- **Long crank torsion:** use `k=0.08*G*J/L`, `J=pi*d⁴/32`, `d=0.55*bore+0.012 m`, with shear moduli
  45/80/82 GPa for cast/forged/billet. The 0.08 factor approximates flexible crank webs. Modal inertia comes
  from the crank stations and reciprocating masses; `criticalRPM=sqrt(k/I)*30/pi/2` is a second-order
  excitation estimate, rounded to 50 rpm. Above six effective longitudinal stations, report a sustained-rpm
  ceiling of 85% of critical. New long layouts include a `0.8+0.12*stations` kg damper, its disk inertia,
  friction and visible mesh. This damper reduces practical resonance severity, not the calculated natural
  frequency. The mechanical-limit/reliability calculation uses the advisory ceiling; the user's selected
  rev limiter remains unchanged. A real crank needs modal analysis and a tuned damper, not reliance on this
  two-lump estimate alone.
- **Small cylinders / large cylinders:** existing combustion already models chamber surface/volume heat loss,
  bore-dependent flame-travel completion and knock demand, and existing parts mass scales with cylinder
  count/geometry. New layouts additionally incur ring-perimeter/volume friction proportional to
  `max(0,86mm/bore-1)`, shaft/damper drag and a series-component failure burden
  `1-exp(-0.003*max(0,N-12))`. V24 at 1 L therefore has higher friction share, wall loss and parts complexity
  than V6 at 1 L. The relative **hardware cost index** is `N*(4+valves)+8*meshRows`; it counts machining/parts
  complexity, not currency or a production quotation. Huge singles retain slow combustion, knock and
  piston-speed limits and have high calculated shaking loads.
- **Cooling/oil distribution:** long rows add a burden above six stations; crowded W/VR adds one above eight
  cylinders, and flat engines above six cylinders account for longer galleries/returns. These small,
  geometry-dependent allowances raise cooling load and lower reliability, with explicit middle-cylinder
  cooling/oil-return warnings. They are not a CFD or oil-pressure network solver.

### Compatibility and export

The original calibrated count envelopes keep their **existing numerical outputs and top-level warnings**;
new NVH diagnostics are additive. New friction, pulse-shock, torsional ceiling and cooling/reliability costs
apply incrementally to newly enabled counts (and non-90° V8s), avoiding double-counting losses already in the
production calibration. Thus I3/I5/I4 and long I7/I8 gain diagnostic warnings in `nvh.warnings`/the Engine tab
without moving their established dyno, mass or reliability results. The flat-four retains its 1-3-2-4 order but now
assigns cylinders 1/3 and 2/4 to their correct opposing banks, preventing an artificial primary imbalance in
NVH and making preview bank routing agree with the crank events. Its unequal-header preview also includes
the near/far primary under-sump return span (`2*deck+stroke+0.1 m`); equal-length headers omit this detour. Balance-shaft mass and base friction
already apply to all supported piston layouts. This compatibility boundary is deliberate, not a claim that
ordinary engines have no vibration. Historical SHA-256 regression tests exclude only the two additive metadata
fields (`derived`, `nvh`); all original fields and reference hashes are unchanged.

Mesh generation iterates the actual integer row records (including odd tubular-collector remainders), and
assembly bounds feed the existing engine-bay fit check. BeamNG's engine part uses the resulting torque,
friction, inertia, mass, thermals and durability; its native sampled-sound cylinder-frequency count is the
actual count, with no 16-cylinder cap or even-count assumption. Native BeamNG sample playback does **not**
accept Coachwork's arbitrary crank-event waveform: the exact uneven cadence is heard in the Coachwork preview,
while exported native audio remains the existing V6/V8 sample approximation. No speculative JBeam firing-order
keys are emitted. Newly enabled layouts invalidate pre-change saved detailed sweeps; ordinary designs retain
their existing detailed-dyno keys.

`tests/engine-unusual.test.ts` covers all seven layout selectors × cylinder inputs 1–24 (rotary checks its
separate rotor range), finite simulation/geometry/sound, odd collectors, bank-angle events, NVH ordering,
shaft and flywheel trade-offs, I12 torsional advice/material stiffness/packaging/damper, V24 1 L friction and
heat-loss trends, a huge single, and lint-clean sample BeamNG exports. Existing real-engine, preset, detailed,
sensitivity and turbo suites remain the compatibility checks.

## Deterministic failure-mode analysis

`failure.ts` adds optional `EngineSpec.failure` without changing saved-design structure; EVs and old spec producers
can omit it. Each existing WOT rpm point at/above idle carries actual gauge boost, throttle = 1, and normalised
capacity reserves (`1 - demand/capacity`). Positive is headroom, 0 or negative is failure; less than 15% reserve
is **marginal** (wear). The summary is **OK**, **marginal**, **will fail**, or **impossible**, with one finding per
applicable mode, first sampled rpm/actual boost/throttle, worst reserve through redline, and repair instructions.
Samples above redline remain inspectable but do not condemn an otherwise healthy configured engine.

Envelopes share the existing hardware/point intermediates, with no random probability:

- **Valve float / over-rev:** existing spring/valvetrain/cam rating, including measured lift relative to its nominal
  lobe. Destruction starts 4% above the sustained speed rating (rounding/brief overspeed reserve).
- **Rods/pistons:** weakest-component mean-piston-speed rating and peak firing-pressure rating, plus piston + 1/3
  rod TDC inertia (`m*r*omega²*(1+r/l)`, same mass proxies as layout dynamics). Projected rod area scales with
  bore²; the reference 86 mm assembly has 50% inertial reserve over its sustained speed rating. Pressure has a
  15% overload reserve. These are explicit engineering envelopes, not measured material fatigue curves.
- **Crank torsion:** for more than six crank stations, 90% of the existing first-mode critical speed; no claim
  that the included damper eliminates resonance.
- **Gasket/block:** existing block-material firing-pressure rating, diesel/rotary factors and 15% overload reserve.
- **Detonation:** residual octane deficit after actual sensor retard (retard/0.9 RON-equivalent); 8 uncorrected
  RON-equivalent points exhaust the envelope. Boost cut suppresses combustion knock, not compression/inertial loads.
- **Lean melt:** 25% injector/pump shortfall, or boosted equivalence ratio below 0.7. Diesels are not assigned a
  spark-engine lean-melt failure: their fuel shortfall reduces power instead.
- **Oil starvation:** wet/dry sump, piston speed, hot viscosity, and explicit sustained `misc.lateralG` (default
  **0 g**, a straight dyno). Flat wet sumps have less high-g headroom. This is a sustained pickup/return proxy,
  not an oil slosh simulation. Dry sump improves but does not grant unlimited g capability.
- **Overheating:** existing brake-power heat-rejection proxy/cooling capacity, with 35% airflow/transient reserve.
  `misc.cooling` now allows **0**, producing sustained overheating, finite results and zero radiator area.
- **Turbo overspeed/choke:** actual compressor PR and flow/capacity, with a higher billet-wheel speed envelope.
  The solver still limits flow rather than pretending the requested boost was delivered. A boosted configuration
  whose turbo produces less than 0.01 bar everywhere in its usable range is **infeasible/impossible as configured**;
  its core could still run NA after changing aspiration. Twincharge's blower is not condemned for an unspooled turbo.
- **Belt slip:** blower shaft-work demand per litre; **bearing overload:** existing residual NVH, rpm² and bore².
- **Impossible geometry:** explicit non-positive bore/stroke/displacement before normalisation; or estimated
  TDC overlap lift exceeding chamber-height + `top.valvePocket` (default 2 mm). This is a conservative chamber/
  sinusoidal-lobe estimate, not a CAD contact solver. Very high CR with unmanageable knock at the first WOT
  operating sample also marks the setup impossible. These are full-load feasibility checks, not a simulated
  cranking/part-throttle idle cycle. A limiter below required cam/layout idle is infeasible too.

The editor's torque/power curves stop irreversibly at the first destructive sample; impossible setups have no
usable torque. Healthy/marginal curves and their historical calibration hashes remain unchanged. Pre-failure raw
points remain in `debug`/`engineDetails` for diagnosis. `failure.undamagedTorqueCurve` keeps intact output for
BeamNG's native damage mechanisms; it is **not** the displayed sustainable curve. Opting into a persisted detailed
curve preserves the same failure guard and supplies that intact curve to native export, so it does not bypass damage.

`destructionSweep(values)` is an explicit button-only virtual abuse ramp: same point solver and envelopes,
250 rpm steps up to 125% of original redline (20,000 rpm cap), with boost target increasing by up to 1 bar.
It bypasses the original limiter but retains configured boost cut; it does not mutate/save a tune. It reports the
first event (or no event in this bounded envelope), not seconds/laps until failure. `dynoToDestruction(analysis)`
reads the first event from an existing configured-envelope analysis.

Regression coverage: `tests/engine-failure.test.ts` and `tests/engine-failure-ui.test.ts`, including all 23 ICE
presets and the 55 real-engine fixtures surviving their configured redlines, deliberately bad/impossible hardware,
material/lift/sump/protection trends, deterministic finite output, editor status/chart/button, and lint-clean native
export. Native runtime damage, stationary-dyno airflow, and true fatigue/contact/slosh behaviour remain untested
in BeamNG; see the failure-damage Verify in game checklist in `beamng-format.md`.
