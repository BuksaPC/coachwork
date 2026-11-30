/**
 * Which part of the body a setting changes, so hovering or dragging a control can tint that area blue in the viewport.
 * Regions are fractions of the body bounds: u runs 0 (nose) to 1 (tail), h 0 (floor) to 1 (roof), and `side` limits the tint
 * to the outer flanks ('outer') or the centreline ('centre'). Pure data: the scene turns it into a shader tint (no rebuild).
 */
import { Store } from '../state/store';

export interface Region {
  u: [number, number];
  h: [number, number];
  side?: 'both' | 'outer' | 'centre';
}
export type RegionSet = Region[];

const ALL: Region = { u: [0, 1], h: [0, 1] };
const NOSE: Region = { u: [0, 0.3], h: [0.12, 0.72] };
const HOOD: Region = { u: [0.02, 0.42], h: [0.5, 0.82] };
const CABIN: Region = { u: [0.26, 0.8], h: [0.58, 1] };
const TAIL: Region = { u: [0.74, 1], h: [0.12, 0.8] };
const SIDES: Region = { u: [0.1, 0.9], h: [0.1, 0.78], side: 'outer' };
const FRONT_ARCH: Region = { u: [0.1, 0.34], h: [0, 0.55], side: 'outer' };
const REAR_ARCH: Region = { u: [0.66, 0.9], h: [0, 0.55], side: 'outer' };

/** Non-parameter sculpt controls (focus id 'sculpt:fair' etc.). */
const SCULPT_REGIONS: Record<string, RegionSet> = { fair: [ALL], pillars: [CABIN], clear: [ALL] };

/** Exact ids first, then the first matching prefix. */
const EXACT: Record<string, RegionSet> = {
  'size.length': [ALL], 'size.width': [{ u: [0, 1], h: [0, 1], side: 'outer' }], 'size.height': [{ u: [0.2, 0.85], h: [0.6, 1] }],
  'size.wheelbase': [{ u: [0.18, 0.82], h: [0, 0.5] }], 'size.frontOverhang': [{ u: [0, 0.2], h: [0, 0.75] }],
  'size.trackFront': [FRONT_ARCH], 'size.trackRear': [REAR_ARCH], 'size.rideHeight': [{ u: [0, 1], h: [0, 0.2] }],
  'size.rake': [ALL], 'size.rearWidth': [{ u: [0.6, 1], h: [0, 1], side: 'outer' }],
  'cabin.windscreenAngle': [{ u: [0.24, 0.48], h: [0.55, 1] }], 'cabin.aPillar': [{ u: [0.24, 0.5], h: [0.5, 1] }],
  'cabin.bPillar': [{ u: [0.4, 0.62], h: [0.5, 1] }], 'cabin.bPillarWidth': [{ u: [0.4, 0.62], h: [0.5, 1] }],
  'cabin.cPillarWidth': [{ u: [0.58, 0.82], h: [0.5, 1] }], 'cabin.cPillarRake': [{ u: [0.58, 0.82], h: [0.5, 1] }],
  'cabin.quarterWindow': [{ u: [0.58, 0.82], h: [0.5, 0.95] }], 'cabin.quarterGlassSize': [{ u: [0.58, 0.82], h: [0.5, 0.95] }],
  'cabin.roofCrown': [{ u: [0.3, 0.75], h: [0.82, 1] }], 'cabin.roofCamber': [{ u: [0.3, 0.75], h: [0.82, 1] }],
  'cabin.roofWidth': [{ u: [0.3, 0.75], h: [0.78, 1] }], 'cabin.roofTaper': [{ u: [0.5, 0.82], h: [0.78, 1] }],
  'cabin.cowlRise': [{ u: [0.22, 0.42], h: [0.5, 0.8] }], 'cabin.windscreenCurve': [{ u: [0.24, 0.48], h: [0.55, 1] }],
  'rear.windowAngle': [{ u: [0.6, 0.88], h: [0.5, 1] }], 'rear.hatchAngle': [{ u: [0.6, 0.9], h: [0.4, 1] }],
  'rear.deckHeight': [{ u: [0.78, 1], h: [0.3, 0.85] }],
  'nose.hoodSlope': [HOOD], 'nose.hoodBulge': [HOOD], 'nose.hoodCamber': [HOOD], 'nose.hoodEdgeRoundness': [HOOD], 'nose.hoodEdgeHeight': [HOOD],
  'nose.bonnetVDepth': [HOOD], 'nose.fenderPeak': [{ u: [0.02, 0.4], h: [0.4, 0.8], side: 'outer' }], 'nose.shoulderRise': [{ u: [0.06, 0.4], h: [0.4, 0.8], side: 'outer' }],
  'nose.fenderSharpness': [{ u: [0.02, 0.4], h: [0.4, 0.8], side: 'outer' }],
  'nose.bumperProtrusion': [{ u: [0, 0.1], h: [0, 0.4] }], 'nose.bumperThickness': [{ u: [0, 0.1], h: [0, 0.4] }], 'nose.bumperHeight': [{ u: [0, 0.1], h: [0, 0.4] }],
  'nose.splitter': [{ u: [0, 0.1], h: [0, 0.25] }],
  'rear.bumperProtrusion': [{ u: [0.9, 1], h: [0, 0.4] }], 'rear.bumperThickness': [{ u: [0.9, 1], h: [0, 0.4] }], 'rear.bumperHeight': [{ u: [0.9, 1], h: [0, 0.4] }],
  'rear.haunch': [{ u: [0.66, 1], h: [0.3, 0.7], side: 'outer' }], 'rear.haunchBlend': [{ u: [0.66, 1], h: [0.3, 0.8], side: 'outer' }],
  'sides.beltline': [{ u: [0.2, 0.85], h: [0.45, 0.7], side: 'outer' }], 'sides.beltRise': [{ u: [0.2, 0.85], h: [0.45, 0.7], side: 'outer' }],
  'sides.sillHeight': [{ u: [0.2, 0.8], h: [0, 0.3], side: 'outer' }], 'sides.sillFlare': [{ u: [0.2, 0.8], h: [0, 0.3], side: 'outer' }],
  'sides.tuckUnder': [{ u: [0.1, 0.9], h: [0, 0.3], side: 'outer' }], 'sides.doorCurvature': [{ u: [0.2, 0.8], h: [0.1, 0.5], side: 'outer' }],
  'details.cornerFront': [{ u: [0, 0.14], h: [0, 0.8] }], 'details.cornerRear': [{ u: [0.86, 1], h: [0, 0.8] }],
  'details.edgeTop': [{ u: [0, 0.3], h: [0.5, 0.85] }], 'details.edgeTopRear': [{ u: [0.74, 1], h: [0.5, 0.85] }],
  'arches.flareFront': [FRONT_ARCH], 'arches.flareRear': [REAR_ARCH],
  'panels.doorFront': [{ u: [0.3, 0.62], h: [0.1, 0.75], side: 'outer' }], 'panels.doorRear': [{ u: [0.3, 0.7], h: [0.1, 0.75], side: 'outer' }],
  'panels.doorBottom': [{ u: [0.3, 0.66], h: [0.05, 0.5], side: 'outer' }], 'panels.bumperLineFront': [{ u: [0, 0.14], h: [0.05, 0.5] }],
  'panels.trunkFace': [{ u: [0.8, 1], h: [0.2, 0.8] }], 'panels.frameless': [{ u: [0.3, 0.7], h: [0.45, 0.85], side: 'outer' }]
};
const PREFIX: [string, RegionSet][] = [
  ['nose.grille', [{ u: [0, 0.1], h: [0.25, 0.65], side: 'centre' }]], ['nose.intake', [{ u: [0, 0.1], h: [0.05, 0.35] }]],
  ['details.grille', [{ u: [0, 0.1], h: [0.25, 0.65], side: 'centre' }]],
  ['nose.', [NOSE]], ['engineBay.', [{ u: [0, 0.45], h: [0.3, 0.85] }]],
  ['cabin.', [CABIN]], ['pillars.', [CABIN]], ['rear.', [TAIL]], ['sides.', [SIDES]],
  ['arches.', [FRONT_ARCH, REAR_ARCH]], ['under.', [{ u: [0, 1], h: [0, 0.14] }]],
  ['cycle.', [FRONT_ARCH, REAR_ARCH]], ['layout.doors', [{ u: [0.28, 0.72], h: [0.1, 0.75], side: 'outer' }]],
  ['layout.doorStyle', [{ u: [0.28, 0.72], h: [0.1, 0.9], side: 'outer' }]], ['layout.roof', [CABIN]], ['layout.twoToneRoof', [CABIN]],
  ['layout.lowerTrim', [{ u: [0, 1], h: [0, 0.2] }]], ['layout.seatRows', [CABIN]], ['layout.', [ALL]],
  ['details.window', [{ u: [0.24, 0.84], h: [0.5, 0.95], side: 'outer' }]], ['details.bumper', [{ u: [0, 0.1], h: [0, 0.4] }, { u: [0.9, 1], h: [0, 0.4] }]],
  ['details.', [ALL]], ['surface.', [ALL]], ['style.', [ALL]], ['panels.', [SIDES]]
];

/** The region(s) a body setting changes, or null when it has none worth showing. */
export function regionForParam(id: string): RegionSet | null {
  if (id.startsWith('sculpt:')) return SCULPT_REGIONS[id.slice(7)] ?? null;
  const exact = EXACT[id];
  if (exact) return exact;
  for (const [p, r] of PREFIX) if (id.startsWith(p)) return r;
  return null;
}

/** The setting currently hovered, focused or dragged (null when idle). */
export const paramFocus = new Store<{ id: string | null }>({ id: null });
export const setParamFocus = (id: string | null) => paramFocus.set({ id });

