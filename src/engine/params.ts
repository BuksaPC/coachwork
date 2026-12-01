/** Engine designer parameter definitions. Lengths are stored in metres, volumes in litres. */
import type { ChoiceParam, NumberParam, ParamDef, ParamValue } from '../core/params';

import { customizationDefs } from './custom';
import { detailedDefs, optionalHardware, detailedGroupPresets } from './detailed';
import { electricParamDefs } from './electric-params';
import { electricPresetData } from './electric-presets';

type V = Record<string, ParamValue>;
const opt = (...pairs: string[]): { value: string; label: string }[] =>
  pairs.map((p) => {
    const i = p.indexOf(':');
    return { value: p.slice(0, i), label: p.slice(i + 1) };
  });

const TURBO_ASP = ['turbo', 'twin_turbo', 'twin_scroll', 'sequential', 'compound', 'quad_turbo', 'twincharge'];
const turbo = (v: V) => TURBO_ASP.includes(g(v, 'ind.aspiration'));
const SC_ASP = ['roots', 'twin_screw', 'centrifugal', 'twincharge'];
const PD_ASP = ['roots', 'twin_screw', 'twincharge'];
const g = (v: V, id: string): string => String(v[id]);
const isRotary = (v: V) => g(v, 'layout.type') === 'rotary';
const isRecip = (v: V) => g(v, 'layout.type') !== 'rotary';
const hyb = (v: V) => g(v, 'hybrid.kind') !== 'none';
const forced = (v: V) => g(v, 'ind.aspiration') !== 'na';

const num = (p: Omit<NumberParam, 'kind'>): NumberParam => ({ kind: 'number', ...p });
const choice = (p: Omit<ChoiceParam, 'kind'>): ChoiceParam => ({ kind: 'choice', ...p });

export const engineParamDefs: ParamDef[] = [
  choice({ id: 'type', label: 'Powertrain type', group: 'Powertrain', default: 'combustion', options: opt('combustion:Combustion / hybrid', 'electric:Pure electric') }),
  ...electricParamDefs,
  // ------------------------------------------------------------------------------------------------- Layout
  choice({ id: 'layout.type', label: 'Layout', group: 'Layout', default: 'inline', help: 'Cylinder arrangement',
    options: opt('inline:Inline', 'v:V', 'flat:Flat (boxer)', 'w:W', 'vr:VR (narrow staggered V)', 'rotary:Rotary (Wankel)', 'single:Single cylinder') }),
  num({ id: 'layout.cylinders', label: 'Cylinders', group: 'Layout', min: 1, max: 24, step: 1, default: 4, softMin: 2, softMax: 12,
    help: 'Actual cylinder count, including odd banks and long crankshafts; multi-bank layouts need at least two. Unusual choices carry vibration and durability drawbacks.',
    visible: (v) => !['rotary', 'single'].includes(g(v, 'layout.type')) }),
  num({ id: 'layout.bankAngle', label: 'Bank angle', group: 'Layout', min: 15, max: 180, step: 1, default: 90, unit: '°', softMin: 40, softMax: 120,
    help: 'Angle between the cylinder banks', visible: (v) => ['v', 'w'].includes(g(v, 'layout.type')) }),
  choice({ id: 'layout.crank', label: 'V8 crank', group: 'Layout', default: 'crossplane',
    options: opt('crossplane:Cross-plane (rumble)', 'flatplane:Flat-plane (scream)'),
    visible: (v) => ['v', 'flat'].includes(g(v, 'layout.type')) && Number(v['layout.cylinders']) === 8 }),
  choice({ id: 'layout.fire', label: 'Firing', group: 'Layout', default: 'even',
    options: opt('even:Even-fire (split pins)', 'odd:Odd-fire'),
    help: 'Odd-fire gives an uneven exhaust beat',
    visible: (v) => g(v, 'layout.type') === 'v' && [6, 10].includes(Number(v['layout.cylinders'])) }),
  num({ id: 'rotary.rotors', label: 'Rotors', group: 'Layout', min: 1, max: 4, step: 1, default: 2, visible: isRotary }),
  num({ id: 'rotary.size', label: 'Chamber volume per rotor', group: 'Layout', min: 0.1, max: 1.5, step: 0.01, default: 0.654, unit: 'cc',
    displayScale: 1000, softMin: 0.25, softMax: 1.0, visible: isRotary }),

  // ------------------------------------------------------------------------------------------------- Bottom end
  choice({ id: 'bottom.sizing', label: 'Size engine by', group: 'Bottom end', default: 'boreStroke', options: opt('displacement:Total displacement + bore/stroke ratio', 'boreStroke:Bore and stroke'),
    help: 'Which size inputs you edited last. Bore, stroke and cylinders always give displacement = pi/4 x bore^2 x stroke x cylinders; editing displacement rescales bore and stroke.', visible: () => false }),
  num({ id: 'bottom.displacement', label: 'Displacement', group: 'Bottom end', min: 0.05, max: 20, step: 0.01, default: 2.0, unit: 'L', softMin: 0.6, softMax: 8.5, help: 'Total swept volume. Follows bore x stroke x cylinders; typing a new value rescales bore and stroke (keeping the bore/stroke ratio).', visible: isRecip }),
  num({ id: 'bottom.ratio', label: 'Bore / stroke ratio', group: 'Bottom end', min: 0.55, max: 2, step: 0.01, default: 1.0, softMin: 0.75, softMax: 1.3, help: '<1 long-stroke (torque), >1 oversquare (revs). Editing it keeps displacement and reshapes bore and stroke.', visible: isRecip }),
  num({ id: 'bottom.bore', label: 'Bore', group: 'Bottom end', min: 0.03, max: 0.2, step: 0.0005, default: 0.086, unit: 'mm', displayScale: 1000, softMin: 0.055, softMax: 0.115, visible: isRecip }),
  num({ id: 'bottom.stroke', label: 'Stroke', group: 'Bottom end', min: 0.03, max: 0.25, step: 0.0005, default: 0.086, unit: 'mm', displayScale: 1000, softMin: 0.045, softMax: 0.11, visible: isRecip }),
  num({ id: 'bottom.deck', label: 'Deck height', group: 'Bottom end', min: 0.1, max: 0.45, step: 0.001, default: 0.225, unit: 'mm', displayScale: 1000, softMin: 0.17, softMax: 0.32,
    help: 'Crank centre to deck; derives rod length, or grows to clear a specified rod', visible: isRecip, advanced: true }),
  num({ id: 'bottom.compression', label: 'Compression ratio', group: 'Bottom end', min: 4, max: 30, step: 0.1, default: 10.5, unit: ':1', softMin: 7, softMax: 19 }),
  choice({ id: 'bottom.block', label: 'Block material', group: 'Bottom end', default: 'aluminium',
    options: opt('iron:Cast iron', 'aluminium:Aluminium', 'cgi:Compacted graphite iron', 'magnesium:Magnesium') }),
  choice({ id: 'bottom.gasket', label: 'Head gasket', group: 'Bottom end', default: 'mls', options: opt('composite:Composite', 'mls:Multi-layer steel (MLS)', 'copper:Copper-ringed'), visible: isRecip }),
  choice({ id: 'bottom.crank', label: 'Crankshaft', group: 'Bottom end', default: 'forged', options: opt('cast:Cast', 'forged:Forged steel', 'billet:Billet'), visible: isRecip }),
  choice({ id: 'bottom.rods', label: 'Connecting rods', group: 'Bottom end', default: 'forged', options: opt('cast:Cast', 'forged:Forged steel', 'titanium:Titanium'), visible: isRecip }),
  choice({ id: 'bottom.pistons', label: 'Pistons', group: 'Bottom end', default: 'hypereutectic', options: opt('cast:Cast', 'hypereutectic:Hypereutectic', 'forged:Forged'), visible: isRecip }),
  { kind: 'boolean', id: 'bottom.balance', label: 'Balance shafts', group: 'Bottom end', default: false, help: 'Smoother, slightly heavier and more friction', visible: isRecip },

  // ------------------------------------------------------------------------------------------------- Top end
  choice({ id: 'top.head', label: 'Head material', group: 'Top end', default: 'aluminium', options: opt('iron:Cast iron', 'aluminium:Aluminium', 'magnesium:Magnesium'), visible: isRecip }),
  choice({ id: 'top.valvetrain', label: 'Valvetrain', group: 'Top end', default: 'dohc',
    options: opt('ohv:OHV pushrod', 'sohc:SOHC', 'dohc:DOHC', 'desmo:Desmodromic DOHC', 'pneumatic:Pneumatic (race)'), visible: isRecip }),
  num({ id: 'top.valves', label: 'Valves per cylinder', group: 'Top end', min: 2, max: 5, step: 1, default: 4, softMin: 2, softMax: 5, visible: isRecip }),
  choice({ id: 'top.vvt', label: 'Variable valve timing', group: 'Top end', default: 'none', options: opt('none:None', 'intake:Intake cam', 'both:Intake + exhaust'), visible: (v) => isRecip(v) && g(v, 'top.valvetrain') !== 'ohv' }),
  { kind: 'boolean', id: 'top.vvl', label: 'Variable valve lift', group: 'Top end', default: false, help: 'Switches to a wild cam profile at high rpm', visible: isRecip },
  choice({ id: 'top.cam', label: 'Cam profile', group: 'Top end', default: 'road', options: opt('economy:Economy', 'road:Road', 'sport:Sport', 'race:Race', 'extreme:Extreme'), visible: (v) => isRecip(v) && v['top.customCam'] !== true }),
  choice({ id: 'top.springs', label: 'Valve springs', group: 'Top end', default: 'stock', options: opt('soft:Soft', 'stock:Stock', 'stiff:Stiff', 'race:Race'), visible: (v) => isRecip(v) && g(v, 'top.valvetrain') !== 'pneumatic' && g(v, 'top.valvetrain') !== 'desmo' }),

  // ------------------------------------------------------------------------------------------------- Forced induction
  choice({ id: 'ind.aspiration', group: 'Induction', default: 'na',
    label: 'Induction type', help: 'None, turbo(s), supercharger, or both',
    options: opt('na:None (naturally aspirated)', 'turbo:Turbo: single', 'twin_turbo:Turbo: twin (parallel)', 'twin_scroll:Turbo: single twin-scroll', 'sequential:Turbo: sequential (small + large)', 'compound:Turbo: compound (series)',
      'quad_turbo:Turbo: quad', 'roots:Supercharger: Roots', 'twin_screw:Supercharger: twin-screw', 'centrifugal:Supercharger: centrifugal', 'twincharge:Twincharged (turbo + supercharger)') }),
  num({ id: 'ind.turboSize', label: 'Compressor inducer size', group: 'Induction', min: 0.025, max: 0.14, step: 0.001, default: 0.05, unit: 'mm', displayScale: 1000, softMin: 0.035, softMax: 0.085,
    help: 'Bigger = more peak flow but later spool (per turbo)', visible: (v) => TURBO_ASP.includes(g(v, 'ind.aspiration')) || g(v, 'ind.aspiration') === 'centrifugal' }),
  num({ id: 'ind.trim', label: 'Compressor trim', group: 'Induction', min: 35, max: 75, step: 1, default: 55, softMin: 42, softMax: 62,
    help: '100 × (inducer/exducer)². Higher trim trades response for flow ceiling; typical trims are 42–62.', visible: turbo }),
  { kind: 'boolean', id: 'ind.billet', label: 'Billet compressor wheel', group: 'Induction', default: false,
    help: 'Thinner blades give slightly more flow and a lighter wheel; more expensive.', visible: turbo },
  num({ id: 'ind.turbineSize', label: 'Turbine wheel diameter (0 = matched)', group: 'Induction', min: 0, max: 0.16, step: 0.001, default: 0, unit: 'mm', displayScale: 1000,
    help: 'Separate from compressor inducer. 0 follows compressor diameter (legacy matched wheel); larger flows more with less backpressure but spools later.', visible: turbo }),
  choice({ id: 'ind.bearing', label: 'Turbo bearing', group: 'Induction', default: 'journal', options: opt('journal:Journal bearing', 'ball:Ball bearing'),
    help: 'Ball bearings reduce drag and spool sooner; costlier cartridges still need clean oil and cooling for reliability.', visible: turbo }),
  choice({ id: 'ind.placement', label: 'Turbo placement', group: 'Induction', default: 'standard', options: opt('close:Close-coupled', 'standard:Standard manifold', 'remote:Remote rear-mount'),
    help: 'Close-coupled retains exhaust energy but heats the charge; remote piping cools it and adds mass, volume and lag.', visible: turbo }),
  num({ id: 'ind.wastegateSpring', label: 'Wastegate spring pressure', group: 'Induction', min: 0.1, max: 3, step: 0.05, default: 0.5, unit: 'bar',
    help: 'Mechanical base boost. A controller cannot request less; small internal gates may creep at high rpm.', visible: turbo }),
  { kind: 'boolean', id: 'ind.controller', label: 'Electronic boost controller', group: 'Induction', default: true,
    help: 'Uses Max boost as target. Off: spring pressure sets boost, with possible high-rpm internal-gate creep.', visible: turbo },
  num({ id: 'ind.boostCut', label: 'Boost cut limit (0 = off)', group: 'Induction', min: 0, max: 6, step: 0.05, default: 0, unit: 'bar',
    help: 'Gauge-pressure protection: cuts fuel/torque above this limit. Leave margin above target and spring; 0 disables it.', visible: turbo }),
  { kind: 'boolean', id: 'ind.waterMeth', label: 'Water-methanol injection', group: 'Induction', default: false,
    help: 'Boost-activated charge cooling and knock headroom. Includes a full 3 L tank; empty tank or pump failure risks detonation on a dependent tune.', visible: turbo },
  num({ id: 'ind.eAssist', label: 'Electric turbo assist', group: 'Induction', min: 0, max: 30, step: 0.5, default: 0, unit: 'kW',
    help: 'Shaft motor adds low-rpm spool energy, not crank torque. Requires a 48 V minimum supply (standalone or hybrid); includes motor/inverter mass.', visible: turbo }),
  choice({ id: 'ind.bovType', label: 'BOV type', group: 'Induction', default: 'atmosphere', options: opt('atmosphere:Vent to atmosphere', 'recirculating:Recirculating'),
    help: 'Atmospheric vent is louder; recirculation is quieter and smoother between shifts. No steady full-throttle power change.', visible: v => turbo(v) && v['ind.bov'] !== false }),
  num({ id: 'ind.turboAR', label: 'Turbine A/R', group: 'Induction', min: 0.3, max: 1.6, step: 0.01, default: 0.7, softMin: 0.4, softMax: 1.2, help: 'Small = quick spool, big = top-end flow', visible: (v) => TURBO_ASP.includes(g(v, 'ind.aspiration')) }),
  num({ id: 'ind.boost', label: 'Max boost', group: 'Induction', min: 0.05, max: 5, step: 0.05, default: 1, unit: 'bar', softMin: 0.3, softMax: 2.5, help: 'Gauge boost: electronic controller target on turbos (spring-only with controller off); bypass limit on superchargers.', visible: forced }),
  { kind: 'boolean', id: 'ind.extWastegate', label: 'External wastegate', group: 'Induction', default: false, help: 'Better boost control and flow', visible: (v) => TURBO_ASP.includes(g(v, 'ind.aspiration')) },
  { kind: 'boolean', id: 'ind.bov', label: 'Blow-off valve', group: 'Induction', default: true, visible: (v) => TURBO_ASP.includes(g(v, 'ind.aspiration')) },
  { kind: 'boolean', id: 'ind.antiLag', label: 'Anti-lag', group: 'Induction', default: false, help: 'Keeps the turbine spinning off-throttle. Harsh on parts.', visible: (v) => TURBO_ASP.includes(g(v, 'ind.aspiration')) },
  num({ id: 'ind.blowerSize', label: 'Blower displacement', group: 'Induction', min: 0.2, max: 7, step: 0.05, default: 1.7, unit: 'L/rev', softMin: 0.6, softMax: 4, visible: (v) => PD_ASP.includes(g(v, 'ind.aspiration')) }),
  num({ id: 'ind.blowerPulley', label: 'Blower drive ratio', group: 'Induction', min: 0.5, max: 6, step: 0.05, default: 2, softMin: 1, softMax: 4.5, help: 'Blower revs per crank rev', visible: (v) => SC_ASP.includes(g(v, 'ind.aspiration')) }),
  choice({ id: 'ind.intercooler', label: 'Intercooler', group: 'Induction', default: 'air_air', options: opt('none:None', 'air_air:Air-to-air', 'water_air:Water-to-air'), visible: forced }),
  num({ id: 'ind.intercoolerSize', label: 'Intercooler size', group: 'Induction', min: 0.3, max: 2.5, step: 0.05, default: 1, softMin: 0.6, softMax: 1.6, visible: (v) => forced(v) && g(v, 'ind.intercooler') !== 'none' }),

  // ------------------------------------------------------------------------------------------------- Intake
  choice({ id: 'intake.type', label: 'Throttle arrangement', group: 'Intake', default: 'single', options: opt('single:Single throttle body', 'carbs:Carburettors', 'itb:Individual throttle bodies') }),
  num({ id: 'intake.carbCount', label: 'Carburettors', group: 'Intake', min: 1, max: 8, step: 1, default: 2, visible: (v) => g(v, 'intake.type') === 'carbs' }),
  num({ id: 'intake.barrels', label: 'Barrels per carb', group: 'Intake', min: 1, max: 4, step: 1, default: 2, visible: (v) => g(v, 'intake.type') === 'carbs' }),
  num({ id: 'intake.runner', label: 'Runner length', group: 'Intake', min: 0.05, max: 0.9, step: 0.005, default: 0.3, unit: 'mm', displayScale: 1000, softMin: 0.12, softMax: 0.6, help: 'Long = low-rpm torque, short = high-rpm power' }),
  num({ id: 'intake.plenum', label: 'Plenum volume', group: 'Intake', min: 0.1, max: 5, step: 0.05, default: 1, unit: '× disp.', softMin: 0.4, softMax: 2.5, visible: (v) => g(v, 'intake.type') !== 'itb' }),
  choice({ id: 'intake.filter', label: 'Air filter', group: 'Intake', default: 'paper', options: opt('paper:Paper airbox', 'foam:Performance panel', 'cone:Open cone', 'none:None / trumpets') }),

  // ------------------------------------------------------------------------------------------------- Fuel & ignition
  choice({ id: 'fuel.system', label: 'Fuel system', group: 'Fuel & ignition', default: 'port', options: opt('carb:Carburettor', 'tbi:Throttle-body injection', 'port:Port injection', 'direct:Direct injection', 'port_direct:Port + direct') }),
  choice({ id: 'fuel.type', label: 'Fuel', group: 'Fuel & ignition', default: 'gas95',
    options: opt('gas91:Gasoline 91', 'gas95:Gasoline 95', 'gas98:Gasoline 98', 'gas100:Gasoline 100', 'race110:Race gasoline 110', 'e85:E85', 'methanol:Methanol', 'lpg:LPG (autogas)', 'cng:CNG (natural gas)', 'diesel:Diesel') }),
  num({ id: 'fuel.mixture', label: 'Mixture richness', group: 'Fuel & ignition', min: 0.7, max: 1.4, step: 0.01, default: 1.0, softMin: 0.9, softMax: 1.2, help: '1.0 = tuned for power. Rich cools and protects, lean saves fuel.' }),
  num({ id: 'fuel.timing', label: 'Ignition timing aggression', group: 'Fuel & ignition', min: -1, max: 1, step: 0.05, default: 0.25, softMin: -0.5, softMax: 0.8, help: '0.25 is near MBT; more risks knock' }),

  // ------------------------------------------------------------------------------------------------- Exhaust
  choice({ id: 'exh.manifold', label: 'Manifold', group: 'Exhaust', default: 'cast', options: opt('cast:Cast manifold', 'short:Short tubular headers', 'long:Long tubular headers', 'equal:Equal-length headers') }),
  num({ id: 'exh.diameter', label: 'Pipe diameter', group: 'Exhaust', min: 0.03, max: 0.14, step: 0.0005, default: 0.055, unit: 'mm', displayScale: 1000, softMin: 0.04, softMax: 0.09 }),
  num({ id: 'exh.cats', label: 'Catalytic converters', group: 'Exhaust', min: 0, max: 4, step: 1, default: 1 }),
  choice({ id: 'exh.muffler', label: 'Muffler', group: 'Exhaust', default: 'stock', options: opt('stock:Stock', 'sport:Sport', 'straight:Straight-through', 'none:None') }),

  // ------------------------------------------------------------------------------------------------- Other
  choice({ id: 'misc.lube', label: 'Lubrication', group: 'Lubrication & cooling', default: 'wet', options: opt('wet:Wet sump', 'dry:Dry sump') }),
  num({ id: 'misc.cooling', label: 'Cooling capacity', group: 'Lubrication & cooling', min: 0, max: 4, step: 0.05, default: 1, softMin: 0.7, softMax: 2.5, help: '1.0 is sized for a normal engine of this displacement; 0 has no cooling and fails under sustained load' }),
  num({ id: 'misc.redline', label: 'Redline / rev limiter', group: 'ECU', min: 1500, max: 20000, step: 50, default: 6800, unit: 'rpm', softMin: 3000, softMax: 10000 }),
  num({ id: 'misc.flywheel', label: 'Flywheel mass', group: 'Rotating assembly', min: 1, max: 40, step: 0.5, default: 8, unit: 'kg', softMin: 3, softMax: 20 }),
  num({ id: 'misc.tune', label: 'Build / tune quality', group: 'ECU', min: 0.4, max: 1, step: 0.01, default: 0.85, softMin: 0.6, softMax: 1, unit: '%', displayScale: 100, help: 'Precision of assembly and calibration: power, friction and reliability' }),

  // ------------------------------------------------------------------------------------------------- Hybrid
  choice({ id: 'hybrid.kind', label: 'Hybrid system', group: 'Hybrid', default: 'none', options: opt('none:None', 'mild:Mild (48 V belt / ISG)', 'full:Full hybrid', 'plugin:Plug-in hybrid') }),
  choice({ id: 'hybrid.placement', label: 'Motor placement', group: 'Hybrid', default: 'crank', options: opt('crank:Crank / gearbox input (P1-P2)', 'front_axle:Front e-axle', 'rear_axle:Rear e-axle'), visible: (v) => hyb(v) && g(v, 'hybrid.kind') !== 'mild' }),
  num({ id: 'hybrid.power', label: 'Motor power', group: 'Hybrid', min: 3, max: 800, step: 1, default: 50, unit: 'kW', softMin: 8, softMax: 300, visible: hyb }),
  num({ id: 'hybrid.torque', label: 'Motor torque', group: 'Hybrid', min: 20, max: 2500, step: 5, default: 250, unit: 'Nm', softMin: 40, softMax: 1000, visible: hyb }),
  num({ id: 'hybrid.maxRpm', label: 'Motor max rpm', group: 'Hybrid', min: 2000, max: 25000, step: 100, default: 12000, unit: 'rpm', softMin: 4000, softMax: 20000, visible: hyb }),
  num({ id: 'hybrid.battery', label: 'Battery capacity', group: 'Hybrid', min: 0.1, max: 120, step: 0.1, default: 1.5, unit: 'kWh', softMin: 0.3, softMax: 40, visible: hyb }),
  num({ id: 'hybrid.voltage', label: 'System voltage', group: 'Hybrid', min: 12, max: 900, step: 1, default: 300, unit: 'V', softMin: 48, softMax: 800, visible: hyb }),
  choice({ id: 'hybrid.chemistry', label: 'Battery chemistry', group: 'Hybrid', default: 'nmc', options: opt('nimh:NiMH', 'lfp:Lithium iron phosphate', 'nmc:Lithium NMC', 'nca:Lithium NCA', 'lto:Lithium titanate (power)', 'solid:Solid state'), visible: hyb }),
  num({ id: 'hybrid.regen', label: 'Regen strength', group: 'Hybrid', min: 0, max: 1, step: 0.05, default: 0.6, unit: '%', displayScale: 100, visible: hyb }),
  choice({ id: 'hybrid.strategy', label: 'E-boost / charge strategy', group: 'Hybrid', default: 'assist', options: opt('assist:Max assist (e-boost)', 'balanced:Balanced', 'charge:Charge-sustaining', 'ev:EV priority'), visible: hyb }),
  ...customizationDefs.map(def => {
    const detail = optionalHardware[def.id];
    if (!detail || def.kind !== 'number') return def;
    return { ...def, auto: true, marks: detail[1].map(([value, label]) => ({ value, label })),
      softMin: detail[1][0][0], softMax: detail[1].at(-1)![0], help: `${detail[0]} Auto follows the simple settings.`,
      visible: def.visible };
  }),
  ...detailedDefs,
  // Preset calibration metadata. Kept in Values so saved preset-derived variants round-trip; never shown as controls.
  { kind: 'boolean', id: 'reference.enabled', label: 'Reference enabled', group: 'Calibration', default: false, visible: () => false },
  choice({ id: 'reference.label', label: 'Reference label', group: 'Calibration', default: 'Comparable to a custom engine', visible: () => false,
    options: [
      '1.0 turbo I3', '1.6 naturally aspirated I4', '2.0 high-rev naturally aspirated I4', '2.0 turbo I4', '2.5 turbo flat-4',
      '3.0 twin-turbo I6', '3.5 naturally aspirated V6', '3.0 twin-turbo V6', '5.0 naturally aspirated V8',
      '6.2 naturally aspirated pushrod V8', '6.2 supercharged pushrod V8', '4.0 twin-turbo flat-plane V8',
      '4.5 naturally aspirated flat-plane V8', '6.5 naturally aspirated V12', '1.3 twin-rotor turbo', '8.0 W16 quad-turbo',
      '2.0 diesel I4', '3.0 diesel I6', '4.4 diesel V8', '6.7 truck diesel I6', '1.5 turbo I4 mild hybrid',
      '2.0 naturally aspirated I4 full hybrid', '2.0 turbo I4 plug-in hybrid', 'custom engine'
    ].concat(electricPresetData.map(p => p.label)).map((label) => ({ value: `Comparable to a ${label}`, label: `Comparable to a ${label}` })) }),
  num({ id: 'reference.kw', label: 'Reference power', group: 'Calibration', min: 0, max: 5000, step: 1, default: 0, unit: 'kW', visible: () => false }),
  num({ id: 'reference.nm', label: 'Reference torque', group: 'Calibration', min: 0, max: 10000, step: 1, default: 0, unit: 'Nm', visible: () => false })
];

// Stable section ordering; all controls for a subsystem appear together in generic parameter panels.
const groupOrder = ['Powertrain', 'Electric drive', 'Traction battery', 'Layout', 'Bottom end', 'Rotating assembly', 'Top end', 'Cams', 'Induction', 'Intake', 'Nitrous', 'Fuel & ignition', 'Fuel system', 'Diesel', 'Ignition', 'Exhaust', 'ECU', 'Lubrication & cooling', 'Hybrid', 'Calibration'];
for (const def of engineParamDefs) {
  if (def.id === 'type' || def.id.startsWith('electric.') || def.id.startsWith('reference.')) continue;
  const visible = def.visible;
  def.visible = v => v.type !== 'electric' && (!visible || visible(v));
}
engineParamDefs.sort((a, b) => groupOrder.indexOf(a.group) - groupOrder.indexOf(b.group));

/** One-click matched starting points per Engine-tab group. */
const hybPreset = (label: string, help: string, values: V): import('../core/params').GroupPreset => ({ group: 'Hybrid', label, help, values });
export const engineGroupPresets: import('../core/params').GroupPreset[] = [
  ...detailedGroupPresets,
  hybPreset('None', 'Pure combustion.', { 'hybrid.kind': 'none' }),
  hybPreset('Mild 48 V', '14 kW belt starter-generator on the crank with a small 48 V battery.', { 'hybrid.kind': 'mild', 'hybrid.power': 14, 'hybrid.torque': 60, 'hybrid.maxRpm': 12000, 'hybrid.battery': 0.5, 'hybrid.voltage': 48, 'hybrid.chemistry': 'nmc', 'hybrid.regen': 0.4, 'hybrid.strategy': 'balanced' }),
  hybPreset('Full, crank motor', '60 kW motor at the gearbox input (P2) with a 1.5 kWh pack.', { 'hybrid.kind': 'full', 'hybrid.placement': 'crank', 'hybrid.power': 60, 'hybrid.torque': 200, 'hybrid.maxRpm': 12000, 'hybrid.battery': 1.5, 'hybrid.voltage': 300, 'hybrid.chemistry': 'nimh', 'hybrid.regen': 0.6, 'hybrid.strategy': 'balanced' }),
  hybPreset('Plug-in, rear e-axle', '100 kW rear electric axle and a 14 kWh pack (e-AWD on a front-driven car).', { 'hybrid.kind': 'plugin', 'hybrid.placement': 'rear_axle', 'hybrid.power': 100, 'hybrid.torque': 280, 'hybrid.maxRpm': 14000, 'hybrid.battery': 14, 'hybrid.voltage': 360, 'hybrid.chemistry': 'nmc', 'hybrid.regen': 0.65, 'hybrid.strategy': 'assist' }),
  hybPreset('Plug-in, front e-axle', '100 kW front electric axle and a 14 kWh pack (e-AWD on a rear-driven car).', { 'hybrid.kind': 'plugin', 'hybrid.placement': 'front_axle', 'hybrid.power': 100, 'hybrid.torque': 280, 'hybrid.maxRpm': 14000, 'hybrid.battery': 14, 'hybrid.voltage': 360, 'hybrid.chemistry': 'nmc', 'hybrid.regen': 0.65, 'hybrid.strategy': 'assist' })
];
