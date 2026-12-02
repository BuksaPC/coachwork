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
| roll-centre height | from the front-view linkage solve (`src/suspension/kinematics.ts`, see Suspension model below) at the design ride height; rigid axles use the lateral-link height (legacy table 0.25 / 0.35 / 0.40 m when on auto) |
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
- **g-g estimate**: a friction ellipse from max lateral g, peak launch acceleration and peak braking decel. It is a sketch, not a simulation; the chart uses equal x/y scale so the balance is not visually distorted.

Not modelled: toe and caster effects on grip, aligning torque, steering compliance, tyre temperature and Ackermann geometry. Static
camber and kinematic camber in roll do affect grip; anti-dive/squat affect pitch; solved roll-centre height affects roll and load transfer.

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
- **Braking 100-0**: the bias splits wheel torque, exactly like the export, then axle forces are `T_front/r_front` and
  `T_rear/r_rear` (important with staggered tyre radii). Each axle's grip is `0.95` (ABS) or `0.85` (no ABS) of
  `sum Fy,max` at the braking load (static +- `m a h / L` + downforce). With ABS each axle saturates independently; without it the
  earlier locking axle caps the total. The ideal torque bias and torque needed to reach tyre grip are solved at low speed from both
  dynamic axle loads, independently of the current bias. Aero drag helps. Integrated in 0.25 m/s steps; the result says what limits it.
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


## Suspension model (`src/suspension`)

Everything below is shared by the Chassis tab charts, the handling analysis and the build warnings. Angles are degrees,
camber is top-outward positive, toe is toe-in positive.

### Kinematics (front view, per corner)

The knuckle is a rigid body with pose (wheel-centre y, z, rotation a). Constraints are solved by damped Newton iteration
for each wheel travel (a real planar linkage solve, not a fitted curve):

- double wishbone, multi-link (front-view SLA equivalent) and pushrod: two circle constraints, `|LO - LI| = L_lower`, `|UO - UI| = L_upper` (four-bar);
- MacPherson: one circle constraint (lower arm) plus the strut axis through the fixed top mount (slider);
- torsion beam, solid axles: rigid, camber change relative to the body in heave is zero.

Hardpoints scale from the track, tyre and rim sizes exactly as `chassis.ts` builds them; every option left on auto reproduces
that geometry. Options: lower arm angle, upper arm angle, upper/lower length ratio, strut inclination, roll-centre target
(bisects the upper arm angle) and, for rigid axles, the lateral-link height.

- **Camber vs travel**: `camber = static - (a - a0)`. **Track change**: lateral movement of the contact patch.
- **Roll centre**: instantaneous centre IC = intersection of the two constraint force lines (arm axes, or for the strut the arm axis and the perpendicular to the strut through its top mount). RC = height where the line contact patch to IC crosses the centreline. Migration with roll intersects the two wheels' lines with the outer wheel at +T sin(roll) and the inner at -T sin(roll).
- **Camber in roll**: outer wheel `static + camber(+T sin phi) + phi`, inner `static + camber(-T sin phi) - phi` (the body's own roll adds to the wheel camber to the ground). Equal parallel arms therefore give camber = body roll; a solid axle gives 0 to the ground (and -phi to the body). `camberRollRate` = d(outer camber)/d(roll).
- **Bump steer**: the tie rod is a circle about its inner pivot in front view; toe change = (y the rod forces - y the knuckle carries) / steering-arm length (0.13 m). The inner pivot is placed to minimise toe over the travel; the "tie-rod height offset" option moves it so the effect of a wrong pivot is visible (analysis only). First-order, plan-view compliance is not modelled.
- **Motion ratio** `MR = d(spring length)/d(wheel travel)` from the solved poses (pushrod: fixed 0.9 estimate); installation ratio `MR^2`; spring at the spring = wheel rate / MR^2.

### Wheel rate and dampers

`rate(z) = (k_w0 / MR0^2) MR(z)^2 (f_spring(z) + stop(z) + prog(z))` with the bump stop (`bumpStop x spring`, from `bumpStopStart x travelBump`, also at full droop) and the rising rate (`progressive x spring` from half the bump-stop distance), both smoothed over the BeamNG bound zone. `f_spring`: coil/torsion bar 1; leaf `1 + 0.25 z/z_bump`; gas springs `(1 - z/L)^-(gamma+1)` (air L = 0.30 m, gamma 1.3; hydropneumatic L = 0.16 m, gamma 1.4). The export approximates gas springs by adding 0.9 (air) or 1.6 (hydropneumatic) to the rising-rate bound; the chart shows both.

Damper force-velocity: bilinear in wheel velocity, `F = c v` below the split speed (`dampers.splitSpeed / MR`), `c v_s + c k_fast (v - v_s)` above, with seal friction by damper type (twin-tube 40 N, monotube 90 N, coilover 60 N, analysis only).

### Ride, roll and pitch

- Ride frequency and damping ratio per axle: `k = k_w k_t / (k_w + k_t)`, `m_c = W/2g - m_u`, `f = sqrt(k/m_c)/2pi`, `zeta = c / (2 sqrt(k m_c))`, wheel hop `sqrt((k_w + k_t)/m_u)/2pi`.
- Roll stiffness per axle `K = (k_wc k_t/(k_wc + k_t)) t^2/2 + K_intrinsic` where `K_intrinsic` is the leaf pack (9000 x 0.75^2 Nm/rad) or twist beam (18000 x 0.45^2) the exporter builds. Roll centre heights come from the kinematics, so they enter the roll axis, the geometric load transfer and the roll gradient.
- **Camber and grip**: each tyre's grip is scaled by `1 - 0.006 (camber - (-2))^2` (floor 0.6), with the camber of the outside/inside tyre `static +/- rate x roll`. This reduces axle capacity and cornering stiffness, so roll-camber rate and static camber move the understeer balance.
- **Pitch**: longitudinal load transfer `dW = m a h / L`; the part `AD x brake share` (front, braking), `AD_rear x (1 - bias)` (rear anti-lift), `AS x drive share` (squat) goes through the arms; the rest acts on the axle ride rates; pitch = (front + rear deflection) / L. Reported as dive deg/g and squat deg/g with a pitch curve.

### Export mapping and analysis-only items

Exported to BeamNG: arm lengths and angles, upper/lower ratio and roll-centre target (as arm mount positions), strut angle (upper knuckle joint), anti-dive on the front and anti-squat on the rear (tilt of the arm pivot axis, `tan = AD h / L`, h estimated as 0.33 x body height; solid-axle trailing links and torsion-beam pivots are tilted likewise), Panhard rod height of solid axles, spring/damper/bump-stop/rising rates, gas springs as extra rising rate. Analysis only: damper type, tie-rod offset and bump steer, kingpin readouts, rear anti-dive, front anti-squat, the torsion-beam roll-centre target, the gas-law curve, and the handling effects above. Note BeamNG's MacPherson uses a body-fixed slide rail, whereas the analysis pivots the strut about its top mount (the physical behaviour), so in-game camber change differs.

### Warnings

Ride frequency outside 0.8-3.5 Hz, damping ratio below 0.2 or above 1.0, rear frequency below 0.8 x front, roll centre above 0.45 m,
anti-dive/squat above 80 %, outside tyre above +3 deg camber at 1 g. The Chassis tab also compares bump travel with the sum of the body's
wheel gap, wheelhouse depth and ride-height offset, then offers a ride-height/travel fix. Static spring deflection is intentionally not subtracted from
bump travel: the exporter preloads the spring so the design position is zero travel.

### Chassis tuning helpers

Comfort, Sport and Track set front/rear ride-frequency targets, calculate wheel spring rates with the tyre in series, calculate bump and
rebound damping from target damping ratios, and match the anti-roll bars to the spring rates. One preset click writes all values in one
undo step. The steering panel estimates kerb-to-kerb turning diameter from wheelbase, front track and road-wheel lock, and reports
steering-wheel turns lock-to-lock from ratio x lock.

Drive traction uses the tyre grip times LONG_MU_RATIO (1.18, mu_x/mu_y), and a standing start loses 2-7 % of peak traction to wheelspin (fading out by 43 km/h). 0-100, top speed and the acceleration curve come from simulateDrivetrain on every tab.
