/** Display values come from the same geometry/operating state as the solver, not slider defaults.
 * Speed-dependent inputs are shown at redline (low/high VVL lobes at their own speeds).
 */
import type { Statics } from './state';
import { nominalValveGeometry } from './breathing';
import { evaluate } from './point';
import { clamp, pick, smooth } from './math';
import { engineParamDefs } from '../params';

export function derivedInputs(s: Statics): Record<string, number> {
  const c = s.c;
  const p = nominalValveGeometry(s, c.redline);
  const low = nominalValveGeometry(s, Math.max(0, c.x.vvlRpm - 500));
  const high = nominalValveGeometry(s, c.x.vvlRpm + 500);
  const rated = evaluate(s, c.redline);
  const factor = c.asp === 'compound' ? 1.5 : c.asp === 'sequential' ? 1.9 : Math.max(1, c.turbos);
  const icBase = c.ic === 'air_air' ? Math.min(.85, .5 + .22 * Math.min(c.icSize, 1.8) ** .7)
    : c.ic === 'water_air' ? Math.min(.88, .55 + .2 * Math.min(c.icSize, 1.8) ** .7) : 0;
  const target = (r: number) => c.x.controller ? Math.max(c.x.spring, c.boost * (c.x.lowBoost + (c.x.highBoost - c.x.lowBoost) * smooth((r - 2000) / 4500))) : c.x.spring;
  // Downstream pressure coefficient referred to nominal (unboosted) redline flow.
  const refFlow = 1.165 * s.vdM3 * c.redline / 120 * .95;
  const velocity = refFlow * 1.07 / .42 / (s.exhPipes * Math.PI * (c.exhD / 2) ** 2);
  const substrate = (c.x.catType === 'none' ? 0 : c.cats * (c.x.catType === 'high_flow' ? .8 : 2.5)) + (s.diesel && c.x.dpf ? 2 : 0);
  const backPressure = .5 * .42 * velocity ** 2 / 1e5 * (substrate + pick({stock:3,sport:1.4,straight:.5,none:.2},c.muffler,3));
  const values: Record<string, number> = {
    'top.intakeValveDiameter': p.diameter,
    'top.exhaustValveDiameter': c.bore * (c.valves === 3 ? .31 : c.valves <= 2 ? .44 : .32),
    'top.intakeDuration1mm': (c.vvl ? low.duration : p.duration) + 6,
    'top.exhaustDuration1mm': p.exhaustDuration + 6,
    'top.intakeCentreline': c.v['top.lobeSeparation'] === 'auto' ? p.lsa : Number(c.v['top.lobeSeparation']),
    'top.maxIntakeLift': c.vvl ? low.lift : p.lift,
    'top.exhaustLift': c.x.customCam ? c.x.lift : c.bore * .11,
    'top.highCamDuration': high.duration + 6,
    'top.highCamLift': high.lift,
    'top.lift': c.x.lift, 'top.lsa': c.x.lsa,
    'top.vvtRange': c.x.vvtRange, 'top.vvlRpm': c.x.vvlRpm,
    'intake.runnerDiameter': c.x.runnerD, 'intake.throttleDiameter': c.x.throttleD,
    'intake.filterLoss': (1 - pick({paper:.985,foam:.992,cone:.996,none:1},c.filter,.985)) * 100,
    'exh.primaryLength': c.x.primaryL, 'exh.primaryDiameter': c.x.primaryD, 'exh.backPressure': backPressure,
    'ind.boost2000': target(2000), 'ind.boost4000': target(4000), 'ind.boostRedline': target(c.redline),
    'ind.compressorFlow': s.compressorCap * (c.x.trim / 55) ** .6 / factor,
    'ind.compressorEfficiency': 76, 'ind.exducerDiameter': c.turboD / Math.sqrt(c.x.trim / 100),
    'ind.intercoolerEffectiveness': clamp(icBase * c.x.icEfficiency,0,.95)*100,
    'ind.intercoolerDrop': (c.ic === 'air_air' ? .04 : c.ic === 'water_air' ? .025 : .01) / Math.max(.5,c.icSize) ** .6 * 100,
    'ind.driveEfficiency': 100,
    'fuel.injectorSize': c.x.injectorSize,
    'fuel.injectorCount': c.x.injectorCount > 0 ? Math.round(c.x.injectorCount) : c.cyl * (s.rotary ? 2 : 1),
    'fuel.lambda': c.x.lambda, 'diesel.railPressure': c.x.rail,
    'ignition.octaneRequirement': rated.octaneRequirement,
    'diesel.maxFuelling': 0, 'fuel.peakPressureLimit': 0,
    'ecu.torqueLimit': 0, 'ecu.powerLimit': 0,
    'misc.frictionMultiplier': 1, 'misc.accessoryLoad': 0, 'misc.oilViscosity': c.x.viscosity
  };
  values['top.lobeSeparation'] = p.lsa;
  const out: Record<string, number> = {};
  for (const def of engineParamDefs) {
    if (def.kind !== 'number' || !def.auto || c.v[def.id] !== 'auto') continue;
    // Hidden/inapplicable controls use their neutral slider seed (e.g. valves on a rotary,
    // spark on a diesel). Active derivations are never clamped to disguise a mismatch.
    out[def.id] = def.visible && !def.visible(c.v) ? def.default : values[def.id];
  }
  return out;
}
