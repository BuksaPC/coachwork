/**
 * 0-D engine performance model. See docs/engine.md for the physics. All pressures in Pa unless suffixed Bar.
 */
import type { EngineSpec } from '../core/contracts';
import type { Values } from '../core/design';
import { resolveCfg, firingPattern, type EngineCfg } from './config';
import { getGeometry } from './build';
import { resolveParams } from '../core/params';
import { engineParamDefs } from './params';
import { electricSpec } from './electric';

const P0 = 101325;
const RGAS = 287;
const CP = 1005;

const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));
const smooth = (x: number): number => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};
const interp = (tab: number[], i: number): number => {
  const x = clamp(i, 0, tab.length - 1);
  const k = Math.min(tab.length - 2, Math.floor(x));
  return tab[k] + (tab[k + 1] - tab[k]) * (x - k);
};
const pick = <T>(map: Record<string, T>, key: string, fallback: T): T => (key in map ? map[key] : fallback);

/**
 * Boosted-engine response constants (calibrated against the hardware-only production sets in tests/engine-real*.test.ts;
 * see docs/engine.md). Nothing here is keyed on an engine, class or preset name.
 */
export const K = {
  /** Spool onset: exhaust-flow fraction (of compressor capacity, per unit A/R) at which the turbine starts to deliver. */
  FON: 0.0175,
  /** Flow-fraction span from onset to full spool. */
  WIDTH: 0.2381,
  /** Fraction of the fixed-geometry onset/width a variable-geometry turbine needs (vanes close to keep the turbine fed). */
  VGTF: 0.805,
  /** Turbine flow ceiling: PRflow = FLOWK*cap*arFlow / (mdot + FLOW0*cap*arFlow). Tapers boost once flow nears the wheel's capacity. */
  FLOWK: 1.3068,
  FLOW0: 0.2383,
  /** Boosted heads do not lose low-speed volumetric efficiency to intake-valve-closing reversion: with the manifold pressurised
   *  the VE cannot fall below VFLOOR x the engine's peak VE (scaled in with boost, faded out between VF_RPM and VF_RPM+2000). */
  VFLOOR: 0.9,
  VF_RPM: 3000,
  /** Peak volumetric efficiency of a common-rail diesel (relative to ambient, before boost). */
  VE_DIESEL: 0.9306
};
const CAM_RPM = [3600, 4800, 6200, 7800, 9500];
const CAM_SIGMA = [0.95, 0.8, 0.62, 0.5, 0.42];
const CAM_FLOOR = [0.82, 0.76, 0.68, 0.56, 0.45];
const CAM_CD = [0.5, 0.55, 0.62, 0.68, 0.74];

export interface BoostPoint {
  pr: number; // absolute pressure ratio at the cylinder
  t3: number; // charge temperature K
  parasiticW: number;
  turboPR: number;
  scPR: number;
  spool: number;
  fuelCut: boolean; // boost protection, not a simulated time-domain oscillation
}

interface Statics {
  c: EngineCfg;
  rotary: boolean;
  diesel: boolean;
  vdM3: number;
  vCylL: number;
  strokeEq: number;
  idle: number;
  floatLimit: number;
  spLimit: number;
  mechLimit: number;
  areaRatio: number;
  cd: number;
  camIndex: number;
  vvlArea: number;
  diScavenging: number;
  turboCapEach: number;
  turboCapTot: number;
  compressorCap: number;
  rpmRes: number;
  exhPipes: number;
}

/** Named cams describe a matched lobe/spring package, not a measured duration.
 * Higher-area sport/race lobes need the spring acceleration reserve. Explicit
 * duration/lift and switched VVL lobes already specify their own profiles.
 */
function effectiveCamIndex(c: EngineCfg): number {
  if (c.x.customCam || c.fuel.diesel || c.layout === 'rotary' || c.vvl || c.valvetrain === 'ohv') return c.cam;
  return c.cam + pick({ race: 1.2, stiff: 0.1 }, c.springs, 0) * smooth(c.cam - 1) * clamp((4 - c.cam) / 2, 0, 1);
}

// Matched is a ratio of one at every legacy compressor size, not a fixed 50 mm turbine.
const turbineRatio = (c: EngineCfg): number => c.x.turbineSize > 0 ? clamp(c.x.turbineSize / c.turboD, 0.35, 3) : 1;
const bearingDrag = (c: EngineCfg): number => c.x.bearing === 'ball' ? 0.82 : 1;
const wheelResponse = (c: EngineCfg): number => Math.pow(turbineRatio(c), 1.25) * bearingDrag(c) * (c.x.billet ? 0.96 : 1);
const placementLag = (c: EngineCfg): number => c.x.placement === 'remote' ? 1.38 : c.x.placement === 'close' ? 0.9 : 1;

function statics(c: EngineCfg): Statics {
  const rotary = c.layout === 'rotary';
  const diesel = c.fuel.diesel;
  const strokeEq = rotary ? 0.09 : c.stroke;
  const vdM3 = c.dispL / 1000;
  const iv = clamp(Math.ceil(c.valves / 2), 1, 3);
  const areaRatio = rotary ? 0.34 : iv * Math.pow([0.5, 0.37, 0.31][iv - 1], 2);
  const liftFactor = !rotary && c.x.customCam ? Math.sqrt(c.x.lift / 0.01) : 1;
  const camIndex = effectiveCamIndex(c);
  const diScavenging = c.turbos > 0 && !diesel && !rotary && c.vvt !== 'none'
    && (c.fuelSys === 'direct' || c.fuelSys === 'port_direct') ? clamp(c.x.vvtRange / 40, 0, 1) : 0;
  // A road/sport switched-lobe head has a much larger area jump than a cam
  // already in the race family. Stiff springs support that high-lift lobe;
  // explicit measured lobes must never acquire an inferred package upgrade.
  const vvlArea = c.vvl && !c.x.customCam && !diesel && !rotary && c.valvetrain !== 'ohv'
    ? smooth(c.cam - 1) * clamp(3 - c.cam, 0, 1) * pick({ stiff: 1, race: 1 }, c.springs, 0) : 0;
  const cd = interp(CAM_CD, camIndex) * liftFactor * (c.valvetrain === 'ohv' ? 0.95 : 1) + (c.vvl ? 0.04 : 0);
  const idle = Math.max(600, diesel ? 760 + 40 * c.cam : 690 + 150 * c.cam + (c.intake === 'itb' ? 150 : 0) + (c.cyl <= 2 && !rotary ? 150 : 0) + (rotary ? 150 : 0)) + (!rotary && c.x.customCam ? Math.max(0, (c.x.intakeDuration + c.x.exhaustDuration) / 2 - 2 * c.x.lsa) * 3 : 0);
  // mechanical limits
  const base = pick({ ohv: 6600, sohc: 7600, dohc: 9000, desmo: 11500, pneumatic: 17500, none: 12000 }, c.valvetrain, 8000);
  const spring = pick({ soft: 0.86, stock: 1, stiff: 1.12, race: 1.26 }, c.springs, 1);
  const floatLimit = base * spring / Math.sqrt(!rotary && c.x.customCam ? c.x.lift / 0.01 : 1) * (1 + 0.035 * (c.valves - 2)) * (1.03 - 0.025 * c.cam);
  // Assembly speed ratings, m/s. Lightweight rods reduce total reciprocating
  // inertia, but never upgrade a cast piston or bypass the weakest crank/rod.
  const crankSp = pick({ cast: 20.5, forged: 28, billet: 30 }, c.crank, 20.5);
  const rodSp = pick({ cast: 20.5, forged: 26, titanium: 29 }, c.rods, 20.5);
  const pistSp = pick({ cast: 20.5, hypereutectic: 24, forged: 26 }, c.pistons, 20.5)
    * (c.rods === 'titanium' && c.pistons !== 'cast' ? 1.14 : 1);
  const spLimit = Math.min(crankSp, rodSp, pistSp) * clamp(1 + 0.09 * (c.rodRatio - 1.74), 0.82, 1.08) * (0.92 + 0.08 * c.tune) * (diesel ? 0.9 : 1);
  const mechLimit = rotary ? 8800 + 1500 * c.tune : Math.min(floatLimit, (spLimit * 30) / c.stroke);
  const turboCapEach = 0.26 * Math.pow(c.turboD / 0.05, 2.1) * Math.sqrt(c.x.trim / 55) * (c.extWG ? 1.04 : 1);
  const turboCapTot =
    turboCapEach * (c.asp === 'sequential' ? 1.9 : c.asp === 'compound' ? 1.5 : c.asp === 'quad_turbo' ? 4 : c.asp === 'twin_turbo' ? 2 : c.turbos > 0 ? 1 : 0);
  const rpmRes = 2040 / (c.runner + 0.04);
  return {
    c, rotary, diesel, vdM3, vCylL: c.dispL / Math.max(1, c.cyl) / (rotary ? 2 : 1), strokeEq, idle, floatLimit, spLimit, mechLimit, areaRatio, cd, camIndex, vvlArea, diScavenging, turboCapEach, turboCapTot, compressorCap: turboCapTot * (0.36 / 0.26) * (c.x.billet ? 1.04 : 1), rpmRes,
    exhPipes: c.rows.length > 1 ? 2 : 1
  };
}

const camShape = (s: Statics, rpm: number, idx: number): number => {
  const c = s.c;
  let rpmCam = interp(CAM_RPM, idx) * Math.pow(0.086 / s.strokeEq, 0.6) * (s.diesel ? 0.7 : 1);
  const lvl = c.vvt === 'both' ? 2 : c.vvt === 'intake' ? 1 : 0;
  const phase = c.x.vvtRange / 40;
  // Intake-only phasing advances closing at low speed, recovering trapped
  // charge on long-duration lobes. Dual phasing has its overlap recovery below.
  if (c.vvt === 'intake') rpmCam *= 1 - 0.35 * smooth(idx - 1) * phase
    * (1 - smooth((rpm / rpmCam - 0.5) / 0.5));
  const sigma = interp(CAM_SIGMA, idx) * (1 + 0.15 * lvl * phase);
  const floor = Math.min(0.95, interp(CAM_FLOOR, idx) + 0.04 * lvl * phase);
  const l = Math.log(Math.max(100, rpm) / rpmCam) / sigma;
  return floor + (1 - floor) * Math.exp(-0.5 * l * l);
};

/** Volumetric efficiency (relative to ambient density) WITHOUT boost effects. */
export function volumetricEfficiency(s: Statics, rpm: number): number {
  const c = s.c;
  const vvlBlend = c.vvl ? smooth((rpm - c.x.vvlRpm + 250) / 500) : 0;
  let fcam: number;
  if (s.rotary) fcam = camShape(s, rpm, 2.7);
  else if (c.vvl) {
    const low = camShape(s, rpm, Math.max(0, c.cam - 1.2));
    const highIndex = Math.min(4.5, c.cam + 0.7 + 0.5 * s.vvlArea);
    const high = camShape(s, rpm, highIndex);
    fcam = low + (high - low) * vvlBlend;
    // With atmospheric exhaust pressure the high lobe's extra overlap/area
    // recovers tuned high-speed filling. Boosted heads do not get a free ram
    // multiplier across a turbine's adverse exhaust pressure gradient.
    const highRpm = interp(CAM_RPM, highIndex) * Math.pow(0.086 / s.strokeEq, 0.6);
    if (c.asp === 'na') fcam *= 1 + 0.24 * s.vvlArea * vvlBlend * smooth((rpm / highRpm - 0.65) / 0.3);
  }
  else {
    const cam = s.camIndex;
    fcam = camShape(s, rpm, cam);
    // Dual phasing can optimise overlap around the torque band on a tuned NA
    // head. VVL's separate high-area lobe already carries a filling increment.
    if (c.vvt === 'both' && c.asp === 'na' && !s.diesel && !s.rotary) {
      const centre = interp(CAM_RPM, cam) * Math.pow(0.086 / s.strokeEq, 0.6);
      fcam *= 1 + 0.1 * smooth(c.cam - 1) * c.x.vvtRange / 40 * Math.exp(-0.5 * (Math.log(Math.max(100, rpm) / (0.8 * centre)) / 0.3) ** 2);
    }
  }
  if (!s.rotary && c.x.customCam) {
    const overlap = (c.x.intakeDuration + c.x.exhaustDuration) / 2 - 2 * c.x.lsa;
    fcam *= 1 - clamp(overlap, -15, 80) * 0.0025 * (1 - smooth(rpm / 5000));
  }
  // Fuel delivered after overlap allows DI scavenging without losing fuel to
  // the exhaust. It is a small low-speed trapped-charge benefit, not extra
  // compressor capacity, and requires actual phasing travel.
  fcam *= 1 + 0.015 * s.diScavenging * (1 - smooth((rpm - 3000) / 2000));
  if (!s.rotary) fcam *= 1 + 0.012 * clamp(c.rodRatio - 1.74, -0.6, 0.6) * smooth(rpm / 5000);
  const sp = (2 * s.strokeEq * rpm) / 60;
  const Z = sp / 340 / (s.areaRatio * s.cd);
  const fflow = 1 / (1 + Math.pow(Z / 0.7, 6));
  // intake tuning
  const g1 = c.intake === 'carbs' ? 0.07 : 0.09;
  const plQ = c.intake === 'itb' ? 1 : Math.max(0.55, 1 - 0.1 * Math.abs(Math.log(c.plenum)));
  const l1 = Math.log(Math.max(100, rpm) / s.rpmRes) / 0.28;
  const l2 = Math.log(Math.max(100, rpm) / (s.rpmRes * 0.55)) / 0.25;
  const fres = 1 + g1 * plQ * (Math.exp(-0.5 * l1 * l1) + 0.45 * Math.exp(-0.5 * l2 * l2)) - 0.025;
  const fhi = 1 - 0.25 * smooth((rpm - 1.3 * s.rpmRes) / (1.1 * s.rpmRes));
  const filt = pick({ paper: 0.985, foam: 0.992, cone: 0.996, none: 1 }, c.filter, 0.985) * (c.intake === 'single' ? 0.985 : 1);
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
    const cap = c.carbCount * c.barrels * 0.07;
    const r = vdot0 / cap;
    fintake *= 1 / (1 + Math.pow(r / 1.25, 4)) * (1 - 0.03 * (1 - smooth(rpm / 3000)));
  }
  const manifold = pick({ cast: 0.975, short: 1.0, long: 1.018, equal: 1.03 }, c.manifold, 1);
  const muff = pick({ stock: 0.975, sport: 0.99, straight: 1, none: 1.005 }, c.muffler, 1) * (1 - 0.012 * c.cats * (c.x.catType === 'none' ? 0 : c.x.catType === 'high_flow' ? 0.35 : 1));
  // exhaust velocity penalty
  const mdot = 1.165 * vdot0;
  const vexh = (mdot * 1.07) / 0.42 / (s.exhPipes * Math.PI * Math.pow(c.exhD / 2, 2));
  const bp = 1 - 0.12 * Math.min(1, Math.pow(Math.max(0, vexh / 110 - 1), 1.2));
  const lowv = 1 - 0.04 * Math.max(0, 1 - vexh / 55);
  // Well-developed variable-lift/individual-runner heads regularly exceed 100% VE around their tuned peak.
  const veMax = s.diesel ? K.VE_DIESEL : s.rotary ? 1.0 : 0.97 + (c.intake === 'itb' ? 0.05 : 0) + (c.vvl ? 0.03 : 0);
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
  return veMax * headerTune * fcam * fflow * fres * fhi * fintake * manifold * muff * bp * lowv;
}

/** Charge density ratio, pressure ratio and parasitic power from the forced induction system. */
export function boostAt(s: Statics, rpm: number, mdot0: number): BoostPoint {
  const c = s.c;
  const targetBoost = c.turbos > 0 ? c.x.controller ? Math.max(c.x.spring, c.boost * (c.x.lowBoost + (c.x.highBoost - c.x.lowBoost) * smooth((rpm - 2000) / 4500))) : c.x.spring * (1 + (c.extWG ? 0 : 0.08 * smooth((rpm - 4500) / 2500) * clamp(0.055 / c.turboD, 0, 1))) : c.boost;
  const prMax = 1 + targetBoost * 1e5 / P0;
  const ambient = 273 + c.x.temperature - (c.x.coldAir ? 8 : 0);
  let turboPR = 1;
  let scPR = 1;
  let spool = 1;
  let parasiticW = 0;
  let etaC = 0.7;
  const filtDrop = 0;
  if (c.turbos > 0) {
    const f = mdot0 / s.turboCapTot;
    let fOn = K.FON * Math.pow(c.turboAR / 0.7, 1.1);
    if (c.asp === 'twin_scroll') fOn *= 0.82;
    if (c.asp === 'sequential') fOn *= 0.55;
    if (c.asp === 'compound') fOn *= 0.6;
    if (c.asp === 'twincharge') fOn *= 1.0;
    if (c.extWG) fOn *= 0.95;
    if (c.antiLag) fOn *= 0.78;
    if (c.x.vgt) fOn *= K.VGTF;
    fOn *= Math.sqrt(c.x.trim / 55) * wheelResponse(c) * placementLag(c);
    const arFlow = (0.9 + 0.2 * Math.min(1.6, c.turboAR / 0.7)) * Math.pow(turbineRatio(c), 1.5);
    // Ambient swallowing is not the turbine's exhaust flow once boost builds.
    // Compact parallel turbines recover bank pulses; DI with valve phasing can
    // scavenge air during overlap without short-circuiting port-injected fuel.
    // Use a bounded exhaust-energy recovery, not the compressor choke capacity.
    // Sequential/old port-injected hardware retains its original slow ramp.
    const parallel = c.asp === 'twin_turbo' || c.asp === 'quad_turbo';
    const recovery = Math.max(parallel ? (c.asp === 'quad_turbo' ? 1.2 : 1.8) : 1, 1 + 0.5 * s.diScavenging);
    // Electric shaft work offsets the exhaust energy deficit. Assistance fades as
    // exhaust flow takes over; no crank-torque addition or high-rpm free power.
    const assistFlow = c.x.eAssist / 100 * (1 - smooth((rpm - 1800) / 2200));
    spool = smooth((f * recovery + assistFlow - fOn) / (K.WIDTH * (c.x.vgt ? K.VGTF : 1) * wheelResponse(c) * placementLag(c)));
    // Keep wheel/exhaust-energy spool sizing separate from maximum corrected
    // compressor flow. A divided turbine preserves exhaust pulses; its flow
    // recovery scales with valve area-time (quadratic discharge loss), bounded
    // by the inducer's independent mass-flow ceiling. Rotary ports do not have
    // the separated four-stroke valve pulses assumed by this recovery term.
    const pulseFlow = c.asp === 'twin_scroll' && !s.rotary ? clamp((s.cd / 0.5) ** 2, 1, 2.1) : 1;
    const prFlow = Math.max(1, (K.FLOWK * s.turboCapTot * arFlow * pulseFlow) / (mdot0 + K.FLOW0 * s.turboCapTot * arFlow));
    const compressorPR = Math.max(1, s.compressorCap / Math.max(1e-9, mdot0));
    const prCap = Math.min(prMax, prFlow, compressorPR);
    turboPR = 1 + (prCap - 1) * spool;
    etaC = clamp(0.72 + (c.asp === 'twin_scroll' ? 0.02 : 0) - 0.18 * Math.abs(Math.log(clamp(f, 0.08, 1.6) / 0.55)), 0.42, 0.78);
  }
  if (c.scType) {
    const tw = c.scType === 'twinscrew';
    if (c.scType === 'centrifugal') {
      const x = (c.blowerRatio * rpm) / 1000;
      scPR = Math.min(prMax, 1 + 0.00136 * x * x);
      etaC = clamp(0.72 - 0.0 * x, 0.5, 0.75);
      const cap = 0.26 * Math.pow(c.turboD / 0.05, 2.1);
      scPR = 1 + (scPR - 1) / (1 + Math.pow(mdot0 / cap / 1.2, 3));
    } else {
      const flowEng = (s.vdM3 / 2) * 0.95; // m3 per rev of crank at VE~0.95
      const rf = (c.blowerL / 1000) * c.blowerRatio / flowEng;
      let pr = rf * 0.95 * 1.08;
      for (let i = 0; i < 4; i++) {
        const eta = clamp(0.97 - 0.1 * (pr - 1) - (0.08 * (pr - 1) * 1000) / Math.max(rpm, 500), 0.4, 0.97);
        pr = rf * eta * 1.1;
      }
      scPR = clamp(pr, 1, prMax);
      etaC = tw ? 0.72 : 0.56;
    }
  }
  let pr: number;
  if (c.asp === 'twincharge') {
    scPR = 1 + (scPR - 1) * (1 - spool);
    pr = Math.min(prMax, turboPR + (scPR - 1));
  } else if (c.turbos > 0) pr = turboPR;
  else pr = c.scType ? scPR : 1;
  if (pr < 1) pr = 1;
  // compressor heating
  const t2 = ambient * (1 + (Math.pow(pr, 0.286) - 1) / etaC);
  const icEBase = c.ic === 'air_air' ? Math.min(0.85, 0.5 + 0.22 * Math.pow(Math.min(c.icSize, 1.8), 0.7)) : c.ic === 'water_air' ? Math.min(0.88, 0.55 + 0.2 * Math.pow(Math.min(c.icSize, 1.8), 0.7)) : 0;
  const icE = clamp(icEBase * c.x.icEfficiency, 0, 0.95);
  let t3 = t2 - icE * (t2 - ambient);
  if (c.ic === 'none') t3 += pr > 1 ? 8 : 0;
  if (c.turbos > 0) {
    const heat = c.x.placement === 'close' ? 6 : c.x.placement === 'remote' ? -6 : 0;
    t3 += heat * smooth(pr - 1);
    // Evaporative cooling and octane credit both ramp with actual boost.
    if (c.x.waterMeth) t3 -= 22 * smooth((pr - 1) / 0.7);
  }
  const dp = c.ic === 'air_air' ? 0.04 : c.ic === 'water_air' ? 0.025 : 0.01;
  const prCyl = 1 + (pr - 1) * (1 - dp / Math.pow(Math.max(0.5, c.icSize), 0.6)) - filtDrop;
  if (c.scType) {
    const mdotAir = mdot0 * prCyl * (ambient / t3);
    const prSc = c.asp === 'twincharge' ? scPR : pr;
    parasiticW = (mdotAir * CP * ambient * (Math.pow(Math.max(1, prSc), 0.286) - 1)) / etaC;
    if (c.scType === 'centrifugal') parasiticW *= 1.0;
  }
  const fuelCut = c.turbos > 0 && c.x.boostCut > 0 && (pr - 1) * P0 / 1e5 > c.x.boostCut;
  return { pr: Math.max(1, prCyl), t3, parasiticW, turboPR, scPR, spool, fuelCut };
}

export interface PointResult {
  rpm: number;
  torque: number;
  ve: number;
  pr: number;
  knockRetard: number;
  knockDeficit: number;
  etaBrake: number;
  mdotAir: number;
  imepBar: number;
  fmepBar: number;
  boost: BoostPoint;
  pcpBar: number;
  phi: number;
  fuelFlowKgS: number;
  fuelDelivery: number;
  nitrousKw: number;
  backPressureBar: number;
}

function fmepBar(s: Statics, rpm: number, imepBar: number): number {
  const c = s.c;
  const sp = (2 * s.strokeEq * rpm) / 60;
  let f0 = 0.45 * (s.diesel ? 1.25 : s.rotary ? 0.95 : 1) * Math.pow(0.5 / s.vCylL, 0.12);
  const vt = pick({ ohv: -0.04, sohc: 0, dohc: 0.05, desmo: 0.03, pneumatic: -0.08, none: 0 }, c.valvetrain, 0);
  f0 += vt + 0.025 * (c.valves - 2) + (c.vvt !== 'none' ? 0.02 : 0) + (c.vvl ? 0.02 : 0) + (c.balance ? 0.04 : 0) + (c.lube === 'dry' ? 0.03 : 0);
  if (c.rodRatio > 0 && c.rodRatio < 1.5) f0 += 0.1 * (1.5 - c.rodRatio);
  const k = 1 + (0.85 - c.tune) * 0.6;
  const dieselK = s.diesel ? 1.15 : 1;
  const kp = c.pistons === 'forged' ? 1.015 : 1;
  const pistonF = s.rotary ? 1 : pick({ full_skirt: 1, slipper: 0.96, racing: 0.93 }, c.x.pistonType, 1);
  const oilF = 1 + 0.0018 * (c.x.viscosity - 30);
  const ringF = s.rotary ? 1 : 1 + 0.14 * (c.x.ringTension - 1);
  const rodF = s.rotary ? 1 : clamp(1 + 0.018 * (1.74 - c.rodRatio), 0.95, 1.08);
  // Oil entrainment becomes appreciable at high piston speeds. Scavenging
  // removes that loss progressively, not a constant percentage of brake power.
  const windage = c.lube === 'dry' ? -sp * sp * (0.00018 + 0.0015 * smooth((sp - 18) / 8)) : 0;
  return Math.max(0.05, (f0 + (0.035 * sp + 0.0013 * sp * sp) * dieselK + windage) * k * kp * pistonF * oilF * ringF * rodF + 0.03 * imepBar);
}

/** Liquid-equivalent metering densities, kg/L; gaseous fuels are stored/exported by mass. */
function fuelDensity(c: EngineCfg): number {
  return pick({ diesel: 0.835, e85: 0.785, methanol: 0.792, lpg: 0.54, cng: 0.72 }, c.fuel.id, 0.745);
}
function fuelCapacity(c: EngineCfg): { injector: number; pump: number } {
  const count = c.x.injectorCount > 0 ? Math.round(c.x.injectorCount) : c.cyl * (c.layout === 'rotary' ? 2 : 1);
  const pressure = c.fuel.diesel ? Math.sqrt(c.x.rail / 1800) : Math.sqrt(c.x.pressure / 3);
  const injector = c.fuelSys === 'carb' ? Infinity : c.x.injectorSize * count * pressure * 0.85 / 60000 * fuelDensity(c);
  return { injector, pump: c.x.pump / 3600 * fuelDensity(c) };
}

function evaluate(s: Statics, rpm: number, nominalOnly = false): PointResult {
  const c = s.c;
  const ve0 = volumetricEfficiency(s, rpm);
  const vdot = (s.vdM3 * rpm) / 120;
  const rho0 = P0 / (RGAS * (273 + c.x.temperature - (c.x.coldAir ? 8 : 0)));
  // Intake-valve-closing reversion at low speed is suppressed when the manifold is pressurised above the cylinder, so a
  // boosted engine loses less volumetric efficiency at low rpm. The compressor sees the flow the cylinders actually swallow.
  const veBoosted = (pr: number): number => {
    if (c.turbos === 0) return ve0;
    return Math.max(ve0, K.VFLOOR * (s.diesel ? K.VE_DIESEL : 0.97) * smooth((pr - 1) / 0.8) * (1 - smooth((rpm - K.VF_RPM) / 2000)));
  };
  let boost = boostAt(s, rpm, rho0 * vdot * ve0);
  let ve = veBoosted(boost.pr);
  if (c.turbos > 0 && K.VFLOOR > 0) {
    boost = boostAt(s, rpm, rho0 * vdot * ve);
    ve = veBoosted(boost.pr);
  }
  const t3 = boost.t3;
  const fuel = c.fuel;
  // charge cooling by fuel evaporation
  const coolBase = c.fuelSys === 'direct' ? 1 : c.fuelSys === 'port_direct' ? 0.85 : c.fuelSys === 'carb' ? 0.45 : 0.6;
  const dens = P0 * boost.pr / (RGAS * (t3 - fuel.coolK * coolBase * 0.5 - (c.fuelSys === 'direct' ? 8 : c.fuelSys === 'port_direct' ? 5 : 0)));
  const mdotAir = dens * ve * vdot;

  // mixture
  const phiRaw = (s.diesel ? 0.78 : 1) * c.mixture / c.x.lambda;
  const targetPhi = s.diesel ? Math.min(1.0, phiRaw) : phiRaw;
  const nitrousDemandKw = !boost.fuelCut && c.x.nitrous !== 'none' && rpm >= c.x.nitrousRpm && rpm <= c.redline ? c.x.shotKw : 0;
  const extraFuel = nitrousDemandKw * 1000 / (0.30 * c.fuel.lhv * 1e6);
  const fuelDemand = boost.fuelCut ? 0 : mdotAir * targetPhi / fuel.afr;
  const capacity = fuelCapacity(c);
  const mapScale = c.x.map === 'eco' ? 0.85 : c.x.map === 'sport' ? 1.03 : 1;
  const injectorDemand = (fuelDemand + (c.x.nitrous === 'dry' ? extraFuel : 0)) * mapScale;
  const fuelDelivery = clamp(Math.min(capacity.injector / Math.max(1e-9, injectorDemand), capacity.pump / Math.max(1e-9, (fuelDemand + extraFuel) * mapScale)), 0, 1);
  const phi = targetPhi * fuelDelivery;
  let fT: number;
  if (s.diesel) fT = targetPhi;
  else if (targetPhi <= 1) fT = targetPhi;
  else if (targetPhi <= 1.15) fT = 1 + 0.35 * (targetPhi - 1);
  else fT = 1.0525 - 0.6 * (targetPhi - 1.15);
  fT = Math.max(0.05, fT);

  // knock
  let retard = 0;
  let deficit = 0;
  if (!s.diesel && !boost.fuelCut) {
    // Phased DI can purge hot residuals during overlap without carrying fuel
    // into the exhaust. Under boost this removes the low-speed residual-gas
    // knock penalty, not the compression/boost octane demand itself. No travel,
    // no pressure head, or port injection retains the original penalty.
    const residual = 1 - s.diScavenging * smooth((boost.pr - 1) / 0.5);
    const lowRpm = 4 * clamp((3500 - rpm) / 2500, 0, 1) * residual - 2 * clamp((rpm - 5000) / 4000, 0, 1);
    let ronReq = 90 + 4.5 * (c.cr - 10) + 17 * Math.log(boost.pr) + 0.12 * (t3 - 318) + 120 * (c.bore - 0.085) + lowRpm - 30 * (phi - 1) + 9 * (c.timing - 0.25);
    if (s.rotary) ronReq -= 8;
    if (c.valvetrain === 'ohv') ronReq += 1.5; // hot exhaust valve in a slower-burning head
    const cool = c.fuelSys === 'direct' ? 3 : c.fuelSys === 'port_direct' ? 3 : 0;
    deficit = ronReq - (fuel.ron + cool + (c.x.waterMeth ? 6 * smooth((boost.pr - 1) / 0.7) : 0)) + 10 * (0.9 - c.tune);
    deficit += nitrousDemandKw / Math.max(30, c.dispL * 100) * (8 + 8 * Math.max(0, c.timing)) * (c.x.nitrous === 'direct_port' ? 0.7 : 1);
    retard = c.x.knockSensor ? clamp(deficit * 0.9, 0, 18) : 0;
  }
  const theta = (c.timing - 0.25) * 6 - retard;
  let ft = theta >= 0 ? 1 - 0.004 * theta * theta : 1 - 0.0018 * theta * theta;
  if (s.diesel) ft = (1 - 0.0025 * theta * theta) * (1 - 0.0018 * (c.x.dieselTiming - 2) ** 2 + 0.0072);
  ft = clamp(ft, 0.35, 1);
  if (deficit > 20) ft *= Math.max(0.5, 1 - 0.03 * (deficit - 20));

  // efficiency
  const gamma = s.diesel ? 1.35 : 1.3;
  const eOtto = 1 - Math.pow(c.cr, 1 - gamma);
  let eRel = s.diesel ? 0.72 : s.rotary ? 0.66 : 0.78 + clamp(0.5 * (c.bore - 0.085), -0.03, 0.03);
  // At low speed common-rail diffusion combustion has enough crank-angle time
  // to approach its best heat-release phasing; the benefit disappears as the
  // injection/mixing window contracts, rather than inflating high-speed power.
  if (s.diesel) eRel += 0.03 * (1 - smooth((rpm - 2000) / 1500)) * Math.sqrt(c.x.rail / 1800);
  eRel += c.fuelSys === 'direct' ? 0.015 : c.fuelSys === 'port_direct' ? 0.01 : c.fuelSys === 'carb' ? -0.02 : c.fuelSys === 'tbi' ? -0.01 : 0;
  const rpmComb = s.rotary ? 11500 : (1050 / c.bore) * fuel.flame * (1 + 0.04 * (c.valves - 2));
  // Diesel heat release is mixing-limited: a slightly shorter useful burn
  // window rolls off high-speed power without derating low-speed torque.
  const fc = 1 / (1 + Math.pow(rpm / ((s.diesel ? 1.2 : 1.25) * rpmComb), 6));
  const sparkF = s.diesel ? 1 : 1 - pick({ distributor: 0.09, coil_on_plug: 0, wasted_spark: 0.035 }, c.x.coil, 0) * smooth((rpm - 3500) / 5000) * Math.min(2, boost.pr);
  const tuneF = (0.93 + 0.07 * c.tune) * sparkF;
  const etaI = eOtto * eRel * ft * fc * tuneF;
  const imepPa = boost.fuelCut ? 0 : etaI * (dens * ve) * fT * ((fuel.lhv * 1e6) / fuel.afr);
  const imepBar = imepPa / 1e5;

  // losses
  const sp = (2 * s.strokeEq * rpm) / 60;
  const fm = fmepBar(s, rpm, imepBar);
  const pm = 0.05 + 0.1 * Math.pow(sp / 18, 2) + (boost.turboPR > 1 ? (boost.turboPR - 1) * 0.33 * Math.pow(0.7 / c.turboAR, 0.7) * (c.extWG ? 0.9 : 1) * Math.pow(turbineRatio(c), -1.4) * (c.x.bearing === 'ball' ? 0.97 : 1) : 0);
  const bmepPa = imepPa - (fm + pm) * 1e5;
  const omega = (rpm * 2 * Math.PI) / 60;
  let torque = (bmepPa * s.vdM3) / (4 * Math.PI);
  if (omega > 1) torque -= boost.parasiticW / omega;
  // low speed cutoff
  torque *= smooth(rpm / (0.55 * s.idle));
  // valve float / mechanical overspeed
  const fl = s.floatLimit;
  if (rpm > fl) torque *= Math.max(0.15, 1 - 4 * (rpm / fl - 1));
  // Injector/pump shortfall is a hard energy cap, never a free lean-power gain.
  torque *= fuelDelivery;
  const nitrousKw = nitrousDemandKw * fuelDelivery * (c.x.nitrous === 'dry' ? 0.98 : 1) * (1 - Math.min(0.25, retard * 0.004));
  if (omega > 1) torque += nitrousKw * 1000 / omega;
  torque *= mapScale;
  if (c.x.limiter === 'soft') torque *= 1 - smooth((rpm - c.redline + 150) / Math.max(150, s.c.redline * 0.03 + 150));
  else if (rpm >= limiterRpm(c)) torque *= c.x.limiter === 'time' ? 0.08 : 0;
  if (boost.fuelCut) torque = 0;
  if (nominalOnly) torque = Math.max(torque, 0);
  const power = (torque * omega);
  const fuelFlow = boost.fuelCut ? 0 : (fuelDemand + extraFuel) * fuelDelivery * mapScale;
  const etaB = power > 0 && fuelFlow > 0 ? power / (fuelFlow * fuel.lhv * 1e6) : 0;
  // peak cylinder pressure (bar)
  const nitrousPressure = 1 + nitrousDemandKw / Math.max(25, (power - nitrousKw * 1000) / 1000) * 0.45;
  const pcp = nitrousPressure * (boost.pr * P0 / 1e5) * Math.pow(c.cr, s.diesel ? 1.35 : 1.3) * (boost.fuelCut ? 1 : (s.diesel ? 1.45 : 2.9) * (1 + 0.1 * Math.max(0, theta) / 4));
  const exhaustVelocity = mdotAir * 1.07 / 0.42 / (s.exhPipes * Math.PI * (c.exhD / 2) ** 2);
  const substrateK = (c.x.catType === 'none' ? 0 : c.cats * (c.x.catType === 'high_flow' ? 0.8 : 2.5)) + (s.diesel && c.x.dpf ? 2 : 0);
  const exhaustBackPressure = 0.5 * 0.42 * exhaustVelocity ** 2 / 1e5 * (substrateK + pick({ stock: 3, sport: 1.4, straight: 0.5, none: 0.2 }, c.muffler, 3));
  return { rpm, torque, ve, pr: boost.pr, knockRetard: retard, knockDeficit: deficit, etaBrake: etaB, mdotAir, imepBar, fmepBar: fm, boost, pcpBar: pcp, phi, fuelFlowKgS: fuelFlow, fuelDelivery, nitrousKw, backPressureBar: pm + exhaustBackPressure };
}

// ---------------------------------------------------------------------------------------------------------------

const DENS_BLOCK: Record<string, number> = { iron: 1750, aluminium: 1050, cgi: 1500, magnesium: 700 };
// Production pressure envelopes (bar); cast parts retain their lower ratings.
const PCP_BLOCK: Record<string, number> = { iron: 160, aluminium: 160, cgi: 200, magnesium: 110 };
const PCP_PISTON: Record<string, number> = { cast: 100, hypereutectic: 150, forged: 190 };
const PCP_ROD: Record<string, number> = { cast: 110, forged: 175, titanium: 175 };
const PCP_CRANK: Record<string, number> = { cast: 115, forged: 180, billet: 240 };

export interface MassBreakdown { total: number; block: number; parts: Record<string, number> }

export function engineMass(c: EngineCfg): MassBreakdown {
  const diesel = c.fuel.diesel;
  const parts: Record<string, number> = {};
  const rotary = c.layout === 'rotary';
  const disp = c.dispL;
  if (rotary) {
    const k = Math.pow(c.chamberL / 0.654, 0.7);
    parts.housings = 31 * c.rotors * k;
    parts.shaft = (5 + 3 * c.rotors) * k;
  } else {
    let vol = 0;
    let len = 0;
    for (const r of c.rows) {
      const ys = r.cyls.map((q) => q.y);
      const rl = Math.max(...ys) - Math.min(...ys) + c.spacing;
      len = Math.max(len, rl);
      vol += rl * (c.bore + 0.07 + (r.staggered ? 0.04 : 0)) * c.deck;
    }
    const caseW = c.stroke + 0.11 + (c.rows.length > 1 ? 0.06 : 0);
    vol += len * caseW * (c.stroke / 2 + 0.075);
    parts.block = DENS_BLOCK[c.block] * vol * (diesel ? 1.3 : 1);
    const cm = pick({ cast: 0.92, forged: 1, billet: 1.04 }, c.crank, 1);
    parts.crank = c.cyl * 2.9 * (c.spacing / 0.1) * (c.stroke / 0.09) * cm * (diesel ? 1.2 : 1);
    const bs = Math.pow(c.bore / 0.086, 3);
    parts.pistons = c.cyl * 0.43 * bs * pick({ cast: 1, hypereutectic: 0.97, forged: 0.88 }, c.pistons, 1) * (diesel ? 1.35 : 1);
    parts.rods = c.cyl * 0.58 * (c.rodLength / 0.15) * Math.pow(c.bore / 0.086, 2.5) * pick({ cast: 1.05, forged: 1, titanium: 0.62 }, c.rods, 1) * (diesel ? 1.3 : 1);
    const headBase = pick({ ohv: 2.8, sohc: 3.6, dohc: 4.4, desmo: 4.9, pneumatic: 4.2 }, c.valvetrain, 4);
    const hm = pick({ iron: 2.0, aluminium: 1, magnesium: 0.72 }, c.head, 1);
    parts.heads = c.cyl * (headBase * (1 + 0.06 * (c.valves - 2)) + (c.vvt === 'both' ? 0.7 : c.vvt === 'intake' ? 0.35 : 0)) * Math.pow(c.bore / 0.086, 2) * hm * (diesel ? 1.15 : 1);
  }
  const n = c.cyl;
  // intake
  let intake = 1.1 + 0.25 * n * (c.runner / 0.3) + (c.plenum - 1) * 0.8;
  if (c.intake === 'itb') intake = 1 + 0.9 * n;
  if (c.intake === 'carbs') intake = 1.6 + 1.8 * c.carbCount * Math.pow(c.barrels / 2, 0.7) + 0.2 * n;
  parts.intake = Math.max(1, intake) + pick({ paper: 1.2, foam: 0.6, cone: 0.4, none: 0.1 }, c.filter, 1);
  const em = pick({ cast: [3.0, 0.55], short: [0.9, 0.28], long: [1.2, 0.4], equal: [1.5, 0.5] }, c.manifold, [3, 0.5]);
  parts.intake *= Math.sqrt(c.x.runnerD / 0.04);
  parts.exhaust = (em[0] + em[1] * n) * (0.8 + 0.2 * c.exhD / 0.055) * (c.rows.length > 1 ? 1.0 : 1);
  if (c.cats > 0 && c.x.catType !== 'none') parts.catalysts = c.cats * (c.x.catType === 'high_flow' ? 1.6 : 2.3);
  if (c.manifold !== 'cast') parts.exhaust *= c.x.primaryL / 0.55 * c.x.primaryD / 0.04;
  parts.accessories = 14 + 0.3 * n + (diesel ? 8 + 0.5 * n : 0.4 * n);
  parts.flywheel = c.flywheel + 3.5 + 0.1 * c.flywheel;
  const oilL = 3.5 + 0.8 * disp + (c.lube === 'dry' ? 3 : 0);
  parts.fluids = (oilL + (c.x.oilCooler ? 0.4 : 0)) * 0.9 * (c.lube === 'dry' ? 0.65 : 1) + 0.35 * disp;
  parts.pan = c.lube === 'dry' ? 9.8 : 2.8 + 0.5 * disp;
  if (c.balance) parts.balance = Math.max(3, 1.2 * n);
  if (c.turbos > 0) {
    const sizes = turboSizes(c);
    parts.turbos = sizes.reduce((a, d) => a + 5.5 * Math.pow(d / 0.05, 2) + 1.6, 0) + (c.extWG ? 1.2 : 0) + 1.5 * c.turbos;
    // Split the legacy wheel/housing estimate between compressor and turbine.
    parts.turbos += sizes.reduce((a, d) => a + 2.75 * (d / 0.05) ** 2 * (turbineRatio(c) ** 2 - 1) - (c.x.billet ? 0.15 * (d / 0.05) ** 2 : 0), 0);
    if (c.x.placement === 'remote') parts.turboPiping = 7 + 0.5 * c.turbos;
    if (c.x.waterMeth) parts.waterMeth = 2.2 + 3 * 0.9; // tank/pump + 3 L mixture
    if (c.x.eAssist > 0) parts.turboAssist = 2 + 0.18 * c.x.eAssist;
  }
  if (c.scType === 'roots') parts.blower = 12 * Math.pow(c.blowerL / 1.7, 0.8) + 2.5;
  if (c.scType === 'twinscrew') parts.blower = 14 * Math.pow(c.blowerL / 1.7, 0.8) + 3;
  if (c.scType === 'centrifugal') parts.blower = 6.5 * Math.pow(c.turboD / 0.06, 2) + 2;
  if (c.ic === 'air_air') parts.intercooler = 4.5 * c.icSize + 2.5 + 0.2 * (c.x.chargeVolume - 3);
  if (c.ic === 'water_air') parts.intercooler = 3.8 * c.icSize + 4.5 + 0.2 * (c.x.chargeVolume - 3);
  if (c.hybrid !== 'none') {
    // Motor and inverter are engine-mounted for P2; e-axle hardware is accounted by the chassis module.
    parts.hybridElectronics = 4 + 0.035 * c.motorKw;
    if (c.hybridPlacement === 'crank') parts.hybridMotor = 5 + 0.105 * c.motorKw + 0.006 * c.motorNm;
  }
  if (c.x.nitrous !== 'none') parts.nitrous = 3 + c.x.bottleKg * 1.65 + (c.x.nitrous === 'direct_port' ? 1.2 : 0.5);
  if (c.x.oilCooler) parts.oilCooler = 2.2;
  if (c.x.lightPulley) parts.accessories -= 0.8;
  if (!rotary) parts.pistons *= pick({ full_skirt: 1, slipper: 0.9, racing: 0.83 }, c.x.pistonType, 1);
  if (diesel && c.x.dpf) parts.dpf = 4.5;
  if (diesel && c.x.egr > 0) parts.egr = 2.5;
  let total = 0;
  for (const k of Object.keys(parts)) total += parts[k];
  if (rotary) total += 14 + 0.3 * n + parts.exhaust * 0; // ancillaries counted above
  return { total, block: parts.block ?? parts.housings ?? 30, parts };
}

export function turboSizes(c: EngineCfg): number[] {
  const d = c.turboD;
  if (c.asp === 'compound') return [d * 0.8, d * 1.35];
  if (c.asp === 'sequential') return [d * 0.75, d];
  return Array(c.turbos).fill(d);
}

const limiterRpm = (c: EngineCfg): number => Math.round((c.redline + Math.max(150, c.redline * 0.03)) / 50) * 50;

export function simulateEngine(values: Values): EngineSpec {
  if (values.type === 'electric') return electricSpec(resolveParams(engineParamDefs, values));
  const c = resolveCfg(values);
  const s = statics(c);
  const warnings: string[] = [...c.notes];
  const redline = c.redline;
  const maxRPM = limiterRpm(c);
  const tableTop = Math.ceil((maxRPM + 250) / 250) * 250;

  const torqueCurve: [number, number][] = [];
  const powerCurve: [number, number][] = [];
  let peakT = { rpm: 0, nm: 0 };
  let peakP = { rpm: 0, kw: 0 };
  let bestEta = 0;
  let worstDeficit = -99;
  let maxPcp = 0;
  let maxRetard = 0;
  const pts: PointResult[] = [];
  for (let rpm = 0; rpm <= tableTop; rpm += 250) {
    const p = rpm === 0 ? { ...evaluate(s, 100), torque: 0 } : evaluate(s, rpm);
    const nm = Math.max(0, p.torque);
    torqueCurve.push([rpm, Math.round(nm * 10) / 10]);
    const kw = (nm * rpm) / 9549;
    powerCurve.push([rpm, Math.round(kw * 100) / 100]);
    if (rpm <= redline) {
      if (nm > peakT.nm) peakT = { rpm, nm: Math.round(nm * 10) / 10 };
      if (kw > peakP.kw) peakP = { rpm, kw: Math.round(kw * 10) / 10 };
      if (rpm > 1500) {
        bestEta = Math.max(bestEta, p.etaBrake);
        worstDeficit = Math.max(worstDeficit, p.knockDeficit);
        maxRetard = Math.max(maxRetard, p.knockRetard);
      }
      maxPcp = Math.max(maxPcp, p.pcpBar);
    }
    pts.push(p);
  }

  // mass and size
  const mass = engineMass(c);
  const geo = getGeometry(c);
  const size: [number, number, number] = [geo.size[0], geo.size[1], geo.size[2]];

  // inertia
  const rFly = 0.145;
  const crankMass = mass.parts.crank ?? 8 + 3 * c.rotors;
  const inertia = 0.5 * c.flywheel * rFly * rFly + 0.5 * crankMass * 0.05 * 0.05 + 0.006 * c.cyl + (c.x.lightPulley ? -0.002 : 0) + 0.004 * (c.scType && c.scType !== 'centrifugal' ? 1 : 0);

  // friction params
  const vdM3 = s.vdM3;
  const fmepAt = (rpm: number) => fmepBar(s, rpm, 0);
  const toNm = (bar: number) => (bar * 1e5 * vdM3) / (4 * Math.PI);
  const friction = toNm(fmepAt(0.01));
  const dynamicFriction = Math.max(0, (toNm(fmepAt(6000)) - friction) / ((6000 * 2 * Math.PI) / 60));
  const pumpClosed = s.diesel ? 0.12 : s.rotary ? 0.4 : 0.55 + 0.05 * (c.cam);
  const engineBrakeTorque = toNm(fmepAt(3000) + pumpClosed);

  const bsfcMin = bestEta > 0 ? (3600 / (bestEta * c.fuel.lhv)) * 0.98 : 300;

  // boost curves
  let turbo: EngineSpec['turbo'];
  let supercharger: EngineSpec['supercharger'];
  const boostCurve = (pick: (p: PointResult) => number): [number, number][] => {
    const out: [number, number][] = [];
    for (let rpm = 0; rpm <= tableTop; rpm += 500) {
      const p = pts[Math.min(pts.length - 1, Math.round(rpm / 250))];
      out.push([rpm, Math.round(Math.max(0, pick(p)) * 1000) / 1000]);
    }
    return out;
  };
  const prToBar = (pr: number): number => (pr - 1) * (P0 / 1e5);
  if (c.turbos > 0) {
    const curve = boostCurve((p) => prToBar(c.asp === 'twincharge' ? p.boost.turboPR : p.boost.pr));
    // Available hardware headroom, independent of the selected controller target.
    // Export tuning can then raise the target without re-exporting a target-capped map.
    const open = statics({ ...c, boost: 5, x: { ...c.x, controller: true, lowBoost: 1, highBoost: 1, boostCut: 0 } });
    const flowBoostCurve: [number, number][] = curve.map(([rpm]) => {
      if (rpm === 0) return [0, 0];
      const p = pts[Math.round(rpm / 250)];
      const ambient = 273 + c.x.temperature - (c.x.coldAir ? 8 : 0);
      const mdot0 = P0 / (RGAS * ambient) * s.vdM3 * rpm / 120 * p.ve;
      const b = boostAt(open, rpm, mdot0);
      return [rpm, Math.round(Math.max(0, prToBar(c.asp === 'twincharge' ? b.turboPR : b.pr)) * 1000) / 1000];
    });
    const d = c.turboD;
    let spoolF = clamp(1.25 - 9 * (d - 0.03), 0.08, 0.98) + (c.asp === 'twin_scroll' ? 0.08 : 0) + (c.asp === 'sequential' ? 0.15 : 0) + (c.asp === 'compound' ? 0.1 : 0) + (c.x.vgt ? 0.12 : 0) - 0.018 * (c.x.chargeVolume - 3) - 0.002 * (c.x.trim - 55) + (c.antiLag ? 0.12 : 0) - 0.1 * (c.turboAR - 0.7);
    if (c.asp === 'twin_turbo' || c.asp === 'quad_turbo') spoolF += 0.1;
    spoolF = clamp(spoolF / (wheelResponse(c) * placementLag(c)) + c.x.eAssist * 0.006, 0.05, 1);
    // Relative shaft inertia scales roughly with wheel diameter to the fifth.
    const turboInertia = (1.5 + 8 * (1 - spoolF)) / Math.sqrt(c.turbos)
      * (0.5 + 0.5 * turbineRatio(c) ** 5) * (c.x.billet ? 0.94 : 1) * bearingDrag(c);
    turbo = {
      count: c.turbos, maxBoostBar: Math.max(...curve.map((q) => q[1])), boostCurve: curve, flowBoostCurve, spoolFactor: Math.round(spoolF * 100) / 100,
      wastegateBar: c.x.spring, bovEnabled: c.bov,
      controllerEnabled: c.x.controller, targetBoostBar: c.boost, boostCutBar: c.x.boostCut,
      turboInertia, frictionCoef: 60 * bearingDrag(c),
      maxExhaustPower: (4000 + 3000 * c.turbos) * (c.turboD / 0.05 * turbineRatio(c)) ** 2,
      bovType: c.x.bovType === 'recirculating' ? 'recirculating' : 'atmosphere'
    };
  }
  if (c.scType) {
    const curve = boostCurve((p) => prToBar(p.boost.scPR));
    supercharger = { type: c.scType, maxBoostBar: Math.max(...curve.map((q) => q[1])), boostCurve: curve };
  }

  // Electric machine: constant torque to base speed, then constant power to maximum speed.
  let hybrid: EngineSpec['hybrid'];
  if (c.hybrid !== 'none') {
    const motorTorqueCurve: [number, number][] = [];
    const baseRpm = Math.min(c.motorMaxRpm, c.motorKw * 9549 / Math.max(1, c.motorNm));
    const step = Math.max(250, Math.ceil(c.motorMaxRpm / 20 / 250) * 250);
    for (let rpm = 0; rpm < c.motorMaxRpm; rpm += step) {
      const nm = rpm <= baseRpm ? c.motorNm : c.motorKw * 9549 / Math.max(1, rpm);
      motorTorqueCurve.push([rpm, Math.round(nm * 10) / 10]);
    }
    const endNm = c.motorMaxRpm <= baseRpm ? c.motorNm : c.motorKw * 9549 / c.motorMaxRpm;
    motorTorqueCurve.push([c.motorMaxRpm, Math.round(endNm * 10) / 10]);
    const assist = c.hybridStrategy === 'charge' ? 0.55 : c.hybridStrategy === 'balanced' ? 0.82 : 1;
    let systemPeakKw = peakP.kw + c.motorKw * assist;
    let systemPeakNm = peakT.nm + c.motorNm * assist;
    if (c.hybridPlacement === 'crank') {
      systemPeakKw = 0;
      systemPeakNm = 0;
      for (const [rpm, iceNm] of torqueCurve) {
        if (rpm > redline) continue;
        const motorNm = rpm <= baseRpm ? c.motorNm : Math.min(c.motorNm, c.motorKw * 9549 / Math.max(1, rpm));
        const totalNm = iceNm + motorNm * assist;
        systemPeakNm = Math.max(systemPeakNm, totalNm);
        systemPeakKw = Math.max(systemPeakKw, totalNm * rpm / 9549);
      }
    }
    const kgPerKWh = pick({ nimh: 42, lfp: 9.5, nmc: 6.4, nca: 5.8, lto: 13.5, solid: 4.5 }, c.batteryChemistry, 6.4);
    const batteryMassKg = 6 + c.batteryKWh * kgPerKWh + Math.max(0, c.batteryVoltage - 48) * 0.006;
    const usable = c.hybrid === 'plugin' ? 0.82 : c.hybrid === 'full' ? 0.58 : 0;
    hybrid = {
      kind: c.hybrid, placement: c.hybridPlacement, motorKw: c.motorKw, motorNm: c.motorNm,
      motorMaxRpm: c.motorMaxRpm, batteryKWh: c.batteryKWh, batteryVoltage: c.batteryVoltage,
      batteryMassKg: Math.round(batteryMassKg * 10) / 10, regen: c.regen,
      evRangeKm: c.hybrid === 'mild' ? 0 : Math.round(c.batteryKWh * usable / 0.18),
      systemPeakKw: Math.round(systemPeakKw * 10) / 10, systemPeakNm: Math.round(systemPeakNm * 10) / 10,
      motorTorqueCurve
    };
  }

  // thermal
  const dispL = c.dispL;
  const cap = c.cooling * c.x.radiator * (100 + 70 * dispL) * (c.x.oilCooler ? 1.08 : 1);
  const heatLoad = peakP.kw * (s.diesel ? 0.9 : 1.0);
  const thermalRatio = heatLoad / cap;
  const coolantLitres = Math.round((1.8 + 1.5 * dispL) * Math.sqrt(c.cooling * c.x.radiator) * 10) / 10;
  const oilLitres = Math.round((3.5 + 0.8 * dispL + (c.lube === 'dry' ? 3 : 0) + (c.x.oilCooler ? 0.4 : 0)) * 10) / 10;
  const thermal = { blockMassKg: Math.round(mass.block * 10) / 10, coolantLitres, oilLitres, radiatorArea: Math.round(c.cooling * c.x.radiator * (0.12 + 0.065 * dispL) * 1000) / 1000 };

  // reliability
  const redlineRatio = redline / s.mechLimit;
  let rel = 96 - (s.rotary ? 14 : 0) + (s.diesel ? 4 : 0);
  rel -= 60 * Math.pow(clamp((redlineRatio - 0.88) / 0.3, 0, 1), 1.3);
  const matLimit = Math.min(PCP_BLOCK[c.block] * (s.rotary ? 2 : 1), PCP_PISTON[c.pistons], PCP_ROD[c.rods], PCP_CRANK[c.crank]) * (s.diesel ? 1.35 : 1) * (s.rotary ? 2.2 : 1);
  const limitEff = s.rotary ? 130 * 1.4 : matLimit;
  rel -= 55 * Math.pow(clamp((maxPcp / limitEff - 0.8) / 0.5, 0, 1), 1.2);
  rel -= 22 * clamp((maxRetard - 8) / 10, 0, 1);
  if (!s.diesel) {
    const lean = pts.filter((p) => p.rpm > 2000 && p.rpm <= redline && p.boost.pr > 1.3 && p.phi < 0.92).length > 0;
    if (lean) rel -= 18 * clamp((0.96 - c.mixture) / 0.15, 0.3, 1);
  }
  rel -= 40 * clamp(thermalRatio - 1, 0, 1);
  rel -= (c.antiLag ? 8 : 0) + (c.balance ? -2 : 0) + (c.lube === 'dry' ? -2 : 0);
  rel -= 25 * (1 - c.tune);
  rel -= Math.max(0, c.timing - 0.6) * 12;
  rel -= (c.mixture > 1.25 ? 3 : 0);
  const fuelStarved = pts.some(p => p.rpm > s.idle && p.rpm <= redline && p.fuelDelivery < 0.98);
  if (fuelStarved) rel -= 25;
  if (!s.diesel && !c.x.knockSensor) rel -= 3 * clamp(worstDeficit, 0, 20);
  if (!s.rotary && c.x.viscosity < 25) rel -= (25 - c.x.viscosity) * (0.2 + 0.4 * thermalRatio);
  if (!s.rotary && c.x.ringTension < 0.7) rel -= (0.7 - c.x.ringTension) * 15;
  if (c.turbos && !c.bov) rel -= 3;
  if (!c.x.fan) rel -= 4;
  if (c.x.nitrous !== 'none') rel -= c.x.shotKw / Math.max(30, peakP.kw) * 25 * (c.x.nitrous === 'direct_port' ? 0.8 : 1.1) + Math.max(0, c.timing) * 8;
  if (c.turbos > 0 && c.x.placement === 'close') rel -= 1; // radiant hot-side exposure
  const reliability = Math.round(clamp(rel, 0, 100));

  // warnings
  if (pts.some(p => p.rpm <= redline && p.boost.fuelCut)) warnings.push('Boost cut active: overboost protection cuts fuel/torque above the configured gauge-pressure limit.');
  if (c.x.waterMeth) warnings.push('Water-methanol needs a filled 3 L tank: an empty tank or pump failure risks detonation if timing/boost relies on injection.');
  if (c.turbos > 0 && c.x.bearing === 'ball') warnings.push('Ball-bearing cartridge costs more; clean oil and adequate cooling remain essential for bearing reliability.');
  if (c.x.eAssist > 0) warnings.push('Electric turbo assist requires a 48 V minimum supply and motor/inverter cooling; standalone supply assumed when no suitable hybrid is fitted.');
  if (fuelStarved) warnings.push('Fuel system undersized: injector or fuel pump capacity caps power; lean mixture / detonation risk.');
  if (!s.diesel && !c.x.knockSensor && worstDeficit > 3) warnings.push('Knock sensor disabled: unprotected detonation risk.');
  if (!c.x.fan) warnings.push('No electric fan: overheating risk at idle / in traffic despite road-speed radiator airflow.');
  if (c.x.nitrous !== 'none' && (c.timing > 0.4 || c.x.lambda > 1.05 || fuelStarved)) warnings.push('Nitrous detonation risk: reduce timing and supply enough enrichment fuel.');
  if (redline > s.mechLimit * 1.02) warnings.push(`Redline ${Math.round(redline)} rpm exceeds the mechanical limit (~${Math.round(s.mechLimit / 50) * 50} rpm); expect valve float or rod/piston failure.`);
  if (redline > s.floatLimit * 1.02 && !s.rotary) warnings.push(`Valvetrain floats above ~${Math.round(s.floatLimit / 50) * 50} rpm; stiffer springs or a better valvetrain would help.`);
  if (!s.rotary && c.stroke * redline / 30 > s.spLimit * 1.02) warnings.push(`Mean piston speed at redline is ${(2 * c.stroke * redline / 60).toFixed(1)} m/s; the bottom end is only good for ~${s.spLimit.toFixed(0)} m/s.`);
  if (maxRetard > 6) warnings.push(`Knock limit: the ignition retards up to ${maxRetard.toFixed(0)} degrees on ${c.fuel.id}; use higher-octane fuel, lower compression or boost, or a better intercooler.`);
  if (!s.diesel && c.cr > 14 && c.fuel.ron < 100) warnings.push('Very high compression for this fuel.');
  if (s.diesel && c.cr < 14) warnings.push('Low compression for a diesel: cold starts will be poor.');
  if (!s.diesel && c.cr > 17) warnings.push('Compression above 17:1 on a spark-ignition engine is not realistic.');
  if (s.diesel && c.mixture > 1.15) warnings.push('Rich diesel tune: black smoke.');
  if (s.diesel && c.cr > 21) warnings.push('Extreme diesel compression.');
  if (maxPcp > limitEff) warnings.push(`Peak cylinder pressure (~${maxPcp.toFixed(0)} bar) exceeds what this block/pistons/rods/crank can take (~${limitEff.toFixed(0)} bar).`);
  if (thermalRatio > 1.05) warnings.push(`Cooling is undersized (${(thermalRatio * 100).toFixed(0)}% of capacity); it will overheat under load.`);
  if (!s.rotary && c.rodRatio < 1.35) warnings.push(`Rod ratio ${c.rodRatio.toFixed(2)} is very low: high friction and side loads.`);
  if (!s.rotary && c.stroke / c.bore > 1.35) warnings.push('Very long stroke: limits rpm.');
  if (!s.rotary && c.bore / c.stroke > 1.5) warnings.push('Very short stroke: poor combustion chamber shape.');
  if (c.valves > 2 && c.valvetrain === 'ohv') warnings.push('Multi-valve pushrod heads are exotic and hard to package.');
  if (c.valves === 2 && c.cam >= 3 && !s.rotary) warnings.push('Race cams on a 2-valve head run out of breath early.');
  if (c.asp === 'na' && c.intake === 'itb' && c.layout === 'inline' && c.cyl > 6) warnings.push('Individual throttle bodies on this many cylinders are very expensive.');
  if (c.exhD < 0.04 && peakP.kw > 120) warnings.push('Exhaust pipe is too narrow for this power; back-pressure costs torque.');
  if (c.turbos > 0 && c.boost > 2.5 && c.ic === 'none') warnings.push('High boost with no intercooler: very hot charge.');
  if (c.antiLag) warnings.push('Anti-lag shortens turbo and exhaust life.');
  if (c.fuel.diesel && c.fuelSys === 'carb') warnings.push('A diesel needs injection; carburettor setting ignored in the model.');
  if (c.fuelSys === 'carb' && c.asp !== 'na' && !s.diesel) warnings.push('Boosting a carburetted engine is crude.');
  if (c.asp === 'twincharge' && c.boost > 2.5) warnings.push('Twincharge at this boost is brutal on the bottom end.');
  if (mass.total > 0 && peakP.kw / mass.total > 3.2) warnings.push('Power-to-weight above 3.2 kW/kg is unrealistic for a road engine.');
  if (reliability < 40) warnings.push(`Reliability is low (${reliability}/100).`);

  const activeMapScale = c.x.map === 'eco' ? 0.85 : c.x.map === 'sport' ? 1.03 : 1;
  const ecu: EngineSpec['ecu'] = {
    revLimiter: c.x.limiter, launchControlRpm: Math.min(c.x.launchRpm, redline), antiLag: c.antiLag,
    maps: [{ name: 'eco', torqueScale: 0.85 / activeMapScale }, { name: 'normal', torqueScale: 1 / activeMapScale }, { name: 'sport', torqueScale: 1.03 / activeMapScale }]
  };
  const nitrous: EngineSpec['nitrous'] = c.x.nitrous === 'none' ? undefined : {
    kind: c.x.nitrous as 'dry' | 'wet' | 'direct_port', shotKw: c.x.shotKw, bottleKg: c.x.bottleKg, minRpm: c.x.nitrousRpm
  };
  // 1400 kg reference car, CdA 0.65 m², Crr .011, 90% driveline efficiency; BSFC part-load penalty.
  const cruiseKw = ((1400 * 9.81 * 0.011 + 0.5 * 1.2 * 0.65 * (100 / 3.6) ** 2) * (100 / 3.6) / 1000) / 0.9 + 1;
  const overlap = !s.rotary && c.x.customCam ? Math.max(0, (c.x.intakeDuration + c.x.exhaustDuration) / 2 - 2 * c.x.lsa) : c.cam * 3;
  let cycleBsfcMin = bsfcMin;
  if (c.x.nitrous !== 'none') {
    const off = statics({ ...c, x: { ...c.x, nitrous: 'none' } });
    const etaOff = Math.max(0.01, ...pts.filter(p => p.rpm > 1500 && p.rpm <= redline).map(p => evaluate(off, p.rpm).etaBrake));
    cycleBsfcMin = 3600 / (etaOff * c.fuel.lhv) * 0.98;
  }
  const cruiseBsfc = cycleBsfcMin * (1.15 + 0.06 * Math.log1p(c.dispL / 2) + overlap * 0.002);
  const enrichment = Math.max(0, 1 / c.x.lambda * c.mixture - 1);
  const cycleF = (1 + enrichment * 0.22) * (s.diesel ? 1 + 0.12 * c.x.egr + (c.x.dpf ? 0.018 : 0) : 1);
  const density = c.fuel.id === 'cng' ? 1 : fuelDensity(c);
  if (peakP.kw < cruiseKw) warnings.push('Insufficient engine power to sustain the 100 km/h reference road load; fuel-use figure is an extrapolation.');
  const fuelUse = {
    cruise100: Math.round(cruiseKw * cruiseBsfc / 1000 / density * cycleF * 100) / 100,
    mixed: Math.round((18 * 1.55 * cruiseBsfc / 1000 + 0.25 * c.dispL) / density * cycleF * (c.x.map === 'eco' ? 0.95 : c.x.map === 'sport' ? 1.035 : 1) * 100) / 100
  };
  const pattern = firingPattern(c);
  return {
    torqueCurve, powerCurve, peakTorque: peakT, peakPower: peakP,
    displacementL: Math.round(c.dispLNominal * 1000) / 1000,
    cylinders: c.cyl, idleRPM: Math.round(s.idle / 10) * 10, maxRPM, redlineRPM: Math.round(redline),
    inertia: Math.round(inertia * 1e4) / 1e4,
    friction: Math.round(friction * 100) / 100, dynamicFriction: Math.round(dynamicFriction * 1e4) / 1e4, engineBrakeTorque: Math.round(engineBrakeTorque * 10) / 10,
    fuel: c.fuel.spec, bsfcMin: Math.round(bsfcMin), massKg: Math.round(mass.total * 10) / 10, size,
    turbo, supercharger, hybrid, ecu, nitrous, fuelUse, reference: c.reference, thermal, reliability, firingOrder: pattern.order, firingIntervalsDeg: pattern.intervals, warnings
  };
}

/** Internals exposed for tests and the UI (mechanical limit, per-rpm detail). */
export function engineDetails(values: Values): { mechLimit: number; floatLimit: number; points: PointResult[]; cfg: EngineCfg; idleVacuumKpa: number; overlapDeg: number; emissionsIndex: number; nitrousDurationSeconds: number; peakPistonSpeed: number } {
  const cfg = resolveCfg(values);
  const s = statics(cfg);
  const points: PointResult[] = [];
  for (let rpm = 250; rpm <= cfg.redline + 250; rpm += 250) points.push(evaluate(s, rpm));
  const overlapDeg = cfg.x.customCam && !s.rotary ? (cfg.x.intakeDuration + cfg.x.exhaustDuration) / 2 - 2 * cfg.x.lsa : cfg.cam * 3;
  const idleVacuumKpa = s.diesel ? 0 : clamp(65 - Math.max(0, overlapDeg) * 0.65 - cfg.cam * 3, 10, 70);
  const emissionsIndex = (1 + Math.max(0, overlapDeg) * 0.02) * (s.diesel ? (1 - 1.4 * cfg.x.egr) * (cfg.x.dpf ? 0.65 : 1) : 1 + Math.max(0, cfg.mixture / cfg.x.lambda - 1) * 2) * (cfg.cats && cfg.x.catType !== 'none' ? cfg.x.catType === 'oem' ? 0.15 : 0.35 : 1);
  const nitrousDurationSeconds = cfg.x.nitrous === 'none' ? 0 : cfg.x.bottleKg / Math.max(1e-6, cfg.x.shotKw * 0.00065);
  return { mechLimit: s.mechLimit, floatLimit: s.floatLimit, points, cfg, idleVacuumKpa, overlapDeg, emissionsIndex, nitrousDurationSeconds, peakPistonSpeed: s.rotary ? 0 : cfg.stroke * Math.PI * cfg.redline / 60 * Math.sqrt(1 + (1 / (2 * cfg.rodRatio)) ** 2) };
}
