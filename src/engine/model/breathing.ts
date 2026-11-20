import { numOrAuto } from '../../core/params';
import type { Statics } from './state';
import { clamp, smooth, interp, pick } from './math';

export interface ValveProfile {
  diameter: number;
  lift: number;
  duration: number;
  ivc: number;
  overlap: number;
  effectiveArea: number;
}

/** Named lobes are geometry packages; explicit dimensions always win. Areas in m²,
 * duration at .050 inch, closing/overlap at the seat. No redline in this calculation. */
export function nominalValveGeometry(s: Statics, rpm: number) {
  const c = s.c;
  const high = c.vvl ? smooth((rpm - c.x.vvlRpm + 250) / 500) : 0;
  const idx = c.x.customCam ? c.cam : c.vvl
    ? Math.max(0, c.cam - 1.2) * (1 - high) + Math.min(4.5, c.cam + .7 * clamp(3 - c.cam, 0, 1) + .5 * s.vvlArea) * high
    : s.camIndex;
  const count = Math.ceil(c.valves / 2);
  const diameter = c.bore * [0, .52, .37, .31][count];
  const duration = c.x.customCam ? c.x.intakeDuration - (c.vvl ? 36 * (1 - high) : 0) : interp([188, 210, 222, 260, 284], idx) + (c.springs === 'stiff' || c.springs === 'race' ? 12 * Math.max(0, 1 - Math.abs(idx - 2)) : 0);
  const lift = c.x.customCam ? c.x.lift * (c.vvl ? .82 + .18 * high : 1) : c.bore * interp([.09, .11, count === 1 ? .125 : .117, .16, .18], idx) * (count === 1 ? 1.25 : 1);
  const lsa = c.x.customCam ? c.x.lsa : 114 - 2 * idx;
  const exhaustDuration = c.x.customCam ? c.x.exhaustDuration - (c.vvl ? 36 * (1 - high) : 0) : duration;
  return { high, diameter, duration, exhaustDuration, lift, lsa };
}

export function valveProfile(s: Statics, rpm: number): ValveProfile {
  const c = s.c;
  const nominal = nominalValveGeometry(s, rpm);
  const { high } = nominal;
  const count = Math.ceil(c.valves / 2);
  const diameter = numOrAuto(c.v, 'top.intakeValveDiameter') ?? nominal.diameter;
  const measuredDuration = numOrAuto(c.v, 'top.intakeDuration1mm');
  const measuredLift = numOrAuto(c.v, 'top.maxIntakeLift');
  const highDuration = numOrAuto(c.v, 'top.highCamDuration');
  const highLift = numOrAuto(c.v, 'top.highCamLift');
  // A measured low lobe must not silently overwrite an auto high lobe, or vice versa.
  const lowNominal = c.vvl ? nominalValveGeometry(s, c.x.vvlRpm - 500) : nominal;
  const highNominal = c.vvl ? nominalValveGeometry(s, c.x.vvlRpm + 500) : nominal;
  const duration = nominal.duration
    + (measuredDuration === undefined ? 0 : measuredDuration - 6 - lowNominal.duration) * (1 - high)
    + (highDuration === undefined || !c.vvl ? 0 : highDuration - 6 - highNominal.duration) * high;
  const lift = nominal.lift
    + (measuredLift === undefined ? 0 : measuredLift - lowNominal.lift) * (1 - high)
    + (highLift === undefined || !c.vvl ? 0 : highLift - highNominal.lift) * high;
  const lsa = numOrAuto(c.v, 'top.lobeSeparation') ?? nominal.lsa;
  const centreline = numOrAuto(c.v, 'top.intakeCentreline') ?? lsa;
  const seatDuration = duration + 40;
  const closing = seatDuration / 2 + centreline - 180;
  const speed = c.stroke * rpm / 30;
  const idealSpeed = .36 * (closing - 15);
  // Advance at low speed to avoid pushing charge back into the runner. Dual
  // phasing also removes overlap independently of the intake closing event.
  const advance = c.vvt === 'none' ? 0 : c.x.vvtRange * .65 * (1 - smooth((speed / idealSpeed - .4) / .7));
  const ivc = Math.max(12, closing - advance);
  const baseExhaustSeatDuration = c.x.customCam ? c.x.exhaustDuration + 40 - (c.vvl ? 36 * (1 - high) : 0) : nominal.duration + 40;
  const exhaustSeatDuration = numOrAuto(c.v, 'top.exhaustDuration1mm') === undefined ? baseExhaustSeatDuration : numOrAuto(c.v, 'top.exhaustDuration1mm')! + 34;
  const overlap = Math.max(0, (seatDuration + exhaustSeatDuration) / 2 - 2 * lsa - advance * (c.vvt === 'both' ? 1.5 : .4));
  // A large single inlet needs some shrouding allowance, not the old 16.5%
  // curtain derate on top of its smaller valve diameter.
  const curtain = count * Math.PI * diameter * lift * .68 * (count === 1 ? .90 : 1);
  const throat = count * Math.PI * (diameter * .88) ** 2 / 4;
  const effectiveArea = Math.min(curtain, throat) * .72 * (duration / 220) ** .3;
  return { diameter, lift, duration, ivc, overlap, effectiveArea };
}

/** Taylor/Fukutani mean inlet Mach index, using effective valve area-time. */
export function inletMach(s: Statics, rpm: number): number {
  if (s.rotary) return s.strokeEq * rpm / 30 / 340 / (s.areaRatio * s.cd);
  const p = valveProfile(s, rpm);
  const pistonArea = Math.PI * s.c.bore ** 2 / 4;
  return pistonArea / p.effectiveArea * s.c.stroke * rpm / 30 / 340;
}

/** Trapped volume: closing-angle reversion, ram pressure, overlap and sonic loss. */
export function volumetricEfficiency(s: Statics, rpm: number): number {
  const c = s.c;
  const p = valveProfile(s, rpm);
  const speed = s.strokeEq * rpm / 30;
  const idealSpeed = .36 * ((p.duration + 40) / 2 + (numOrAuto(c.v, 'top.intakeCentreline') ?? numOrAuto(c.v, 'top.lobeSeparation') ?? (c.x.customCam ? c.x.lsa : 114 - 2 * s.camIndex)) - 195);
  const ratio = speed / Math.max(6, idealSpeed);
  const backflow = (1 - Math.cos(p.ivc * Math.PI / 180)) * .43 * (1 - smooth(ratio * 1.4));
  const earlyClose = 1 / (1 + (.30 + .35 * smooth(c.cam - 1)) * Math.max(0, ratio - 1) ** 2);
  const ram = .065 * Math.exp(-.5 * (Math.log(Math.max(.05, ratio)) / .48) ** 2);
  const tuned = c.manifold === 'cast' ? .25 : c.manifold === 'equal' ? 1 : .65;
  const overlapLoss = p.overlap * (c.x.customCam ? .007 : .0015) * (1 - smooth(ratio));
  const scavenging = Math.min(.10, p.overlap * p.overlap * .000009) * smooth((ratio - .55) / .5) * tuned;
  // Independently phased exhaust removes residual gas while retaining the same
  // closing event. This is pressure recovery, scaled by actual phaser travel.
  const phaseRecovery = c.vvt === 'both' ? .012 * c.x.vvtRange / 40 * smooth(ratio) * Math.exp(-.5 * ((ratio - 1) / .5) ** 2) : 0;
  const Z = inletMach(s, rpm);
  const flow = 1 / (1 + (Math.max(0, Z - .25) / .35) ** 4);
  let filling = (1.015 - backflow - overlapLoss + ram + scavenging + phaseRecovery) * earlyClose;
  // Rotary ports have no poppet closing event; diesel inlet timing is short to
  // preserve effective compression and is not a gasoline high-overlap lobe.
  if (!c.x.customCam && !c.vvl && c.springs === 'stock' && c.valvetrain !== 'desmo' && !s.rotary)
    filling *= 1 - .09 * smooth(c.cam - 1) * smooth((rpm / s.floatLimit - .55) / .2); // spring deflection before full valve float
  if (s.rotary) filling = .925;
  if (c.valves === 2 && !s.rotary) filling -= .025 + .000032 * p.overlap * p.overlap;
  if (s.diesel) filling = .98 / (1 + (speed / 30) ** 4);
  // A switched sport high lobe needs the spring acceleration reserve. Custom
  // measured lobes already carry their lift and never receive this inference.
  if (c.vvl && !c.x.customCam) filling *= 1 + .102 * s.vvlArea * smooth((rpm - c.x.vvlRpm + 250) / 500);
  // Economy / high-compression dual-phased packages use late closing for an
  // over-expanded (Miller/Atkinson) cycle. Retained volume follows piston travel.
  const miller = c.vvt === 'both' ? 8 * smooth((c.cr - 11) / 2) * clamp(1 - c.cam, 0, 1) : 0;
  if (miller > 0 && !s.diesel) filling *= (1 + Math.cos((p.ivc + miller) * Math.PI / 180)) / (1 + Math.cos(p.ivc * Math.PI / 180));
  // A three-valve head has two inlet valves but just one small exhaust valve;
  // inlet curtain area alone would miss its high-speed exhaust choking.
  if (c.valves === 3) {
    const exhaustMach = speed / (500 * .72 * .31 ** 2);
    filling /= 1 + 2 * Math.max(0, exhaustMach - .30) ** 2;
  }
  const exhaustD = numOrAuto(c.v, 'top.exhaustValveDiameter');
  const exhaustLift = numOrAuto(c.v, 'top.exhaustLift');
  const exhaustDuration = numOrAuto(c.v, 'top.exhaustDuration1mm');
  if (!s.rotary && (exhaustD !== undefined || exhaustLift !== undefined || exhaustDuration !== undefined)) {
    const baseD = c.bore * (c.valves === 3 ? .31 : c.valves <= 2 ? .44 : .32);
    const baseLift = c.x.customCam ? c.x.lift : c.bore * .11;
    const baseDuration = c.x.customCam ? c.x.exhaustDuration : p.duration;
    const areaRatio = ((exhaustD ?? baseD) / baseD) ** 2 * Math.sqrt((exhaustLift ?? baseLift) / baseLift) * ((exhaustDuration === undefined ? baseDuration : exhaustDuration - 6) / baseDuration) ** .3;
    const loss = .08 * (rpm / 6000) ** 2;
    filling *= (1 + loss) / (1 + loss / areaRatio ** 2);
  }
  // intake tuning
  const g1 = c.intake === 'carbs' ? 0.07 : 0.09;
  const plQ = c.intake === 'itb' ? 1 : Math.max(0.55, 1 - 0.1 * Math.abs(Math.log(c.plenum)));
  const l1 = Math.log(Math.max(100, rpm) / s.rpmRes) / 0.28;
  const l2 = Math.log(Math.max(100, rpm) / (s.rpmRes * 0.55)) / 0.25;
  const shortWave = .19 * (c.vvl ? .14 : 1) * smooth((.25 - c.runner) / .10) * smooth((p.duration - 235) / 35) * Math.exp(-.5 * l1 * l1);
  // Independent runners retain a weak upper acoustic mode; switched profiles
  // lose its phase coherence across the lobe transition.
  const itbWave = c.intake === 'itb' && !c.vvl
    ? .02 * smooth((p.duration - 220) / 40) * Math.exp(-.5 * (Math.log(Math.max(100, rpm) / (s.rpmRes * 1.35)) / .22) ** 2) : 0;
  const fres = 1 + shortWave + itbWave + g1 * plQ * (Math.exp(-0.5 * l1 * l1) + 0.45 * Math.exp(-0.5 * l2 * l2)) - 0.025;
  const filt = (numOrAuto(c.v, 'intake.filterLoss') === undefined ? pick({ paper: 0.985, foam: 0.992, cone: 0.996, none: 1 }, c.filter, 0.985) : 1 - numOrAuto(c.v, 'intake.filterLoss')! / 100) * (c.intake === 'single' ? 0.985 : 1);
  let fintake = filt;
  // Dynamic pressure losses scale with velocity squared (diameter to the fourth).
  const runnerVelocity = s.vdM3 * rpm / 120 / Math.max(1, c.cyl) / (Math.PI * c.x.runnerD ** 2 / 4);
  fintake *= (1 + (runnerVelocity / 65 * (c.x.runnerD / 0.04) ** 2) ** 2 * 0.12) / (1 + (runnerVelocity / 65) ** 2 * 0.12);
  fintake *= 1 - Math.max(0, c.x.runnerD / 0.04 - 1) * 0.025 * (1 - smooth(rpm / 5000));
  if (c.intake !== 'carbs') {
    const throttleArea = Math.PI * c.x.throttleD ** 2 / 4 * (c.intake === 'itb' ? c.cyl : 1);
    const velocity = s.vdM3 * rpm / 120 / throttleArea;
    fintake *= (1 + (velocity / 90 * (c.x.throttleD / 0.072) ** 2) ** 2 * 0.1) / (1 + (velocity / 90) ** 2 * 0.1);
  }
  if (c.x.stacks) fintake *= 1.018;
  if (c.x.dualPlane) fintake *= 1.04 - 0.1 * smooth((rpm - 3500) / 3500);
  const vdot0 = (s.vdM3 * rpm) / 120 * 0.95;
  if (c.intake === 'carbs') {
    const cap = c.carbCount * c.barrels * 0.058;
    const r = vdot0 / cap;
    fintake *= 1 / (1 + Math.pow(r / 1.25, 4)) * (1 - 0.03 * (1 - smooth(rpm / 3000)));
  }
  const manifold = pick({ cast: 0.975, short: .995, long: 1.018, equal: 1.03 }, c.manifold, 1);
  const muff = pick({ stock: 0.975, sport: 0.99, straight: 1, none: 1.005 }, c.muffler, 1) * (1 - 0.012 * c.cats * (c.x.catType === 'none' ? 0 : c.x.catType === 'high_flow' ? 0.35 : 1));
  // exhaust velocity penalty
  const mdot = 1.165 * vdot0;
  const vexh = (mdot * 1.07) / 0.42 / (s.exhPipes * Math.PI * Math.pow(c.exhD / 2, 2));
  const bp = 1 - 0.12 * Math.min(1, Math.pow(Math.max(0, vexh / 110 - 1), 1.2));
  const lowv = 1 - 0.04 * Math.max(0, 1 - vexh / 55);
  // Primaries tune a reflected rarefaction; larger diameter and shorter length move it up the rpm band.
  let headerTune = 1;
  if (c.manifold !== 'cast') {
    const headerRpm = 5000 * (0.55 / c.x.primaryL) ** 0.65 * (c.x.primaryD / 0.04) ** 1.3;
    const width = c.x.collector === '4_1' ? 0.45 : 0.65;
    const centre = headerRpm * (c.x.collector === '4_1' ? 1 : c.x.collector === 'tri_y' ? 0.8 : 0.85);
    const pulse = (r: number) => Math.exp(-0.5 * (Math.log(Math.max(100, rpm) / r) / width) ** 2);
    headerTune = (1 + 0.14 * pulse(centre)) / (1 + 0.14 * pulse(5000));
    // Equal-length pulses retain more high-order scavenging above the primary
    // resonance; valve Mach and exhaust velocity still impose real choking.
    headerTune *= 1 - (c.manifold === 'equal' ? 0.04 : 0.1) * smooth((rpm - headerRpm * 1.3) / headerRpm);
  }
  if (c.rows.length > 1 && c.x.crossover !== 'none') headerTune *= 1 + (c.x.crossover === 'x_pipe' ? 0.025 * smooth(rpm / 5000) : 0.018 * (1 - smooth((rpm - 3000) / 4000)));
  if (s.diesel) headerTune *= (1 - 0.018 * Number(c.x.dpf)) * (0.95 + 0.05 * Math.sqrt(c.x.rail / 1800));
  // Net fresh trapped charge cannot become negative even for extreme reversion.
  return clamp(filling * headerTune * flow * fres * fintake * manifold * muff * bp * lowv, .02, 1.65);
}

