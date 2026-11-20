import { layoutDynamics, type LayoutDynamics } from './layout';
import { numOrAuto } from '../../core/params';
import type { EngineCfg } from '../config';
import { clamp, smooth, interp, pick } from './math';
/** Low-speed pressurised intake trapping envelope; no spool or peak-rpm constants. */
export const K = { VFLOOR: .9, VF_RPM: 3000, VE_DIESEL: .9306 };
const CAM_CD = [0.5, 0.55, 0.62, 0.68, 0.74];

export interface Statics {
  c: EngineCfg;
  dynamics: LayoutDynamics;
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
  return c.cam + pick({ race: 1.2, stiff: 0.5 }, c.springs, 0) * smooth(c.cam - 1) * clamp((4 - c.cam) / 2, 0, 1);
}

// Matched is a ratio of one at every legacy compressor size, not a fixed 50 mm turbine.
export const turbineRatio = (c: EngineCfg): number => c.x.turbineSize > 0 ? clamp(c.x.turbineSize / c.turboD, 0.35, 3) : 1;
export const bearingDrag = (c: EngineCfg): number => c.x.bearing === 'ball' ? 0.82 : 1;
export const wheelResponse = (c: EngineCfg): number => Math.pow(turbineRatio(c), 1.25) * bearingDrag(c) * (c.x.billet ? 0.96 : 1);
export const placementLag = (c: EngineCfg): number => c.x.placement === 'remote' ? 1.38 : c.x.placement === 'close' ? 0.9 : 1;

export function statics(c: EngineCfg): Statics {
  const dynamics = layoutDynamics(c);
  const rotary = c.layout === 'rotary';
  const diesel = c.fuel.diesel;
  const strokeEq = rotary ? 0.09 : c.stroke;
  const vdM3 = c.dispL / 1000;
  const iv = clamp(Math.ceil(c.valves / 2), 1, 3);
  const areaRatio = rotary ? 0.34 : iv * Math.pow([0.52, 0.37, 0.31][iv - 1], 2);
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
  const floatLimit = base * spring * clamp(Math.pow(.086 / c.bore, 1.5), 1, 1.3) / Math.sqrt(!rotary && c.x.customCam ? c.x.lift / 0.01 : 1) * (1 + 0.035 * (c.valves - 2)) * (1.03 - 0.025 * c.cam);
  // Assembly speed ratings, m/s. Lightweight rods reduce total reciprocating
  // inertia, but never upgrade a cast piston or bypass the weakest crank/rod.
  const crankSp = pick({ cast: 20.5, forged: 28, billet: 30 }, c.crank, 20.5);
  const rodSp = pick({ cast: 20.5, forged: 26, titanium: 29 }, c.rods, 20.5);
  const pistSp = pick({ cast: 20.5, hypereutectic: 24, forged: 26 }, c.pistons, 20.5)
    * (c.rods === 'titanium' && c.pistons !== 'cast' ? 1.14 : 1);
  const spLimit = Math.min(crankSp, rodSp, pistSp) * clamp(1 + 0.09 * (c.rodRatio - 1.74), 0.82, 1.08) * (0.92 + 0.08 * c.tune) * (diesel ? 0.9 : 1);
  let mechLimit = rotary ? 8800 + 1500 * c.tune : Math.min(floatLimit, (spLimit * 30) / c.stroke);
  if (dynamics.incremental && dynamics.crankStations > 6) mechLimit = Math.min(mechLimit, .85 * dynamics.nvh.torsionalCriticalRPM);
  const turboCapEach = 0.26 * Math.pow(c.turboD / 0.05, 2.1) * Math.sqrt(c.x.trim / 55) * (c.extWG ? 1.04 : 1);
  const turboCapTot =
    turboCapEach * (c.asp === 'sequential' ? 1.9 : c.asp === 'compound' ? 1.5 : c.asp === 'quad_turbo' ? 4 : c.asp === 'twin_turbo' ? 2 : c.turbos > 0 ? 1 : 0);
  const rpmRes = 2040 / (c.runner + 0.04);
  const measuredFlow = numOrAuto(c.v, 'ind.compressorFlow');
  const compressorCap = measuredFlow === undefined ? turboCapTot * (0.36 / 0.26) * (c.x.billet ? 1.04 : 1)
    : measuredFlow * (c.asp === 'compound' ? 1.5 : c.asp === 'sequential' ? 1.9 : Math.max(1, c.turbos));
  return {
    c, dynamics, rotary, diesel, vdM3, vCylL: c.dispL / Math.max(1, c.cyl) / (rotary ? 2 : 1), strokeEq, idle, floatLimit, spLimit, mechLimit, areaRatio, cd, camIndex, vvlArea, diScavenging, turboCapEach, turboCapTot, compressorCap, rpmRes,
    exhPipes: c.rows.length > 1 ? 2 : 1
  };
}

