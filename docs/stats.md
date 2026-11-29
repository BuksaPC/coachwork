# Car stats: economy, cost, quality, ratings

Code: `src/stats/` (pure functions of a built car), UI: `src/ui/components/StatsPanel.tsx` in the Summary tab.
Every figure is an estimate. Quality sliders and ratings never change the built car or the BeamNG export.

## Fuel economy (`fuel.ts`, `cycles.ts`)
- Two synthetic 1 Hz cycles shaped like the real ones (not the official traces): a WLTC class 3-like cycle (1800 s, 23.3 km, max 133 km/h, four phases) and an EPA-highway-like cycle (765 s, 16.5 km). Combined consumption is the 50/50 mean.
- Road load comes from the analysis `VehicleInput`: rolling resistance, CdA, mass plus 100 kg test payload, rotating inertia from `effectiveMass`, per-gear driveline efficiency, gear ratios and tyre radius.
- Gear choice: the highest gear whose engine speed is above the shift speed (idle + 20 % of the idle-to-redline span, a bit more under acceleration) and whose torque covers 85 % of the demand.
- Engine fuel (Willans line): fuel power = (brake power + friction + pumping) / indicated efficiency.
  - Indicated efficiency = 3600 / (`bsfcMin` x LHV) x 1.14 (diesel 1.10). `bsfcMin` is the engine model's best-point BSFC (g/kWh); there is no full BSFC map, this derives one.
  - Friction mean pressure 0.85 bar + 0.15 bar per 1000 rpm (+0.25 diesel, +0.1 boosted); pumping loss 0.55 bar x (1 - load) for petrol, 0.08 for diesel.
  - Enrichment: up to +35 % fuel above 85 % load (petrol). Fuel cut on overrun above 1100 rpm. 300 W accessories. The WLTP-like run is cold: +3 %.
- Fuels: LHV / density / CO2 per litre: petrol 43.4 / 0.745 / 2.31, diesel 42.6 / 0.832 / 2.65, E85 29.2 / 0.78 / 1.6, methanol 19.9 / 0.792 / 1.09.
- Hybrids: braking energy x the hybrid's regen share x 0.7 round trip is credited back at 33 % engine efficiency (at most half the fuel). No engine-off or load shifting.
- EVs: wheel energy / (driveline x motor/inverter efficiency x 0.96 battery) + 450 W auxiliaries; regen returns braking energy x regen share x the same efficiencies; wall energy = battery energy / 0.90. Range = 95 % of the pack / consumption. Tailpipe CO2 is 0; the lifecycle figure uses 250 g/kWh.
- Range = tank / L per 100 km, or usable pack / kWh per 100 km. mpg is US mpg = 235.215 / (L/100 km).
- Calibration targets: 1.6 L hatch 5.5-7 L/100 km WLTP-like, V8 coupe 11-14, EV 15-18 kWh/100 km (tests/stats.test.ts).

## Cost model (`cost.ts`)
USD, 2026 supplier prices, bottom-up per section; then everything x 0.85 (calibration) x the section quality factor.
- Body: area = 0.55 x 2(LW + LH + WH); skin = area x kg/m2 x USD/kg x 1.4 scrap (mild steel 6.3 kg/m2 at 1.1, HSS 5.2 at 1.7, aluminium 3.1 at 5.5, carbon 2.5 at 45); forming labour per m2 (55 / 60 / 90 / 380) x (1 + 0.015 x panels); glass 0.22 x area x 80; paint 28/m2; 180 per door plus 180 for hood and boot.
- Chassis: structure base (monocoque 900, ladder 700, spaceframe 2800, tub 6500) x material factor x L x W / 8; brakes 450 x (torque/5200)^0.8 x disc scale^1.2 (+150 ABS); steering 260 (+180 power); wheels and tyres by radius, width and compound; ESC 220, TCS 60; fuel tank 40 + 1.5/L.
- Engine: ICE (700 + 135/cyl + 360/L displacement) x layout index (0.9-1.3 from the NVH hardware index) + 6/kW above 80 kW + 520 per turbo (+150 intercooler), 750 supercharger, diesel +30 % and +900, 350 after-treatment; hybrid +18/kW motor, +180/kWh. EV: motors (16 + 7)/kW + 300 each, pack 115/kWh (NMC) or 90 (LFP) x 1.25, +400.
- Drivetrain: gearbox (manual 520, sequential 1500, DCT 2300, automatic 1500, CVT 1100, +55 per gear above 4, +400 twin clutch, EV 150) and diffs (open 120 ... torque vectoring 1400; AWD +700, RWD +150, FWD +100; low range +750), scaled by 0.8 + peak Nm / 1500 (max 1.8), +120 final drive.
- Suspension per axle: macpherson 240, double wishbone 520, multilink 640, torsion beam 170, solid axle coil 220 / leaf 190, pushrod 1400; air springs +900, hydropneumatic +1800, monotube +60, coilover +180, ARB +35; adaptive dampers +700.
- Interior: 500 + 150 per m3 of cabin; seats (front x2, rear x1.5) by type; digital cluster +280, screen +360, console +90; shifter, wheel; cage 650 / 1800; carpet 70; belts and airbags 380.
- Fixtures: sum of a per-type price (mirror counts twice) plus 150 harness.
- Engineering hours (per section, x quality factor): body 180k x (1 + panels/20) x material; chassis 90k x structure; engine 220k + 25k/cyl + 60k/turbo (EV 240k + 1.2k/kWh); drivetrain by gearbox 30-190k; suspension 45k per axle x type factor; interior 110k+; fixtures 3k each + 10k. Development months = hours / (500 engineers x 150 h).
- Price: parts x 1.03 + assembly ((8 + 1.1 h per 1000 USD parts) x 38 USD x 1.8) + development (hours x 85 USD + tooling 1.6M x (6 + panels)) / planned units. Planned units = 100000 / (kW / 120)^1.5, at least 1500, so fast cars carry more amortisation. Margin = 1.3 + 0.004 x (kW - 100) (+0.15 carbon), then x 1.1 distribution. Typical results: 1.6 L sedan 22k, V8 coupe 52k, twin-turbo V8 supercar 97k.

## Quality sliders (`quality.ts`)
Seven sections (body, chassis, engine, drivetrain, suspension, interior, fixtures), integer -15..+15, stored as optional `design.quality` (absent or 0 = unchanged, so old designs and exports are identical).
- Cost x e^(0.022 q) (+15: x1.39, -15: x0.72); engineering time x e^(0.035 q) (+15: x1.69, -15: x0.59).
- Reliability rating: + 0.9 x 3.3 x weight x q points (engine 0.3, drivetrain 0.2, others 0.1).
- Comfort: +0.2 q suspension, +0.2 q interior, +0.1 q body. Sportiness: +0.2 engine, +0.15 suspension, +0.1 drivetrain, +0.05 chassis. Prestige, safety, drivability, practicality have similar small terms (see `ratings.ts`).
- Fuel use: x (1 - 0.002 q_engine); driveline losses x (1 - 0.01 q_drivetrain).
- The handling/drivetrain simulation and the BeamNG export ignore the sliders.

## Ratings (`ratings.ts`)
Each of drivability, sportiness, comfort, prestige, safety, practicality, utility, off-road, reliability, economy, environmental is a weighted mean of components, each an input scaled linearly between a poor and a good value (0..1), times 100, plus the small quality term. The Summary bars show the components, values and weights in a tooltip.
- Comfort: ride frequency (best near 1.0-1.3 Hz, falls as springs stiffen), damping ratio (best 0.35), NVH, cruise rpm, seats, sidewall height, trim, adaptive/air.
- Off-road: ground clearance (floor pan height), approach/departure angles (floor height over overhang minus 0.9 tyre radius, body assumed centred on the wheelbase), driven wheels (AWD 0.65, + low range 0.35), lockers/LSDs, axle articulation by suspension type, sidewall, torque, mass, frame.
- Safety: structure type and material, crash strength, mass, ESC/TCS/ABS, braking distance, limit balance, CoG height, cage, front overhang.
- Others: see the component list in `ratings.ts` (`rate`). Economy uses the simulated consumption and price; environmental uses CO2 (grid-inclusive for EVs), the engine's emissions index, mass, displacement and fuel.

## Era realism (`src/core/era.ts`, `src/core/era-table.ts`)
Optional, off by default (`meta.eraRealism`, checkbox in the Export tab). When on, `eraWarnings` adds one "Era: ..." build warning
per technology the design uses that is newer than `meta.year` (it warns, never blocks). The date table is one data file,
`era-table.ts`, one row per technology with a short source note (DCT 2003, CVT 1987, carbon-ceramic brakes 2001, ABS 1978, TCS 1987,
ESC 1995, adaptive dampers 1983, torque vectoring 1996, turbo 1962, multi-turbo 1986, direct injection 1996, VVT 1980, VTEC-style lift
1989, hybrids 1997/1999/2008, EV 1996, slim LED lamps 2004, ...). Not covered because the design has no parameter for them: air
suspension and tyre construction (radial vs bias; the nearest proxy is the under-50-series tyre row).
Two small stat nudges, both zero when the mode is off:
- Safety rating: `+0.25 points per year before 2010`, up to +15 (older cars are judged against the era's lower expectations).
- Price: shown in the model year's money, 2026 price x 1.035^-(2026-year), floored at 0.1. Ratings still use the 2026-dollar price.
