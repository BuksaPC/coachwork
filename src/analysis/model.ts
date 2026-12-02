/**
 * Steady-state handling and straight-line performance model. Pure functions of VehicleInput; formulas are documented
 * in docs/handling.md. All of it is an estimate: BeamNG simulates the real tyre and beam model.
 */
import { simulateDrivetrain } from './drivetrain';
import type { AxleInput, BalanceAtSpeed, Handling, Performance, Point, VehicleInput } from './types';

export const G = 9.80665;
const RAD = 180 / Math.PI;
/** Cornering stiffness per unit of peak lateral force, 1/rad (Cα = KC · Fy,max). Typical road tyre: 12-14. */
export const KC = 13;
const TYRE_NOMINAL_PER_WIDTH = 4000 / 0.205; // N of "rated" load per metre of tread width

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function interp(pts: [number, number][], x: number): number {
  if (!pts.length) return 0;
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i][0]) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      return x1 === x0 ? y1 : y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return pts[pts.length - 1][1];
}

/**
 * Peak longitudinal friction of a road tyre relative to its lateral peak (mu_x / mu_y ~ 1.1-1.2 on dry asphalt: the contact
 * patch gives more in a straight line than sideways, and a launch uses warm, rubbered tarmac). The tyre "grip" input is
 * calibrated on cornering, so drive traction scales it; braking keeps the lateral figure (ABS never sits on the peak).
 */
export const LONG_MU_RATIO = 1.18;

/** Peak force (N) of one tyre at vertical load Fz: grip · Fz0 · (Fz/Fz0)^(1-n). n > 0 = load sensitivity. */
export function tyrePeak(a: AxleInput, fz: number, gripScale = 1): number {
  if (fz <= 0) return 0;
  const fz0 = Math.max(500, TYRE_NOMINAL_PER_WIDTH * a.tyreWidth);
  return a.grip * gripScale * fz0 * Math.pow(fz / fz0, 1 - a.loadSens);
}

/** Camber (deg, top outward +) at which a road tyre gives its best lateral grip, and the grip lost per degree² away from it. */
export const CAMBER_OPT = -2;
const CAMBER_LOSS = 0.006;
/** Grip multiplier of a tyre running at camber `deg`. */
export const camberGrip = (deg: number) => Math.max(0.6, 1 - CAMBER_LOSS * (deg - CAMBER_OPT) ** 2);
/** Tyre camber (deg) of the outside and inside wheel of an axle at body roll `phi` (rad), static setting plus the kinematic roll rate. */
export function rollCamber(a: AxleInput, phi: number): [number, number] {
  const sc = a.camberStatic ?? 0,
    d = (a.camberRollRate ?? 0) * phi * RAD;
  return [sc + d, sc - d];
}
/** Outer / inner tyre grip scale at body roll phi; 1 for axles without camber data. */
function camberScales(a: AxleInput, phi: number): [number, number] {
  if (a.camberStatic === undefined) return [1, 1];
  const [o, i] = rollCamber(a, phi);
  return [camberGrip(o), camberGrip(i)];
}
type Loads = [number, number] & { g?: [number, number] };

/** Cornering stiffness (N/rad) of one tyre: KC · Fy,max · (Fz/Fz0)^(n - nC), so Cα ∝ Fz^(1-nC) with nC = 0.5 · load sensitivity scale. */
export function tyreCornering(a: AxleInput, fz: number, gripScale = 1): number {
  if (fz <= 0) return 0;
  const fz0 = Math.max(500, TYRE_NOMINAL_PER_WIDTH * a.tyreWidth);
  const nC = Math.min(0.9, (a.loadSens / 0.15) * 0.5);
  return KC * a.grip * gripScale * fz0 * Math.pow(fz / fz0, 1 - nC);
}

export const downforce = (v: VehicleInput, speed: number) => {
  const q = 0.5 * v.airDensity * speed * speed;
  return { f: q * v.clAFront, r: q * v.clARear };
};

function rollModel(v: VehicleInput) {
  const f = v.front,
    r = v.rear;
  const unsprung = 2 * (f.unsprungKg + r.unsprungKg);
  const ms = Math.max(50, v.massKg - unsprung);
  const hs = Math.max(0.1, (v.massKg * v.cogHeight - 2 * f.unsprungKg * f.tyreRadius - 2 * r.unsprungKg * r.tyreRadius) / ms);
  const hRA = f.rollCentre * v.frontFrac + r.rollCentre * (1 - v.frontFrac);
  const hh = Math.max(0.05, hs - hRA);
  // roll stiffness: wheel-centre roll rate (spring + 2 x anti-roll bar rate) in series with the tyre, times track²/2
  const kphi = (a: AxleInput) => {
    const kwc = a.springNm + 2 * a.arbNm;
    const k = (kwc * a.tyreVertical) / (kwc + a.tyreVertical);
    return (k * a.track * a.track) / 2 + (a.rollExtra ?? 0);
  };
  const kF = kphi(f),
    kR = kphi(r);
  const gTerm = ms * G * hh;
  const denom = Math.max(0.15 * (kF + kR), kF + kR - gTerm);
  return { ms, hs, hRA, hh, kF, kR, denom, msF: ms * v.frontFrac, msR: ms * (1 - v.frontFrac) };
}

/** Roll gradient (deg/g) of the roll model alone. */
export function rollGradientOf(v: VehicleInput): number {
  const roll = rollModel(v);
  return ((roll.ms * roll.hh * G) / roll.denom) * RAD;
}

/** Lateral load transfer (N) of each axle at lateral acceleration ay (m/s²). */
function loadTransfer(v: VehicleInput, ay: number) {
  const m = rollModel(v);
  const phi = (m.ms * m.hh * ay) / m.denom; // roll angle, rad
  const tf = (m.msF * ay * v.front.rollCentre + m.kF * phi + 2 * v.front.unsprungKg * ay * v.front.tyreRadius) / v.front.track;
  const tr = (m.msR * ay * v.rear.rollCentre + m.kR * phi + 2 * v.rear.unsprungKg * ay * v.rear.tyreRadius) / v.rear.track;
  return { front: tf, rear: tr, phi };
}

/** Axle lateral-force capacity (N) and demand at ay (m/s²) and speed (m/s); `loads` are the two tyre loads of each axle. */
function axleState(v: VehicleInput, ay: number, speed: number) {
  const lt = loadTransfer(v, ay);
  const d = downforce(v, speed);
  const wf = v.frontFrac * v.massKg * G + d.f;
  const wr = (1 - v.frontFrac) * v.massKg * G + d.r;
  const loads = (a: AxleInput, w: number, dfz: number): Loads => {
    const half = w / 2;
    const t = Math.min(Math.abs(dfz), half);
    const l: Loads = [half + t, half - t];
    l.g = camberScales(a, lt.phi);
    return l;
  };
  const lf = loads(v.front, wf, lt.front),
    lr = loads(v.rear, wr, lt.rear);
  const cap = (a: AxleInput, l: Loads) => tyrePeak(a, l[0], l.g?.[0]) + tyrePeak(a, l[1], l.g?.[1]);
  return {
    capF: cap(v.front, lf),
    capR: cap(v.rear, lr),
    lf,
    lr,
    needF: v.frontFrac * v.massKg * ay,
    needR: (1 - v.frontFrac) * v.massKg * ay,
    phi: lt.phi
  };
}

/** Axle lateral force at slip angle alpha (rad): sum over its two tyres of Fy,max · tanh(Cα α / Fy,max). */
function axleForce(a: AxleInput, l: Loads, alpha: number): number {
  let f = 0;
  for (let i = 0; i < 2; i++) {
    const g = l.g?.[i] ?? 1;
    const pk = tyrePeak(a, l[i], g);
    if (pk > 0) f += pk * Math.tanh((tyreCornering(a, l[i], g) * alpha) / pk);
  }
  return f;
}

/** Slip angle (rad) at which the axle produces `need` N; saturates near the limit. */
function slipFor(a: AxleInput, l: Loads, need: number, cap: number): number {
  const target = Math.min(need, cap * 0.995);
  let lo = 0,
    hi = 0.6;
  for (let i = 0; i < 36; i++) {
    const mid = (lo + hi) / 2;
    if (axleForce(a, l, mid) < target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Understeer angle alpha_f - alpha_r (rad) at lateral acceleration ay_g (in g) and speed. */
export function understeerAngle(v: VehicleInput, ayG: number, speed: number): number {
  const s = axleState(v, ayG * G, speed);
  return slipFor(v.front, s.lf, s.needF, s.capF) - slipFor(v.rear, s.lr, s.needR, s.capR);
}

export function maxLateral(v: VehicleInput, speed: number): { ayG: number; front: number; rear: number } {
  let lo = 0,
    hi = 4;
  const ok = (g: number) => {
    const s = axleState(v, g * G, speed);
    return s.needF <= s.capF && s.needR <= s.capR;
  };
  if (!ok(0.01)) return { ayG: 0.01, front: 1, rear: 1 };
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (ok(mid)) lo = mid;
    else hi = mid;
  }
  const s = axleState(v, lo * G, speed);
  return { ayG: lo, front: s.needF / s.capF, rear: s.needR / s.capR };
}

function gradients(v: VehicleInput, speed: number) {
  const k = (g1: number, g2: number) => ((understeerAngle(v, g2, speed) - understeerAngle(v, g1, speed)) * RAD) / (g2 - g1);
  const mx = maxLateral(v, speed);
  const kLow = k(0.02, 0.1);
  const g = 0.8 * mx.ayG;
  const kHigh = k(Math.max(0.02, g - 0.03), g + 0.03);
  return { kLow, kHigh, mx };
}

/** Textbook bicycle-model understeer gradient (deg/g): K = Wf/Cαf - Wr/Cαr, static loads, no load transfer. */
export function bicycleGradient(v: VehicleInput): number {
  const wf = v.frontFrac * v.massKg * G,
    wr = (1 - v.frontFrac) * v.massKg * G;
  const ca = (a: AxleInput, w: number) => 2 * tyreCornering(a, w / 2);
  return (wf / ca(v.front, wf) - wr / ca(v.rear, wr)) * RAD;
}

/** Sprung natural frequency (Hz), damping ratios and wheel-hop frequency of one axle carrying `w` N (both wheels). */
export function rideAxle(a: AxleInput, w: number) {
  const mc = Math.max(10, w / 2 / G - a.unsprungKg);
  const k = (a.springNm * a.tyreVertical) / (a.springNm + a.tyreVertical);
  const crit = 2 * Math.sqrt(k * mc);
  return {
    freq: Math.sqrt(k / mc) / (2 * Math.PI),
    zetaBump: a.bumpDamp / crit,
    zetaRebound: a.reboundDamp / crit,
    hopHz: Math.sqrt((a.springNm + a.tyreVertical) / a.unsprungKg) / (2 * Math.PI)
  };
}

/**
 * Pitch under braking and drive. Total longitudinal load transfer dW = m a h / L. The share `AD x brake fraction` of it
 * passes through the suspension arms (anti-dive / anti-squat geometry) and does not compress the springs; the rest
 * acts on the axle ride rates (spring in series with the tyre). Pitch = (front deflection + rear deflection) / L.
 */
export function analysePitch(v: VehicleInput): Handling['pitch'] {
  const h = v.cogHeight,
    L = v.wheelbase,
    m = v.massKg;
  const kRide = (a: AxleInput) => (2 * a.springNm * a.tyreVertical) / (a.springNm + a.tyreVertical);
  const kf = kRide(v.front),
    kr = kRide(v.rear);
  const driveRear = v.drive === 'RWD' ? 1 : v.drive === 'AWD' ? 0.6 : 0;
  const adF = v.front.antiDive ?? 0,
    adR = v.rear.antiDive ?? 0,
    asF = v.front.antiSquat ?? 0,
    asR = v.rear.antiSquat ?? 0;
  const bf = v.brakeBias;
  const pitchAt = (aG: number) => {
    // aG > 0 accelerating, < 0 braking; result in radians, nose-down positive
    const dW = (m * Math.abs(aG) * G * h) / L;
    if (aG < 0) {
      const front = dW * (1 - adF * bf); // front springs compress
      const rear = dW * (1 - adR * (1 - bf)); // rear springs extend
      return (front / kf + rear / kr) / L;
    }
    const rear = dW * (1 - asR * driveRear); // rear compresses
    const front = dW * (1 - asF * (1 - driveRear)); // front extends
    return -(rear / kr + front / kf) / L;
  };
  const curve: Point[] = [];
  for (let a = -1.2; a <= 0.8001; a += 0.1) curve.push({ x: Math.round(a * 100) / 100, y: pitchAt(a) * RAD });
  return { diveDegPerG: pitchAt(-1) * RAD, squatDegPerG: -pitchAt(1) * RAD, curve };
}

export function analyseHandling(v: VehicleInput, topSpeed: number, peakAccelG: number, peakDecelG: number): Handling {
  peakAccelG = Math.max(0.1, peakAccelG);
  const refSpeed = 100 / 3.6;
  const roll = rollModel(v);
  const { kLow, kHigh, mx } = gradients(v, refSpeed);
  const L = v.wheelbase;
  const kRad = kLow / RAD;
  const ratio = v.front.springNm; // keep lint happy about unused fields
  void ratio;
  const staticF = v.frontFrac * v.massKg * G,
    staticR = (1 - v.frontFrac) * v.massKg * G;
  const lt1 = loadTransfer(v, G);
  const steerCurve: Handling['steerCurve'] = [];
  const top = mx.ayG;
  for (let i = 0; i <= 40; i++) {
    const ayG = (top * 1.02 * i) / 40;
    const u = understeerAngle(v, ayG, refSpeed);
    const neutral = ((L * ayG * G) / (refSpeed * refSpeed)) * RAD;
    steerCurve.push({ ay: ayG, neutral: neutral * v.steeringRatio, steerWheel: (neutral + u * RAD) * v.steeringRatio, understeerAngle: u * RAD });
  }
  const balanceBySpeed: BalanceAtSpeed[] = [];
  const yawGain: Point[] = [];
  const vTop = clamp(topSpeed, 30, 120);
  for (let kmh = 20; kmh <= vTop * 3.6 + 0.001; kmh += 10) {
    const sp = kmh / 3.6;
    const gr = gradients(v, sp);
    balanceBySpeed.push({ speed: sp, kLow: gr.kLow, kHigh: gr.kHigh });
    const denom = L + (gr.kLow / RAD) * ((sp * sp) / G);
    if (denom > 0.2 * L) yawGain.push({ x: kmh, y: sp / denom });
  }
  const gg: Point[] = [];
  const ayMax = mx.ayG;
  for (let i = 0; i <= 36; i++) {
    const a = (Math.PI * i) / 36; // 0..pi: accelerating half then braking half
    const x = Math.cos(a),
      y = Math.sin(a);
    gg.push({ x: ayMax * y, y: x >= 0 ? peakAccelG * x : peakDecelG * x });
  }
  for (let i = 36; i >= 0; i--) gg.push({ x: -gg[i].x, y: gg[i].y });
  const mid = mx.front - mx.rear;
  const static_ = { staticFront: staticF, staticRear: staticR };
  // ride
  const ride = { front: rideAxle(v.front, staticF), rear: rideAxle(v.rear, staticR) };
  const pitch = analysePitch(v);
  return {
    ...static_,
    kBicycle: bicycleGradient(v),
    kLow,
    kHigh,
    characteristicSpeed: kRad > 1e-4 ? Math.sqrt((L * G) / kRad) : undefined,
    criticalSpeed: kRad < -1e-4 ? Math.sqrt((L * G) / -kRad) : undefined,
    maxLatG: mx.ayG,
    limitBalance: Math.abs(mid) < 0.02 ? 'neutral' : mid > 0 ? 'understeer' : 'oversteer',
    rollGradient: ((roll.ms * roll.hh * G) / roll.denom) * RAD,
    rollStiffFront: roll.kF,
    rollStiffRear: roll.kR,
    rollStiffShare: roll.kF / (roll.kF + roll.kR),
    loadTransferFront: lt1.front,
    loadTransferRear: lt1.rear,
    ride,
    flatRideRatio: ride.rear.freq / ride.front.freq,
    pitch,
    steerCurve,
    refSpeed,
    balanceBySpeed,
    yawGain,
    gg
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Straight-line performance

export const resistance = (v: VehicleInput, speed: number) => 0.5 * v.airDensity * v.cdA * speed * speed + v.rollingResistance * v.massKg * G;

/** Maximum driving force (N) the driven tyres can transmit at longitudinal acceleration ax (m/s²) and speed. */
export function tractionLimit(v: VehicleInput, ax: number, speed: number): number {
  const d = downforce(v, speed);
  const L = v.wheelbase;
  const dyn = (v.massKg * ax * v.cogHeight) / L; // longitudinal weight transfer to the rear
  const wf = v.frontFrac * v.massKg * G + d.f - dyn;
  const wr = (1 - v.frontFrac) * v.massKg * G + d.r + dyn;
  const axle = (a: AxleInput, w: number) => 2 * LONG_MU_RATIO * tyrePeak(a, Math.max(0, w) / 2);
  if (v.drive === 'RWD') return axle(v.rear, wr);
  if (v.drive === 'FWD') return axle(v.front, wf);
  return 0.97 * (axle(v.front, wf) + axle(v.rear, wr));
}

/** Peak tyre force (N) each axle can transmit at longitudinal acceleration ax (m/s²) and speed, after weight transfer and downforce. */
export function axleLimits(v: VehicleInput, ax: number, speed: number): { front: number; rear: number } {
  const d = downforce(v, speed);
  const dyn = (v.massKg * ax * v.cogHeight) / v.wheelbase;
  const wf = v.frontFrac * v.massKg * G + d.f - dyn;
  const wr = (1 - v.frontFrac) * v.massKg * G + d.r + dyn;
  return { front: 2 * LONG_MU_RATIO * tyrePeak(v.front, Math.max(0, wf) / 2), rear: 2 * LONG_MU_RATIO * tyrePeak(v.rear, Math.max(0, wr) / 2) };
}

const drivenRadius = (v: VehicleInput) => (v.drive === 'FWD' ? v.front.tyreRadius : v.rear.tyreRadius);
const rpmAt = (v: VehicleInput, speed: number, ratio: number) => ((speed / drivenRadius(v)) * ratio * 60) / (2 * Math.PI);

function engineForce(v: VehicleInput, speed: number, gear: number): number {
  const ratio = v.gearRatios[gear];
  let rpm = rpmAt(v, speed, ratio);
  if (rpm > v.maxRpm) return 0;
  if (!v.electric) rpm = Math.max(rpm, gear === 0 ? v.launchRpm : v.idleRpm * 1.05);
  const t = interp(v.torqueCurve, rpm);
  return (t * ratio * v.driveEfficiency) / drivenRadius(v);
}


export function analysePerformance(v: VehicleInput): Performance {
  const n = v.gearRatios.length;
  // acceleration and top speed come from the drivetrain simulation, so every tab shows the same numbers
  const sim = simulateDrivetrain(v);
  const top = sim.topSpeed;
  const topLimit: Performance['topSpeedLimit'] = sim.topLimit === 'rev' ? 'gearing' : 'power';
  const t100 = sim.t0to100,
    t200 = sim.t0to200,
    quarter = sim.quarterMile;
  const peakAccel = sim.peakAccelG * G;
  const curve: Point[] = [{ x: 0, y: 0 }];
  let nextSample = 0.5;
  for (const p of sim.trace) {
    if (p.t >= nextSample) {
      curve.push({ x: p.t, y: p.kmh });
      nextSample = Math.ceil((p.t + 1e-6) / 0.5) * 0.5;
    }
  }
  const last = sim.trace[sim.trace.length - 1];
  if (last) curve.push({ x: last.t, y: last.kmh });

  // ---- tractive force chart
  const gears = [];
  const gearing = [];
  const vMaxChart = Math.max(30, top * 1.08);
  for (let g = 0; g < n; g++) {
    const ratio = v.gearRatios[g];
    const vLo = (v.idleRpm * 1.05 * 2 * Math.PI * drivenRadius(v)) / (60 * ratio);
    const vHi = Math.min(vMaxChart, (v.maxRpm * 2 * Math.PI * drivenRadius(v)) / (60 * ratio));
    const pts: Point[] = [];
    const from = g === 0 ? 0.5 : vLo;
    for (let i = 0; i <= 24; i++) {
      const spd = from + ((vHi - from) * i) / 24;
      pts.push({ x: spd * 3.6, y: engineForce(v, spd, g) });
    }
    const label = v.electric ? 'D' : String(g + 1);
    gears.push({ label, points: pts });
    gearing.push({ label, ratio, vIdle: (vLo * 3.6), vRedline: (v.redlineRpm * 2 * Math.PI * drivenRadius(v) * 3.6) / (60 * ratio) });
  }
  const res: Point[] = [];
  const trac: Point[] = [];
  for (let i = 0; i <= 40; i++) {
    const spd = (vMaxChart * i) / 40;
    res.push({ x: spd * 3.6, y: resistance(v, spd) });
    let ax = 4;
    for (let k = 0; k < 6; k++) ax = (tractionLimit(v, ax, spd) - resistance(v, spd)) / v.massKg;
    trac.push({ x: spd * 3.6, y: tractionLimit(v, Math.max(0, ax), spd) });
  }

  // ---- braking
  const brake = analyseBraking(v);
  const peakKw = Math.max(...v.torqueCurve.map(([rpm, nm]) => (nm * rpm * 2 * Math.PI) / 60000)) * v.driveEfficiency;
  return {
    powerToWeight: (peakKw / v.massKg) * 1000,
    peakKw,
    topSpeed: top,
    topSpeedLimit: topLimit,
    t0to100: t100,
    t0to200: t200,
    quarterMile: quarter,
    accelCurve: curve,
    tractive: { gears, resistance: res, tractionLimit: trac },
    gearing,
    brake100: brake.stop,
    brakeFrontFraction: brake.frontFraction,
    peakDecelG: brake.peakG,
    peakAccelG: peakAccel / G
  };
}

/** Deceleration (m/s²) at a given speed, and which limit applies. */
export function brakeState(v: VehicleInput, speed: number) {
  const L = v.wheelbase;
  const d = downforce(v, speed);
  const eta = v.abs ? 0.95 : 0.85;
  const bias = clamp(v.brakeBias, 0.05, 0.95);
  // The chassis setting and the BeamNG export split *torque*, not road force. Using one
  // average wheel radius made staggered tyres produce the wrong balance and stopping force.
  const cmdF = (v.brakeTorqueTotal * bias) / v.front.tyreRadius;
  const cmdR = (v.brakeTorqueTotal * (1 - bias)) / v.rear.tyreRadius;
  const cmd = cmdF + cmdR;
  const drag = 0.5 * v.airDensity * v.cdA * speed * speed + v.rollingResistance * v.massKg * G;
  let a = 8;
  let fb = cmd;
  let limit: Performance['brake100']['limit'] = 'brake torque';
  let ff = 0;
  for (let i = 0; i < 12; i++) {
    const dyn = (v.massKg * a * v.cogHeight) / L;
    const wf = v.frontFrac * v.massKg * G + d.f + dyn;
    const wr = (1 - v.frontFrac) * v.massKg * G + d.r - dyn;
    const capF = eta * 2 * tyrePeak(v.front, Math.max(0, wf) / 2);
    const capR = eta * 2 * tyrePeak(v.rear, Math.max(0, wr) / 2);
    const pedalF = capF / Math.max(1e-9, cmdF),
      pedalR = capR / Math.max(1e-9, cmdR);
    if (v.abs) {
      const f1 = Math.min(capF, cmdF),
        r1 = Math.min(capR, cmdR);
      fb = f1 + r1;
      ff = f1;
    } else {
      const pedal = Math.min(1, pedalF, pedalR);
      fb = pedal * cmd;
      ff = pedal * cmdF;
    }
    limit = pedalF < 0.995 || pedalR < 0.995 ? (pedalF < pedalR ? 'front lockup' : 'rear lockup') : 'brake torque';
    if (Math.abs(pedalF - pedalR) / Math.max(pedalF, pedalR) < 0.03 && limit !== 'brake torque') limit = 'balanced';
    const a2 = (fb + drag) / v.massKg;
    if (Math.abs(a2 - a) < 1e-4) break;
    a = (a + a2) / 2;
  }
  return { a: (fb + drag) / v.massKg, limit, frontFraction: fb > 0 ? ff / fb : bias };
}

/**
 * Cold low-speed brake setup that reaches both axle grip limits together. `bias` is
 * front *torque* share (matching the setting/export); different tyre radii therefore
 * matter. `torque` is the sum of all four wheel torques needed at the tyre limit.
 */
export function idealBrakeSetup(v: VehicleInput): { bias: number; torque: number; peakG: number } {
  const eta = v.abs ? 0.95 : 0.85;
  let a = G;
  let capF = 0,
    capR = 0;
  for (let i = 0; i < 30; i++) {
    const dyn = (v.massKg * a * v.cogHeight) / v.wheelbase;
    const wf = v.frontFrac * v.massKg * G + dyn;
    const wr = (1 - v.frontFrac) * v.massKg * G - dyn;
    capF = eta * 2 * tyrePeak(v.front, Math.max(0, wf) / 2);
    capR = eta * 2 * tyrePeak(v.rear, Math.max(0, wr) / 2);
    const next = (capF + capR) / v.massKg;
    if (Math.abs(next - a) < 1e-6) break;
    a = (a + next) / 2;
  }
  const tf = capF * v.front.tyreRadius,
    tr = capR * v.rear.tyreRadius,
    torque = tf + tr;
  return { bias: torque > 0 ? tf / torque : v.brakeBias, torque, peakG: (capF + capR) / v.massKg / G };
}

export function analyseBraking(v: VehicleInput) {
  const v0 = 100 / 3.6;
  let s = 0,
    t = 0;
  const step = 0.25;
  for (let sp = v0; sp > 0; sp -= step) {
    const lo = Math.max(0, sp - step);
    const mid = (sp + lo) / 2;
    const a = brakeState(v, mid).a;
    const dv = sp - lo;
    t += dv / a;
    s += (mid * dv) / a;
  }
  const first = brakeState(v, v0);
  const slow = brakeState(v, 5);
  return { stop: { distance: s, time: t, avgDecel: v0 / t / G, limit: first.limit }, frontFraction: slow.frontFraction, peakG: slow.a / G };
}
