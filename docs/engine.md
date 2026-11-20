# Engine module (src/engine)

Public API (`src/engine/index.ts`): `engineParamDefs`, `ENGINE_PRESETS`, `simulateEngine(values) -> EngineSpec`,
`buildEngineMeshes(values, spec) -> MeshData[]`, `createEngineSound(ctx, spec, values)` (sound.ts), plus helpers
`engineDetails`, `engineMass`, `resolveCfg`, `syncBoreStroke`, `convertFuel`, `FUELS`, and `buildFiringWaveform`.

Files: `params.ts` (sliders, with `visible()` rules), `config.ts` (typed config, layout rows, firing orders, fuels),
`custom.ts` (expert hardware controls and typed settings), `sim.ts` (performance model), `geo.ts` + `build.ts` (procedural 3D), `sound.ts`, `presets.ts`.

## Conventions

Lengths stored in metres (shown in mm), volumes in litres. Hard `min`/`max` are wide; `softMin`/`softMax` and the
`warnings` array flag unrealistic designs. Cylinder count is snapped per layout (V even 2-16, flat even 2-12, W 8/12/16/18,
VR 5-8, inline 2-8); a warning says so. Rotary reports rotors as `cylinders`; `displacementL` is the nominal chamber volume.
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
  existing designs). The existing `sqrt(trim/55)` flow factor also increases spool demand. **Billet** (`ind.billet`)
  gives 4% more compressor choke capacity and a 4% reduction in response demand, with 0.15 kg less wheel mass
  per reference-size turbo. The separate compressor ceiling still bounds boost from a large turbine.
- **Turbine diameter** (`ind.turbineSize`, metres displayed in mm) is separate from the compressor inducer.
  Default **0 = matched** follows the current compressor diameter, so old presets with different wheel sizes
  remain unchanged. The turbine/compressor diameter ratio `r` is bounded to 0.35–3 for this coarse model.
  Response demand scales as `r^1.25`, turbine flow as `r^1.5`, and turbine pumping loss as `r^-1.4`.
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
- **E-turbo motor** (`ind.eAssist`, kW) adds low-speed shaft energy (`kW/100` in normalized spool-flow units),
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

## Production calibration

Every preset carries an original, generic `reference` label and target peak kW/Nm. The same reference is returned as
`EngineSpec.reference`; it never changes the simulation. The preset suite covers 20 production-comparable combustion
engines (small gasoline, high-rev naturally aspirated, several turbo/supercharged layouts, rotary, W16, and four
diesels) plus mild/full/plug-in hybrid examples. Tests require every preset's simulated ICE peaks to remain within
10% of both targets. Calibration lives in the common VE, combustion, compressor, supercharger and loss models rather
than a per-preset output multiplier.

### Hardware-only production validation

`tests/engine-real.test.ts` also describes twelve production engines using hardware rather than tuned preset values.
Those inputs and their ±10% acceptance bands are unchanged. The table below is the 250 rpm model sweep; rated figures
are the references supplied with that test, not simulator inputs. No engine name, reference rating, or requested redline
selects a calibration coefficient. All 28 existing presets retain their original inputs and reference ratings.

| Engine | Real kW / Nm | Model kW / Nm | Model power peak rpm | kW error | Nm error |
|---|---:|---:|---:|---:|---:|
| Toyota 2JZ-GTE 3.0 (US Supra) | 239 / 427 | 249.0 / 410.1 | 6750 | +4.2% | −4.0% |
| Honda K20C1 2.0T (FK8) | 228 / 400 | 212.3 / 378.3 | 6750 | −6.9% | −5.4% |
| Mazda SkyActiv-G 2.0 (ND2) | 135 / 205 | 123.8 / 194.0 | 7000 | −8.3% | −5.4% |
| Ford Coyote Gen 3 5.0 | 343 / 569 | 327.7 / 519.6 | 6750 | −4.5% | −8.7% |
| BMW S58 3.0 (Competition) | 375 / 650 | 368.3 / 631.9 | 7000 | −1.8% | −2.8% |
| Porsche 992 GT3 4.0 | 375 / 470 | 379.3 / 454.8 | 8750 | +1.1% | −3.2% |
| VW EA288 2.0 TDI 150 PS | 110 / 340 | 119.7 / 321.2 | 4500 | +8.8% | −5.5% |
| Mercedes-AMG M139 2.0 (A45 S) | 310 / 500 | 328.4 / 451.3 | 7000 | +5.9% | −9.7% |
| Lamborghini Huracán EVO 5.2 | 470 / 600 | 427.4 / 554.9 | 8000 | −9.1% | −7.5% |
| Nissan VR38DETT 3.8 (2017) | 419 / 632 | 400.6 / 576.3 | 7000 | −4.4% | −8.8% |
| Honda F20C 2.0 (S2000 AP1) | 177 / 208 | 171.9 / 212.7 | 8000 | −2.9% | +2.3% |
| Toyota 1GD-FTV 2.8 diesel (Hilux) | 150 / 500 | 136.7 / 460.2 | 3750 | −8.9% | −8.0% |

The plateau check samples 250 rpm after the published start, linearly interpolating the 250 rpm torque table when
necessary, and requires more than 85% of rated torque. It does not require an exactly horizontal dyno curve.

| Engine | Published plateau start rpm | Rated Nm | Model Nm at start | Check rpm | Model Nm at check | % of rated Nm |
|---|---:|---:|---:|---:|---:|---:|
| BMW S58 | 2750 | 650 | 581.8 | 3000 | 601.1 | 92.5% |
| Honda K20C1 | 2500 | 400 | 343.2 | 2750 | 358.8 | 89.7% |
| VW EA288 TDI | 1750 | 340 | 277.1 | 2000 | 300.9 | 88.5% |
| Nissan VR38DETT | 3300 | 632 | 542.3 | 3550 | 551.3 | 87.2% |
| Toyota 1GD-FTV | 1600 | 500 | 415.0 | 1850 | 434.6 | 86.9% |

The older sequential, port-injected 2JZ still makes only about 230 Nm at 2000 rpm and peaks at 4000 rpm; earlier spool is
not a blanket change for every turbo. The F20C's power peak moves from 132.9 kW at 7750 rpm to 171.9 kW at 8000 rpm
with the same hardware inputs (reference: 177 kW at 8300 rpm).

All twelve have empty **mechanical-limit, piston-speed and cylinder-pressure warning** lists. Other diagnostics remain
active: the abbreviated hardware descriptions leave cooling capacity at its default, and the Honda/Mazda still
report knock retard on their specified fuel. The M139 also reports retard after reaching boost earlier; the Hilux's
default deck gives a short-rod diagnostic. The existing presets continue to have no warnings at all.

### Wider hardware-only validation (second set, boosted-engine response)

`tests/engine-real-more.ts` adds 43 further production engines (the four hold-out engines the reviewer supplied plus
39 of our own: 1.0-2.5 L downsized turbo petrols, older port-injected high-boost 2.0 L, kei turbos, 2.0-3.0 L and V8 /
truck diesels, ITB and 9000-13000 rpm NA engines including two motorcycle engines, mainstream NA I4/V6/V8, an air-cooled
carburetted flat-4, Roots/twin-screw superchargers). Inputs are published hardware only (bore, stroke, compression,
induction and peak boost, injection, valvetrain, redline, cams/springs/headers as fitted) and are never adjusted to hit a
figure. `tests/engine-real.test.ts` checks every one for peak kW/Nm within +-10 %, and every turbo/diesel with a
published peak-torque band for torque >= 85 % of rated peak at every 100 rpm inside the band and peak-power rpm within
+-12 %. The existing twelve engines (`BLIND_ENGINES`) keep their inputs and their +-10 % checks.

Columns: rated kW / Nm, model kW / Nm, error (kW / Nm), rated / model peak-power rpm, and the worst model torque inside
the published band as a percentage of rated peak (blank = no band published or NA). The first twelve rows are the
original set.

| Engine | Real kW / Nm | Model kW / Nm | Error kW / Nm | Peak-power rpm real / model | Worst torque in band |
|---|---:|---:|---:|---:|---:|
| Toyota 2JZ-GTE 3.0 I6 (US Supra) | 239 / 427 | 249 / 410 | +4% / -4% | 5600 / 6750 | 96% |
| Honda K20C1 2.0T (Civic Type R FK8) | 228 / 400 | 211 / 376 | -7% / -6% | 6500 / 7000 | 87% |
| Mazda SkyActiv-G 2.0 (MX-5 ND2) | 135 / 205 | 124 / 194 | -8% / -5% | 7000 / 7000 |  |
| Ford 5.0 Coyote Gen 3 (Mustang GT 2018) | 343 / 569 | 328 / 520 | -4% / -9% | 7000 / 6750 |  |
| BMW S58 3.0 twin-turbo I6 (M3 Competition) | 375 / 650 | 361 / 626 | -4% / -4% | 6250 / 7000 | 86% |
| Porsche 4.0 flat-6 (992 GT3) | 375 / 470 | 379 / 455 | +1% / -3% | 8400 / 8750 |  |
| VW 2.0 TDI EA288 150 PS | 110 / 340 | 118 / 322 | +7% / -5% | 3500 / 4500 | 90% |
| Mercedes-AMG M139 2.0T (A45 S) | 310 / 500 | 328 / 451 | +6% / -10% | 6750 / 7000 | 86% |
| Lamborghini 5.2 V10 (Huracán EVO) | 470 / 600 | 427 / 555 | -9% / -8% | 8000 / 8000 |  |
| Nissan VR38DETT 3.8 V6 (GT-R 2017) | 419 / 632 | 401 / 576 | -4% / -9% | 6800 / 7000 | 86% |
| Honda F20C 2.0 (S2000 AP1) | 177 / 208 | 172 / 213 | -3% / 2% | 8300 / 8000 |  |
| Toyota 1GD-FTV 2.8 diesel (Hilux) | 150 / 500 | 136 / 464 | -9% / -7% | 3400 / 4000 | 85% |
| VW 1.4 TSI EA211 150 PS I4 | 110 / 250 | 132 / 232 | +20% / -7% | 5500 / 6000 | 78% |
| Ford 1.5 EcoBoost 182 PS I4 | 134 / 240 | 150 / 250 | +12% / 4% | 6000 / 6500 | 89% |
| Peugeot EB2DT 1.2 PureTech 110 I3 | 81 / 205 | 112 / 185 | +39% / -10% | 5500 / 6000 | 63% |
| PSA/BMW EP6DTS 1.6 THP (Mini Cooper S R56) | 128 / 240 | 166 / 250 | +29% / 4% | 5500 / 6500 | 89% |
| Hyundai Gamma 1.6 T-GDI (Veloster Turbo) | 150 / 265 | 168 / 254 | +12% / -4% | 6000 / 6500 | 67% |
| Hyundai Theta II 2.0 T-GDI (Sonata 2011) | 204 / 365 | 206 / 318 | +1% / -13% | 6000 / 6500 | 72% |
| GM LNF 2.0T (Cobalt SS) | 191 / 353 | 221 / 339 | +16% / -4% | 5300 / 6500 | 88% |
| Mazda SkyActiv 2.5T (CX-9) | 170 / 420 | 213 / 364 | +26% / -13% | 5000 / 6000 | 80% |
| BMW B58 3.0T I6 (M340i) | 275 / 500 | 292 / 478 | +6% / -4% | 5500 / 7000 | 87% |
| Audi 4.0 TFSI twin-turbo V8 (RS6 C7) | 412 / 700 | 413 / 665 | 0% / -5% | 6000 / 7000 | 85% |
| Porsche 996 Turbo M96/70 flat-6 | 309 / 560 | 342 / 510 | +11% / -9% | 6000 / 6750 | 82% |
| Toyota 3S-GTE 2.0T (ST205 Celica GT-Four) | 183 / 304 | 176 / 276 | -4% / -9% | 6000 / 6750 | 86% |
| Nissan SR20DET 2.0T (S15 Silvia) | 184 / 275 | 176 / 269 | -4% / -2% | 6400 / 7000 | 98% |
| Nissan RB26DETT 2.6 twin-turbo I6 | 206 / 363 | 215 / 329 | +4% / -9% | 6800 / 7500 | 90% |
| Subaru EJ257 2.5T (WRX STI 2008) | 227 / 393 | 240 / 364 | +6% / -7% | 6000 / 6500 | 90% |
| Suzuki K6A 660 turbo I3 (Jimny JB23) | 47 / 103 | 65 / 86 | +37% / -16% | 6000 / 7500 | 74% |
| Honda S07A 660 turbo I3 (S660) | 47 / 104 | 65 / 93 | +38% / -11% | 6000 / 7000 | 82% |
| Mercedes OM651 2.1 diesel (C220 CDI) | 125 / 400 | 128 / 361 | +2% / -10% | 3800 / 4500 | 74% |
| PSA DW10 2.0 HDi 136 hp | 100 / 320 | 113 / 323 | +13% / 1% | 4000 / 4500 | 100% |
| BMW M57 3.0d I6 (330d) | 170 / 500 | 175 / 511 | +3% / 2% | 4000 / 4250 | 102% |
| Ford 6.7 Power Stroke V8 diesel (2011) | 291 / 997 | 294 / 1199 | +1% / 20% | 2800 / 3500 | 117% |
| Volvo D13K500 12.8 diesel I6 (truck) | 368 / 2500 | 477 / 2363 | +30% / -6% | 1600 / 2000 | 67% |
| BMW S65B40 4.0 V8 (M3 E92) | 309 / 400 | 315 / 457 | +2% / 14% | 8300 / 7500 |  |
| BMW S85B50 5.0 V10 (M5 E60) | 373 / 520 | 396 / 599 | +6% / 15% | 7750 / 7250 |  |
| Honda B18C 1.8 Type R (USDM) | 145 / 178 | 151 / 189 | +4% / 6% | 8000 / 8000 |  |
| Honda F22C1 2.2 (S2000 AP2 USDM) | 177 / 218 | 174 / 226 | -1% / 3% | 7800 / 7750 |  |
| Porsche 997.1 GT3 3.6 flat-6 (M97/76) | 305 / 405 | 250 / 346 | -18% / -15% | 7600 / 8250 |  |
| Yamaha YZF-R1 (2009) 998 cc crossplane I4 | 133 / 115 | 105 / 89 | -21% / -22% | 12500 / 11500 |  |
| Ducati 1098 V-twin desmo | 119 / 122 | 79 / 84 | -34% / -31% | 9750 / 9500 |  |
| Honda K24Z 2.4 I4 (Accord 2008) | 132 / 218 | 116 / 201 | -12% / -8% | 6500 / 6500 |  |
| Toyota 2AR-FE 2.5 I4 (Camry 2010) | 133 / 232 | 120 / 210 | -9% / -10% | 6000 / 6500 |  |
| Nissan VQ35DE 3.5 V6 (350Z 2005) | 214 / 371 | 193 / 301 | -10% / -19% | 6200 / 6500 |  |
| GM LS1 5.7 V8 (Corvette C5 1997) | 257 / 475 | 270 / 496 | +5% / 4% | 5600 / 6000 |  |
| Chrysler 5.7 Hemi V8 (Charger R/T 2009) | 276 / 535 | 264 / 488 | -4% / -9% | 5000 / 5750 |  |
| VW Type 1 1600 dual-port flat-4 (carb) | 44 / 108 | 48 / 112 | +8% / 4% | 4400 / 5000 |  |
| Mercedes M113K 5.5 SC V8 (SL55 AMG) | 350 / 700 | 370 / 644 | +6% / -8% | 6100 / 6000 | 86% |
| Ford 5.4 Shelby GT500 V8 (Roots TVS 2300) | 373 / 651 | 327 / 599 | -12% / -8% | 6000 / 6250 | 91% |
| Audi 3.0 TFSI supercharged V6 (S4 B8) | 245 / 440 | 267 / 405 | +9% / -8% | 5800 / 6750 | 87% |
| Mercedes M271 1.8 Kompressor I4 (C200K) | 120 / 240 | 128 / 208 | +7% / -13% | 5500 / 6000 | 83% |
| Subaru FA24 2.4T flat-4 (WRX 2022) | 202 / 350 | 206 / 350 | +2% / -0% | 5600 / 6000 | 89% |
| GM LS7 7.0 V8 (Corvette Z06 C6) | 376 / 637 | 376 / 610 | -0% / -4% | 6300 / 6750 |  |
| Audi 2.5 TFSI I5 (RS3 8V) | 294 / 480 | 262 / 440 | -11% / -8% | 6000 / 7000 | 74% |
| Ford 3.5 EcoBoost V6 (F-150 2017) | 280 / 637 | 321 / 514 | +15% / -19% | 5000 / 6000 | 76% |

**What changed in the model (src/engine/sim.ts, all constants in the exported `K` object, none keyed on an engine):**

- *Turbo spool onset.* Exhaust-flow onset `FON` 0.14 -> 0.0175 of compressor capacity and its span `WIDTH` 0.18 -> 0.238, so
  small DI/VVT hardware makes boost from low rpm rather than from ~3000 rpm. A variable-geometry turbine keeps
  `VGTF` = 0.805 (was 0.55) of the fixed-geometry deficit so it still spools earlier than the same fixed turbine.
- *Turbine flow ceiling (power taper).* The exhaust-limited pressure ratio `K.FLOWK*cap*arFlow/(mdot + K.FLOW0*cap*arFlow)`
  (was 1.15 / 0.15 -> 1.3068 / 0.2383) now tapers boost once the engine's flow approaches the wheel's capacity.
- *Compressor sees the air actually swallowed.* `evaluate` now runs the boost model a second time with the boosted-engine
  volumetric efficiency, so extra air drawn into the cylinders is also drawn through the compressor/turbine flow limits
  (previously the limit saw the unboosted VE).
- *Boosted low-speed VE.* With a pressurised manifold the cylinder is not emptied by reversion before intake-valve
  closing, so boosted VE cannot fall below `VFLOOR` (0.9) of the peak VE (faded in with boost, out between 3000 and 5000 rpm).
  Peak-rpm VE and every NA engine are untouched.
- *Diesel VE.* `VE_DIESEL` 0.93 -> 0.9306 (unchanged to 4 digits; the old constant is now a named, documented constant).

**Known gaps (asserted with `it.fails` so they cannot silently regress or silently heal):**

- Small downsized turbos (1.2 L I3, 1.4 / 1.5 / 1.6 L, 2.5 L SkyActiv) are 10-39 % high in peak kW and reach their torque
  plateau at 2500-3500 rpm rather than 1500: the model's turbine/compressor capacity scales with the user's inducer size
  only, so it cannot tell a K03-class wheel on a 1.4 L from the same wheel on a 2.0 L, and its NA cam VE shape still rises
  with rpm. The two kei turbos are additionally capped by Japanese regulation at 47 kW (not physical).
- A45 / RS3 / 3.5 EcoBoost class (large turbo, high boost) are 10-30 % off in either direction.
- Motorcycle engines (R1, 1098), the 997 GT3, ITB V8/V10 torque (+14-15 %) and mainstream NA 2.4-3.5 L torque (-8 to -19 %)
  are not fixed: the NA VE model has a single base VE with several 2-3 % hardware multipliers that stack for default parts.
- 12.8 L truck diesel: torque band at 1050-1400 rpm is 67 % of rated.

### Calibration mechanisms and component envelopes

- **Bottom-end speed:** ratings are assembly mean-piston-speed envelopes, not a universal 22 m/s ceiling. Cranks are
  cast/forged/billet = 20.5/28/30 m/s; rods cast/forged/titanium = 20.5/26/29; pistons cast/hypereutectic/forged =
  20.5/24/26. Titanium rods reduce reciprocating assembly inertia, allowing a 1.14 factor on the non-cast piston
  envelope. The weakest crank, rod or piston still wins; neither titanium rods nor a billet crank upgrade cast pistons.
  Rod-ratio and build-quality factors still apply, as does the diesel 0.9 factor. The rpm limit is `30*speed/stroke`,
  bounded by valve float. This admits long-stroke production rev ranges while retaining warnings for weak parts.
- **Valvetrain/cam packages:** valve-float bases remain OHV/SOHC/DOHC/desmo/pneumatic = 6600/7600/9000/11500/17500 rpm,
  multiplied by soft/stock/stiff/race spring factors .86/1/1.12/1.26, valve-count and cam-acceleration terms, and the
  inverse square root of explicit lift. Named sport/race cams describe broad matched lobe/spring packages: their
  effective area-time index gains `.1` with stiff springs or `1.2` with race springs, weighted by
  `smooth(cam-1)*clamp((4-cam)/2,0,1)` to preserve mild profiles and taper at the extreme family. Both filling-band
  placement and discharge coefficient use that effective index. Explicit custom duration/lift, VVL's separately
  switched lobes, OHV, diesel and rotary profiles are not reinterpreted this way. Raising the rev limiter alone never
  retunes breathing. These coarse named packages are not substitutes for measured cam lobes.
- **NA gas exchange:** dual phasing recovers up to 10% trapped charge around `0.8*camRpm`, scaled by phasing range and
  cam duration, with a log-rpm width of .3. This represents overlap/scavenging optimisation, rather than a V8 output
  multiplier. The VVL branch already has its high-area filling increment; boosted engines do not get this NA
  scavenging term. Intake-only phasing now also advances the effective closing/filling band at low speed on long
  lobes: a maximum `.35*smooth(index-1)*range/40` centre shift, fading between .5 and 1 times the original lobe rpm.
  Zero phasing range eliminates both timing effects. Equal-length headers retain more high-order scavenging above their primary resonance (4% maximum
  detuning loss versus 10% for the other tubular arrangements). Valve Mach, runner, throttle and exhaust-flow losses
  remain in place.
- **Switched-lobe sport heads:** named sport VVL with stiff/race springs has an additional high-lobe area reserve
  `A = smooth(cam-1)*clamp(3-cam,0,1)`. It vanishes for mild profiles, already-race profiles, explicit cam lobes,
  OHV, diesel and rotary engines. The high-lobe index is `cam+.7+.5*A`, blended through the existing switch window.
  NA high-speed filling recovers up to `24%*A`, ramping between .65 and .95 times that lobe's stroke-scaled rpm.
  This represents the high-lift lobe's area-time/scavenging reserve, not a power multiplier or a limiter-dependent
  retune. The low lobe is unchanged, boosted engines receive no NA ram increment, and valve Mach, intake/exhaust
  restrictions, burn duration and friction still limit output.
- **Turbo flow:** spool/exhaust-energy reference flow remains `.26*(D/50mm)^2.1` kg/s per wheel, with trim and topology
  factors. Maximum corrected compressor flow is now separate: `.36*(D/50mm)^2.1` with the same factors. Divided
  twin-scroll turbines recover high-flow pulse energy according to the head's area-time proxy,
  `clamp((Cd/.5)^2,1,2.1)`, without reducing the wheel's spool demand. Rotary ports do not receive this four-stroke
  valve-pulse recovery. Boost is bounded by the controller target, the turbine flow envelope and the independent
  compressor mass-flow ceiling; a large valve lift never creates unlimited compressor flow. The latter pressure
  bound assumes isothermal swallowing, conservatively omitting the extra flow headroom from compressor heating.
  The M139 configuration now holds approximately 2 bar through 6750 rpm rather than losing half its boost.
- **Low-speed turbo energy and regulation:** spool still uses wheel area, trim, A/R and unboosted engine flow, but
  a bounded exhaust-energy recovery accounts for parallel bank pulses (1.8 twin / 1.2 quad) or phased DI scavenging
  (1 to 1.5 with phasing range); use the larger recovery, not their product. This proxy recovers some of the boosted
  exhaust energy omitted by ambient-flow-only spool. It never enlarges compressor capacity. Phased gasoline DI
  additionally retains up to 1.5% more low-speed charge, fading from 3000 to 5000 rpm without sending port-injected
  fuel into the turbine. Scavenging also purges hot residual gas: the existing low-speed knock-demand term (up to
  4 RON, fading to zero at 3500 rpm) is attenuated by phasing travel and boost pressure head, reaching full purge
  at `PR-1 >= .5`. It never removes the separate compression, boost, temperature or timing octane demands, and
  off-boost/port-injected engines retain their original residual penalty. Sequential port-injected hardware retains the old ramp; large wheels and A/R still delay
  spool. Wastegate targets remain pressure ceilings: equal low/high defaults request full target boost as soon as
  turbine energy permits, not a target that rises with rpm. Mechanical control remains limited to the spring.
  Turbine pumping is `.33*(PRturbo-1)*(.7/AR)^.7` bar (external gate factor .9), retaining the exhaust-pressure cost
  of the earlier full-boost plateau rather than treating recovered turbine energy as free brake work.
- **Variable turbine geometry:** `ind.vgt` is real turbo hardware, off by default and available for every turbo
  aspiration, including gasoline. Closing the vanes reduces both the spool onset and energy-ramp width to .55 of
  their fixed-geometry values; vanes open at high flow, leaving compressor/turbine flow ceilings unchanged. The
  existing response hint gains .12. Hidden `diesel.vgt` remains a diesel-only compatibility alias for saved designs.
  Both keys resolve to the same hardware flag, so the existing VGT actuator mesh and exported simulated curves
  already follow the new option; no separate BeamNG or geometry implementation is needed.
- **Combustion/strength:** combined port/direct injection retains the direct-injection 3-RON knock-margin credit.
  Aluminium block and hypereutectic/forged piston pressure envelopes are 160 and 150/190 bar respectively, with the
  weakest rod/crank still enforced; cast pistons remain at 100 bar. These are empirical production assembly envelopes,
  not guarantees for every casting or alloy. The diesel combustion-speed window is `1.20*rpmComb` versus gasoline's
  `1.25*rpmComb`, accounting for mixing-limited high-speed heat release without cutting low-speed diesel torque.
  Common-rail diesel's relative indicated efficiency additionally recovers `.03*sqrt(rail/1800)` at low speed,
  fading from 2000 to 3500 rpm as the useful injection/mixing window contracts. This raises low-speed torque
  without inflating the high-speed diesel power peak or changing the smoke limit.
- **Dry-sump losses:** recovered windage is `Sp²*(.00018+.0015*smooth((Sp-18)/8))` bar. Oil entrainment/scavenging matters
  progressively more above 18 m/s, rather than giving a blanket power bonus. The dry-sump pump's baseline friction
  remains, and FMEP remains positive. This helps high-rev NA power without inflating low-speed boosted presets.

The model remains a fixed-cost algebraic calculation per rpm sample, with no map-solving loop or engine-specific
lookup. `tests/engine-calibration.test.ts` adds generic sweeps for weakest-component limits, explicit-cam invariance,
phasing range, boost retention/choke, compressor-flow bounds, overload warnings and high-speed windage.
`tests/engine-induction-calibration.test.ts` also covers VGT visibility/defaults/round trips and legacy compatibility,
low-speed versus high-speed effects, turbo size/A/R, phasing travel, controller/spring ceilings and switched-lobe
spring/switch/explicit-cam/limiter invariants. Existing test inputs and thresholds are unchanged.

## Performance model (0-D, evaluated per 250 rpm)

1. **Volumetric efficiency**: base `0.97 * cam * flow * resonance * intake/exhaust factors` (with physically motivated
   tuned-runner and variable-lift head increments). `cam` is a log-gaussian around a
   cam-profile rpm (scaled by stroke) with a floor; VVT widens it in proportion to phasing range; VVL blends from the mild to the wild lobe across a 500 rpm window centred on its switch speed. `flow` is
   a valve-Mach choke `1/(1+(Z/0.7)^6)` with `Z = Sp/c/(valve area ratio * Cd)` (valves, cam lift). `resonance` is a runner
   tuned to `rpm = 2040/(L+0.04)` plus a half-order bump, weighted by plenum size. Carb capacity, filter, header type,
   exhaust gas velocity (pipe diameter), cats and muffler multiply in.
2. **Forced induction**: separate turbo spool/turbine reference (`0.26`) and compressor choke (`0.36`) flow scales
   multiply `(D/50mm)^2.1` kg/s per turbo, with bounded twin-scroll pulse recovery as described above; spool is a smoothstep of exhaust flow / capacity against an onset set by A/R (twin-scroll, sequential, compound,
   external wastegate, anti-lag and VGT move it), with bounded low-speed exhaust-energy recovery; the electronic
   controller follows two rpm targets up to the flow ceiling, or mechanical control caps boost at the spring.
   Positive-displacement blowers solve flow balance
   (`blower L/rev * ratio` against engine swallowing, with slip), centrifugal is `PR-1 ~ (ratio*rpm)^2`; twincharge fades the
   blower out as the turbo spools. Compressor heating `T2` and intercooler effectiveness/pressure drop set charge
   temperature; blower parasitic power is `m cp T (PR^0.286-1)/eta`.
3. **Indicated mean pressure** `IMEP = eta_i * rho * VE * f(phi) * LHV/AFR`. `eta_i = (1 - r^(1-gamma)) * eta_rel * ignition
   * flame-speed(rpm) * tune`, with gamma 1.3 (1.35 diesel), eta_rel 0.78 (diesel 0.72, rotary 0.66, +direct injection).
4. **Knock**: required octane `90 + 4.5(r-10) + 17 ln(PR) + 0.12(T3-318K) + bore, rpm, mixture and timing terms`; if the fuel's
   RON (E85/methanol effectively higher, direct injection +) is lower, a fitted knock sensor retards timing ~0.9 deg per point (max 18),
   costing `1 - 0.0018*theta^2`, and the reliability model penalises heavy retard. Diesel has no knock; smoke limit sets
   lambda, peak cylinder pressure is checked against block/piston/rod/crank limits.
5. **Losses**: FMEP `= f0 + f1*Sp + f2*Sp^2 + 0.03*IMEP` (valvetrain, valve count, VVT/VVL, balance shafts, dry sump, rod ratio,
   tune, diesel/rotary factors, speed-dependent dry-sump windage recovery), WOT pumping, turbine back-pressure. `torque = BMEP*V/(4 pi) - P_blower/omega`.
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

## Hybrid systems

`hybrid.kind` selects none, 48 V mild, full, or plug-in hybrid. Placement is crank/gearbox input (P2), front e-axle,
or rear e-axle; mild systems are always crank-mounted. Motor power, torque and maximum rpm form a constant-torque then
constant-power `motorTorqueCurve`. Battery capacity, voltage and chemistry determine pack mass; usable capacity gives
EV range (zero for mild systems). Regen and assist/balanced/charge/EV strategies are retained, and combined output is
reported as `systemPeakKw`/`systemPeakNm`. ICE `peakPower` and `peakTorque` stay combustion-only so BeamNG can combine
the two devices without double-counting.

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
Their mean selects the continuous cam family index `(meanDuration-192)/30`, clamped to 0..4.5. More duration moves the
log-gaussian filling band up and lowers its low-speed floor. The standard economy/road/sport/race/extreme selector remains
available when custom lobes are off. Duration measurements at this checking height are not advertised seat durations.

- `top.lsa`: signed overlap at the checking height is `(intakeDuration+exhaustDuration)/2 - 2*LSA`. More overlap reduces
  low-speed trapped charge, vacuum and combustion stability; idle speed rises by 3 rpm per positive overlap degree.
  At high rpm the reversion penalty fades. Negative overlap does not imply reverse exhaust flow.
- `top.lift`: valve-flow coefficient grows with `sqrt(lift/10 mm)`. The float limit falls with the inverse square root
  because lift increases spring acceleration demand. Existing soft/stock/stiff/race springs scale the float limit;
  desmo/pneumatic mechanisms retain their corresponding limits.
- `top.vvtRange`: scales the existing VVT widening and low-speed filling benefits relative to 40 crank degrees;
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
  smoke limit) and FMEP. The full fast-model friction law is reused, adjusting its pressure term to integrated IMEP.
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
the <3 s V8 sweep budget. Existing fast-model calibration tests remain unchanged.

### Saved curves and export

`EngineVariant.detailedDyno` stores the complete versioned result in ordinary design JSON. A canonical key of resolved
engine parameters ties it to its inputs; edits make it stale. `useDetailedCurve` is opt-in. Normalization validates saved
curves/traces and discards stale/corrupt results. The pipeline uses a valid opted-in result as the variant's EngineSpec
curves/peaks, so the existing BeamNG gross-friction/boost conversion consumes those net torques unchanged. Export never
runs the slower solver implicitly. Missing/stale results fall back to the fast curve; the Engine tab identifies stale
results and offers rerun. Undo/redo restores the saved result and toggle along with the variant.

Limitations: inferred named lobes/port dimensions and wall/combustion coefficients are engineering approximations,
not measured engine maps. The cycle solver does not model individual bank firing-order interactions, detailed turbine
transients, flame-front geometry or a separate nitrous combustion chemistry. Hybrid assist remains separate from ICE
cycle torque. Reliability/thermal/BSFC metadata remains the fast model's estimate even when detailed export is selected.
