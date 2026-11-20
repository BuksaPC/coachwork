import type { Statics } from './state';
import { bearingDrag, turbineRatio, wheelResponse, placementLag } from './state';
import { P0, RGAS, CP, clamp, smooth } from './math';
export interface BoostPoint {
  pr: number; // absolute pressure ratio at the cylinder
  t3: number; // charge temperature K
  parasiticW: number;
  turboPR: number;
  scPR: number;
  spool: number;
  turbinePR: number;
  compressorW: number;
  turbineW: number;
  fuelCut: boolean; // boost protection, not a simulated time-domain oscillation
}

/** Charge density ratio, pressure ratio and parasitic power from the forced induction system. */
export function boostAt(s: Statics, rpm: number, mdot0: number, hardwareEnvelope = false): BoostPoint {
  const c = s.c;
  const targetBoost = c.turbos > 0 ? c.x.controller ? Math.max(c.x.spring, c.boost * (c.x.lowBoost + (c.x.highBoost - c.x.lowBoost) * smooth((rpm - 2000) / 4500))) : c.x.spring * (1 + (c.extWG ? 0 : 0.08 * smooth((rpm - 4500) / 2500) * clamp(0.055 / c.turboD, 0, 1))) : c.boost;
  let prMax = 1 + targetBoost * 1e5 / P0;
  // Production ECUs govern trapped air per cycle (load), not a hard-coded rpm
  // plateau. Ram filling above the reference load is met with wastegate opening.
  if (!hardwareEnvelope && c.turbos > 0 && c.x.controller && c.fuel.ron < 105 && !s.diesel) {
    const ve = mdot0 / (P0 / (RGAS * (273 + c.x.temperature - (c.x.coldAir ? 8 : 0))) * s.vdM3 * rpm / 120);
    prMax = Math.max(1 + c.x.spring * 1e5 / P0, Math.min(prMax, prMax * .903 / Math.max(.5, ve)));
  }
  const ambient = 273 + c.x.temperature - (c.x.coldAir ? 8 : 0);
  let turboPR = 1;
  let scPR = 1;
  let spool = 1;
  let parasiticW = 0;
  let etaC = 0.7;
  const filtDrop = 0;
  let turbinePR = 1;
  let compressorW = 0;
  let turbineW = 0;
  if (c.turbos > 0) {
    // The balance draft's nozzle / expansion solver, closed on this engine's
    // boosted mass flow. Wheel geometry never depends on controller target.
    const parallel = c.asp === 'twin_turbo' || c.asp === 'quad_turbo';
    const staged = c.asp === 'sequential' ? .58 + .42 * smooth((rpm - 3000) / 2200) : c.asp === 'compound' ? .65 : 1;
    const pulse = (c.asp === 'twin_scroll' ? .78 : parallel ? .65 : 1) / (1 + .30 * s.diScavenging);
    let nozzle = .235 * s.turboCapTot * (c.turboAR / .7) ** .8 * wheelResponse(c) * placementLag(c) * staged * pulse * (s.diesel ? .90 : 1) * Math.sqrt(c.x.trim / 55);
    if (c.antiLag) nozzle *= .78;
    const egt = s.diesel ? 930 : 1150;
    const exhaustJ = 1120 * egt * .74;
    const assistW = c.x.eAssist * 1000 * (1 - smooth((rpm - 1800) / 2200));
    const shaftDrag = 700 * (c.turboD / .05) ** 2 * bearingDrag(c) * (c.x.billet ? .96 : 1);
    const reserve = s.diesel ? (c.x.vgt ? .98 : .90) : c.fuel.ron >= 105 ? 1 : (.735 * (1 + .15 * smooth(c.cam - 1))) * (c.turboD < .038 ? Math.pow(.038 / .05, .7) * Math.pow(.038 / c.turboD, 2.2) : Math.pow(c.turboD / .05, .7));
    // Road governor reserves surge/shaft-speed headroom; it is not extra
    // compressor geometry. The export's hardware envelope bypasses this policy.
    const speedReserve = 1 + 1.3 * clamp((.04 - c.turboD) / .01, 0, 1) * Math.max(0, (1 + targetBoost * 1e5 / P0) - 2) ** 2;
    const cap = s.compressorCap * Math.pow(c.x.trim / 55, .6) * (hardwareEnvelope ? 1 : reserve / speedReserve);
    const at = (p: number) => {
      let mass = mdot0 * p / (1 + .10 * (p - 1));
      const corrected = mass * Math.sqrt(ambient / 288.15);
      const f = corrected / Math.max(1e-6, cap);
      const surge = .09 + .045 * (p - 1);
      const eta = clamp(.76 - .28 * (f - .60) ** 2 - .13 * Math.max(0, surge - f) / surge, .45, .78);
      const icBase = c.ic === 'air_air' ? Math.min(.85, .5 + .22 * Math.min(c.icSize, 1.8) ** .7) : c.ic === 'water_air' ? Math.min(.88, .55 + .2 * Math.min(c.icSize, 1.8) ** .7) : 0;
      const icEff = clamp(icBase * c.x.icEfficiency, 0, .95);
      const heat = ambient * (p ** .286 - 1) / eta * (1 - icEff) + (c.ic === 'none' ? 8 : 0);
      const evap = c.fuel.coolK * (c.fuelSys === 'direct' ? 1 : .6) * .5 + (c.fuelSys === 'direct' ? 8 : c.fuelSys === 'port_direct' ? 5 : 0);
      mass = mdot0 * p * ambient / (ambient + heat - evap);
      const wc = mass * CP * ambient * (p ** .286 - 1) / eta;
      const mexh = mass * (1 + 1 / (s.diesel ? 19 : 14));
      const area = c.x.vgt ? clamp(mexh / 3, nozzle * .52, nozzle) : nozzle;
      const expansion = Math.min(5.2, Math.sqrt(1 + (mexh / Math.max(.001, area)) ** 2));
      const through = Math.min(mexh, area * Math.sqrt(expansion ** 2 - 1));
      const wt = Math.max(0, through * exhaustJ * (1 - expansion ** (-.248)) - shaftDrag) + assistW;
      return { mass, corrected: mass * Math.sqrt(ambient / 288.15), eta, wc, wt, expansion };
    };
    let lo = 1, hi = 16;
    for (let i = 0;i < 20;i++) { const p = (lo + hi) / 2, q = at(p); if (q.wt >= q.wc) lo = p; else hi = p; }
    const available = lo;
    let a = 1, b = 6;
    for (let i = 0;i < 18;i++) { const p = (a + b) / 2; if (at(p).corrected < cap * (1 - .025 * (p - 1))) a = p; else b = p; }
    const responseArea = nozzle * (c.x.vgt ? .52 + .48 * smooth((rpm - 2200) / 1800) : 1);
    const droop = .06 * Math.max(0, (s.diesel ? 3 : 1.5) - mdot0 / Math.max(.001, responseArea)) * Math.exp(-assistW / 2000);
    const regulated = 1 + (prMax - 1) * (1 - droop);
    turboPR = Math.max(1, Math.min(regulated, available, a));
    const q = at(turboPR);
    etaC = q.eta;
    compressorW = q.wc;
    // Wastegate opens to deliver only the demanded shaft work, while a small
    // nozzle still creates full-engine-flow backpressure at high speed.
    const needed = Math.max(0, q.wc - assistW) + shaftDrag;
    const drivePR = (1 - clamp(needed / Math.max(1, q.mass * 1.07 * exhaustJ), 0, .7)) ** (-1 / .248);
    const flowPR = Math.sqrt(1 + (q.mass * 1.07 / (nozzle * (c.extWG ? 3.4 : 2.0))) ** 2);
    turbinePR = Math.max(1, Math.min(q.expansion, Math.max(drivePR, flowPR)));
    turbineW = Math.min(Math.max(0, q.wt - assistW), Math.max(0, q.wc - assistW));
    const response = mdot0 / Math.max(.001, responseArea) + assistW / 2000;
    spool = response / (1 + response);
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
      for (let i = 0;i < 4;i++) {
        const eta = clamp(0.97 - 0.1 * (pr - 1) - (0.08 * (pr - 1) * 1000) / Math.max(rpm, 500), 0.4, 0.97);
        pr = rf * eta * 1.1;
      }
      scPR = clamp(pr, 1, prMax);
      etaC = tw ? 0.73 : clamp(.43 + .23 * Math.log(c.blowerL), .38, .72);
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
  return { pr: Math.max(1, prCyl), t3, parasiticW, turboPR, scPR, spool, fuelCut, turbinePR, compressorW, turbineW };
}

