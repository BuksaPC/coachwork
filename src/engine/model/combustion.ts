import { numOrAuto } from '../../core/params';
import type { EngineCfg } from '../config';
import type { Statics } from './state';
import type { BoostPoint } from './induction';
import { P0, clamp, smooth, pick } from './math';
/** Liquid-equivalent metering densities, kg/L; gaseous fuels are stored/exported by mass. */
export function fuelDensity(c: EngineCfg): number {
  return pick({ diesel: 0.835, e85: 0.785, methanol: 0.792, lpg: 0.54, cng: 0.72 }, c.fuel.id, 0.745);
}
function fuelCapacity(c: EngineCfg): { injector: number; pump: number } {
  const count = c.x.injectorCount > 0 ? Math.round(c.x.injectorCount) : c.cyl * (c.layout === 'rotary' ? 2 : 1);
  const pressure = c.fuel.diesel ? Math.sqrt(c.x.rail / 1800) : Math.sqrt(c.x.pressure / 3);
  const injector = c.fuelSys === 'carb' ? Infinity : c.x.injectorSize * count * pressure * 0.85 / 60000 * fuelDensity(c);
  return { injector, pump: c.x.pump / 3600 * fuelDensity(c) };
}

/** Mixing/late-work window. Stroke already enters through piston speed, so
 * bore adds only a sublinear mixing-length correction, not a second size penalty. */
export function dieselBurnCompletion(c: EngineCfg, rpm: number): number {
  const window = 16.45 * Math.pow(.085 / c.bore, .4);
  return 1 / (1 + (c.stroke * rpm / 30 / window) ** 6);
}

/** Knock-limited fuel-air cycle and smoke / pressure limited diesel heat release. */
export function combustionAt(s: Statics, rpm: number, boost: BoostPoint, dens: number, ve: number, mdotAir: number) {
  const c = s.c, fuel = c.fuel, t3 = boost.t3;
  // Inferred road injection schedule, before the independent smoke/PCP caps.
  // Low-CR common-rail VGT packages use more of the oxygen reserve. A large,
  // cooler bowl needs more excess air to mix the same diffusion flame cleanly.
  // VGT is a package/policy proxy here, not a turbine-generated torque bonus.
  const lowCompression = smooth((17 - c.cr) / 1.4);
  const oxygenUse = clamp(1 + lowCompression * (.15 * Number(c.x.vgt)
    - 1.7 * Math.max(0, c.bore / .085 - 1)), .2, 1.15);
  const phiRaw = (s.diesel ? .72 * oxygenUse : 1) * c.mixture / c.x.lambda;
  const compressionPressure = boost.pr * P0 / 1e5 * c.cr ** 1.35;
  const smokePhi = .85 * Math.pow(c.x.rail / 1800, .15);
  const pressurePhi = .72 * Math.max(0, 220 / compressionPressure - 1) / .45;
  const targetPhi = s.diesel ? Math.min(smokePhi, pressurePhi, phiRaw) : phiRaw;
  const nitrousDemandKw = !boost.fuelCut && c.x.nitrous !== 'none' && rpm >= c.x.nitrousRpm && rpm <= c.redline ? c.x.shotKw : 0;
  const extraFuel = nitrousDemandKw * 1000 / (0.30 * c.fuel.lhv * 1e6);
  const fuelDemand = boost.fuelCut ? 0 : mdotAir * targetPhi / fuel.afr;
  const capacity = fuelCapacity(c);
  const maxMg = numOrAuto(c.v, 'diesel.maxFuelling') ?? 0;
  if (s.diesel && maxMg > 0) capacity.injector = Math.min(capacity.injector, maxMg * 1e-6 * c.cyl * rpm / 120);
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
  let octaneRequirement = 0;
  if (!s.diesel) {
    // Phased DI can purge hot residuals during overlap without carrying fuel
    // into the exhaust. Under boost this removes the low-speed residual-gas
    // knock penalty, not the compression/boost octane demand itself. No travel,
    // no pressure head, or port injection retains the original turbo penalty.
    // A PD blower maintains an intake pressure head without exhaust drive
    // backpressure, so even a fixed/port-injected head has less hot reversion.
    const purge = c.scType === 'twinscrew' || c.scType === 'roots' ? .7 : s.diScavenging;
    const residual = 1 - purge * smooth((boost.pr - 1) / 0.5);
    const lowRpm = 4 * clamp((3500 - rpm) / 2500, 0, 1) * residual - 2 * clamp((rpm - 5000) / 4000, 0, 1);
    let ronReq = 90 + 5.05 * (c.cr - 10) + 17 * Math.log(boost.pr) + 0.12 * (t3 - 318) + 120 * (c.bore - 0.085) + lowRpm - 30 * (phi - 1) + 9 * (c.timing - 0.25);
    if (s.rotary) ronReq -= 8;
    if (c.valvetrain === 'ohv') ronReq += 1.5; // hot exhaust valve in a slower-burning head
    ronReq = numOrAuto(c.v, 'ignition.octaneRequirement') ?? ronReq;
    octaneRequirement = ronReq;
    if (!boost.fuelCut) {
      const cool = c.fuelSys === 'direct' ? 3 : c.fuelSys === 'port_direct' ? 3 : 0;
      deficit = ronReq - (fuel.ron + cool + (c.x.waterMeth ? 6 * smooth((boost.pr - 1) / 0.7) : 0)) + 10 * (0.9 - c.tune);
      deficit += nitrousDemandKw / Math.max(30, c.dispL * 100) * (8 + 8 * Math.max(0, c.timing)) * (c.x.nitrous === 'direct_port' ? 0.7 : 1);
      retard = c.x.knockSensor ? clamp(deficit * 0.9, 0, 18) : 0;
    }
  }
  const theta = (c.timing - 0.25) * 6 - retard;
  let ft = theta >= 0 ? 1 - 0.004 * theta * theta : 1 - 0.0018 * theta * theta;
  if (s.diesel) ft = (1 - 0.0025 * theta * theta) * (1 - 0.0018 * (c.x.dieselTiming - 2) ** 2 + 0.0072);
  ft = clamp(ft, 0.35, 1);
  if (deficit > 20) ft *= Math.max(0.5, 1 - 0.03 * (deficit - 20));

  // efficiency
  const gamma = s.diesel ? 1.35 : 1.3;
  const eOtto = 1 - Math.pow(c.cr, 1 - gamma);
  let eRel = s.diesel ? 0.733 : s.rotary ? 0.66 : 0.782 + clamp(0.5 * (c.bore - 0.085), -0.03, 0.03);
  if (!s.diesel && !s.rotary) eRel -= .18 * Math.max(0, .086 / c.bore - 1); // wall area per trapped volume
  eRel += .006 * s.diScavenging * (1 - smooth((rpm - 3000) / 2000)); // purged residuals reduce charge heat loss
  // At low speed common-rail diffusion combustion has enough crank-angle time
  // to approach its best heat-release phasing; the benefit disappears as the
  // injection/mixing window contracts, rather than inflating high-speed power.
  if (s.diesel) eRel += 0.03 * (1 - smooth((rpm - 2000) / 1500)) * Math.sqrt(c.x.rail / 1800);
  eRel += c.fuelSys === 'direct' ? 0.022 : c.fuelSys === 'port_direct' ? 0.01 : c.fuelSys === 'carb' ? -0.02 : c.fuelSys === 'tbi' ? -0.01 : 0;
  const rpmComb = s.rotary ? 11500 : (1050 / c.bore) * fuel.flame * (1 + 0.04 * (c.valves - 2));
  // Diesel heat release is mixing-limited: a slightly shorter useful burn
  // window rolls off high-speed power without derating low-speed torque.
  const fc = s.diesel ? dieselBurnCompletion(c, rpm) : 1 / (1 + Math.pow(rpm / (1.30 * rpmComb), 6));
  const sparkF = s.diesel ? 1 : 1 - pick({ distributor: 0.09, coil_on_plug: 0, wasted_spark: 0.035 }, c.x.coil, 0) * smooth((rpm - 3500) / 5000) * Math.min(2, boost.pr);
  const tuneF = (0.93 + 0.07 * c.tune) * sparkF;
  const etaI = eOtto * eRel * ft * fc * tuneF;
  const imepPa = boost.fuelCut ? 0 : etaI * (dens * ve) * fT * ((fuel.lhv * 1e6) / fuel.afr);
  const imepBar = imepPa / 1e5;

  return {
    imepPa, imepBar, retard, deficit, theta, octaneRequirement, fuelDelivery, nitrousDemandKw,
    extraFuel, fuelDemand, mapScale, phi
  };
}
