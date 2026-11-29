/**
 * Chassis and drivetrain sliders (ParamDefs). Hard limits are wide on purpose; softMin/softMax mark the realistic range.
 * Stored units are SI-ish and documented per param (spring rates N/mm wheel rate, damping N·s/m wheel rate, etc.).
 */
import type { ParamDef } from '../core/params';
import type { Values } from '../core/design';
import { driverAidParamDefs } from './driver-aids';

export const SUSPENSION_TYPES = ['macpherson', 'double_wishbone', 'multilink', 'torsion_beam', 'solid_axle_coil', 'solid_axle_leaf', 'pushrod'] as const;
export type SuspensionType = (typeof SUSPENSION_TYPES)[number];
/** Spring kinds. 'auto' follows the suspension type (leaf for solid_axle_leaf, coil otherwise). */
export const SPRING_TYPES = ['auto', 'coil', 'leaf', 'torsion_bar', 'air', 'hydropneumatic'] as const;
export type SpringType = (typeof SPRING_TYPES)[number];
/** Damper construction. Analysis-only (seal friction in the force-velocity chart); the exported damper is the same beam. */
export const DAMPER_TYPES = ['twin_tube', 'monotube', 'coilover'] as const;
export type DamperType = (typeof DAMPER_TYPES)[number];
const SPRING_LABELS: Record<SpringType, string> = { auto: 'Automatic (from suspension type)', coil: 'Coil spring', leaf: 'Leaf spring', torsion_bar: 'Torsion bar', air: 'Air spring (progressive)', hydropneumatic: 'Hydropneumatic (very progressive)' };
const DAMPER_LABELS: Record<DamperType, string> = { twin_tube: 'Twin-tube', monotube: 'Monotube (gas pressure)', coilover: 'Adjustable coilover' };
const rigidOrTorsion = (t: unknown) => t === 'solid_axle_coil' || t === 'solid_axle_leaf' || t === 'torsion_beam';
const linkage = (t: unknown) => t === 'double_wishbone' || t === 'multilink' || t === 'pushrod';
export const DRIVE_TYPES = ['FWD', 'RWD', 'AWD'] as const;
export type DriveType = (typeof DRIVE_TYPES)[number];
export const GEARBOX_TYPES = ['manual', 'sequential', 'dct', 'automatic', 'cvt'] as const;
export type GearboxType = (typeof GEARBOX_TYPES)[number];
export const DIFF_TYPES = ['open', 'lsd', 'torsen', 'viscous', 'locked', 'ediff', 'tvec'] as const;
export type DiffType = (typeof DIFF_TYPES)[number];
export const AWD_SYSTEMS = ['permanent', 'ondemand', 'parttime'] as const;
export type AwdSystem = (typeof AWD_SYSTEMS)[number];
export const CLUTCH_TYPES = ['single', 'twin'] as const;
export type ClutchType = (typeof CLUTCH_TYPES)[number];
export const MAX_GEARS = 10;

const SUSP_LABELS: Record<SuspensionType, string> = {
  macpherson: 'MacPherson strut',
  double_wishbone: 'Double wishbone',
  multilink: 'Multi-link',
  torsion_beam: 'Torsion beam',
  solid_axle_coil: 'Solid axle (coil springs)',
  solid_axle_leaf: 'Solid axle (leaf springs)',
  pushrod: 'Pushrod (inboard dampers)'
};

function axleDefs(axle: 'front' | 'rear'): ParamDef[] {
  const A = axle === 'front' ? 'Front suspension' : 'Rear suspension';
  const p = `${axle}.`;
  const defs: ParamDef[] = [
    {
      kind: 'choice',
      id: `${p}suspension`,
      label: 'Type',
      group: A,
      options: SUSPENSION_TYPES.map((v) => ({ value: v, label: SUSP_LABELS[v] })),
      default: axle === 'front' ? 'macpherson' : 'multilink'
    },
    { kind: 'number', id: `${p}springRate`, label: 'Spring rate (wheel)', group: A, min: 5, max: 400, step: 1, default: axle === 'front' ? 32 : 28, unit: 'N/mm', softMin: 12, softMax: 150, help: 'Wheel rate; converted to the spring beam rate through the motion ratio.' },
    { kind: 'choice', id: `${p}springType`, label: 'Spring type', group: A, options: SPRING_TYPES.map((v) => ({ value: v, label: SPRING_LABELS[v] })), default: 'auto', help: 'Air and hydropneumatic springs rise steeply with travel (gas law). BeamNG exports this as the rising-rate second bound (approximate); the wheel-rate chart shows the gas-law curve.' },
    { kind: 'choice', id: `${p}damperType`, label: 'Damper type', group: A, options: DAMPER_TYPES.map((v) => ({ value: v, label: DAMPER_LABELS[v] })), default: 'twin_tube', help: 'Analysis only: sets seal friction in the force-velocity chart. The exported damper is the same BeamNG beam. Adaptive dampers are the "Adaptive dampers" switch.' },
    { kind: 'number', id: `${p}geoLowerAngle`, label: 'Lower arm angle (inboard end up +)', group: A, min: -20, max: 25, step: 0.1, default: 3, unit: '°', auto: true, softMin: -4, softMax: 10, help: 'Front-view inclination of the lower arm. Auto = the built geometry. Exported to the arm mounts.' },
    { kind: 'number', id: `${p}geoUpperAngle`, label: 'Upper arm angle (inboard end up +)', group: A, min: -20, max: 40, step: 0.1, default: 8, unit: '°', auto: true, softMin: -2, softMax: 20, visible: (v) => linkage(v[`${p}suspension`]) && v[`${p}geoRollCentre`] === 'auto', help: 'Front-view inclination of the upper arm; a tilt that slopes down toward the wheel raises the instant centre and lowers the roll centre. Exported to the arm mounts.' },
    { kind: 'number', id: `${p}geoUpperRatio`, label: 'Upper / lower arm length', group: A, min: 0.3, max: 1.5, step: 0.01, default: 0.8, unit: '×', auto: true, softMin: 0.5, softMax: 1.1, visible: (v) => linkage(v[`${p}suspension`]), help: 'A shorter upper arm gives negative camber gain in bump. Exported to the upper arm mounts.' },
    { kind: 'number', id: `${p}geoStrutAngle`, label: 'Strut inclination (top inboard +)', group: A, min: -5, max: 25, step: 0.1, default: 4, unit: '°', auto: true, softMin: 0, softMax: 15, visible: (v) => v[`${p}suspension`] === 'macpherson', help: 'Angle of the strut axis from vertical. Exported to the knuckle upper joint.' },
    { kind: 'number', id: `${p}geoRollCentre`, label: 'Roll-centre height target', group: A, min: -0.05, max: 0.7, step: 0.005, default: 0.08, unit: 'mm', displayScale: 1000, auto: true, softMin: 0, softMax: 0.3, help: 'Wishbone/multi-link/pushrod: solves the upper-arm angle that gives this static roll-centre height. Axles and torsion beam: the height of the lateral locating link (Panhard rod). Auto = from the geometry above.' },
    { kind: 'number', id: `${p}geoAntiDive`, label: 'Anti-dive (braking)', group: A, min: 0, max: 1, step: 0.01, default: 0, unit: '%', displayScale: 100, softMax: 0.5, help: 'Share of this axle\'s braking load transfer carried through the arms instead of the springs. Front: exported by tilting the arm pivot axis (rising toward the rear). Rear: analysis-only (anti-lift).' },
    { kind: 'number', id: `${p}geoAntiSquat`, label: 'Anti-squat (acceleration)', group: A, min: 0, max: 1, step: 0.01, default: 0, unit: '%', displayScale: 100, softMax: 0.5, help: 'Share of this axle\'s drive load transfer carried through the arms. Rear: exported by tilting the arm pivot axis (rising toward the front). Front: analysis-only.' },
    { kind: 'number', id: `${p}geoTieOffset`, label: 'Tie-rod inner height offset', group: A, min: -0.06, max: 0.06, step: 0.001, default: 0, unit: 'mm', displayScale: 1000, advanced: true, visible: (v) => !rigidOrTorsion(v[`${p}suspension`]), help: 'Analysis only: moves the tie-rod inner pivot from the zero-bump-steer position to show how toe changes in travel.' },
    { kind: 'number', id: `${p}damperBump`, label: 'Bump damping (wheel)', group: A, min: 200, max: 20000, step: 50, default: 2600, unit: 'N·s/m', softMin: 800, softMax: 9000 },
    { kind: 'number', id: `${p}damperRebound`, label: 'Rebound damping (wheel)', group: A, min: 200, max: 30000, step: 50, default: 4200, unit: 'N·s/m', softMin: 1200, softMax: 14000 },
    { kind: 'boolean', id: `${p}antiRollBarOn`, label: 'Anti-roll bar fitted', group: A, default: true, help: 'Off removes the bar (same as 0 N/mm) without losing the rate you tuned.' },
    { kind: 'number', id: `${p}antiRollBar`, label: 'Anti-roll bar', group: A, min: 0, max: 200, step: 1, default: axle === 'front' ? 18 : 10, unit: 'N/mm', softMax: 80, help: 'Equivalent wheel rate between the two wheels; 0 removes the bar.' },
    { kind: 'number', id: `${p}damperFastBump`, label: 'Fast bump damping', group: A, min: 0.2, max: 4, step: 0.05, default: 1, unit: '× slow', advanced: true, help: 'Damping above the split speed as a multiple of the slow bump rate (BeamNG beamDampFast). 1 = single-rate damper.' },
    { kind: 'number', id: `${p}damperFastRebound`, label: 'Fast rebound damping', group: A, min: 0.2, max: 4, step: 0.05, default: 1, unit: '× slow', advanced: true, help: 'Damping above the split speed as a multiple of the slow rebound rate (beamDampReboundFast). 1 = single-rate damper.' },
    { kind: 'number', id: `${p}camber`, label: 'Camber', group: A, min: -10, max: 5, step: 0.1, default: axle === 'front' ? -0.8 : -1.2, unit: '°', softMin: -4, softMax: 1 },
    { kind: 'number', id: `${p}toe`, label: 'Toe-in', group: A, min: -3, max: 3, step: 0.05, default: axle === 'front' ? 0.05 : 0.15, unit: '°', softMin: -0.6, softMax: 0.8 },
    { kind: 'number', id: `${p}travelBump`, label: 'Bump travel', group: A, min: 0.02, max: 0.4, step: 0.005, default: 0.075, unit: 'mm', displayScale: 1000, softMin: 0.04, softMax: 0.2 },
    { kind: 'number', id: `${p}travelDroop`, label: 'Droop travel', group: A, min: 0.02, max: 0.4, step: 0.005, default: 0.09, unit: 'mm', displayScale: 1000, softMin: 0.04, softMax: 0.25 },
    { kind: 'number', id: `${p}bumpStop`, label: 'Bump stop stiffness', group: A, min: 0.5, max: 20, step: 0.1, default: 4, unit: '× spring', advanced: true },
    { kind: 'number', id: `${p}bumpStopStart`, label: 'Bump stop engages at', group: A, min: 0.3, max: 1, step: 0.01, default: 1, unit: '% of bump travel', displayScale: 100, advanced: true, help: 'Below 100 % the bump stop engages earlier, leaving a smaller gap (shortBoundRange).' },
    { kind: 'number', id: `${p}progressive`, label: 'Rising rate (progressive)', group: A, min: 0, max: 3, step: 0.05, default: 0, unit: '× spring', advanced: true, help: 'Extra spring rate added over the last half of bump travel by a soft secondary bound. 0 = linear spring.' },
    { kind: 'number', id: `${p}tirePressureDelta`, label: 'Tyre pressure offset', group: A, min: -15, max: 25, step: 0.5, default: 0, unit: 'psi', advanced: true, help: 'Added to the wheel tab pressure for this axle ($tirepressure_F / _R).' },
    { kind: 'number', id: `${p}rideHeight`, label: 'Ride height offset', group: A, min: -0.1, max: 0.15, step: 0.005, default: 0, unit: 'mm', displayScale: 1000, softMin: -0.05, softMax: 0.08, help: 'Raises or lowers the spring seat (also a tuning variable in game).' }
  ];
  if (axle === 'front') defs.push({ kind: 'number', id: `${p}caster`, label: 'Caster', group: A, min: -2, max: 15, step: 0.1, default: 5, unit: '°', softMin: 2, softMax: 9 });
  return defs;
}

export const chassisParamDefs: ParamDef[] = [
  ...driverAidParamDefs,
  { kind: 'boolean', id: 'lights.wigwag', label: 'High-beam wig-wag', group: 'Lights', default: false, help: 'Use BeamNG highbeam_wigwag_L/R outputs (police lightbar mode); otherwise normal high beams.' },
  {
    kind: 'choice',
    id: 'structure.type',
    label: 'Structure',
    group: 'Structure',
    options: [
      { value: 'monocoque', label: 'Monocoque (unibody)' },
      { value: 'ladder', label: 'Ladder frame + body' },
      { value: 'spaceframe', label: 'Tube spaceframe' },
      { value: 'tub', label: 'Composite tub' }
    ],
    default: 'monocoque'
  },
  {
    kind: 'choice',
    id: 'structure.material',
    label: 'Material',
    group: 'Structure',
    options: [
      { value: 'mild_steel', label: 'Mild steel' },
      { value: 'hss', label: 'High-strength steel' },
      { value: 'aluminium', label: 'Aluminium' },
      { value: 'carbon', label: 'Carbon fibre' }
    ],
    default: 'hss'
  },
  { kind: 'number', id: 'structure.flexibility', label: 'Flexibility', group: 'Structure', min: 0.1, max: 10, step: 0.05, default: 1, unit: '×', softMin: 0.6, softMax: 1.8, help: 'Above 1 the body twists more; below 1 stiffer (limited by the 2000 Hz stability budget).' },
  { kind: 'number', id: 'structure.crashStrength', label: 'Crash strength', group: 'Structure', min: 0.05, max: 20, step: 0.05, default: 1, unit: '×', softMin: 0.5, softMax: 2, help: 'Force needed to deform/break the structure. 20× is a tank, 0.1× is tin foil.' },
  {
    kind: 'choice',
    id: 'mass.mode',
    label: 'Mass',
    group: 'Mass',
    options: [
      { value: 'auto', label: 'Automatic (from size and materials)' },
      { value: 'manual', label: 'Manual target' }
    ],
    default: 'auto'
  },
  { kind: 'number', id: 'mass.targetKg', label: 'Target kerb mass', group: 'Mass', min: 300, max: 6000, step: 5, default: 1350, unit: 'kg', softMin: 600, softMax: 3000, visible: (v) => v['mass.mode'] === 'manual' },
  { kind: 'number', id: 'mass.frontBias', label: 'Weight bias', group: 'Mass', min: -0.4, max: 0.4, step: 0.01, default: 0, unit: '', help: 'Moves structure mass forward (+) or rearward (−).' },
  ...axleDefs('front'),
  ...axleDefs('rear'),
  { kind: 'number', id: 'brakes.torque', label: 'Total brake torque', group: 'Brakes', min: 500, max: 30000, step: 50, default: 5200, unit: 'Nm', softMin: 2000, softMax: 14000, help: 'Sum of all four wheels at full pedal.' },
  { kind: 'number', id: 'brakes.discScale', label: 'Disc size', group: 'Brakes', min: 0.5, max: 1.6, step: 0.01, default: 1, unit: '×', help: 'Scales the disc radius from the wheel build (thermal capacity). Limited by the rim size.' },
  { kind: 'number', id: 'brakes.bias', label: 'Front brake bias', group: 'Brakes', min: 0.2, max: 0.9, step: 0.01, default: 0.66, unit: '', softMin: 0.5, softMax: 0.8 },
  { kind: 'boolean', id: 'dampers.adaptive', label: 'Adaptive dampers', group: 'Front suspension', default: false, help: 'Adds a Comfort/Sport damper mode tuning variable (both axles) that scales bump and rebound damping.' },
  { kind: 'number', id: 'dampers.sportScale', label: 'Sport mode damping', group: 'Front suspension', min: 1, max: 3, step: 0.05, default: 1.6, unit: '×', visible: (v) => v['dampers.adaptive'] === true, help: 'Damping multiplier at the Sport end of the mode slider (Comfort = 1×, the slider values above).' },
  { kind: 'number', id: 'dampers.splitSpeed', label: 'Damper fast/slow split speed', group: 'Front suspension', min: 0.02, max: 0.5, step: 0.01, default: 0.1, unit: 'm/s', advanced: true, help: 'Beam speed above which the fast damping rates apply (beamDampVelocitySplit); only used when a fast ratio differs from 1.' },
  { kind: 'choice', id: 'brakes.frontType', label: 'Front brakes', group: 'Brakes', options: [{ value: 'disc', label: 'Disc' }, { value: 'drum', label: 'Drum (fades fast, 8% less torque)' }], default: 'disc', help: 'Exported as the BeamNG brakeType; drums also scale the exported torque.' },
  { kind: 'choice', id: 'brakes.rearType', label: 'Rear brakes', group: 'Brakes', options: [{ value: 'disc', label: 'Disc' }, { value: 'drum', label: 'Drum (cheap, fades fast, 8% less torque)' }], default: 'disc', help: 'Rear drums are cheap and light on pedal effort but fade sooner than discs.' },
  { kind: 'choice', id: 'brakes.rotor', label: 'Disc construction', group: 'Brakes', options: [{ value: 'auto', label: 'Automatic (vented, carbon-ceramic on a carbon structure)' }, { value: 'vented', label: 'Vented steel' }, { value: 'solid', label: 'Solid steel (light, cools poorly)' }, { value: 'carbon_ceramic', label: 'Carbon-ceramic (light, no fade, costly)' }], default: 'auto', help: 'Disc surface (drilled, slotted) and caliper pistons are set in the Wheels tab. Disc size is limited by the rim.' },
  { kind: 'boolean', id: 'brakes.abs', label: 'ABS', group: 'Brakes', default: true },
  { kind: 'number', id: 'brakes.handbrake', label: 'Handbrake torque (rear, per wheel)', group: 'Brakes', min: 0, max: 6000, step: 50, default: 1500, unit: 'Nm' },
  { kind: 'number', id: 'steering.ratio', label: 'Steering ratio', group: 'Steering', min: 5, max: 30, step: 0.1, default: 14.5, unit: ':1', softMin: 10, softMax: 20 },
  { kind: 'number', id: 'steering.lock', label: 'Wheel lock angle', group: 'Steering', min: 10, max: 60, step: 0.5, default: 34, unit: '°', softMin: 25, softMax: 45 },
  { kind: 'boolean', id: 'steering.power', label: 'Power steering', group: 'Steering', default: true },
  { kind: 'number', id: 'tires.loadSensitivity', label: 'Tyre load sensitivity', group: 'Tyres', min: 0, max: 3, step: 0.05, default: 1, unit: '×', advanced: true, help: 'Grip loss with load (BeamNG loadSensitivitySlope).' },
  { kind: 'number', id: 'tires.softness', label: 'Tyre compound softness', group: 'Tyres', min: 0.2, max: 1.2, step: 0.01, default: 0.6, unit: '', advanced: true, help: 'BeamNG softnessCoef: higher = softer racing rubber.' },
  { kind: 'number', id: 'tires.sidewall', label: 'Sidewall stiffness', group: 'Tyres', min: 0.3, max: 3, step: 0.05, default: 1, unit: '×', advanced: true },
  { kind: 'number', id: 'fuel.tankLitres', label: 'Fuel tank', group: 'Fuel', min: 5, max: 200, step: 1, default: 55, unit: 'L', softMin: 20, softMax: 120 }
];

const GEAR_DEFAULTS = [3.6, 2.19, 1.52, 1.16, 0.94, 0.79, 0.68, 0.6, 0.54, 0.5];

export const drivetrainParamDefs: ParamDef[] = [
  {
    kind: 'choice',
    id: 'engine.orientation',
    label: 'Engine orientation',
    group: 'Layout',
    options: [
      { value: 'longitudinal', label: 'Longitudinal' },
      { value: 'transverse', label: 'Transverse' }
    ],
    default: 'longitudinal'
  },
  { kind: 'choice', id: 'drive', label: 'Driven wheels', group: 'Layout', options: DRIVE_TYPES.map((v) => ({ value: v, label: v })), default: 'RWD' },
  {
    kind: 'choice',
    id: 'gearbox.type',
    label: 'Gearbox',
    group: 'Gearbox',
    options: [
      { value: 'manual', label: 'Manual (H-pattern)' },
      { value: 'sequential', label: 'Sequential' },
      { value: 'dct', label: 'Dual-clutch' },
      { value: 'automatic', label: 'Automatic (torque converter)' },
      { value: 'cvt', label: 'CVT' }
    ],
    default: 'manual'
  },
  { kind: 'number', id: 'gearbox.gears', label: 'Forward gears', group: 'Gearbox', min: 1, max: MAX_GEARS, step: 1, default: 6, unit: '', visible: (v) => v['gearbox.type'] !== 'cvt' },
  ...GEAR_DEFAULTS.map(
    (ratio, i): ParamDef => ({
      kind: 'number',
      id: `gearbox.gear${i + 1}`,
      label: `Gear ${i + 1}`,
      group: 'Gearbox',
      min: 0.2,
      max: 8,
      step: 0.01,
      default: ratio,
      unit: ':1',
      visible: (v) => v['gearbox.type'] !== 'cvt' && typeof v['gearbox.gears'] === 'number' && (v['gearbox.gears'] as number) > i
    })
  ),
  { kind: 'number', id: 'gearbox.reverse', label: 'Reverse', group: 'Gearbox', min: 0.5, max: 8, step: 0.01, default: 3.3, unit: ':1' },
  { kind: 'number', id: 'gearbox.cvtLow', label: 'CVT lowest ratio', group: 'Gearbox', min: 1, max: 6, step: 0.01, default: 2.6, unit: ':1', visible: (v) => v['gearbox.type'] === 'cvt' },
  { kind: 'number', id: 'gearbox.cvtHigh', label: 'CVT highest ratio', group: 'Gearbox', min: 0.2, max: 2, step: 0.01, default: 0.5, unit: ':1', visible: (v) => v['gearbox.type'] === 'cvt' },
  { kind: 'number', id: 'gearbox.finalDrive', label: 'Final drive', group: 'Differentials', min: 1.5, max: 8, step: 0.01, default: 3.73, unit: ':1', softMin: 2.5, softMax: 5.5 },
  ...(['front', 'rear', 'centre'] as const).flatMap((d): ParamDef[] => {
    const vis = (v: Record<string, unknown>) =>
      d === 'centre' ? v.drive === 'AWD' : d === 'front' ? v.drive !== 'RWD' : v.drive !== 'FWD';
    const isLsd = (v: Record<string, unknown>) => vis(v) && v[`diff.${d}.type`] === 'lsd';
    const dvis = (types: string[]) => (v: Record<string, unknown>) => vis(v) && types.includes(String(v[`diff.${d}.type`] ?? ''));
    return [
      {
        kind: 'choice',
        id: `diff.${d}.type`,
        label: `${d[0].toUpperCase()}${d.slice(1)} differential`,
        group: 'Differentials',
        options: [
          { value: 'open', label: 'Open' },
          { value: 'lsd', label: 'Clutch LSD' },
          { value: 'torsen', label: 'Torsen (torque-sensing)' },
          { value: 'viscous', label: 'Viscous' },
          { value: 'locked', label: 'Locked / spool' },
          { value: 'ediff', label: 'Electronic LSD (brake-based)' },
          { value: 'tvec', label: 'Torque vectoring' }
        ],
        default: d === 'centre' ? 'viscous' : d === 'rear' ? 'lsd' : 'open',
        visible: d === 'centre' ? (v) => vis(v) && (v['awd.system'] ?? 'permanent') === 'permanent' : vis,
        help: 'Exported to BeamNG: open, clutch LSD (preload and power/coast lock), viscous and locked are native diff types. Torsen maps to an LSD with the lock ratio set by the torque bias. The electronic LSD and torque vectoring are approximated as LSDs; the active (brake-based) behaviour itself is analysis-only.'
      },
      { kind: 'number', id: `diff.${d}.preload`, label: 'LSD preload', group: 'Differentials', min: 0, max: 1000, step: 5, default: 60, unit: 'Nm', visible: isLsd },
      { kind: 'number', id: `diff.${d}.powerLock`, label: 'LSD power ramp (lock)', group: 'Differentials', min: 0, max: 1, step: 0.01, default: 0.15, unit: '', visible: isLsd },
      { kind: 'number', id: `diff.${d}.coastLock`, label: 'LSD coast ramp (lock)', group: 'Differentials', min: 0, max: 1, step: 0.01, default: 0.05, unit: '', visible: isLsd },
      { kind: 'number', id: `diff.${d}.viscous`, label: 'Viscous coupling', group: 'Differentials', min: 1, max: 100, step: 1, default: 10, unit: 'Nm·s', visible: (v) => vis(v) && v[`diff.${d}.type`] === 'viscous' },
      { kind: 'number', id: `diff.${d}.bias`, label: 'Torsen torque bias ratio', group: 'Differentials', min: 1, max: 8, step: 0.1, default: 3, unit: ':1', visible: dvis(['torsen']), help: 'Most torque the grippy wheel can get relative to the slipping one. Exported as an LSD lock ratio of (bias-1)/(bias+1) both on power and coast.' },
      { kind: 'number', id: `diff.${d}.activeTorque`, label: 'Active lock torque', group: 'Differentials', min: 100, max: 3000, step: 50, default: 600, unit: 'Nm', visible: dvis(['ediff', 'tvec']), help: 'Largest cross-torque the brakes or clutches can move between the wheels. Exported as an LSD preload plus lock ratio (an approximation); the control logic is analysis-only.' }
    ];
  }),
  {
    kind: 'choice',
    id: 'awd.system',
    label: 'AWD system',
    group: 'Differentials',
    options: [
      { value: 'permanent', label: 'Permanent (centre diff)' },
      { value: 'ondemand', label: 'On-demand clutch (Haldex-like)' },
      { value: 'parttime', label: 'Part-time 4x4 (locked)' }
    ],
    default: 'permanent',
    visible: (v) => v.drive === 'AWD',
    help: 'Permanent uses the centre differential below. On-demand drives one axle and a clutch sends torque to the other when it slips (exported as a centre LSD with a small base split). Part-time locks the centre like a transfer case in 4H (exported as a locked centre diff).'
  },
  { kind: 'choice', id: 'awd.primary', label: 'On-demand primary axle', group: 'Differentials', options: [{ value: 'front', label: 'Front' }, { value: 'rear', label: 'Rear' }], default: 'front', visible: (v) => v.drive === 'AWD' && v['awd.system'] === 'ondemand' },
  { kind: 'number', id: 'awd.coupling', label: 'Coupling capacity', group: 'Differentials', min: 100, max: 3000, step: 50, default: 700, unit: 'Nm', visible: (v) => v.drive === 'AWD' && v['awd.system'] === 'ondemand', help: 'Most torque the clutch can send to the secondary axle.' },
  { kind: 'choice', id: 'clutch.type', label: 'Clutch', group: 'Gearbox', options: [{ value: 'single', label: 'Single plate' }, { value: 'twin', label: 'Twin plate' }], default: 'single', visible: (v) => v['gearbox.type'] === 'manual' || v['gearbox.type'] === 'sequential', help: 'A twin plate holds more torque in a smaller, lower-inertia package, but is heavier, grabbier and dearer.' },
  { kind: 'number', id: 'clutch.capacity', label: 'Clutch torque capacity', group: 'Gearbox', min: 0, max: 2500, step: 10, default: 0, unit: 'Nm', visible: (v) => v['gearbox.type'] === 'manual' || v['gearbox.type'] === 'sequential', help: '0 = sized automatically (1.3 x peak engine torque, doubled for a twin plate when needed). Below peak torque the clutch slips under full power. Exported as maxClutchTorque when set.' },
  { kind: 'number', id: 'converter.stall', label: 'Converter stall speed', group: 'Gearbox', min: 1200, max: 4500, step: 50, default: 2200, unit: 'rpm', visible: (v) => v['gearbox.type'] === 'automatic' || v['gearbox.type'] === 'cvt', help: 'Engine speed the converter lets the engine reach against a stopped car at full throttle. Higher = looser converter, stronger launch, more slip and heat. Exported through converterStiffness (approximate).' },
  { kind: 'number', id: 'converter.torqueRatio', label: 'Converter torque ratio', group: 'Gearbox', min: 1.1, max: 3, step: 0.05, default: 1.9, unit: ':1', visible: (v) => v['gearbox.type'] === 'automatic' || v['gearbox.type'] === 'cvt', help: 'Torque multiplication at stall; falls to 1:1 at the coupling point. Exported as stallTorqueRatio.' },
  { kind: 'boolean', id: 'converter.lockup', label: 'Converter lock-up clutch', group: 'Gearbox', default: true, visible: (v) => v['gearbox.type'] === 'automatic' || v['gearbox.type'] === 'cvt', help: 'Locks the converter at cruise to remove slip losses. Without it the converter keeps about 3 % slip.' },
  { kind: 'number', id: 'gearbox.shiftTime', label: 'Shift time', group: 'Gearbox', min: 0, max: 1.5, step: 0.01, default: 0, unit: 's', visible: (v) => v['gearbox.type'] !== 'cvt', help: '0 = the type default (manual 0.30, sequential 0.08, dual-clutch 0.08, automatic 0.25). Exported as gearChangeTime on automatic and dual-clutch boxes; manual and sequential shift times are analysis-only.' },
  { kind: 'number', id: 'gearbox.friction', label: 'Gearbox friction', group: 'Gearbox', min: 0, max: 20, step: 0.5, default: 4, unit: 'Nm', advanced: true, help: 'Constant drag torque of the gearbox (BeamNG friction).' },
  { kind: 'number', id: 'gearbox.lossCoef', label: 'Gearbox torque loss', group: 'Gearbox', min: 0, max: 0.08, step: 0.002, default: 0.01, unit: '', advanced: true, help: 'Fraction of torque lost in the gearbox (BeamNG torqueLossCoef). Also lowers analysed efficiency one-for-one.' },
  { kind: 'number', id: 'driveline.flywheel', label: 'Flywheel inertia', group: 'Gearbox', min: 0.4, max: 3, step: 0.05, default: 1, unit: '×', help: 'Scales the engine rotating inertia. A light flywheel revs faster and accelerates harder in the lower gears but idles roughly. Exported as the engine inertia.' },
  { kind: 'boolean', id: 'transfer.lowRange', label: 'Low-range transfer case', group: 'Differentials', default: false, visible: (v) => v.drive === 'AWD' || v['front.suspension'] === 'solid_axle_coil' || v['rear.suspension'] === 'solid_axle_coil' || v['front.suspension'] === 'solid_axle_leaf' || v['rear.suspension'] === 'solid_axle_leaf', help: 'Adds a vanilla rangeBox (high/low range) between gearbox and transfer case / propshaft. AWD and solid-axle (off-road) cars only.' },
  { kind: 'number', id: 'transfer.lowRatio', label: 'Low range ratio', group: 'Differentials', min: 2, max: 4, step: 0.05, default: 2.7, unit: ':1', visible: (v) => v['transfer.lowRange'] === true },
  { kind: 'number', id: 'awd.rearSplit', label: 'AWD torque to rear', group: 'Differentials', min: 0, max: 1, step: 0.01, default: 0.6, unit: '', visible: (v) => v.drive === 'AWD' && (v['awd.system'] ?? 'permanent') === 'permanent', displayScale: 100 }
];

// Panels supply the active engine type in their visibility context (not persisted in drivetrain values).
for (const def of drivetrainParamDefs) {
  if (!/^(gearbox|clutch|converter|awd|driveline)\./.test(def.id) && def.id !== 'drive' && def.id !== 'engine.orientation' && !def.id.startsWith('diff.centre.') && def.id !== 'awd.rearSplit') continue;
  const visible = def.visible;
  def.visible = v => v['engine.type'] !== 'electric' && (!visible || visible(v));
}
chassisParamDefs.find(d => d.id === 'fuel.tankLitres')!.visible = v => v['engine.type'] !== 'electric';

const autoNum = (x: unknown): number | undefined => (typeof x === 'number' && Number.isFinite(x) ? x : undefined);

/** Typed view of the chassis/drivetrain values (after resolveParams). */
export function axleValues(v: Values, axle: 'front' | 'rear') {
  const g = (k: string) => v[`${axle}.${k}`];
  return {
    type: g('suspension') as SuspensionType,
    springNmm: g('springRate') as number,
    bump: g('damperBump') as number,
    rebound: g('damperRebound') as number,
    arbNmm: g('antiRollBar') as number,
    camber: g('camber') as number,
    toe: g('toe') as number,
    caster: (g('caster') as number | undefined) ?? 0,
    travelBump: g('travelBump') as number,
    travelDroop: g('travelDroop') as number,
    bumpStop: g('bumpStop') as number,
    arbOn: (g('antiRollBarOn') as boolean | undefined) !== false,
    fastBump: (g('damperFastBump') as number | undefined) ?? 1,
    fastRebound: (g('damperFastRebound') as number | undefined) ?? 1,
    bumpStopStart: (g('bumpStopStart') as number | undefined) ?? 1,
    progressive: (g('progressive') as number | undefined) ?? 0,
    pressureDelta: (g('tirePressureDelta') as number | undefined) ?? 0,
    rideHeight: g('rideHeight') as number,
    springType: ((g('springType') as SpringType | undefined) ?? 'auto'),
    damperType: ((g('damperType') as DamperType | undefined) ?? 'twin_tube'),
    geoLowerAngle: autoNum(g('geoLowerAngle')),
    geoUpperAngle: autoNum(g('geoUpperAngle')),
    geoUpperRatio: autoNum(g('geoUpperRatio')),
    geoStrutAngle: autoNum(g('geoStrutAngle')),
    geoRollCentre: autoNum(g('geoRollCentre')),
    antiDive: (g('geoAntiDive') as number | undefined) ?? 0,
    antiSquat: (g('geoAntiSquat') as number | undefined) ?? 0,
    tieOffset: (g('geoTieOffset') as number | undefined) ?? 0
  };
}
export type AxleValues = ReturnType<typeof axleValues>;
