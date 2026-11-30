# Car stats: economy, ratings

Code: `src/stats/` (pure functions of a built car), UI: `src/ui/components/StatsPanel.tsx` in the Summary tab.
Every figure is an estimate. Ratings never change the built car or the BeamNG export.

## Fuel economy (`fuel.ts`, `cycles.ts`)
- Two synthetic 1 Hz cycles shaped like the real ones (not the official traces): a WLTC class 3-like cycle (1800 s, 23.3 km, max 133 km/h, four phases) and an EPA-highway-like cycle (765 s, 16.5 km). Combined consumption is the 50/50 mean.
- Road load comes from the analysis `VehicleInput`: rolling resistance, CdA, mass plus 100 kg test payload, rotating inertia from `effectiveMass`, per-gear driveline efficiency, gear ratios and tyre radius.
- Gear choice: the highest gear whose engine speed is above the shift speed (idle + 20 % of the idle-to-redline span, a bit more under acceleration) and whose torque covers 85 % of the demand.
- Engine fuel (Willans line): fuel power = (brake power + friction + pumping) / indicated efficiency.
  - Indicated efficiency = 3600 / (`bsfcMin` x LHV) x 1.14 (diesel 1.10). `bsfcMin` is the engine model's best-point BSFC (g/kWh); there is no full BSFC map, this derives one.
  - Friction mean pressure 0.85 bar + 0.15 bar per 1000 rpm (+0.25 diesel, +0.1 boosted); pumping loss 0.55 bar x (1 - load) for petrol, 0.08 for diesel.
  - Enrichment: up to +35 % fuel above 85 % load (petrol). Fuel cut on overrun above 1100 rpm. 300 W accessories. The WLTP-like run is cold: +3 %.
- Fuels: LHV / density / CO2 per litre: petrol 43.4 / 0.745 / 2.31, diesel 42.6 / 0.832 / 2.65, E85 29.2 / 0.78 / 1.6, methanol 19.9 / 0.792 / 1.09.
- Hybrids (energy accounted against the pack, `runCycle`): the engine is off at standstill and on overrun; the motor drives alone up to a strategy power (`HybridSpec.evShare`: assist 3 %, balanced 12 %, charge 0, EV priority 40 % of a 70 kW ceiling, limited to 80 % of the motor) while the pack is above its floor; above half engine load the motor assists by up to `assistScale` x motor kW (capped at 15 % of the engine demand); regen returns braking energy x regen x 0.9 x 0.96 to the pack (capped by motor power x regen and the pack window). Charge-sustaining runs (mild/full, and the charge-sustaining share of a plug-in) start mid-window and buy back the net pack swing with fuel at 24-31 % engine-to-battery efficiency by strategy (a surplus is credited, at most 15 % of the fuel); the charge strategy also loads the engine toward better points. A plug-in blends a charge-depleting run (from a full 82 % window; the grid energy is `kwh100`) with the charge-sustaining run by a utility factor 1 - exp(-EV range / 60 km) (halved for the charge strategy); range = tank range plus EV range.
- EVs: wheel energy / (driveline x motor/inverter efficiency x 0.96 battery) + 450 W auxiliaries; regen returns braking energy x regen share x the same efficiencies; wall energy = battery energy / 0.90. Range = 95 % of the pack / consumption. Tailpipe CO2 is 0; the lifecycle figure uses 250 g/kWh.
- Range = tank / L per 100 km, or usable pack / kWh per 100 km. mpg is US mpg = 235.215 / (L/100 km).
- Calibration targets: 1.6 L hatch 5.5-7 L/100 km WLTP-like, V8 coupe 11-14, EV 15-18 kWh/100 km (tests/stats.test.ts).

## Ratings (`ratings.ts`)
Each of drivability, sportiness, comfort, prestige, safety, practicality, utility, off-road, reliability, economy, environmental is a weighted mean of components, each an input scaled linearly between a poor and a good value (0..1), times 100. The Summary bars show the components, values and weights in a tooltip.
- Comfort: ride frequency (best near 1.0-1.3 Hz, falls as springs stiffen), damping ratio (best 0.35), NVH, cruise rpm, seats, sidewall height, trim, adaptive/air.
- Off-road: ground clearance (floor pan height), approach/departure angles (floor height over overhang minus 0.9 tyre radius, body assumed centred on the wheelbase), driven wheels (AWD 0.65, + low range 0.35), lockers/LSDs, axle articulation by suspension type, sidewall, torque, mass, frame.
- Safety: structure type and material, crash strength, mass, ESC/TCS/ABS, braking distance, limit balance, CoG height, cage, front overhang.
- Others: see the component list in `ratings.ts` (`rate`). Economy uses the simulated consumption, range and mass; prestige uses an interior trim level (0-1) from the interior parameters: seat grade, digital cluster, screen, console, steering wheel, shifter, carpet, minus a roll cage; environmental uses CO2 (grid-inclusive for EVs), the engine's emissions index, mass, displacement and fuel.

## Era realism (`src/core/era.ts`, `src/core/era-table.ts`)
Optional, off by default (`meta.eraRealism`, checkbox in the Export tab). When on, `eraWarnings` adds one "Era: ..." build warning
per technology the design uses that is newer than `meta.year` (it warns, never blocks). The date table is one data file,
`era-table.ts`, one row per technology with a short source note (DCT 2003, CVT 1987, carbon-ceramic brakes 2001, ABS 1978, TCS 1987,
ESC 1995, adaptive dampers 1983, torque vectoring 1996, turbo 1962, multi-turbo 1986, direct injection 1996, VVT 1980, VTEC-style lift
1989, hybrids 1997/1999/2008, EV 1996, slim LED lamps 2004, ...). Not covered because the design has no parameter for them: air
suspension and tyre construction (radial vs bias; the nearest proxy is the under-50-series tyre row).
One small stat nudge, zero when the mode is off:
- Safety rating: `+0.25 points per year before 2010`, up to +15 (older cars are judged against the era's lower expectations).
