/**
 * Body sliders (ParamDefs) and the body-type presets. Values are stored in SI units (metres, degrees) and shown
 * through `unit`/`displayScale`. Hard limits are wide on purpose; soft ranges only drive "unrealistic" warnings.
 * Vertical shape values are measured from the body floor (so ride height lifts the whole body).
 */
import type { Values } from '../core/design';
import type { ParamDef } from '../core/params';
import { bodyFormParamDefs } from './form-params';

export const BODY_TYPES: { id: string; label: string }[] = [
  { id: 'coupe', label: 'Coupe' },
  { id: 'hatchback', label: 'Hatchback' },
  { id: 'sedan', label: 'Sedan' },
  { id: 'wagon', label: 'Wagon' },
  { id: 'convertible', label: 'Convertible' },
  { id: 'pickup', label: 'Pickup' },
  { id: 'van', label: 'Van' },
  { id: 'suv', label: 'SUV' },
  { id: 'supercar', label: 'Supercar' },
  { id: 'prototype', label: 'Prototype (endurance racer)' },
  { id: 'kei', label: 'Kei car' },
  { id: 'minibus', label: 'Minibus' },
  { id: 'cabover_truck', label: 'Cab-over truck' },
  { id: 'muscle', label: 'Muscle coupe' },
  { id: 'roadster', label: 'Roadster' },
  { id: 'shooting_brake', label: 'Shooting brake' },
  { id: 'offroader', label: 'Off-roader (4x4)' },
  { id: 'limousine', label: 'Limousine' },
  { id: 'microcar', label: 'Microcar' },
  { id: 'hot_hatch', label: 'Hot hatch' },
  { id: 'coupe_utility', label: 'Coupe utility (ute)' },
  { id: 'formula', label: 'Formula (open wheel)' },
  { id: 'buggy', label: 'Dune buggy' },
  { id: 'hotrod', label: 'Hot rod' },
  { id: 'roadster_cycle', label: 'Cycle-fender roadster' }
];

type N = { id: string; label: string; min: number; max: number; step: number; default: number; unit?: string; displayScale?: number; softMin?: number; softMax?: number; help?: string; advanced?: boolean; visible?: (v: Values) => boolean };

const group = (name: string, items: (N | ParamDef)[]): ParamDef[] =>
  items.map((p) => ('kind' in p ? { ...p, group: name } : ({ kind: 'number', group: name, ...p } as ParamDef)));

const m = (id: string, label: string, min: number, max: number, def: number, soft?: [number, number], help?: string): N => ({
  id, label, min, max, step: 0.01, default: def, unit: 'm', softMin: soft?.[0], softMax: soft?.[1], help
});
const mm = (id: string, label: string, min: number, max: number, def: number, soft?: [number, number], help?: string): N => ({
  id, label, min, max, step: 0.001, default: def, unit: 'mm', displayScale: 1000, softMin: soft?.[0], softMax: soft?.[1], help
});
const deg = (id: string, label: string, min: number, max: number, def: number, soft?: [number, number], help?: string): N => ({
  id, label, min, max, step: 0.5, default: def, unit: '°', softMin: soft?.[0], softMax: soft?.[1], help
});
const pct = (id: string, label: string, min: number, max: number, def: number, soft?: [number, number], help?: string): N => ({
  id, label, min, max, step: 0.01, default: def, unit: '%', displayScale: 100, softMin: soft?.[0], softMax: soft?.[1], help
});
const sharp = (id: string, label: string, def: number, help?: string): N => ({ id, label, min: 0, max: 4, step: 0.05, default: def, help });
const adv = (p: N): N => ({ ...p, advanced: true });
const choice = (id: string, label: string, options: [string, string][], def: string, help?: string): ParamDef => ({
  kind: 'choice', id, label, group: '', options: options.map(([value, l]) => ({ value, label: l })), default: def, help
});
const flag = (id: string, label: string, def: boolean, help?: string): ParamDef => ({ kind: 'boolean', id, label, group: '', default: def, help });

export const TAIL_TYPES = ['fastback', 'notchback', 'hatch', 'kammback', 'wagon', 'bed', 'box'] as const;
export type TailType = (typeof TAIL_TYPES)[number];

export const bodyParamDefs: ParamDef[] = [
  ...bodyFormParamDefs,
  ...group('Surface quality', [
    flag('surface.adaptiveExport', 'Adaptive L4 export', false),
    { id: 'surface.triangleBudget', label: 'Body triangle budget', min: 200000, max: 1000000, step: 10000, default: 240000 },
    pct('surface.fairStrength', 'Fairing strength', 0, 1, 0.5)
  ]),
  ...group('Size', [
    m('size.length', 'Length', 2.2, 7.5, 4.45, [2.9, 5.8]),
    m('size.width', 'Width', 1.2, 2.8, 1.84, [1.42, 2.1]),
    m('size.height', 'Height (floor to roof)', 0.6, 2.8, 1.2, [0.8, 2.1], 'Overall height is this plus the ride height'),
    m('size.wheelbase', 'Wheelbase', 1.4, 4.5, 2.65, [1.9, 3.6]),
    m('size.frontOverhang', 'Front overhang', 0.25, 2.0, 0.9, [0.45, 1.25], 'Rear overhang = length - wheelbase - front overhang'),
    m('size.trackFront', 'Track front', 1.0, 2.4, 1.58, [1.25, 1.8]),
    m('size.trackRear', 'Track rear', 1.0, 2.4, 1.6, [1.25, 1.8]),
    m('size.rideHeight', 'Ride height (floor)', 0.03, 0.6, 0.13, [0.07, 0.32]),
    deg('size.rake', 'Rake (nose down)', -4, 4, 0.3, [-1.5, 2]),
    pct('size.rearWidth', 'Rear width', 0.75, 1.2, 1.0, [0.92, 1.08], 'Body width at the rear axle relative to the front')
  ]),
  ...group('Layout', [
    choice('layout.wheels', 'Wheel body layout', [['enclosed', 'Enclosed'], ['open', 'Open wheels'], ['cycle_fenders', 'Cycle fenders']], 'enclosed'),
    choice('layout.enginePlacement', 'Engine placement', [['front', 'Front'], ['mid', 'Mid'], ['rear', 'Rear']], 'front'),
    choice('layout.driverSide', 'Driver side', [['lhd', 'Left-hand drive'], ['rhd', 'Right-hand drive'], ['centre', 'Centre (single seat)']], 'lhd'),
    choice('layout.doors', 'Doors', [['2', '2 doors'], ['4', '4 doors'], ['none', 'No doors']], '2'),
    choice('layout.doorStyle', 'Door opening', [['conventional', 'Conventional'], ['gullwing', 'Gullwing'], ['scissor', 'Scissor']], 'conventional'),
    { id: 'layout.seatRows', label: 'Seat rows', min: 1, max: 3, step: 1, default: 2, softMax: 3 },
    choice('layout.roof', 'Roof', [['hardtop', 'Fixed roof'], ['open', 'Open (no roof)']], 'hardtop'),
    flag('layout.lowerTrim', 'Black lower trim', false, 'Sills and lower bumpers in black plastic'),
    flag('layout.twoToneRoof', 'Two-tone roof', false, 'Roof in the secondary paint colour')
  ]),
  ...group('Cycle fenders', [
    { ...deg('cycle.coverage', 'Coverage angle', 60, 190, 115), visible: v => v['layout.wheels'] === 'cycle_fenders' },
    { ...mm('cycle.width', 'Extra width over tyre', 0.01, 0.18, 0.04), visible: v => v['layout.wheels'] === 'cycle_fenders' },
    { ...mm('cycle.gap', 'Tyre gap', 0.025, 0.25, 0.10), visible: v => v['layout.wheels'] === 'cycle_fenders' },
    { ...choice('cycle.style', 'Style', [['round', 'Round'], ['flat', 'Flat crown']], 'round'), visible: v => v['layout.wheels'] === 'cycle_fenders' }
  ]),
  ...group('Nose', [
    m('nose.height', 'Nose tip height', 0.05, 1.4, 0.33, [0.15, 0.8], 'Height of the forward-most point of the nose above the floor'),
    m('nose.length', 'Nose taper length', 0.1, 2.0, 0.7, [0.3, 1.2]),
    mm('nose.vShape', 'V-nose centre point', 0, 0.5, 0, undefined, 'Projects the nose centre forward in plan view, fading toward the sides and along the hood to the cowl; zero preserves the saved shape.'),
    mm('nose.faceHeightCentre', 'Centre face height', -0.25, 0.25, 0, undefined, 'Raises or lowers the upper centre of the nose face, with a smooth fade along the hood toward the cowl; zero preserves the saved shape.'),
    mm('nose.bumperProtrusion', 'Front bumper protrusion', 0, 0.35, 0, undefined, 'Projects a bumper bar from the body shell below the lights, independent of installed bumper fixtures; zero preserves the saved shape.'),
    mm('nose.bumperThickness', 'Front bumper thickness', 0.04, 0.4, 0.16, undefined, 'Vertical thickness of the shell bumper bar, with creased top and bottom edges; requires nonzero front bumper protrusion to affect the shape.'),
    m('nose.bumperHeight', 'Front bumper centre height', 0.1, 1.2, 0.34, undefined, 'Height of the shell bumper bar centre above the floor; requires nonzero front bumper protrusion and does not move installed fixtures.'),
    pct('nose.bluntness', 'Bluntness', 0, 1, 0.45, undefined, 'Flat face (100%) or pointed nose (0%)'),
    deg('nose.hoodSlope', 'Hood slope', -10, 45, 7.5, [0, 25]),
    mm('nose.hoodBulge', 'Hood bulge', -0.05, 0.2, 0.04, [0, 0.08]),
    mm('nose.hoodCamber', 'Hood camber', 0, 0.2, 0.035),
    mm('nose.fenderPeak', 'Fender peak height', -0.08, 0.3, 0.025, [-0.02, 0.16], 'How far the fender tops rise above the hood edge'),
    pct('nose.grilleSize', 'Grille opening', 0, 1, 0.5),
    pct('nose.grilleHeight', 'Grille position', 0, 1, 0.5),
    pct('nose.intakeSize', 'Lower intake', 0, 1, 0.45),
    mm('nose.splitter', 'Splitter lip', 0, 0.2, 0.0, [0, 0.1]),
    pct('nose.planTaper', 'Plan-view taper', 0, 0.9, 0.14, [0, 0.3]),
    deg('nose.faceLean', 'Upper face lean', -20, 70, 32),
    deg('nose.chin', 'Chin undercut', -10, 70, 30)
  ]),
  ...group('Cabin', [
    deg('cabin.windscreenAngle', 'Windscreen angle', 12, 88, 27, [16, 70], 'Measured from horizontal'),
    m('cabin.aPillar', 'Windscreen base (from front axle)', -2.0, 3.0, 0.7, [-0.6, 1.6]),
    m('cabin.position', 'Cabin fore/aft', -1.5, 1.5, 0),
    choice('cabin.roofAnchor', 'Roof anchoring', [['length', 'Legacy roof length'], ['end', 'Independent roof end']], 'length', 'Legacy roof length follows the windscreen header. Independent roof end fixes a position behind the front axle, subject to cabin and tail limits.'),
    m('cabin.roofEnd', 'Roof end from front axle', 0.2, 5.5, 2.2, undefined, 'Independent pin: stays fixed when the windscreen moves. Select Independent roof end.'),
    m('cabin.roofLength', 'Roof length', 0.05, 4.0, 0.85, [0.3, 3.4]),
    mm('cabin.roofCrown', 'Roof arch', 0, 0.3, 0.045),
    mm('cabin.roofCamber', 'Roof crown (sideways)', 0, 0.25, 0.055),
    pct('cabin.roofWidth', 'Roof width', 0.3, 1.3, 0.94, [0.6, 1.1]),
    pct('cabin.roofTaper', 'Roof taper (rear)', -0.2, 0.5, 0.05),
    deg('cabin.tumblehome', 'Tumblehome', -15, 50, 22, [5, 35], 'Inward lean of the side glass'),
    pct('cabin.baseWidth', 'Greenhouse base width', 0.3, 1.0, 0.96, [0.5, 1.0]),
    pct('cabin.bPillar', 'B-pillar position', 0.15, 0.9, 0.55),
    mm('cabin.aPillarWidth', 'A-pillar thickness', 0.02, 0.3, 0.07),
    mm('cabin.bPillarWidth', 'B-pillar thickness', 0.0, 0.35, 0.08),
    mm('cabin.cPillarWidth', 'C-pillar thickness', 0.02, 0.8, 0.12),
    mm('cabin.sideGlassCurve', 'Side glass curvature', -0.03, 0.08, 0.012),
    mm('cabin.windscreenCurve', 'Windscreen bow', -0.05, 0.15, 0.02),
    mm('cabin.cowlRise', 'Cowl rise', -0.05, 0.2, 0.025),
    pct('cabin.headerRadius', 'Header roundness', 0, 1, 0.5),
    flag('cabin.quarterWindow', 'Rear quarter window', true)
  ]),
  ...group('Pillars', [
    m('pillars.a.base', 'A-pillar base position', -0.8, 0.8, 0, undefined, 'Fore/aft offset from the cowl'),
    m('pillars.a.top', 'A-pillar top position / rake', -0.8, 0.8, 0, undefined, 'Fore/aft offset at the roof'),
    mm('pillars.a.thickness', 'A-pillar thickness adjustment', -0.06, 0.3, 0),
    m('pillars.b.base', 'B-pillar base position', -0.8, 0.8, 0),
    m('pillars.b.top', 'B-pillar top position / rake', -0.8, 0.8, 0),
    mm('pillars.b.thickness', 'B-pillar thickness adjustment', -0.08, 0.3, 0),
    m('pillars.c.base', 'C-pillar base position', -0.8, 0.8, 0),
    m('pillars.c.top', 'C-pillar top position / rake', -0.8, 0.8, 0),
    mm('pillars.c.thickness', 'C-pillar thickness adjustment', -0.1, 0.45, 0),
    m('pillars.d.base', 'D-pillar base position', -0.8, 0.8, 0, undefined, 'Used by long-roof wagon, van and SUV bodies'),
    m('pillars.d.top', 'D-pillar top position / rake', -0.8, 0.8, 0),
    mm('pillars.d.thickness', 'D-pillar thickness adjustment', -0.1, 0.45, 0),
    flag('pillars.bPillarless', 'B-pillarless hardtop', false, 'Removes the B-pillar between adjoining side glass'),
    ...(['a', 'b', 'c', 'd'] as const).flatMap((p) =>
      (['L', 'R'] as const).flatMap((side) => [
        adv(m(`pillars.${p}.base${side}`, `${p.toUpperCase()}-pillar ${side} base trim`, -0.5, 0.5, 0)),
        adv(m(`pillars.${p}.top${side}`, `${p.toUpperCase()}-pillar ${side} top trim`, -0.5, 0.5, 0)),
        adv(mm(`pillars.${p}.thickness${side}`, `${p.toUpperCase()}-pillar ${side} thickness trim`, -0.1, 0.2, 0))
      ])
    )
  ]),
  ...group('Engine bay', [
    m('engineBay.hoodLength', 'Hood length / cowl position', -0.8, 1.2, 0, undefined, 'Positive moves the cowl and windscreen base rearward'),
    mm('engineBay.hoodHeightCowl', 'Hood height at cowl', -0.25, 0.5, 0),
    mm('engineBay.hoodHeightFront', 'Hood height at front', -0.25, 0.5, 0),
    m('engineBay.noseLength', 'Nose length adjustment', -0.6, 1.0, 0),
    m('engineBay.frontOverhang', 'Front overhang adjustment', -0.5, 1.0, 0),
    mm('engineBay.bulge', 'Engine-bay hood bulge', -0.1, 0.4, 0)
  ]),
  ...group('Rear', [
    choice('rear.tailType', 'Tail', TAIL_TYPES.map((t) => [t, t[0].toUpperCase() + t.slice(1)] as [string, string]), 'fastback'),
    choice('rear.profile', 'Tail shape solver', [['legacy', 'Legacy (saved shape)'], ['shaped', 'Distinct tail profiles']], 'legacy', 'Enable hatch / kammback / vertical wagon silhouettes and C-pillar slope'),
    { ...deg('rear.hatchAngle', 'C-pillar / hatch angle', 10, 90, 58, undefined, 'Auto follows rear glass; a separate angle rakes the thick outer C-pillar'), auto: true },
    mm('rear.bumperProtrusion', 'Rear bumper protrusion', 0, 0.35, 0, undefined, 'Projects a bumper bar from the rear body shell, independent of installed bumper fixtures; zero preserves the saved rear surface.'),
    mm('rear.bumperThickness', 'Rear bumper thickness', 0.04, 0.4, 0.16, undefined, 'Vertical thickness of the rear shell bumper bar, with creased top and bottom edges; requires nonzero rear bumper protrusion to affect the shape.'),
    deg('rear.windowAngle', 'Rear window angle', 5, 90, 22, [10, 85], 'Measured from horizontal'),
    m('rear.deckHeight', 'Deck height', 0.2, 2.0, 0.76, [0.35, 1.6]),
    m('rear.deckLength', 'Deck length (min)', 0, 2.0, 0.12),
    mm('rear.ducktail', 'Ducktail', -0.05, 0.2, 0.02, [0, 0.1]),
    pct('rear.taper', 'Rear plan taper', 0, 0.5, 0.1, [0, 0.3], 'Boat-tail narrowing toward the tail'),
    m('rear.tailLength', 'Rear taper length', 0.1, 2.0, 0.6),
    mm('rear.tailDrop', 'Deck drop toward tail', -0.1, 0.4, 0.0),
    m('rear.bumperHeight', 'Rear bumper line / bar centre', 0.1, 1.2, 0.36, undefined, 'Rear bumper panel line height above the floor. With nonzero bumper protrusion this also locates the centre of the shell bumper bar.'),
    deg('rear.faceLean', 'Tail face lean', -20, 70, 12),
    deg('rear.chin', 'Rear undercut', -10, 70, 30),
    m('rear.tailHeight', 'Tail tip height', 0.05, 1.6, 0.5, undefined, 'Height of the rear-most point above the floor'),
    pct('rear.bluntness', 'Tail bluntness', 0, 1, 0.75),
    mm('rear.haunch', 'Rear haunch height', -0.08, 0.3, 0.015),
    mm('rear.deckCamber', 'Deck camber', 0, 0.2, 0.03),
    { ...m('rear.bedDepth', 'Bed depth', 0.15, 1.2, 0.48), visible: (v: Values) => v['rear.tailType'] === 'bed' }
  ]),
  ...group('Sides', [
    m('sides.beltline', 'Beltline height', 0.2, 1.8, 0.76, [0.4, 1.2], 'Bottom edge of the side glass, above the floor'),
    mm('sides.beltRise', 'Beltline rise to rear', -0.3, 0.4, 0.04),
    mm('sides.shoulderWidth', 'Shoulder bulge', -0.06, 0.15, 0.015),
    m('sides.shoulderDrop', 'Shoulder line below beltline', 0.0, 0.5, 0.09),
    sharp('sides.shoulderSharpness', 'Shoulder crease', 1.4),
    m('sides.charHeight', 'Character line height', 0.1, 1.4, 0.48),
    mm('sides.charDepth', 'Character line depth', -0.05, 0.08, 0.008),
    sharp('sides.charSharpness', 'Character line crease', 2),
    mm('sides.charRise', 'Character line rise to rear', -0.3, 0.4, 0.05),
    mm('sides.doorCurvature', 'Side curvature', -0.05, 0.3, 0.08, undefined, 'How much the lower side tucks under'),
    m('sides.sillHeight', 'Sill height', 0.04, 0.8, 0.2),
    mm('sides.sillFlare', 'Sill flare', -0.08, 0.15, 0.0),
    mm('sides.sideIntake', 'Side intake depth', 0, 0.25, 0.0, [0, 0.15]),
    m('sides.intakeLength', 'Side intake length', 0.1, 1.5, 0.55),
    mm('sides.waist', 'Waist (coke bottle)', -0.05, 0.15, 0.0),
    mm('sides.tuckUnder', 'Lower tuck-under', -0.05, 0.25, 0.06)
  ]),
  ...group('Arches', [
    mm('arches.flareFront', 'Arch flare front', -0.02, 0.3, 0.012, [0, 0.12]),
    mm('arches.flareRear', 'Arch flare rear', -0.02, 0.3, 0.02, [0, 0.12]),
    choice('arches.shape', 'Arch shape', [['round', 'Round'], ['square', 'Square'], ['flattop', 'Flat top']], 'round'),
    sharp('arches.lipSharpness', 'Arch lip crease', 2.5),
    mm('arches.wheelGap', 'Wheel gap', 0.008, 0.3, 0.035, [0.015, 0.1], 'Gap between tyre top and arch at design ride height'),
    mm('arches.band', 'Arch band', 0.02, 0.35, 0.05),
    adv(mm('arches.wellDepth', 'Well extra height', 0.02, 0.25, 0.06, undefined, 'Room for suspension travel above the tyre')),
    adv(mm('arches.steerClearance', 'Steering clearance', 0, 0.25, 0.07)),
    flag('arches.autoCover', 'Flare to cover wide tyres', true)
  ]),
  ...group('Underbody', [
    mm('under.floorTuck', 'Floor centre raise', -0.05, 0.2, 0.02),
    pct('under.flatness', 'Floor flatness', 0, 1, 0.8),
    m('under.frontLip', 'Front underside rise', 0, 0.6, 0.07),
    deg('under.diffuserAngle', 'Diffuser angle', 0, 30, 5, [0, 18]),
    m('under.diffuserLength', 'Diffuser length', 0, 2.0, 0.55),
    m('under.rearLip', 'Rear underside rise', 0, 0.8, 0.14)
  ]),
  ...group('Details', [
    m('details.cornerFront', 'Front corner radius', 0.02, 1.2, 0.4),
    m('details.cornerRear', 'Rear corner radius', 0.02, 1.2, 0.26),
    { id: 'details.creaseSharpness', label: 'Crease sharpness (all)', min: 0, max: 2, step: 0.05, default: 1 },
    choice('details.windowSurround', 'Window surrounds', [['black', 'Black'], ['chrome', 'Chrome']], 'black'),
    choice('details.bumperFinish', 'Bumper covers', [['paint', 'Body colour'], ['black', 'Unpainted black plastic']], 'paint'),
    { ...mm('details.panelGap', 'Panel gap', 0.001, 0.025, 0.0045, [0.002, 0.008]), step: 0.0005 }, // 0.5 mm steps: the 4.5 mm default must read as 4.5, not 5
    m('details.edgeTop', 'Nose top edge radius', 0.01, 0.5, 0.08),
    m('details.edgeTopRear', 'Tail top edge radius', 0.01, 0.5, 0.08),
    mm('details.grilleDepth', 'Grille recess depth', 0, 0.2, 0.05),
    adv(mm('details.flangeDepth', 'Panel flange depth', 0.004, 0.06, 0.014))
  ]),
  ...group('Style', [
    choice('style.era', 'Era style', [['none', 'Preset'], ['70s', '1970s'], ['90s', '1990s'], ['modern', 'Modern']], 'none', 'Records which era style (creases, corner radii, glass angles, wheel style) was applied on top of the body preset. Use the era buttons on the Body tab to apply one; changing this value alone does not move any geometry.')
  ]),
  ...group('Panels', [
    m('panels.doorFront', 'Door front edge offset', -0.4, 0.4, 0),
    m('panels.doorRear', 'Door rear edge offset', -0.6, 0.6, 0),
    pct('panels.doorBottom', 'Door bottom line', 0, 1, 0.55),
    pct('panels.bumperLineFront', 'Front bumper line', 0, 1, 0.55),
    pct('panels.trunkFace', 'Lid reach down the tail', 0, 1, 0.55),
    flag('panels.frameless', 'Frameless door glass', false, 'Doors end at the beltline; glass stays with the door')
  ])
];

// ---------------------------------------------------------------------------------------------------------------
// Presets: deltas from the defaults (the defaults are the coupe).

const PRESETS: Record<string, Values> = {
  coupe: { 'nose.hoodBulge': 0.08, 'cabin.cowlRise': 0.08 },
  hatchback: {
    'size.length': 4.1, 'size.width': 1.77, 'size.height': 1.32, 'size.wheelbase': 2.58, 'size.frontOverhang': 0.84,
    'size.trackFront': 1.53, 'size.trackRear': 1.52, 'size.rideHeight': 0.14, 'layout.doors': '4',
    'nose.height': 0.42, 'nose.hoodSlope': 9, 'nose.fenderPeak': 0.012, 'nose.faceLean': 24, 'nose.bluntness': 0.62,
    'cabin.windscreenAngle': 30, 'cabin.aPillar': 0.56, 'cabin.roofLength': 1.45, 'cabin.roofCrown': 0.03, 'cabin.tumblehome': 18,
    'cabin.cPillarWidth': 0.2, 'cabin.bPillar': 0.52,
    'rear.tailType': 'hatch', 'rear.windowAngle': 58, 'rear.deckHeight': 0.8, 'rear.deckLength': 0.02, 'rear.faceLean': 4,
    'rear.tailHeight': 0.55, 'rear.bluntness': 0.88, 'rear.bumperHeight': 0.38, 'rear.ducktail': 0.01, 'rear.taper': 0.05,
    'sides.beltline': 0.76, 'sides.beltRise': 0.06, 'sides.charHeight': 0.52, 'sides.sillHeight': 0.2,
    'details.cornerFront': 0.3, 'details.cornerRear': 0.18, 'details.edgeTopRear': 0.05, 'layout.lowerTrim': true
  },
  sedan: {
    'size.length': 4.8, 'size.width': 1.84, 'size.height': 1.3, 'size.wheelbase': 2.84, 'size.frontOverhang': 0.93,
    'size.rideHeight': 0.14, 'layout.doors': '4', 'layout.seatRows': 2,
    'nose.height': 0.4, 'nose.hoodSlope': 5, 'nose.faceLean': 20,
    'cabin.windscreenAngle': 28, 'cabin.aPillar': 0.74, 'cabin.roofLength': 1.05, 'cabin.roofCrown': 0.04, 'cabin.tumblehome': 20,
    'cabin.cPillarWidth': 0.16, 'cabin.bPillar': 0.5,
    'rear.tailType': 'notchback', 'rear.windowAngle': 26, 'rear.deckHeight': 0.82, 'rear.deckLength': 0.42, 'rear.ducktail': 0.015,
    'rear.tailHeight': 0.56, 'rear.bumperHeight': 0.42,
    'sides.beltline': 0.76, 'sides.beltRise': 0.05, 'sides.charHeight': 0.53, 'sides.sillHeight': 0.2
  },
  wagon: {
    'nose.faceLean': 22,
    'size.length': 4.8, 'size.width': 1.84, 'size.height': 1.36, 'size.wheelbase': 2.84, 'size.frontOverhang': 0.93,
    'size.rideHeight': 0.14, 'layout.doors': '4',
    'nose.height': 0.4, 'nose.hoodSlope': 5,
    'cabin.windscreenAngle': 29, 'cabin.aPillar': 0.72, 'cabin.roofLength': 2.15, 'cabin.roofCrown': 0.03, 'cabin.tumblehome': 18,
    'cabin.cPillarWidth': 0.1, 'cabin.bPillar': 0.4, 'cabin.roofTaper': 0.06,
    'rear.tailType': 'wagon', 'rear.windowAngle': 68, 'rear.deckHeight': 0.78, 'rear.deckLength': 0.02, 'rear.faceLean': 6,
    'rear.tailHeight': 0.55, 'rear.bluntness': 0.9, 'rear.bumperHeight': 0.4,
    'sides.beltline': 0.76, 'sides.beltRise': 0.03, 'sides.charHeight': 0.53, 'sides.sillHeight': 0.2,
    'details.cornerRear': 0.16, 'details.edgeTopRear': 0.05
  },
  convertible: {
    'layout.roof': 'open', 'size.height': 1.12, 'size.length': 4.4, 'size.wheelbase': 2.55,
    'cabin.windscreenAngle': 27, 'cabin.aPillar': 0.78, 'cabin.roofLength': 1.1,
    'rear.tailType': 'notchback', 'rear.deckHeight': 0.74, 'rear.deckLength': 0.7, 'rear.windowAngle': 30,
    'sides.beltline': 0.68, 'layout.seatRows': 1, 'nose.hoodSlope': 7, 'cabin.cowlRise': 0.12
  },
  pickup: {
    'size.length': 5.35, 'size.width': 1.98, 'size.height': 1.55, 'size.wheelbase': 3.3, 'size.frontOverhang': 0.92,
    'size.trackFront': 1.68, 'size.trackRear': 1.68, 'size.rideHeight': 0.25, 'layout.doors': '4',
    'nose.height': 0.6, 'nose.hoodSlope': 3, 'nose.bluntness': 0.9, 'nose.faceLean': 6, 'nose.chin': 20, 'nose.fenderPeak': 0.0,
    'nose.hoodCamber': 0.02, 'nose.planTaper': 0.03, 'nose.grilleSize': 0.8, 'nose.length': 0.4,
    'cabin.windscreenAngle': 33, 'cabin.aPillar': 1.0, 'cabin.roofLength': 1.45, 'cabin.roofCrown': 0.02, 'cabin.tumblehome': 10,
    'cabin.cPillarWidth': 0.08, 'cabin.bPillar': 0.5, 'cabin.roofCamber': 0.025,
    'rear.tailType': 'bed', 'rear.deckHeight': 0.96, 'rear.bedDepth': 0.5, 'rear.taper': 0.0, 'rear.faceLean': 0,
    'rear.bluntness': 1, 'rear.tailHeight': 0.6, 'rear.bumperHeight': 0.3, 'rear.ducktail': 0,
    'sides.beltline': 0.96, 'sides.beltRise': 0, 'sides.charHeight': 0.61, 'sides.sillHeight': 0.21, 'sides.shoulderDrop': 0.12,
    'sides.doorCurvature': 0.02, 'sides.tuckUnder': 0.02, 'sides.charRise': 0,
    'arches.shape': 'flattop', 'arches.flareFront': 0.03, 'arches.flareRear': 0.03, 'arches.wheelGap': 0.06,
    'under.frontLip': 0.12, 'under.diffuserAngle': 0, 'under.rearLip': 0.16,
    'details.cornerFront': 0.14, 'details.cornerRear': 0.06, 'details.edgeTop': 0.06, 'details.edgeTopRear': 0.03,
    'layout.lowerTrim': true
  },
  van: {
    'size.length': 5.0, 'size.width': 1.96, 'size.height': 1.85, 'size.wheelbase': 3.25, 'size.frontOverhang': 0.95,
    'size.trackFront': 1.68, 'size.trackRear': 1.68, 'size.rideHeight': 0.17, 'layout.doors': '4', 'layout.seatRows': 3,
    'nose.height': 0.5, 'nose.hoodSlope': 30, 'nose.bluntness': 0.8, 'nose.faceLean': 30, 'nose.fenderPeak': 0.0,
    'nose.length': 0.5, 'nose.planTaper': 0.06,
    'cabin.windscreenAngle': 44, 'cabin.aPillar': 0.25, 'cabin.roofLength': 3.4, 'cabin.roofCrown': 0.02, 'cabin.tumblehome': 6,
    'cabin.cPillarWidth': 0.1, 'cabin.bPillar': 0.22, 'cabin.roofCamber': 0.03, 'cabin.headerRadius': 0.7,
    'rear.tailType': 'box', 'rear.windowAngle': 86, 'rear.deckHeight': 0.93, 'rear.deckLength': 0, 'rear.faceLean': 0,
    'rear.bluntness': 1, 'rear.tailHeight': 0.8, 'rear.taper': 0.0, 'rear.bumperHeight': 0.32,
    'sides.beltline': 0.9, 'sides.beltRise': 0, 'sides.charHeight': 0.56, 'sides.sillHeight': 0.19, 'sides.doorCurvature': 0.02,
    'sides.charRise': 0, 'sides.shoulderDrop': 0.15, 'sides.tuckUnder': 0.02,
    'arches.wheelGap': 0.05, 'details.cornerFront': 0.3, 'details.cornerRear': 0.08, 'details.edgeTopRear': 0.06,
    'details.edgeTop': 0.15, 'layout.lowerTrim': true, 'under.rearLip': 0.1
  },
  suv: {
    'details.edgeTop': 0.06,
    'size.length': 4.75, 'size.width': 1.93, 'size.height': 1.48, 'size.wheelbase': 2.86, 'size.frontOverhang': 0.92,
    'size.trackFront': 1.65, 'size.trackRear': 1.65, 'size.rideHeight': 0.21, 'layout.doors': '4',
    'nose.height': 0.6, 'nose.hoodSlope': 4, 'nose.bluntness': 0.75, 'nose.faceLean': 16, 'nose.fenderPeak': 0.02,
    'cabin.windscreenAngle': 31, 'cabin.aPillar': 0.72, 'cabin.roofLength': 1.95, 'cabin.roofCrown': 0.03, 'cabin.tumblehome': 15,
    'cabin.cPillarWidth': 0.2, 'cabin.bPillar': 0.47,
    'rear.tailType': 'wagon', 'rear.windowAngle': 62, 'rear.deckHeight': 0.92, 'rear.deckLength': 0.02, 'rear.faceLean': 8,
    'rear.tailHeight': 0.65, 'rear.bluntness': 0.85, 'rear.bumperHeight': 0.38,
    'sides.beltline': 0.88, 'sides.beltRise': 0.04, 'sides.charHeight': 0.56, 'sides.sillHeight': 0.22,
    'arches.flareFront': 0.03, 'arches.flareRear': 0.035, 'arches.wheelGap': 0.05, 'arches.shape': 'square',
    'details.cornerRear': 0.15, 'layout.lowerTrim': true, 'under.frontLip': 0.14
  },
  supercar: {
    'size.length': 4.55, 'size.width': 2.0, 'size.height': 1.03, 'size.wheelbase': 2.7, 'size.frontOverhang': 1.0,
    'size.trackFront': 1.68, 'size.trackRear': 1.65, 'size.rideHeight': 0.1, 'layout.enginePlacement': 'mid', 'layout.seatRows': 1,
    'layout.doorStyle': 'scissor', 'size.rearWidth': 1.03,
    'nose.height': 0.18, 'nose.hoodSlope': 14, 'nose.bluntness': 0.3, 'nose.faceLean': 50, 'nose.fenderPeak': 0.07, 'nose.length': 1.0,
    'nose.planTaper': 0.16, 'nose.hoodCamber': 0.03, 'nose.splitter': 0.03, 'nose.grilleSize': 0.25,
    'cabin.windscreenAngle': 21, 'cabin.aPillar': 0.35, 'cabin.roofLength': 0.55, 'cabin.roofCrown': 0.03, 'cabin.tumblehome': 30,
    'cabin.cPillarWidth': 0.3, 'cabin.baseWidth': 0.86, 'cabin.roofWidth': 0.92, 'cabin.quarterWindow': false,
    'rear.tailType': 'fastback', 'rear.windowAngle': 11, 'rear.deckHeight': 0.66, 'rear.deckLength': 0.3, 'rear.ducktail': 0.03,
    'rear.haunch': 0.07, 'rear.tailHeight': 0.42, 'rear.bluntness': 0.8, 'rear.faceLean': -5, 'rear.taper': 0.06,
    'sides.beltline': 0.63, 'sides.beltRise': 0.08, 'sides.charHeight': 0.36, 'sides.sillHeight': 0.15,
    'sides.sideIntake': 0.09, 'sides.intakeLength': 0.6, 'sides.doorCurvature': 0.09, 'sides.waist': 0.04,
    'arches.flareFront': 0.03, 'arches.flareRear': 0.06, 'arches.wheelGap': 0.025,
    'under.diffuserAngle': 10, 'under.diffuserLength': 0.8, 'under.frontLip': 0.05,
    'details.cornerFront': 0.4, 'details.cornerRear': 0.2, 'details.edgeTop': 0.12
  },
  prototype: {
    'size.length': 4.95, 'size.width': 2.0, 'size.height': 1.07, 'size.wheelbase': 3.05, 'size.frontOverhang': 1.0,
    'size.trackFront': 1.65, 'size.trackRear': 1.62, 'size.rideHeight': 0.07, 'layout.enginePlacement': 'mid',
    'layout.seatRows': 1, 'layout.doorStyle': 'gullwing',
    'nose.height': 0.08, 'nose.hoodSlope': 11, 'nose.bluntness': 0.2, 'nose.faceLean': 62, 'nose.fenderPeak': 0.15, 'nose.length': 1.1,
    'nose.planTaper': 0.18, 'nose.hoodCamber': 0.0, 'nose.splitter': 0.06, 'nose.grilleSize': 0.06, 'nose.hoodBulge': 0.02,
    'cabin.windscreenAngle': 20, 'cabin.aPillar': 0.45, 'cabin.roofLength': 0.6, 'cabin.roofCrown': 0.03, 'cabin.tumblehome': 24,
    'cabin.baseWidth': 0.64, 'cabin.roofWidth': 0.97, 'cabin.cPillarWidth': 0.12, 'cabin.quarterWindow': false, 'cabin.roofCamber': 0.06,
    'rear.tailType': 'fastback', 'rear.windowAngle': 9, 'rear.deckHeight': 0.7, 'rear.deckLength': 0.6, 'rear.ducktail': 0.01,
    'rear.haunch': 0.16, 'rear.tailHeight': 0.6, 'rear.bluntness': 0.95, 'rear.faceLean': 0, 'rear.taper': 0.04,
    'sides.beltline': 0.58, 'sides.beltRise': 0.1, 'sides.charHeight': 0.31, 'sides.sillHeight': 0.13, 'sides.shoulderDrop': 0.12,
    'sides.sideIntake': 0.12, 'sides.intakeLength': 0.8, 'sides.doorCurvature': 0.14, 'sides.waist': 0.08,
    'arches.flareFront': 0.02, 'arches.flareRear': 0.03, 'arches.wheelGap': 0.02, 'arches.band': 0.09,
    'under.diffuserAngle': 12, 'under.diffuserLength': 1.0, 'under.frontLip': 0.03, 'under.rearLip': 0.2,
    'details.cornerFront': 0.75, 'details.cornerRear': 0.1, 'details.edgeTop': 0.12, 'details.edgeTopRear': 0.03
  },
  formula: {
    'layout.wheels': 'open', 'layout.roof': 'open', 'layout.driverSide': 'centre', 'layout.doors': 'none',
    'layout.seatRows': 1, 'layout.enginePlacement': 'mid',
    'size.length': 4.5, 'size.width': 1.2, 'size.height': 0.78, 'size.wheelbase': 2.9,
    'size.frontOverhang': 0.85, 'size.trackFront': 1.75, 'size.trackRear': 1.7, 'size.rideHeight': 0.09,
    'nose.planTaper': 0.8, 'nose.length': 1.65, 'nose.height': 0.18, 'nose.hoodSlope': 9,
    'nose.fenderPeak': 0, 'nose.hoodBulge': 0, 'nose.grilleSize': 0, 'nose.intakeSize': 0,
    'cabin.aPillar': 0.65, 'cabin.windscreenAngle': 65, 'cabin.roofLength': 0.8,
    'sides.beltline': 0.5, 'sides.charHeight': 0.24, 'sides.sillHeight': 0.12, 'sides.sideIntake': 0.05,
    'rear.deckHeight': 0.82, 'rear.tailType': 'fastback', 'rear.haunch': 0, 'rear.tailHeight': 0.3,
    'rear.taper': 0.5, 'rear.tailLength': 1.3, 'rear.tailDrop': 0.4, 'rear.deckLength': 0.2, 'rear.bluntness': 0.3,
    'under.diffuserAngle': 4, 'under.frontLip': 0.03
  },
  buggy: {
    'layout.wheels': 'open', 'layout.roof': 'open', 'layout.doors': 'none', 'layout.seatRows': 1, 'layout.enginePlacement': 'rear',
    'size.length': 3.65, 'size.width': 1.3, 'size.height': 1.05, 'size.wheelbase': 2.25,
    'size.frontOverhang': 0.6, 'size.trackFront': 1.85, 'size.trackRear': 1.85, 'size.rideHeight': 0.3,
    'cabin.aPillar': 0.4, 'cabin.roofLength': 1.05, 'cabin.windscreenAngle': 65,
    'nose.hoodSlope': 14, 'nose.height': 0.3, 'nose.fenderPeak': 0,
    'sides.beltline': 0.55, 'sides.charHeight': 0.3, 'rear.deckHeight': 0.7, 'rear.tailType': 'notchback',
    'under.diffuserAngle': 0, 'under.frontLip': 0.08
  },
  hotrod: {
    'layout.wheels': 'cycle_fenders', 'layout.seatRows': 1, 'layout.enginePlacement': 'front',
    'size.length': 4.4, 'size.width': 1.25, 'size.height': 1.08, 'size.wheelbase': 2.85,
    'size.frontOverhang': 0.65, 'size.trackFront': 1.8, 'size.trackRear': 1.8, 'size.rideHeight': 0.16,
    'cabin.aPillar': 1.15, 'cabin.windscreenAngle': 75, 'cabin.roofLength': 0.8,
    'nose.planTaper': 0.34, 'nose.hoodSlope': 2, 'nose.height': 0.5, 'nose.faceLean': 5,
    'sides.beltline': 0.65, 'sides.charHeight': 0.35, 'rear.deckHeight': 0.6, 'rear.tailType': 'notchback'
  },
  roadster_cycle: {
    'layout.wheels': 'cycle_fenders', 'layout.roof': 'open', 'layout.doors': 'none', 'layout.seatRows': 1,
    'size.length': 3.65, 'size.width': 1.2, 'size.height': 0.98, 'size.wheelbase': 2.4,
    'size.frontOverhang': 0.65, 'size.trackFront': 1.7, 'size.trackRear': 1.7, 'size.rideHeight': 0.13,
    'cabin.aPillar': 0.85, 'cabin.roofLength': 0.85, 'cabin.windscreenAngle': 72,
    'nose.planTaper': 0.36, 'nose.hoodSlope': 3, 'nose.height': 0.38, 'nose.faceLean': 5,
    'engineBay.hoodHeightFront': 0.02, 'engineBay.hoodHeightCowl': 0.06, 'engineBay.bulge': 0.1,
    'sides.beltline': 0.57, 'sides.charHeight': 0.3, 'sides.sillHeight': 0.15,
    'rear.deckHeight': 0.55, 'rear.tailType': 'notchback', 'under.diffuserAngle': 0
  },
  kei: {
    'layout.seatRows': 1,
    'size.length': 3.39, 'size.width': 1.47, 'size.height': 1.5, 'size.wheelbase': 2.45, 'size.frontOverhang': 0.5,
    'size.trackFront': 1.3, 'size.trackRear': 1.3, 'size.rideHeight': 0.15, 'layout.doors': '4',
    'nose.height': 0.42, 'nose.hoodSlope': 22, 'nose.bluntness': 0.8, 'nose.faceLean': 30, 'nose.length': 0.35, 'nose.fenderPeak': 0.0,
    'nose.planTaper': 0.05,
    'cabin.windscreenAngle': 38, 'cabin.aPillar': 0.32, 'cabin.roofLength': 1.75, 'cabin.roofCrown': 0.02, 'cabin.tumblehome': 8,
    'cabin.cPillarWidth': 0.12, 'cabin.bPillar': 0.45, 'cabin.headerRadius': 0.7,
    'rear.tailType': 'hatch', 'rear.windowAngle': 82, 'rear.deckHeight': 0.8, 'rear.deckLength': 0, 'rear.faceLean': 2,
    'rear.bluntness': 1, 'rear.tailHeight': 0.5, 'rear.taper': 0.0, 'rear.bumperHeight': 0.3,
    'sides.beltline': 0.8, 'sides.beltRise': 0.0, 'sides.charHeight': 0.54, 'sides.sillHeight': 0.19, 'sides.doorCurvature': 0.02,
    'sides.charRise': 0, 'sides.shoulderWidth': 0.005, 'sides.tuckUnder': 0.02,
    'arches.wheelGap': 0.04, 'details.cornerFront': 0.2, 'details.cornerRear': 0.1, 'details.edgeTop': 0.12, 'details.edgeTopRear': 0.05
  },
  minibus: {
    'size.length': 5.4, 'size.width': 2.0, 'size.height': 2.1, 'size.wheelbase': 3.4, 'size.frontOverhang': 0.85,
    'size.trackFront': 1.7, 'size.trackRear': 1.7, 'size.rideHeight': 0.19, 'layout.doors': '4', 'layout.seatRows': 3,
    'nose.height': 0.55, 'nose.hoodSlope': 30, 'nose.bluntness': 0.95, 'nose.faceLean': 12, 'nose.fenderPeak': 0.0,
    'nose.length': 0.4, 'nose.planTaper': 0.02, 'nose.chin': 15, 'nose.hoodBulge': 0.0, 'nose.hoodCamber': 0.01,
    'cabin.windscreenAngle': 58, 'cabin.aPillar': 0.1, 'cabin.roofLength': 4.0, 'cabin.roofCrown': 0.015, 'cabin.tumblehome': 4,
    'cabin.cPillarWidth': 0.1, 'cabin.bPillar': 0.2, 'cabin.roofCamber': 0.02, 'cabin.headerRadius': 0.6, 'cabin.roofWidth': 0.97,
    'rear.tailType': 'box', 'rear.windowAngle': 88, 'rear.deckHeight': 1.0, 'rear.deckLength': 0, 'rear.faceLean': 0,
    'rear.bluntness': 1, 'rear.tailHeight': 0.9, 'rear.taper': 0.0, 'rear.bumperHeight': 0.34, 'rear.ducktail': 0,
    'sides.beltline': 1.0, 'sides.beltRise': 0, 'sides.charHeight': 0.6, 'sides.sillHeight': 0.2, 'sides.doorCurvature': 0.01,
    'sides.charRise': 0, 'sides.shoulderDrop': 0.2, 'sides.tuckUnder': 0.01,
    'arches.wheelGap': 0.05, 'details.cornerFront': 0.12, 'details.cornerRear': 0.06, 'details.edgeTopRear': 0.05,
    'details.edgeTop': 0.1, 'layout.lowerTrim': true, 'under.rearLip': 0.1, 'under.diffuserAngle': 0
  },
  cabover_truck: {
    'size.length': 5.3, 'size.width': 1.9, 'size.height': 2.1, 'size.wheelbase': 3.0, 'size.frontOverhang': 0.45,
    'size.trackFront': 1.62, 'size.trackRear': 1.6, 'size.rideHeight': 0.25, 'layout.doors': '2', 'layout.seatRows': 1,
    'nose.height': 0.75, 'nose.hoodSlope': 6, 'nose.bluntness': 1, 'nose.faceLean': 4, 'nose.fenderPeak': 0.0,
    'nose.length': 0.3, 'nose.planTaper': 0.0, 'nose.chin': 8, 'nose.hoodBulge': 0.0, 'nose.hoodCamber': 0.0, 'nose.grilleSize': 0.7,
    'cabin.windscreenAngle': 74, 'cabin.aPillar': 0.15, 'cabin.roofLength': 1.15, 'cabin.roofCrown': 0.01, 'cabin.tumblehome': 3,
    'cabin.cPillarWidth': 0.2, 'cabin.bPillar': 0.5, 'cabin.roofCamber': 0.02, 'cabin.headerRadius': 0.35, 'cabin.quarterWindow': false,
    'rear.tailType': 'bed', 'rear.windowAngle': 88, 'rear.deckHeight': 1.0, 'rear.bedDepth': 0.65, 'rear.deckLength': 0, 'rear.faceLean': 0,
    'rear.bluntness': 1, 'rear.tailHeight': 0.8, 'rear.taper': 0.0, 'rear.bumperHeight': 0.5, 'rear.ducktail': 0,
    'sides.beltline': 1.18, 'sides.beltRise': 0, 'sides.charHeight': 0.8, 'sides.sillHeight': 0.28, 'sides.doorCurvature': 0.0,
    'sides.charRise': 0, 'sides.shoulderDrop': 0.2, 'sides.tuckUnder': 0.0, 'sides.shoulderWidth': 0.0,
    'arches.shape': 'square', 'arches.wheelGap': 0.07, 'arches.flareFront': 0.01, 'arches.flareRear': 0.03,
    'details.cornerFront': 0.1, 'details.cornerRear': 0.04, 'details.edgeTop': 0.05, 'details.edgeTopRear': 0.03,
    'under.frontLip': 0.15, 'under.rearLip': 0.2, 'under.diffuserAngle': 0, 'layout.lowerTrim': true
  },
  muscle: {
    'size.length': 4.85, 'size.width': 1.9, 'size.height': 1.2, 'size.wheelbase': 2.76, 'size.frontOverhang': 0.95,
    'size.trackFront': 1.58, 'size.trackRear': 1.6, 'size.rideHeight': 0.14, 'size.rake': 0.8, 'layout.doors': '2',
    'nose.height': 0.5, 'nose.hoodSlope': 3, 'nose.bluntness': 0.8, 'nose.faceLean': 12, 'nose.fenderPeak': 0.05, 'nose.length': 0.5,
    'nose.hoodBulge': 0.09, 'nose.hoodCamber': 0.03, 'nose.grilleSize': 0.7, 'nose.planTaper': 0.06,
    'cabin.windscreenAngle': 33, 'cabin.aPillar': 1.15, 'cabin.roofLength': 0.95, 'cabin.roofCrown': 0.03, 'cabin.tumblehome': 20,
    'cabin.cPillarWidth': 0.28, 'cabin.bPillar': 0.5, 'cabin.cowlRise': 0.06, 'cabin.baseWidth': 0.94,
    'rear.tailType': 'notchback', 'rear.windowAngle': 27, 'rear.deckHeight': 0.88, 'rear.deckLength': 0.45, 'rear.ducktail': 0.045,
    'rear.tailHeight': 0.62, 'rear.bumperHeight': 0.4, 'rear.bluntness': 0.9, 'rear.haunch': 0.05, 'rear.faceLean': 5,
    'sides.beltline': 0.8, 'sides.beltRise': 0.08, 'sides.charHeight': 0.52, 'sides.sillHeight': 0.2, 'sides.waist': 0.03,
    'sides.shoulderWidth': 0.03,
    'arches.flareFront': 0.03, 'arches.flareRear': 0.05, 'arches.wheelGap': 0.04,
    'details.cornerFront': 0.2, 'details.cornerRear': 0.16, 'details.edgeTop': 0.05, 'details.edgeTopRear': 0.05,
    'under.diffuserAngle': 0
  },
  roadster: {
    'size.length': 4.0, 'size.width': 1.76, 'size.height': 1.02, 'size.wheelbase': 2.4, 'size.frontOverhang': 0.85,
    'size.trackFront': 1.5, 'size.trackRear': 1.52, 'size.rideHeight': 0.12, 'layout.roof': 'open', 'layout.seatRows': 1,
    'nose.height': 0.36, 'nose.hoodSlope': 8, 'nose.bluntness': 0.35, 'nose.faceLean': 36, 'nose.fenderPeak': 0.045,
    'nose.hoodBulge': 0.09, 'engineBay.bulge': 0.06, 'engineBay.hoodHeightCowl': 0.04, 'nose.length': 0.8, 'nose.grilleSize': 0.4, 'nose.planTaper': 0.12,
    'cabin.windscreenAngle': 28, 'cabin.aPillar': 0.85, 'cabin.roofLength': 0.6, 'cabin.cowlRise': 0.1, 'cabin.tumblehome': 28,
    'cabin.quarterWindow': false,
    'rear.tailType': 'notchback', 'rear.windowAngle': 20, 'rear.deckHeight': 0.72, 'rear.deckLength': 0.75, 'rear.ducktail': 0.03,
    'rear.tailHeight': 0.5, 'rear.bluntness': 0.65, 'rear.bumperHeight': 0.38, 'rear.haunch': 0.05, 'rear.taper': 0.12,
    'sides.beltline': 0.64, 'sides.beltRise': 0.03, 'sides.charHeight': 0.4, 'sides.sillHeight': 0.17, 'sides.doorCurvature': 0.1,
    'sides.shoulderWidth': 0.03,
    'arches.flareFront': 0.025, 'arches.flareRear': 0.035, 'arches.wheelGap': 0.03,
    'details.cornerFront': 0.4, 'details.cornerRear': 0.3, 'details.edgeTop': 0.1, 'under.diffuserAngle': 4
  },
  shooting_brake: {
    'size.length': 4.65, 'size.width': 1.86, 'size.height': 1.28, 'size.wheelbase': 2.75, 'size.frontOverhang': 0.95,
    'size.trackFront': 1.6, 'size.trackRear': 1.62, 'size.rideHeight': 0.13, 'layout.doors': '2',
    'nose.height': 0.4, 'nose.hoodSlope': 5, 'nose.faceLean': 26, 'nose.bluntness': 0.4, 'nose.length': 0.9, 'nose.hoodBulge': 0.06,
    'cabin.windscreenAngle': 25, 'cabin.aPillar': 0.95, 'cabin.roofLength': 1.9, 'cabin.roofCrown': 0.03, 'cabin.tumblehome': 24,
    'cabin.cPillarWidth': 0.18, 'cabin.bPillar': 0.45, 'cabin.cowlRise': 0.06, 'cabin.roofTaper': 0.12,
    'rear.tailType': 'wagon', 'rear.windowAngle': 42, 'rear.deckHeight': 0.8, 'rear.deckLength': 0.02, 'rear.faceLean': 8,
    'rear.tailHeight': 0.56, 'rear.bluntness': 0.85, 'rear.bumperHeight': 0.4, 'rear.haunch': 0.04, 'rear.taper': 0.1,
    'sides.beltline': 0.73, 'sides.beltRise': 0.07, 'sides.charHeight': 0.5, 'sides.sillHeight': 0.19, 'sides.shoulderWidth': 0.03,
    'arches.flareFront': 0.02, 'arches.flareRear': 0.035, 'arches.wheelGap': 0.03,
    'details.cornerRear': 0.18, 'details.edgeTopRear': 0.05, 'under.diffuserAngle': 6
  },
  offroader: {
    'size.length': 4.25, 'size.width': 1.82, 'size.height': 1.5, 'size.wheelbase': 2.65, 'size.frontOverhang': 0.62,
    'size.trackFront': 1.58, 'size.trackRear': 1.58, 'size.rideHeight': 0.25, 'layout.doors': '2',
    'nose.height': 0.72, 'nose.hoodSlope': 2, 'nose.bluntness': 1, 'nose.faceLean': 3, 'nose.fenderPeak': 0.06, 'nose.length': 0.3,
    'nose.hoodBulge': 0.03, 'nose.hoodCamber': 0.015, 'nose.grilleSize': 0.8, 'nose.planTaper': 0.0, 'nose.chin': 6, 'nose.intakeSize': 0.2,
    'cabin.windscreenAngle': 52, 'cabin.aPillar': 0.45, 'cabin.roofLength': 1.9, 'cabin.roofCrown': 0.01, 'cabin.tumblehome': 5,
    'cabin.cPillarWidth': 0.14, 'cabin.bPillar': 0.5, 'cabin.roofCamber': 0.01, 'cabin.headerRadius': 0.2,
    'rear.tailType': 'box', 'rear.windowAngle': 84, 'rear.deckHeight': 1.0, 'rear.deckLength': 0, 'rear.faceLean': 0,
    'rear.bluntness': 1, 'rear.tailHeight': 0.65, 'rear.taper': 0.0, 'rear.bumperHeight': 0.5, 'rear.ducktail': 0,
    'sides.beltline': 0.98, 'sides.beltRise': 0, 'sides.charHeight': 0.62, 'sides.sillHeight': 0.22, 'sides.doorCurvature': 0.02,
    'sides.charRise': 0, 'sides.shoulderDrop': 0.14, 'sides.tuckUnder': 0.02, 'sides.shoulderWidth': 0.0,
    'arches.shape': 'square', 'arches.wheelGap': 0.08, 'arches.flareFront': 0.05, 'arches.flareRear': 0.05, 'arches.band': 0.07,
    'details.cornerFront': 0.1, 'details.cornerRear': 0.06, 'details.edgeTop': 0.04, 'details.edgeTopRear': 0.03,
    'under.frontLip': 0.3, 'under.rearLip': 0.35, 'under.diffuserAngle': 0, 'layout.lowerTrim': true
  },
  limousine: {
    'size.length': 6.4, 'size.width': 1.9, 'size.height': 1.3, 'size.wheelbase': 4.4, 'size.frontOverhang': 0.95,
    'size.trackFront': 1.62, 'size.trackRear': 1.62, 'size.rideHeight': 0.14, 'layout.doors': '4', 'layout.seatRows': 3,
    'nose.height': 0.42, 'nose.hoodSlope': 4, 'nose.faceLean': 18, 'nose.bluntness': 0.6,
    'cabin.windscreenAngle': 28, 'cabin.aPillar': 0.9, 'cabin.roofLength': 2.65, 'cabin.roofCrown': 0.03, 'cabin.tumblehome': 18,
    'cabin.cPillarWidth': 0.18, 'cabin.bPillar': 0.35, 'cabin.roofTaper': 0.03,
    'rear.tailType': 'notchback', 'rear.windowAngle': 28, 'rear.deckHeight': 0.84, 'rear.deckLength': 0.5, 'rear.ducktail': 0.015,
    'rear.tailHeight': 0.58, 'rear.bumperHeight': 0.44,
    'sides.beltline': 0.8, 'sides.beltRise': 0.02, 'sides.charHeight': 0.55, 'sides.sillHeight': 0.2,
    'arches.wheelGap': 0.04, 'details.edgeTopRear': 0.05, 'layout.twoToneRoof': false
  },
  microcar: {
    'size.length': 2.75, 'size.width': 1.5, 'size.height': 1.4, 'size.wheelbase': 1.85, 'size.frontOverhang': 0.45,
    'size.trackFront': 1.3, 'size.trackRear': 1.3, 'size.rideHeight': 0.14, 'layout.doors': '2', 'layout.seatRows': 1,
    'nose.height': 0.45, 'nose.hoodSlope': 20, 'nose.bluntness': 0.85, 'nose.faceLean': 24, 'nose.length': 0.3, 'nose.fenderPeak': 0.0,
    'nose.planTaper': 0.04, 'nose.hoodBulge': 0.0,
    'cabin.windscreenAngle': 40, 'cabin.aPillar': 0.15, 'cabin.roofLength': 1.1, 'cabin.roofCrown': 0.02, 'cabin.tumblehome': 12,
    'cabin.cPillarWidth': 0.14, 'cabin.bPillar': 0.5, 'cabin.headerRadius': 0.8, 'cabin.quarterWindow': false,
    'rear.tailType': 'hatch', 'rear.windowAngle': 78, 'rear.deckHeight': 0.8, 'rear.deckLength': 0, 'rear.faceLean': 2,
    'rear.bluntness': 1, 'rear.tailHeight': 0.5, 'rear.taper': 0.04, 'rear.bumperHeight': 0.3,
    'sides.beltline': 0.8, 'sides.beltRise': 0, 'sides.charHeight': 0.5, 'sides.sillHeight': 0.19, 'sides.doorCurvature': 0.04,
    'sides.charRise': 0, 'sides.shoulderWidth': 0.01, 'sides.tuckUnder': 0.03,
    'arches.wheelGap': 0.04, 'details.cornerFront': 0.3, 'details.cornerRear': 0.25, 'details.edgeTop': 0.15, 'details.edgeTopRear': 0.1
  },
  hot_hatch: {
    'size.length': 4.1, 'size.width': 1.82, 'size.height': 1.25, 'size.wheelbase': 2.58, 'size.frontOverhang': 0.84,
    'size.trackFront': 1.62, 'size.trackRear': 1.6, 'size.rideHeight': 0.1, 'layout.doors': '2',
    'nose.height': 0.4, 'nose.hoodSlope': 9, 'nose.fenderPeak': 0.04, 'nose.faceLean': 28, 'nose.bluntness': 0.55, 'nose.splitter': 0.04,
    'nose.intakeSize': 0.8, 'nose.hoodBulge': 0.06,
    'cabin.windscreenAngle': 30, 'cabin.aPillar': 0.56, 'cabin.roofLength': 1.4, 'cabin.roofCrown': 0.03, 'cabin.tumblehome': 20,
    'cabin.cPillarWidth': 0.22, 'cabin.bPillar': 0.5, 'cabin.roofTaper': 0.1,
    'rear.tailType': 'hatch', 'rear.windowAngle': 52, 'rear.deckHeight': 0.8, 'rear.deckLength': 0.02, 'rear.faceLean': 6,
    'rear.tailHeight': 0.5, 'rear.bluntness': 0.88, 'rear.bumperHeight': 0.36, 'rear.ducktail': 0.03, 'rear.haunch': 0.03,
    'sides.beltline': 0.76, 'sides.beltRise': 0.08, 'sides.charHeight': 0.5, 'sides.sillHeight': 0.17, 'sides.shoulderWidth': 0.03,
    'sides.sideIntake': 0.0, 'sides.waist': 0.01,
    'arches.flareFront': 0.085, 'arches.flareRear': 0.11, 'arches.wheelGap': 0.022, 'arches.lipSharpness': 3.2, 'arches.band': 0.07,
    'under.diffuserAngle': 9, 'under.diffuserLength': 0.5,
    'details.cornerFront': 0.3, 'details.cornerRear': 0.2, 'details.edgeTopRear': 0.05
  },
  coupe_utility: {
    'size.length': 5.0, 'size.width': 1.88, 'size.height': 1.32, 'size.wheelbase': 2.95, 'size.frontOverhang': 0.92,
    'size.trackFront': 1.6, 'size.trackRear': 1.62, 'size.rideHeight': 0.14, 'layout.doors': '2', 'layout.seatRows': 1,
    'nose.height': 0.45, 'nose.hoodSlope': 4, 'nose.faceLean': 20, 'nose.bluntness': 0.6, 'nose.hoodBulge': 0.06, 'nose.length': 0.6,
    'cabin.windscreenAngle': 29, 'cabin.aPillar': 0.8, 'cabin.roofLength': 1.1, 'cabin.roofCrown': 0.03, 'cabin.tumblehome': 20,
    'cabin.cPillarWidth': 0.12, 'cabin.bPillar': 0.5, 'cabin.cowlRise': 0.05,
    'rear.tailType': 'bed', 'rear.deckHeight': 0.8, 'rear.bedDepth': 0.4, 'rear.deckLength': 0, 'rear.faceLean': 0, 'rear.windowAngle': 80,
    'rear.bluntness': 1, 'rear.tailHeight': 0.55, 'rear.bumperHeight': 0.38, 'rear.taper': 0.02, 'rear.ducktail': 0,
    'sides.beltline': 0.76, 'sides.beltRise': 0.0, 'sides.charHeight': 0.5, 'sides.sillHeight': 0.2, 'sides.shoulderDrop': 0.1,
    'arches.flareRear': 0.03, 'arches.wheelGap': 0.04,
    'details.cornerRear': 0.08, 'details.edgeTopRear': 0.04
  }
};

export function bodyPreset(type: string): Values {
  const base: Values = {};
  for (const d of bodyParamDefs) base[d.id] = d.kind === 'number' && d.auto ? 'auto' : d.default;
  return { ...base, 'details.windowSurround': ['muscle', 'limousine', 'hotrod'].includes(type) ? 'chrome' : 'black', ...(PRESETS[type] ?? {}) };
}
