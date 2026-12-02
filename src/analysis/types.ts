/** Inputs and outputs of the handling / performance analysis. Pure data, SI units unless named otherwise. */
import type { AxleSuspension } from '../suspension/model';

export interface AxleInput {
  /** Wheel rate of the springs (N/m), anti-roll bar rate (N/m, 0 when off), track (m). */
  springNm: number;
  arbNm: number;
  track: number;
  bumpDamp: number; // N·s/m at the wheel
  reboundDamp: number;
  /** Tyre: nominal load (N) at which `grip` applies, peak friction coefficient, load sensitivity exponent n (0 = none). */
  tyreRadius: number;
  tyreWidth: number;
  grip: number;
  loadSens: number;
  /** Unsprung mass per corner (kg) and roll-centre height (m). */
  unsprungKg: number;
  rollCentre: number;
  /** Vertical tyre stiffness (N/m). */
  tyreVertical: number;
  /** Extra roll stiffness of the axle itself (Nm/rad): leaf pack, twist beam. */
  rollExtra?: number;
  /** Static camber (deg, top outward positive) and the outer-wheel camber change per degree of body roll (deg/deg). */
  camberStatic?: number;
  camberRollRate?: number;
  /** Share (0..1) of this axle's braking / drive load transfer carried through the arms. */
  antiDive?: number;
  antiSquat?: number;
  /** Full kinematic and spring/damper model of the axle, for the Chassis tab charts. */
  susp?: AxleSuspension;
}

export interface VehicleInput {
  massKg: number;
  /** Fraction of the static weight on the front axle. */
  frontFrac: number;
  cogHeight: number; // m above ground
  wheelbase: number;
  front: AxleInput;
  rear: AxleInput;
  steeringRatio: number; // hand wheel degrees per road-wheel degree
  /** Aero: drag area Cd*A (m²) and lift-area coefficients (positive = downforce) per axle (m²). */
  cdA: number;
  clAFront: number;
  clARear: number;
  airDensity: number;
  rollingResistance: number;
  drive: 'FWD' | 'RWD' | 'AWD';
  /**
   * Axle used by the main engine/gearbox branch. This differs from `drive` for a through-the-road hybrid: an FWD
   * engine plus a rear e-axle is AWD overall, while the gearbox still turns the front tyre radius.
   */
  primaryDrive?: 'FWD' | 'RWD';
  /** Hybrid motor on an axle: an independent geared force path, not torque fed through the centre differential. */
  axleMotor?: { curve: [number, number][]; maxRpm: number; ratio: number; efficiency: number; axle: 'front' | 'rear'; tyreRadius: number };
  /** Crank torque [rpm, Nm]. For electric cars the motor-side curve. */
  torqueCurve: [number, number][];
  idleRpm: number;
  redlineRpm: number;
  maxRpm: number;
  /** Total ratios per gear (gear * final drive, or the reduction), highest ratio first. */
  gearRatios: number[];
  driveEfficiency: number;
  shiftTime: number; // s, no drive during shifts
  electric: boolean;
  /** Clutch-slip launch engine speed for combustion cars. */
  launchRpm: number;
  /** Detailed driveline (efficiency per gear, inertia, converter, diffs). Absent = a plain locked driveline from driveEfficiency/shiftTime. */
  driveline?: DrivelineSpec;
  brakeBias: number; // front fraction
  brakeTorqueTotal: number; // Nm at all four wheels
  abs: boolean;
  /** Brake hardware (disc/drum, rotor, pistons, disc radius). Absent = plain vented discs. */
  brakes?: import('./brakes').BrakeSpec;
}

/** How a differential or coupling holds torque between its two outputs; see analysis/drivetrain.ts lockTorque. */
export interface LockSpec {
  kind: 'open' | 'lsd' | 'torsen' | 'viscous' | 'locked' | 'ediff' | 'tvec';
  preload: number; // Nm
  power: number; // lock ratio under drive
  coast: number; // lock ratio under engine braking
  bias: number; // Torsen torque bias ratio
  viscousTorque: number; // Nm the coupling saturates at
  activeTorque: number; // Nm of cross torque the brakes/clutches can move
}

export interface DrivelineSpec {
  type: 'manual' | 'sequential' | 'dct' | 'automatic' | 'cvt' | 'ev';
  /** Overall efficiency per forward gear (gearbox, final drive, diffs, joints), parallel to VehicleInput.gearRatios. */
  gearEff: number[];
  shiftTime: number; // s
  /** Share of engine torque still reaching the wheels during a shift (0 = full interrupt, 1 = none). */
  shiftTorque: number;
  converter?: { stall: number; torqueRatio: number; lockup: boolean };
  clutchCapacity?: number; // Nm
  finalDrive: number;
  /** Rotating inertia (kg·m²): engine side (crank, flywheel, clutch or converter, gearbox input), after the gearbox, one wheel with its tyre. */
  engineInertia: number;
  outputInertia: number;
  wheelInertia: number;
  /** AWD only: how torque is shared between the axles. */
  awd?: { system: 'permanent' | 'ondemand' | 'parttime'; rearSplit: number; primary: 'front' | 'rear'; coupling: number; centre: LockSpec };
  /** Independent front/rear drive units (dual-motor EV): fixed demand split, with no imaginary centre coupling. */
  independentAxles?: { rearShare: number };
}

export interface Point {
  x: number;
  y: number;
}

export interface BalanceAtSpeed {
  speed: number; // m/s
  /** Understeer gradient (deg/g) at low lateral g and at 80 % of the limit. */
  kLow: number;
  kHigh: number;
}

export interface Handling {
  /** Static loads per axle (N). */
  staticFront: number;
  staticRear: number;
  /** Understeer gradient from static loads and cornering stiffness only (deg/g), the textbook bicycle model. */
  kBicycle: number;
  /** Understeer gradient incl. load transfer and tyre load sensitivity at low lateral g (deg/g) and near the limit. */
  kLow: number;
  kHigh: number;
  /** Characteristic speed (understeer) or critical speed (oversteer) in m/s, undefined when neutral. */
  characteristicSpeed?: number;
  criticalSpeed?: number;
  maxLatG: number;
  limitBalance: 'understeer' | 'oversteer' | 'neutral';
  /** Roll gradient (deg/g), roll stiffness per axle (Nm/rad), front share of roll stiffness. */
  rollGradient: number;
  rollStiffFront: number;
  rollStiffRear: number;
  rollStiffShare: number;
  /** Lateral load transfer per axle at 1 g (N). */
  loadTransferFront: number;
  loadTransferRear: number;
  /** Ride: sprung natural frequency (Hz), damping ratios and wheel-hop frequency per axle. */
  ride: Record<'front' | 'rear', { freq: number; zetaBump: number; zetaRebound: number; hopHz: number }>;
  flatRideRatio: number;
  /** Pitch response: nose-dive per g of braking and tail-squat per g of acceleration (deg/g), plus pitch (deg, nose-down +) vs longitudinal g. */
  pitch: { diveDegPerG: number; squatDegPerG: number; curve: Point[] };
  /** Steering-wheel angle (deg) vs lateral g at the reference speed, with the neutral (Ackermann) line. */
  steerCurve: { ay: number; steerWheel: number; neutral: number; understeerAngle: number }[];
  refSpeed: number;
  balanceBySpeed: BalanceAtSpeed[];
  yawGain: Point[]; // speed (km/h) -> yaw rate per steering input ((deg/s)/deg), linear model with kLow
  /** g-g envelope estimate: [lateral g, longitudinal g] points around the limit (accel >0, brake <0). */
  gg: Point[];
}

export interface Performance {
  powerToWeight: number; // kW/t
  peakKw: number;
  topSpeed: number; // m/s
  topSpeedLimit: 'power' | 'gearing';
  t0to100?: number;
  t0to200?: number;
  quarterMile?: { time: number; trapSpeed: number };
  /** Speed (km/h) vs time (s). */
  accelCurve: Point[];
  /** Per-gear tractive force (N) vs speed (km/h) plus drag+rolling resistance and the traction limit. */
  tractive: { gears: { label: string; points: Point[] }[]; resistance: Point[]; tractionLimit: Point[] };
  /** Road speed (km/h) at idle/redline per gear. */
  gearing: { label: string; ratio: number; vIdle: number; vRedline: number }[];
  brake100: { distance: number; time: number; avgDecel: number; limit: 'front lockup' | 'rear lockup' | 'balanced' | 'brake torque' };
  brakeFrontFraction: number;
  /** Peak braking decel (g) at low speed. */
  peakDecelG: number;
  /** Peak acceleration (g) in the 0-100 run, usually first gear at the traction limit. */
  peakAccelG: number;
}

export interface Analysis {
  input: VehicleInput;
  handling: Handling;
  performance: Performance;
  notes: string[];
}
