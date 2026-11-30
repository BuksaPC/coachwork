/**
 * Step-by-step drawing guide for the Blueprint tab: the lines the fitter actually consumes, in the order that builds a car
 * from nothing. Pure data (no UI): derived from what blueprint-infer.ts (dimensions from arch lips, profile, plan, sections)
 * and the cage fit / cabin pins / glass (blueprint.ts, blueprint-features.ts) read, so every required step maps to a role.
 */
import type { ReferenceView } from '../core/design';

export interface GuideStep {
  id: string;
  title: string;
  view: ReferenceView;
  /** Roles drawn in this step, in drawing order. */
  roles: string[];
  /** Required for a sensible car; optional steps can be skipped without losing shape. */
  optional?: boolean;
  /** Short instruction (what to click). */
  hint: string;
  /** Why the fitter wants it. */
  why: string;
  /** Click the three points of an arc instead of free points (wheel arches). */
  tool?: 'arc' | 'line';
  /** Step 0: numbers instead of lines (wheelbase, tyre size, tracks, length, height). No roles to draw. */
  setup?: boolean;
  /** Tiny example: path (100 x 44 box) of the line to draw, over a generic silhouette of the step's view. */
  example: Record<string, string>;
}

export const GUIDE_STEPS: GuideStep[] = [
  { id: 'setup', title: 'Proportions', view: 'side', roles: [], setup: true, optional: true,
    hint: 'Set the wheelbase, tyre size, tracks, length and height first. The wheels and the faint guide box follow, so every line you draw is in proportion.',
    why: 'The wheelbase and tyre size fix where the wheels are; the length and height box tells you how big to draw the car.',
    example: {} },
  { id: 'wheels', title: 'Wheels and wheelbase', view: 'side', roles: ['archF', 'archR'], tool: 'arc',
    hint: 'The arch lips start on the wheels you set in Proportions: drag their handles, or draw them again (left end, top, right end; front wheel first). A redrawn line replaces the number.',
    why: 'Arch lips fix the axle positions (wheelbase), tyre size and the front and rear overhangs.',
    example: { archF: 'M12 34 Q22 16 32 34', archR: 'M68 34 Q78 16 88 34' } },
  { id: 'roofline', title: 'Roofline (side profile)', view: 'side', roles: ['top'],
    hint: 'Follow the top edge of the car from the nose over the bonnet, roof and boot to the tail. About 6 to 10 points; double-click to finish.',
    why: 'Sets the overall length, height and the bonnet, roof and boot shape.',
    example: { top: 'M3 28 L12 24 L30 21 L42 8 L64 8 L82 21 L96 25' } },
  { id: 'beltline', title: 'Beltline', view: 'side', roles: ['belt'],
    hint: 'Trace the line where the side windows meet the body, along the top of the doors, nose to tail.',
    why: 'Sets the height of the glass base and the bonnet and boot decks.',
    example: { belt: 'M4 25 L30 21 L68 21 L96 25' } },
  { id: 'rocker', title: 'Rocker / sill', view: 'side', roles: ['rocker'],
    hint: 'Trace the bottom edge of the doors between the wheels, and carry on to the nose and tail.',
    why: 'Sets how low the body side reaches and the ground clearance.',
    example: { rocker: 'M4 33 L34 35 L66 35 L96 33' } },
  { id: 'glass', title: 'Windscreen, rear window, side window', view: 'side', roles: ['wsSide', 'rwSide', 'dloF'],
    hint: 'Windscreen: click its base then its top edge. Rear window: its top then bottom. Side window: click around the glass and finish.',
    why: 'Glass lines place the cabin (A-pillar, roof ends) and cut the window openings.',
    example: { wsSide: 'M30 21 L42 8', rwSide: 'M64 8 L82 21', dloF: 'M44 10 L62 10 L74 20 L44 20 Z' } },
  { id: 'plan', title: 'Top view: plan outline', view: 'top', roles: ['plan'],
    hint: 'In the top view draw one half of the car outline, from the nose to the tail along the widest points. The other half is mirrored.',
    why: 'Sets the width along the car: nose, fenders, tail.',
    example: { plan: 'M50 4 Q82 4 86 18 L88 28 Q86 40 56 41' } },
  { id: 'sections', title: 'Front view: width and tumblehome', view: 'front', roles: ['secM', 'secF'],
    hint: 'Draw one half of the cabin section from the bottom centre, out along the side, up and in to the roof centre. Then the same for the nose.',
    why: 'Sets the body width, how much the sides lean in (tumblehome) and the roof crown.',
    example: { secM: 'M50 38 L76 36 L78 26 L68 10 L50 7', secF: 'M50 38 L72 36 L74 28 L64 18 L50 15' } },
  { id: 'rear', title: 'Rear view', view: 'rear', roles: ['secR'],
    hint: 'Draw one half of the tail section from the bottom centre out, up and in to the boot or roof centre.',
    why: 'Sets the tail width and shape.',
    example: { secR: 'M50 38 L74 36 L76 28 L66 16 L50 13' } },
  { id: 'extras', title: 'Optional: shoulder and roof rail', view: 'side', roles: ['shoulder', 'rail'], optional: true,
    hint: 'Only if the car has them: the crease below the windows, and the top edge of the side glass.',
    why: 'Refines the flank and greenhouse. (The roof plan and doors are under More tools.)',
    example: { shoulder: 'M6 26 L30 23 L68 23 L94 26', rail: 'M32 20 L44 9 L62 9 L76 20' } }
];

/** Roles of a step that are not drawn yet. */
export const undrawnRoles = (step: GuideStep, drawn: ReadonlySet<string>): string[] => step.roles.filter((r) => !drawn.has(r));
/** A step is done when all its roles are drawn. */
export const stepDone = (step: GuideStep, drawn: ReadonlySet<string>): boolean => undrawnRoles(step, drawn).length === 0;
/** Index of the first step at or after `from` (wrapping once) that still has an undrawn line, or -1. */
export function nextOpenStep(drawn: ReadonlySet<string>, from = 0, includeOptional = true): number {
  for (let k = 0; k < GUIDE_STEPS.length; k++) {
    const i = (from + k) % GUIDE_STEPS.length, s = GUIDE_STEPS[i];
    if ((includeOptional || !s.optional) && !stepDone(s, drawn)) return i;
  }
  return -1;
}
