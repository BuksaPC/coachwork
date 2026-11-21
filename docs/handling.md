# Handling and performance analysis (`src/analysis`)

Pure TypeScript, no DOM, about 10 ms per run. `analyseCar(car)` turns a built car (or the UI's `BuiltLite`) into a
`VehicleInput` (`inputs.ts`) and then an `Analysis` = `handling` + `performance` + `notes` (`model.ts`, `analyse.ts`).
The numbers are estimates from a steady-state model, not measurements of BeamNG's tyre and beam simulation.

Symbols: m mass, W weight, L wheelbase, a/b CoG to front/rear axle, h CoG height, t track, g = 9.80665 m/s².

## Inputs and where they come from

| Input | Source |
|---|---|
| mass, front weight fraction, CoG height | generated vehicle (`vehicle.massKg`, `frontWeightFraction`, `centerOfGravity.z`) |
| wheel rates, damper rates, ARB rate | chassis sliders (wheel rates already include the motion ratio); ARB 0 when switched off |
| tyre width, radius, grip | wheel build (`TireSpec`); grip x (1 + 0.25 (softness - 0.6)) |
| tyre load sensitivity n | `0.15 x tires.loadSensitivity` |
| vertical tyre rate | 200 kN/m x sqrt(psi/32) x sqrt(width/0.205) x sidewall |
| unsprung mass per corner | 12 + 38 r kg (+25 kg for solid axles), an estimate |
| roll-centre height | per suspension type: macpherson 0.09, double wishbone 0.06, multilink 0.10, torsion beam 0.25, coil solid axle 0.35, leaf 0.40, pushrod 0.04 m, + half the ride-height offset. A typical value, **not read from the generated geometry** |
| torque curve, gears, final drive | active engine spec (hybrid motor on the crank added; electric uses its reduction) |
| Cd | table by body type (0.29 sedan ... 0.55 cab-over), A = 0.8 w h |
| downforce | from installed fixtures: wings, splitters, diffusers (below) |

## Tyre model

Per tyre at vertical load Fz: nominal load Fz0 = 4000 N x (width / 0.205 m).

- peak force `Fy,max = mu Fz0 (Fz/Fz0)^(1-n)` (load sensitivity: grip per newton falls as load rises);
- cornering stiffness `Ca = KC mu Fz0 (Fz/Fz0)^(1-nC)`, KC = 13 /rad, nC = 0.5 x (n / 0.15) (so Ca grows roughly with Fz^0.5);
- force at slip alpha: `Fy = Fy,max tanh(Ca alpha / Fy,max)`. Axle force is the sum of its two tyres.

Wider tyres raise Fz0, so at a given load they have more grip and stiffness, which is why wider rear tyres give more understeer.

## Lateral load transfer and roll

- Roll stiffness per axle: `K_phi = (k_c k_tyre / (k_c + k_tyre)) t^2 / 2` with wheel-centre roll rate `k_c = k_spring + 2 k_arb`.
  The jbeam bar is a torsionbar of `k_arb x arm^2` Nm/rad, which acts as a rate `k_arb` between the two wheels, so its roll
  stiffness is `k_arb t^2` (that is the `2 k_arb` above). Verify in game.
- Sprung mass `ms = m - 2 (mu_f + mu_r)`; sprung CoG height from the CoG and unsprung heights (tyre radius); roll axis height at the
  CoG = frontFraction x RC_f + (1 - frontFraction) x RC_r; moment arm `hh = h_s - h_RA`.
- Roll angle `phi = ms hh ay / (K_f + K_r - ms g hh)` (the `ms g hh` term is the weight shifting as the body leans).
  Roll gradient = `phi / ay_g` in deg/g.
- Axle load transfer `dFz = (ms_i ay RC_i + K_i phi + 2 mu_i ay r_i) / t_i`: geometric (through the roll centre), elastic
  (roll stiffness share), and unsprung. `ms_i` is the sprung mass share of the axle from the CoG position.
- Aero downforce adds `0.5 rho v^2 ClA` to each axle's static load.

## Steady-state cornering

At lateral acceleration ay the front axle must produce `Fy_f = (Wf/g) ay`, the rear `Fy_r = (Wr/g) ay`. Slip angles come from
inverting the axle force curve with the load-transferred tyre loads (`axleState`, `slipFor`). Then

- understeer angle `U = alpha_f - alpha_r`; the road-wheel angle needed on a circle is `delta = L ay / v^2 + U` (neutral line = `L ay / v^2`);
  the chart multiplies by the steering ratio to show the steering wheel angle, evaluated at 100 km/h;
- **understeer gradient** `K = dU / d(ay in g)` in deg/g: `kLow` between 0.02 g and 0.1 g, `kHigh` around 0.8 x max lateral g;
  `kBicycle = (Wf / Ca_f - Wr / Ca_r) x 57.3` uses static loads only (the textbook bicycle model);
- **characteristic speed** `v_ch = sqrt(L g / K_rad)` for K > 0; **critical speed** `sqrt(L g / -K_rad)` for K < 0 (oversteer);
- **yaw-rate gain** `r / delta = v / (L + K_rad v^2 / g)` with K evaluated at each speed (so downforce shows up);
- **maximum lateral g**: the largest ay at which both axles still satisfy `Fy_needed <= sum Fy,max` (bisection); the axle with the higher
  demand/supply ratio at that point decides `limitBalance` (front = understeer at the limit, within 2 % = neutral);
- **g-g estimate**: a friction ellipse from max lateral g, peak launch acceleration and peak braking decel. It is a sketch, not a simulation.

Not modelled: camber and toe effects on grip, aligning torque, steering compliance, roll steer, tyre temperature, anti-dive/anti-squat,
Ackermann geometry. Roll-centre height is a per-type constant, as above.

## Ride

Per corner sprung mass `m_c = W_axle/(2g) - mu`. Ride rate = spring in series with the tyre. Frequency `f = sqrt(k_ride / m_c) / 2 pi`,
damping ratio `zeta = c / (2 sqrt(k_ride m_c))` using the slow bump and rebound rates, wheel-hop `sqrt((k_spring + k_tyre) / mu) / 2 pi`,
flat-ride ratio = rear / front frequency (aim 1.1 to 1.3). The fast-damping split is ignored.

## Straight-line performance

- Resistance `0.5 rho CdA v^2 + Crr m g`, Crr by compound (0.009 eco ... 0.017 slick).
- Engine force per gear `T(rpm) ratio eta / r`, rpm from road speed. Efficiency: manual 0.92, sequential/DCT 0.93, automatic 0.87,
  CVT 0.86, electric 0.9. Combustion cars launch with clutch slip at about the peak-torque rpm.
- Traction limit of the driven axle: `sum Fy,max(Fz)` with `Fz = static +- m ax h / L +- downforce`; AWD uses both axles x 0.97.
  Traction-limited acceleration divides by `1.03 m`, engine-limited by `m (1.04 + 0.0025 ratio^2)`.
- Time-stepped (10 ms) launch with power-optimal upshifts (when the next gear pulls harder or the limiter is hit) and a shift
  dead time (manual 0.30 s, automatic 0.25, sequential 0.08, DCT 0.06). Gives 0-100, 0-200, quarter mile and trap speed.
- Top speed: highest speed at which the best gear's force (limited to max rpm) still exceeds resistance; reported as limited by
  power or by gearing.
- **Braking 100-0**: brake force capacity `T_total / r`, split by the bias. Each axle's grip is `0.95` (ABS) or `0.85` (no ABS) of
  `sum Fy,max` at the braking load (static +- `m a h / L` + downforce). With ABS each axle saturates independently; without it the
  earlier locking axle caps the total. Aero drag helps. Integrated in 0.25 m/s steps; the result says what limits it.
- Power-to-weight is peak crank power x efficiency over mass.

## Aero estimate (`aeroFromFixtures`)

Spoilers/wings: finite wing `CL = 2 pi (aoa + 2 deg) AR / (AR + 2)` capped at 1.6, area `span x chord`, x0.8 for the car's wake,
biplane x1.7; lip and ducktail styles a small fixed CL; induced drag added to CdA. Splitters: `ClA_front += depth x 0.8 width`
(x1.2 upturned). Diffusers: `ClA_rear` from length, width and angle. These are guesses: the exported jbeam does **not** derive lift
from the wing angle, so BeamNG will not match.

## Tests

`tests/analysis.test.ts` (sane numbers on presets; more rear roll stiffness, wider rear tyres, rearward weight bias, lower CoG,
power, drag, brakes, mass all move the right way), `tests/handling-charts.test.ts`, `tests/suspension-settings.test.ts` (new
suspension parameters reach the jbeam, lint-clean, settle stable).
