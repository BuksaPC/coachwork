/** Deterministic capacity envelopes over the existing WOT solver, not a fatigue/time-domain solver. */
import type { EngineFailureAnalysis, EngineFailureFinding, EngineFailureMode, EngineFailurePoint } from '../core/contracts';
import type { Values } from '../core/design';
import { P0, clamp, pick } from './model/math';
import type { PointResult } from './model/point';
import type { Statics } from './model/state';
import { PCP_BLOCK, PCP_GASKET, sealPressure } from './limits';
import { orList, ref } from './fixes';
import { nominalValveGeometry, valveProfile } from './model/breathing';

const MODES: Record<EngineFailureMode, string> = {
  valveFloat: 'Over-rev / valve float',
  rodPiston: 'Rod / piston failure',
  crankTorsion: 'Crank torsional failure',
  headGasket: 'Head gasket / peak cylinder pressure',
  detonation: 'Detonation',
  leanMelt: 'Lean-out / piston melt',
  oilStarvation: 'Oil starvation',
  overheating: 'Overheating',
  turboOverspeed: 'Turbo overspeed / choke',
  turboSpool: 'Turbo cannot spool in operating range',
  beltSlip: 'Supercharger belt slip',
  bearing: 'NVH bearing overload',
  geometry: 'Impossible geometry'
};
const R = 'misc.redline';
/** Fix text per mode: only settings that exist, by their exact UI label, and only upgrades that are still available. */
export function failureFix(mode: EngineFailureMode, c: Statics['c'], s: Pick<Statics, 'rotary'>): string {
  const boosted = c.turbos > 0 || !!c.scType;
  const boostRef = boosted ? [ref('ind.boost')] : [];
  const springs = !s.rotary && c.valvetrain !== 'pneumatic' && c.valvetrain !== 'desmo' && c.springs !== 'race'
    ? [c.springs === 'stiff' ? ref('top.springs', 'race') : orList([ref('top.springs', 'stiff'), ref('top.springs', 'race')])] : [];
  const upgrades = (): string[] => [
    ...(c.pistons !== 'forged' ? [ref('bottom.pistons', 'forged')] : []),
    ...(c.rods === 'cast' ? [ref('bottom.rods', 'forged')] : c.rods === 'forged' ? [ref('bottom.rods', 'titanium')] : []),
    ...(c.crank !== 'billet' ? [c.crank === 'cast' ? ref('bottom.crank', 'forged') : ref('bottom.crank', 'billet')] : [])];
  switch (mode) {
    case 'valveFloat': return `Lower ${ref(R)}, ${springs.length ? `fit ${springs[0]}, ` : ''}pick a milder ${ref('top.cam')} or a lighter ${ref('top.valvetrain')}.`;
    case 'rodPiston': { const u = upgrades(); return `Lower ${ref(R)}${boostRef.length ? ` or ${boostRef[0]}` : ''}, shorten ${ref('bottom.stroke')}${u.length ? `, or upgrade to ${orList(u)}` : ''}.`; }
    case 'crankTorsion': return `Lower ${ref(R)} or use fewer ${ref('layout.cylinders')} per bank (a different ${ref('layout.type')}). A damper alone does not remove resonance.`;
    case 'headGasket': {
      // Whichever of block and gasket is the weaker link is the one worth upgrading.
      const blockP = PCP_BLOCK[c.block] ?? 160, gasketP = PCP_GASKET[c.gasket] ?? 185;
      const g = gasketP <= blockP ? (c.gasket === 'composite' ? [ref('bottom.gasket', 'mls'), ref('bottom.gasket', 'copper')] : c.gasket === 'mls' ? [ref('bottom.gasket', 'copper')] : []) : [];
      const b = blockP <= gasketP && c.block !== 'cgi' ? [ref('bottom.block', 'cgi'), ...(c.block === 'iron' ? [] : [ref('bottom.block', 'iron')])] : [];
      return `Lower ${ref('bottom.compression')}${boostRef.length ? `, ${boostRef[0]}` : ''} or ${ref('fuel.timing')}${g.length || b.length ? `, or fit ${orList([...g, ...b])}` : ''}.`;
    }
    case 'detonation': return `Use a higher-octane ${ref('fuel.type')} (${ref('fuel.type', 'gas100')} or ${ref('fuel.type', 'e85')}), lower ${ref('bottom.compression')}${boostRef.length ? `, ${boostRef[0]}` : ''} or ${ref('fuel.timing')}, ${boosted ? `cool the charge with an ${ref('ind.intercooler')} and ` : ''}keep ${ref('ignition.knockSensor')} on.`;
    case 'leanMelt': return `Raise ${ref('fuel.injectorSize')} and ${ref('fuel.pump')}, or raise ${ref('fuel.mixture')}.`;
    case 'oilStarvation': return `Set ${ref('misc.lube', 'dry')}, lower ${ref(R)} or ${ref('misc.lateralG')}, or use a suitable ${ref('misc.oilViscosity')}.`;
    case 'overheating': return `Raise ${ref('misc.cooling')} or ${ref('misc.radiator')}, fit an ${ref('misc.oilCooler')}, or reduce the sustained load.`;
    case 'turboOverspeed': return `Lower ${ref('ind.boost')}, fit a larger ${ref('ind.turboSize')}, or use more parallel turbos in ${ref('ind.aspiration')}.`;
    case 'turboSpool': return `Fit a smaller ${ref('ind.turboSize')} or ${ref('ind.turbineSize')}, or raise ${ref('bottom.displacement')} or ${ref(R)}. This boosted configuration is infeasible; the core may still run naturally aspirated.`;
    case 'beltSlip': return `Lower ${ref('ind.blowerPulley')} or ${ref('ind.boost')}, or use a larger ${ref('ind.blowerSize')}.`;
    case 'bearing': return `Lower ${ref(R)}, turn on ${ref('bottom.balance')}, reduce ${ref('bottom.bore')}, or choose a smoother ${ref('layout.type')}.`;
    case 'geometry': return `Restore a positive ${ref('bottom.displacement')} and piston-to-valve clearance (${ref('top.valvePocket')}); reduce ${ref('top.cam')} or ${ref('bottom.compression')}.`;
  }
}
/** A part running within this share of its capacity at full load is flagged marginal. Production engines are redlined close to their rated speed, so this is deliberately narrow. */
export const MARGINAL_RESERVE = .06;
const reserve = (load: number) => 1 - clamp(load, 0, 100);

export function analyzeFailures(s: Statics, samples: PointResult[], raw: Values): EngineFailureAnalysis {
  const c = s.c;
  // Piston + one-third rod, as in layoutDynamics(): peak TDC tension m*r*w²*(1+r/l).
  // Projected rod/journal area scales with bore². The assembly's speed rating supplies
  // the reference load; 50% inertial reserve accommodates oversquare production hardware.
  const pistonMass = pick({ cast: 1, hypereutectic: .97, forged: .88 }, c.pistons, 1);
  const rodMass = c.rods === 'titanium' ? .62 : 1;
  const recip = .43 * (c.bore / .086) ** 3 * pistonMass + .58 / 3 * c.rodLength / .15 * (c.bore / .086) ** 2.5 * rodMass;
  const reference = .43 * pistonMass + .58 / 3 * rodMass;
  const ratedOmega = (s.spLimit * 30 / .086 * 1.04) * Math.PI / 30;
  const ratedLoad = reference * .043 * ratedOmega ** 2 * (1 + .043 / .15) * 1.5 * (c.bore / .086) ** 2;
  const inertiaRPM = s.rotary ? s.mechLimit : Math.sqrt(ratedLoad / (recip * c.stroke / 2 * (1 + c.stroke / (2 * c.rodLength)))) * 30 / Math.PI;
  const speedRPM = s.rotary ? s.mechLimit : s.spLimit * 30 / c.stroke;
  const measuredLift = ['top.maxIntakeLift', 'top.highCamLift'].some(id => typeof c.v[id] === 'number');
  const floatAt = (rpm: number) => measuredLift && !s.rotary ? s.floatLimit / Math.sqrt(valveProfile(s, rpm).lift / nominalValveGeometry(s, rpm).lift) : s.floatLimit;
  const minFloat = Math.min(floatAt(s.idle), floatAt(c.redline));
  // Small reserve between sustained wear ratings and destructive overload. This also avoids
  // treating the coarse 250-rpm dyno grid / production rating rounding as a broken engine.
  const mechanicalRPM = Math.max(s.idle, Math.min(speedRPM * 1.04, inertiaRPM, s.rotary ? Infinity : minFloat * 1.04,
    s.dynamics.crankStations > 6 && !s.rotary ? s.dynamics.nvh.torsionalCriticalRPM * .9 : Infinity));
  const pressureScale = (s.diesel ? 1.35 : 1) * (s.rotary ? 2.2 : 1);
  const bottomPressure = Math.min(pick({ cast: 100, hypereutectic: 150, forged: 190 }, c.pistons, 100),
    pick({ cast: 110, forged: 175, titanium: 175 }, c.rods, 110), pick({ cast: 115, forged: 180, billet: 240 }, c.crank, 115)) * pressureScale * 1.15;
  const blockPressure = sealPressure(c.block, c.gasket) * pressureScale * 1.15;
  const coolingKw = c.cooling * c.x.radiator * (100 + 74 * c.dispL) * (c.x.oilCooler ? 1.08 : 1);
  const lateralG = Number(c.v['misc.lateralG'] ?? 0);
  const rawNonpositive = (id: string) => typeof raw[id] === 'number' && Number(raw[id]) <= 0;
  const invalidGeometry = s.rotary ? rawNonpositive('rotary.size') :
    (c.v['bottom.sizing'] === 'displacement' ? rawNonpositive('bottom.displacement') : rawNonpositive('bottom.bore') || rawNonpositive('bottom.stroke'));
  const boostRequired = c.turbos > 0 && c.asp !== 'twincharge' && (c.x.controller ? Math.max(c.boost, c.x.spring) : c.x.spring) > .1;
  const neverSpools = boostRequired && samples.filter(p => p.rpm >= s.idle && p.rpm <= c.redline)
    .every(p => (p.boost.turboPR - 1) * P0 / 1e5 < .01);
  const points: EngineFailurePoint[] = samples.filter(p => p.rpm >= s.idle).map(p => {
    const rpm = p.rpm, sp = s.strokeEq * rpm / 30, firing = !p.boost.fuelCut;
    const boostBar = (p.pr - 1) * P0 / 1e5;
    // Peak pressure scales with the charge actually trapped: poor low-rpm cylinder filling (VE well below the ~0.9 the pressure model is scaled to) lowers it.
    const pcp = p.pcpBar * Math.min(1, Math.max(.5, p.ve / .9));
    const residualKnock = Math.max(0, p.knockDeficit - p.knockRetard / .9);
    const shaftSpeedLoad = c.turbos ? Math.max(0, p.boost.turboPR - 1) / (c.x.billet ? 3.6 : 3.1)
      * Math.sqrt(Math.max(0, p.mdotAir) / Math.max(.001, s.compressorCap)) : 0;
    const profile = !s.rotary ? valveProfile(s, rpm) : undefined;
    // Coarse chamber-height / overlap lift proxy, not a CAD interference assertion.
    // Explicit clearance can be measured; default includes 2 mm of valve pockets.
    const pocket = Number(c.v['top.valvePocket'] ?? .002);
    const clearance = s.rotary ? 1 : c.stroke / (c.cr - 1) * .55 + pocket;
    const tdcLift = profile ? profile.lift * Math.sin(Math.min(Math.PI / 2,
      Math.max(0, profile.overlap) * Math.PI / (2 * (profile.duration + 40)))) ** 2 : 0;
    const geometryLoad = invalidGeometry ? 2 : tdcLift / clearance;
    const margins: EngineFailurePoint['margins'] = {
      geometry: reserve(geometryLoad),
      rodPiston: reserve(Math.max((rpm / (speedRPM * 1.04)) ** 2, (rpm / inertiaRPM) ** 2, pcp / bottomPressure)),
      headGasket: reserve(pcp / blockPressure),
      oilStarvation: reserve((c.lube === 'dry' ? .08 : .32) * (sp / 32) ** 2
        + lateralG / (c.lube === 'dry' ? 4 : c.layout === 'flat' ? 1.15 : 1.4)
        + Math.max(0, 25 - c.x.viscosity) / 60 * (rpm / 6000) ** 2),
      // Model's existing heat-rejection proxy; 35% transient/airflow reserve over its nominal rating.
      overheating: reserve(Math.max(0, p.torque * rpm / 9549) * (s.diesel ? .9 : 1)
        * (1 + s.dynamics.coolingBurden) / Math.max(.001, coolingKw * 1.35)),
      // NVH score is at 3000 rpm. Small high-speed engines need a bearing-area scaling;
      // only extreme residual force per projected bearing area crosses this envelope.
      bearing: reserve((s.dynamics.nvh.score / 100) * (rpm / 18000) ** 2 * (c.bore / .086) ** 2
        * (1 + s.dynamics.nvh.firingUnevenness)),
    };
    if (!s.rotary) margins.valveFloat = reserve((rpm / (floatAt(rpm) * 1.04)) ** 2);
    if (!s.rotary && s.dynamics.crankStations > 6) margins.crankTorsion = reserve((rpm / (s.dynamics.nvh.torsionalCriticalRPM * .9)) ** 2);
    if (!s.diesel) {
      margins.detonation = reserve(firing ? residualKnock / 8 : 0);
      margins.leanMelt = reserve(firing ? Math.max((1 - p.fuelDelivery) / .25,
        boostBar > .3 ? Math.max(0, .9 - p.phi) / .2 : 0) : 0);
    } else margins.leanMelt = reserve(0); // diesel shortfall reduces fuel/power, not a lean SI melt
    if (c.turbos) margins.turboOverspeed = reserve(shaftSpeedLoad);
    if (boostRequired) margins.turboSpool = neverSpools ? -1 : 1;
    if (c.scType) margins.beltSlip = reserve(p.boost.parasiticW / Math.max(10000, c.dispL * 30000));
    return { rpm, boostBar, throttle: 1, margins };
  });
  const operating = points.filter(p => p.rpm <= c.redline);
  const findings: EngineFailureFinding[] = [];
  for (const mode of Object.keys(MODES) as EngineFailureMode[]) {
    const available = operating.filter(p => p.margins[mode] !== undefined);
    if (!available.length) continue;
    const worst = Math.min(...available.map(p => p.margins[mode]!));
    const first = available.find(p => p.margins[mode]! <= 0);
    const impossible = !!first && (mode === 'turboSpool' || (mode === 'geometry' || mode === 'detonation') && first === available[0]);
    findings.push({ mode, label: MODES[mode], fix: failureFix(mode, c, s), margin: worst,
      status: impossible ? 'impossible' : first ? 'willFail' : worst < MARGINAL_RESERVE ? 'marginal' : 'ok',
      ...(first ? { failureRPM: first.rpm, boostBar: first.boostBar, throttle: first.throttle } : {}) });
  }
  if (!operating.length) findings.push({ mode: 'geometry', label: 'Limiter below idle speed', status: 'impossible', margin: -1,
    failureRPM: Math.ceil(s.idle / 250) * 250, boostBar: 0, throttle: 1, fix: `Raise ${ref(R)} above the idle speed required by this cam / layout.` });
  findings.sort((a, b) => (a.failureRPM ?? Infinity) - (b.failureRPM ?? Infinity) || a.margin - b.margin);
  const firstFailure = findings.find(f => f.status === 'impossible' || f.status === 'willFail');
  return { status: findings.some(f => f.status === 'impossible') ? 'impossible' : firstFailure ? 'willFail'
    : findings.some(f => f.status === 'marginal') ? 'marginal' : 'ok', points, findings, firstFailure, mechanicalRPM,
    assumptions: ['Steady full throttle; failure rpm is the first 250 rpm sample at/above idle, not a time-to-failure.',
      `Sustained lateral acceleration: ${lateralG.toFixed(2)} g. Cooling assumes road airflow; a stationary dyno needs external fans.`,
      'Chamber height / overlap lift estimates interference; measured valve pockets refine it. Turbo boost is flow-limited, not commanded pressure.'] };
}

/** A destruction sweep reuses the analysed samples in ascending speed (and their actual boost).
 * It deliberately does not invent failures outside the exported operating range. */
export function dynoToDestruction(analysis: EngineFailureAnalysis): EngineFailureFinding | undefined {
  return analysis.firstFailure;
}

/** Irreversible full-load pull envelope: once it breaks it cannot regain torque at the next rpm. */
export function failureTorqueScale(analysis: EngineFailureAnalysis, rpm: number): number {
  const first = analysis.firstFailure;
  if (!first) return 1;
  if (analysis.status === 'impossible') return 0;
  return rpm >= (first.failureRPM ?? Infinity) ? 0 : 1;
}
