/** Hardware controls shared by simulation, packaging and sound. SI lengths; lambda is dimensionless. */
import { numOrAuto, type ParamDef, type ParamValue } from '../core/params';
type V = Record<string, ParamValue>;
const basic = new Set(['bottom.crankPreset', 'bottom.pistonType', 'intake.coldAir', 'exh.catType', 'nitrous.kind', 'misc.oilCooler', 'misc.electricFan', 'ecu.map']);
const n = (id: string, label: string, group: string, min: number, max: number, value: number, unit = '', visible?: (v: V) => boolean): ParamDef =>
  ({ kind: 'number', id, label, group, min, max, step: unit === 'rpm' ? 50 : (max - min) / 200, default: value, unit: unit === 'm' ? 'mm' : unit, displayScale: unit === 'm' ? 1000 : undefined, advanced: !basic.has(id), visible });
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const ch = (id: string, label: string, group: string, choices: string[], visible?: (v: V) => boolean): ParamDef =>
  ({ kind: 'choice', id, label, group, default: choices[0], options: choices.map(value => ({ value, label: value === '4_1' ? '4-1' : value === '4_2_1' ? '4-2-1' : value === 'tri_y' ? 'Tri-Y' : value === 'oem' ? 'OEM' : cap(value.replaceAll('_', ' ')) })), advanced: !basic.has(id), visible });
const b = (id: string, label: string, group: string, value: boolean, visible?: (v: V) => boolean): ParamDef =>
  ({ kind: 'boolean', id, label, group, default: value, advanced: !basic.has(id), visible });
const recip = (v: V) => v['layout.type'] !== 'rotary';
const diesel = (v: V) => v['fuel.type'] === 'diesel';
const spark = (v: V) => !diesel(v);
const turbo = (v: V) => ['turbo', 'twin_turbo', 'twin_scroll', 'sequential', 'compound', 'quad_turbo', 'twincharge'].includes(String(v['ind.aspiration']));
const forced = (v: V) => v['ind.aspiration'] !== 'na';
const cams = (v: V) => recip(v) && v['top.customCam'] === true;
const nitrous = (v: V) => spark(v) && v['nitrous.kind'] !== 'none';
export const customizationDefs: ParamDef[] = [
  ch('bottom.crankPreset', 'Crank stroke package', 'Bottom end', ['standard', 'stroker', 'destroked'], recip),
  b('bottom.customRod', 'Specify connecting rod length', 'Bottom end', false, recip),
  n('bottom.rodLength', 'Connecting rod length', 'Bottom end', 0.06, 0.3, 0.15, 'm', v => recip(v) && v['bottom.customRod'] === true),
  ch('bottom.pistonType', 'Piston construction', 'Bottom end', ['full_skirt', 'slipper', 'racing'], recip),
  n('bottom.ringTension', 'Ring tension', 'Bottom end', 0.4, 1.8, 1, '×', recip),
  // Legacy .050-inch cam entry: superseded by the Auto cam inputs in detailed.ts; only shown for older designs that use it.
  b('top.customCam', 'Specify cam lobes (legacy)', 'Cams', false, cams),
  n('top.intakeDuration', 'Intake duration @ 0.050 inch', 'Cams', 160, 310, 220, '°', cams),
  n('top.exhaustDuration', 'Exhaust duration @ 0.050 inch', 'Cams', 160, 310, 224, '°', cams),
  n('top.lift', 'Valve lift', 'Cams', 0.004, 0.02, 0.01, 'm', cams),
  n('top.lsa', 'Lobe separation angle', 'Cams', 95, 125, 112, '°', cams),
  { ...n('top.valvePocket', 'Piston valve-pocket clearance', 'Cams', 0, 0.008, 0.002, 'm', recip),
    help: 'Extra TDC clearance from valve relief pockets. Used with chamber height and overlap lift for a coarse interference check, not a CAD contact solve.' },
  n('top.vvtRange', 'VVT phasing range', 'Cams', 0, 70, 40, '°', v => recip(v) && v['top.vvt'] !== 'none' && v['top.valvetrain'] !== 'ohv'),
  n('top.vvlRpm', 'VVL switch speed', 'Cams', 2000, 9500, 5000, 'rpm', v => recip(v) && v['top.vvl'] === true),
  n('intake.runnerDiameter', 'Runner diameter', 'Intake', 0.02, 0.09, 0.04, 'm'),
  n('intake.throttleDiameter', 'Throttle diameter', 'Intake', 0.025, 0.18, 0.072, 'm', v => v['intake.type'] !== 'carbs'),
  ch('intake.manifold', 'Manifold plane', 'Intake', ['single_plane', 'dual_plane'], v => v['layout.type'] === 'v' && Number(v['layout.cylinders']) === 8 && v['intake.type'] !== 'itb'),
  b('intake.stacks', 'Velocity stacks', 'Intake', false, v => v['intake.type'] === 'itb' || v['intake.type'] === 'carbs'),
  b('intake.coldAir', 'Cold-air duct', 'Intake', false),
  n('intake.temperature', 'Ambient intake temperature', 'Intake', -20, 65, 30, '°C'),
  n('exh.primaryLength', 'Header primary length', 'Exhaust', 0.15, 1.3, 0.55, 'm', v => v['exh.manifold'] !== 'cast'),
  n('exh.primaryDiameter', 'Header primary diameter', 'Exhaust', 0.025, 0.085, 0.04, 'm', v => v['exh.manifold'] !== 'cast'),
  ch('exh.collector', 'Collector', 'Exhaust', ['4_1', '4_2_1', 'tri_y'], v => v['exh.manifold'] !== 'cast'),
  ch('exh.crossover', 'Bank crossover', 'Exhaust', ['none', 'x_pipe', 'h_pipe'], v => ['v', 'w', 'flat'].includes(String(v['layout.type']))),
  ch('exh.catType', 'Catalyst substrate', 'Exhaust', ['oem', 'high_flow', 'none'], v => Number(v['exh.cats']) > 0),
  n('fuel.injectorSize', 'Injector reference flow', 'Fuel system', 30, 2500, 700, 'cc/min', v => v['fuel.system'] !== 'carb'),
  n('fuel.injectorCount', 'Injectors (0 = automatic)', 'Fuel system', 0, 32, 0, '', v => v['fuel.system'] !== 'carb'),
  n('fuel.pressure', 'Injector differential pressure (flow reference)', 'Fuel system', 1, 8, 3, 'bar', v => spark(v) && v['fuel.system'] !== 'carb'),
  n('fuel.pump', 'Fuel pump capacity', 'Fuel system', 10, 1500, 400, 'L/h'),
  n('fuel.lambda', 'WOT target lambda multiplier', 'Fuel system', 0.65, 1.3, 1, 'λ'),
  n('diesel.railPressure', 'Common-rail pressure', 'Diesel', 300, 3000, 1800, 'bar', diesel),
  n('diesel.timing', 'Injection timing advance from baseline', 'Diesel', -12, 12, 0, '°', diesel),
  // Retain the old key for saved designs; the hardware control now belongs to induction.
  b('diesel.vgt', 'Variable geometry turbine (legacy)', 'Diesel', false, () => false),
  n('diesel.egr', 'EGR fraction at part load', 'Diesel', 0, 0.4, 0, '', diesel),
  b('diesel.dpf', 'Particulate filter', 'Diesel', false, diesel),
  b('ignition.knockSensor', 'Knock sensor / protective retard', 'Ignition', true, spark),
  ch('ignition.coil', 'Ignition coils', 'Ignition', ['coil_on_plug', 'distributor', 'wasted_spark'], spark),
  b('ind.vgt', 'Variable geometry turbine', 'Induction', false, turbo),
  n('ind.lowBoost', 'Target boost at 2000 rpm', 'Induction', 0.2, 1, 1, '× target', v => turbo(v) && v['ind.controller'] === true),
  n('ind.highBoost', 'Target boost at 6500 rpm', 'Induction', 0.2, 1.5, 1, '× target', v => turbo(v) && v['ind.controller'] === true),
  n('ind.icEfficiency', 'Intercooler effectiveness multiplier', 'Induction', 0.3, 1.2, 1, '×', v => forced(v) && v['ind.intercooler'] !== 'none'),
  n('ind.chargeVolume', 'Charge pipe volume', 'Induction', 0.5, 20, 3, 'L', forced),
  ch('nitrous.kind', 'Nitrous system', 'Nitrous', ['none', 'dry', 'wet', 'direct_port'], spark),
  n('nitrous.shotKw', 'Nitrous shot', 'Nitrous', 5, 400, 37.3, 'kW', nitrous),
  n('nitrous.minRpm', 'Nitrous activation', 'Nitrous', 1500, 9000, 3000, 'rpm', nitrous),
  n('nitrous.bottleKg', 'Nitrous bottle fill', 'Nitrous', 0.5, 15, 4.5, 'kg', nitrous),
  b('misc.lightPulley', 'Lightweight crank pulley', 'Rotating assembly', false, recip),
  n('misc.oilViscosity', 'Oil hot viscosity grade', 'Lubrication & cooling', 10, 60, 30, ''),
  b('misc.oilCooler', 'Oil cooler', 'Lubrication & cooling', false),
  { ...n('misc.lateralG', 'Sustained cornering load (failure test)', 'Lubrication & cooling', 0, 3, 0, 'g'),
    help: 'Oil-pickup starvation test condition; 0 g is a straight dyno. High-g wet-sump oil return is worse in flat engines. Native export uses a load-risk approximation.' },
  n('misc.radiator', 'Radiator size', 'Lubrication & cooling', 0.3, 3, 1, '×'),
  b('misc.electricFan', 'Electric cooling fan', 'Lubrication & cooling', true),
  ch('ecu.limiter', 'Rev limiter type', 'ECU', ['hard', 'soft', 'time']),
  n('ecu.launchRpm', 'Launch control (0 = off)', 'ECU', 0, 8000, 0, 'rpm'),
  ch('ecu.map', 'Active power map', 'ECU', ['normal', 'eco', 'sport'])
];

export function customConfig(v: V) {
  const num = (id: string): number => numOrAuto(v, id) ?? Number(customizationDefs.find(d => d.id === id)!.default);
  const str = (id: string) => v[id] as string;
  const yes = (id: string) => v[id] === true;
  return {
    customRod: yes('bottom.customRod'), rodLength: num('bottom.rodLength'), crankPreset: str('bottom.crankPreset'),
    pistonType: str('bottom.pistonType'), ringTension: num('bottom.ringTension'),
    customCam: yes('top.customCam'), intakeDuration: num('top.intakeDuration'), exhaustDuration: num('top.exhaustDuration'), lift: num('top.lift'), lsa: num('top.lsa'),
    vvtRange: num('top.vvtRange'), vvlRpm: num('top.vvlRpm'), runnerD: num('intake.runnerDiameter'), throttleD: num('intake.throttleDiameter'),
    dualPlane: v['layout.type'] === 'v' && Number(v['layout.cylinders']) === 8 && v['intake.type'] !== 'itb' && str('intake.manifold') === 'dual_plane',
    stacks: yes('intake.stacks') && ['itb', 'carbs'].includes(str('intake.type')), coldAir: yes('intake.coldAir'), temperature: num('intake.temperature'),
    primaryL: num('exh.primaryLength'), primaryD: num('exh.primaryDiameter'), collector: str('exh.collector'), crossover: str('exh.crossover'), catType: str('exh.catType'),
    injectorSize: num('fuel.injectorSize'), injectorCount: num('fuel.injectorCount'), pressure: num('fuel.pressure'), pump: num('fuel.pump'), lambda: num('fuel.lambda'),
    rail: num('diesel.railPressure'), dieselTiming: num('diesel.timing'), vgt: turbo(v) && (yes('ind.vgt') || (yes('diesel.vgt') && diesel(v))), egr: num('diesel.egr'), dpf: yes('diesel.dpf'),
    knockSensor: yes('ignition.knockSensor'), coil: str('ignition.coil'), trim: num('ind.trim'), spring: num('ind.wastegateSpring'), controller: yes('ind.controller'),
    billet: yes('ind.billet'), turbineSize: num('ind.turbineSize'), bearing: str('ind.bearing'), placement: str('ind.placement'),
    boostCut: num('ind.boostCut'), waterMeth: turbo(v) && yes('ind.waterMeth'), eAssist: turbo(v) ? num('ind.eAssist') : 0, bovType: str('ind.bovType'),
    lowBoost: num('ind.lowBoost'), highBoost: num('ind.highBoost'), icEfficiency: num('ind.icEfficiency'), chargeVolume: num('ind.chargeVolume'),
    nitrous: v['fuel.type'] === 'diesel' ? 'none' : str('nitrous.kind'), shotKw: num('nitrous.shotKw'), nitrousRpm: num('nitrous.minRpm'), bottleKg: num('nitrous.bottleKg'),
    lightPulley: yes('misc.lightPulley'), viscosity: num('misc.oilViscosity'), oilCooler: yes('misc.oilCooler'), radiator: num('misc.radiator'), fan: yes('misc.electricFan'),
    limiter: str('ecu.limiter') as 'hard' | 'soft' | 'time', launchRpm: num('ecu.launchRpm'), map: str('ecu.map')
  };
}
export type CustomCfg = ReturnType<typeof customConfig>;

// Metering count is discrete; zero selects one per cylinder (two staged injectors per rotor).
const injectorCount = customizationDefs.find(d => d.id === 'fuel.injectorCount');
if (injectorCount?.kind === 'number') injectorCount.step = 1;
