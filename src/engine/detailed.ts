/** Optional measured hardware. Lengths use metres; percentages use percentage points. */
import type { GroupPreset, NumberParam, ParamValue } from '../core/params';
type V = Record<string, ParamValue>;
const recip = (v: V) => v['layout.type'] !== 'rotary';
const turbo = (v: V) => ['turbo', 'twin_turbo', 'twin_scroll', 'sequential', 'compound', 'quad_turbo', 'twincharge'].includes(String(v['ind.aspiration']));
const controlled = (v: V) => turbo(v) && v['ind.controller'] !== false;
const forced = (v: V) => v['ind.aspiration'] !== 'na';
const diesel = (v: V) => v['fuel.type'] === 'diesel';
const marks = (...pairs: [number, string][]) => pairs.map(([value, label]) => ({ value, label }));
function n(id: string, label: string, group: string, min: number, max: number, value: number, unit: string,
  points: [number, string][], help: string, visible?: (v: V) => boolean): NumberParam {
  return { kind: 'number', id, label, group, auto: true, default: value, min, max,
    softMin: points[0][0], softMax: points.at(-1)![0], step: unit === 'rpm' ? 50 : (max - min) / 200,
    unit: unit === 'm' ? 'mm' : unit, displayScale: unit === 'm' ? 1000 : undefined,
    marks: marks(...points), help: `${help} Auto follows the simple settings.`, advanced: true, visible };
}
export const detailedDefs: NumberParam[] = [
  n('top.intakeValveDiameter', 'Intake valve diameter', 'Top end', .005, .12, .032, 'm', [[.028,'Small'],[.034,'Road 4-valve'],[.052,'Large 2-valve']], 'Head diameter of each inlet valve, not port diameter.', recip),
  n('top.exhaustValveDiameter', 'Exhaust valve diameter', 'Top end', .005, .11, .028, 'm', [[.024,'Small'],[.029,'Road'],[.042,'Large 2-valve']], 'Each exhaust valve; smaller valves choke high-speed flow.', recip),
  n('top.intakeDuration1mm', 'Intake duration @ 1 mm', 'Cams', 120, 340, 216, '°', [[194,'Economy'],[216,'Road'],[240,'Sport'],[290,'Race']], 'Crank degrees above 1 mm lift. Converted to the internal .050-inch duration by subtracting 6 degrees (approximation).', recip),
  n('top.exhaustDuration1mm', 'Exhaust duration @ 1 mm', 'Cams', 120, 340, 216, '°', [[194,'Economy'],[216,'Road'],[240,'Sport'],[290,'Race']], 'Crank degrees above 1 mm lift; controls overlap and exhaust flow.', recip),
  n('top.intakeCentreline', 'Intake centreline', 'Cams', 80, 140, 112, '° ATDC', [[100,'Advanced'],[110,'Road'],[120,'Retarded']], 'Installed inlet lobe centre after top dead centre, before VVT movement.', recip),
  n('top.maxIntakeLift', 'Maximum intake valve lift', 'Cams', .001, .04, .01, 'm', [[.007,'Economy'],[.01,'Road'],[.014,'Race']], 'Measured inlet lift after rocker ratio. Independent of the legacy custom-cam switch.', recip),
  n('top.lobeSeparation', 'Measured lobe separation angle', 'Cams', 80, 140, 112, '°', [[104,'Race'],[110,'Sport'],[114,'Road']], 'Angle between inlet and exhaust lobe centres, before phasing.', recip),
  n('top.exhaustLift', 'Maximum exhaust valve lift', 'Cams', .001, .04, .01, 'm', [[.007,'Economy'],[.01,'Road'],[.014,'Race']], 'Valve lift after rocker ratio; affects exhaust flow capacity.', recip),
  n('top.highCamDuration', 'VVL high-cam duration @ 1 mm', 'Cams', 120, 360, 270, '°', [[230,'Road'],[270,'Sport'],[300,'Race']], 'High-lobe inlet duration; independent of the low lobe.', v => recip(v) && v['top.vvl'] === true),
  n('top.highCamLift', 'VVL high-cam lift', 'Cams', .001, .04, .012, 'm', [[.01,'Road'],[.012,'Sport'],[.016,'Race']], 'High-lobe inlet lift after rocker ratio.', v => recip(v) && v['top.vvl'] === true),
  n('intake.filterLoss', 'Filter / airbox pressure loss', 'Intake', 0, 30, 1.5, '%', [[0,'Open'],[.8,'Sport panel'],[1.5,'Paper'],[8,'Restricted']], 'Percent ambient pressure lost across the filter at full load. Replaces the filter-choice loss.'),
  n('exh.backPressure', 'Exhaust back-pressure at reference flow', 'Exhaust', 0, 5, .1, 'bar', [[.03,'Race'],[.1,'Sport'],[.3,'Stock'],[1,'Restricted']], 'Downstream pressure at nominal unboosted redline flow, excluding turbine. Scales with flow squared; replaces pipe/catalyst/muffler pumping loss.'),
  n('ind.boost2000', 'Boost target at 2000 rpm', 'Induction', 0, 6, .5, 'bar', [[.3,'Gentle'],[.8,'Street'],[1.5,'Tuned']], 'Gauge boost command, not a promise of spool. Spring pressure and turbo flow still limit it.', controlled),
  n('ind.boost4000', 'Boost target at 4000 rpm', 'Induction', 0, 6, 1, 'bar', [[.5,'Mild'],[1,'Stock'],[1.5,'Tuned'],[2.5,'Race']], 'Interpolated ECU boost command. Hardware limits still apply.', controlled),
  n('ind.boostRedline', 'Boost target at redline', 'Induction', 0, 6, 1, 'bar', [[.5,'Mild'],[1,'Stock'],[1.5,'Tuned'],[2.5,'Race']], 'Top-end command; lower values model factory boost taper.', controlled),
  n('ind.compressorFlow', 'Compressor maximum corrected flow', 'Induction', .001, 10, .36, 'kg/s', [[.15,'Small street'],[.36,'Medium'],[.7,'Large'],[1.2,'Race']], 'Per-compressor map flow at reference air conditions. 1 lb/min = 0.00756 kg/s. Replaces inferred flow, not turbine size.', turbo),
  n('ind.compressorEfficiency', 'Compressor peak efficiency', 'Induction', 30, 90, 76, '%', [[60,'Older'],[72,'Road'],[78,'Modern']], 'Map peak efficiency; off-design penalties still apply.', turbo),
  n('ind.exducerDiameter', 'Compressor exducer diameter', 'Induction', .025, .25, .0674, 'm', [[.05,'Compact'],[.07,'Medium'],[.1,'Large']], 'Large compressor wheel diameter. Together with inducer sets trim; explicit flow takes precedence over inferred flow.', turbo),
  n('ind.intercoolerEffectiveness', 'Intercooler effectiveness', 'Induction', 0, 95, 72, '%', [[0,'None'],[60,'Small'],[80,'Good'],[90,'Excellent']], 'Percent of compressor temperature rise removed, not a power multiplier.', forced),
  n('ind.intercoolerDrop', 'Intercooler pressure loss fraction', 'Induction', 0, 40, 4, '% boost', [[1,'Low loss'],[4,'Air-to-air'],[10,'Restrictive']], 'Percent of gauge boost lost across the cooler and charge piping.', forced),
  n('ind.driveEfficiency', 'Supercharger drive efficiency', 'Induction', 50, 100, 100, '%', [[85,'Lossy drive'],[95,'Belt'],[100,'Ideal']], 'Mechanical belt/gear efficiency, separate from compressor air efficiency.', v => ['roots','twin_screw','centrifugal','twincharge'].includes(String(v['ind.aspiration']))),
  n('ignition.octaneRequirement', 'Required fuel octane at WOT', 'Ignition', 40, 200, 95, 'RON', [[91,'Regular'],[95,'Premium'],[98,'Super'],[110,'Race']], 'Measured knock octane demand before injection cooling credit; overrides the calculated demand, not fuel octane.', v => !diesel(v)),
  n('diesel.maxFuelling', 'Maximum fuel per cylinder cycle', 'Diesel', 0, 3000, 0, 'mg/stroke', [[0,'No extra cap'],[50,'Small diesel'],[100,'Tuned car'],[250,'Truck']], 'Injected fuel per cylinder per firing cycle. 0 adds no cap; smoke, injector and pressure limits remain.', diesel),
  n('fuel.peakPressureLimit', 'Peak cylinder pressure limit', 'Fuel system', 0, 1000, 0, 'bar', [[0,'No ECU cap'],[120,'Petrol'],[180,'Performance'],[220,'Diesel']], 'ECU fuel/torque reduction when predicted firing pressure exceeds this limit. 0 leaves the legacy pressure policy.'),
  n('ecu.torqueLimit', 'ECU crank torque limit', 'ECU', 0, 30000, 0, 'Nm', [[0,'Uncapped'],[250,'Small car'],[500,'Sport'],[1000,'High output']], 'Flat net combustion-engine crank torque cap; 0 means no added cap.'),
  n('ecu.powerLimit', 'ECU crank power limit', 'ECU', 0, 10000, 0, 'kW', [[0,'Uncapped'],[100,'Road'],[250,'Sport'],[500,'Race']], 'Net combustion-engine crank power cap; 0 means no added cap.'),
  n('misc.frictionMultiplier', 'Mechanical friction multiplier', 'Lubrication & cooling', .2, 3, 1, '×', [[.8,'Low friction'],[1,'Stock'],[1.3,'Worn / tight']], 'Scales the complete friction pressure, not combustion power.'),
  n('misc.accessoryLoad', 'Additional accessory load', 'Lubrication & cooling', 0, 100, 0, 'kW', [[0,'Baseline'],[1,'Light'],[3,'A/C'],[8,'Heavy']], 'Extra constant crankshaft load above losses already in the friction model.')
];

/** Existing hardware keys gain auto without changing stored numeric designs or old fallback values. */
export const optionalHardware: Record<string, [string, [number, string][]]> = {
  'top.lift': ['Maximum intake valve lift after rocker ratio.', [[.007,'Economy'],[.01,'Road'],[.014,'Race']]],
  'top.lsa': ['Lobe separation controls exhaust centre and overlap.', [[104,'Race'],[110,'Sport'],[114,'Road']]],
  'top.vvtRange': ['Total crank degrees of cam phaser travel.', [[0,'Fixed'],[40,'Road'],[60,'Wide range']]],
  'top.vvlRpm': ['Speed of the low-to-high lobe transition.', [[3500,'Early'],[5000,'Road'],[6500,'High revs']]],
  'intake.runnerDiameter': ['Internal diameter of one cylinder runner.', [[.03,'Small'],[.04,'Road'],[.05,'Race']]],
  'intake.throttleDiameter': ['Single throttle diameter, or each throttle on ITBs.', [[.05,'Small'],[.072,'Road'],[.09,'Large']]],
  'exh.primaryLength': ['Length of each header tube before the collector.', [[.3,'Short'],[.55,'Road'],[.9,'Long']]],
  'exh.primaryDiameter': ['Internal diameter of each header tube.', [[.032,'Small'],[.04,'Road'],[.05,'Race']]],
  'fuel.injectorSize': ['Per-injector flow at the reference differential pressure.', [[250,'Stock'],[700,'Sport'],[1500,'Race']]],
  'fuel.injectorCount': ['Total injectors; 0 follows cylinder/rotor count.', [[4,'Four'],[8,'Eight'],[12,'Twelve']]],
  'fuel.lambda': ['WOT lambda multiplier: actual lambda is this divided by mixture richness (diesels also use their smoke schedule).', [[.8,'Rich'],[.9,'Boosted'],[1,'Stoichiometric']]],
  'diesel.railPressure': ['Common-rail pressure changes atomisation and injector delivery.', [[1000,'Early rail'],[1800,'Road'],[2500,'Modern']]],
  'misc.oilViscosity': ['Hot SAE oil grade; thinner oil lowers viscous losses.', [[20,'Thin'],[30,'Road'],[50,'Thick']]]
};

const reset = (group: string): V => Object.fromEntries([
  ...detailedDefs.filter(d => d.group === group).map(d => [d.id, 'auto']),
  ...Object.keys(optionalHardware).filter(id => ({ Cams: ['top.'], Intake: ['intake.'], Exhaust: ['exh.'], 'Fuel system': ['fuel.'], Diesel: ['diesel.'], 'Lubrication & cooling': ['misc.'] }[group] ?? []).some(p => id.startsWith(p))).map(id => [id, 'auto'])
]);
const p = (group: string, label: string, values: V): GroupPreset => ({ group, label, help: 'Matched starting point; measured inputs in this group return to Auto.', values: { ...reset(group), ...values } });
export const detailedGroupPresets: GroupPreset[] = [
  ...['economy','road','sport','race'].map(cam => p('Cams', cam[0].toUpperCase()+cam.slice(1), { 'top.customCam': false, 'top.cam': cam, 'top.springs': cam === 'race' ? 'race' : cam === 'sport' ? 'stiff' : 'stock', 'top.intakeDuration': 220, 'top.exhaustDuration': 224 })),
  p('Top end', 'Road 4-valve', { 'top.valves': 4, 'top.valvetrain': 'dohc' }),
  p('Top end', 'Classic 2-valve', { 'top.valves': 2, 'top.valvetrain': 'ohv' }),
  p('Intake', 'Stock airbox', { 'intake.type': 'single', 'intake.filter': 'paper', 'intake.runner': .3 }),
  p('Intake', 'Sport airbox', { 'intake.type': 'single', 'intake.filter': 'foam', 'intake.runner': .25 }),
  p('Induction', 'Quick-spool street', { 'ind.aspiration': 'turbo', 'ind.turboSize': .038, 'ind.turbineSize': 0, 'ind.turboAR': .5, 'ind.boost': .7, 'ind.controller': true, 'ind.wastegateSpring': .3, 'ind.lowBoost': 1, 'ind.highBoost': 1, 'ind.trim': 55 }),
  p('Induction', 'Balanced', { 'ind.aspiration': 'turbo', 'ind.turboSize': .05, 'ind.turbineSize': 0, 'ind.turboAR': .7, 'ind.boost': 1, 'ind.controller': true, 'ind.wastegateSpring': .5, 'ind.lowBoost': 1, 'ind.highBoost': 1, 'ind.trim': 55 }),
  p('Induction', 'Big top-end', { 'ind.aspiration': 'turbo', 'ind.turboSize': .07, 'ind.turbineSize': 0, 'ind.turboAR': 1, 'ind.boost': 1.5, 'ind.controller': true, 'ind.wastegateSpring': .5, 'ind.lowBoost': .5, 'ind.highBoost': 1, 'ind.trim': 55 }),
  p('Exhaust', 'Stock', { 'exh.manifold': 'cast', 'exh.cats': 1, 'exh.muffler': 'stock' }),
  p('Exhaust', 'Sport', { 'exh.manifold': 'long', 'exh.catType': 'high_flow', 'exh.muffler': 'sport' }),
  p('Exhaust', 'Race', { 'exh.manifold': 'equal', 'exh.cats': 0, 'exh.muffler': 'straight' }),
  p('Fuel system', 'Factory metering', { 'fuel.system': 'port', 'fuel.mixture': 1 }),
  p('Fuel system', 'High flow', { 'fuel.injectorSize': 1500, 'fuel.pump': 800 }),
  p('Diesel', 'Road rail', { 'diesel.railPressure': 1800 }),
  p('Diesel', 'Modern rail', { 'diesel.railPressure': 2500 }),
  p('Ignition', 'Protective road', { 'ignition.knockSensor': true, 'fuel.timing': .25 }),
  p('ECU', 'Factory', { 'ecu.map': 'normal', 'ind.controller': true }),
  p('ECU', 'Tuned', { 'ecu.map': 'sport', 'ind.controller': true }),
  p('Lubrication & cooling', 'Road', { 'misc.oilViscosity': 30 }),
  p('Lubrication & cooling', 'Low friction', { 'misc.oilViscosity': 20, 'misc.frictionMultiplier': .9 })
];

