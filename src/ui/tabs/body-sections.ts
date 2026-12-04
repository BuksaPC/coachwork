/** How the Body tab groups the body parameters (pure, so tests can check every param lands somewhere). */
import type { ParamDef } from '../../core/params';
import { bodyFormParamDefs } from '../../body/form-params';

export interface BodySection { id: string; label: string; hint: string }

/** Size comes first; the grille/intake opening sliders live in the Panels tab (see GRILLE_IDS). */
export const BODY_SECTIONS: BodySection[] = [
  { id: 'size', label: 'Size', hint: 'Overall length, width, height, wheelbase, stance' },
  { id: 'layout', label: 'Layout', hint: 'Engine placement, wheel layout, roof type (doors are in Panels)' },
  { id: 'front', label: 'Front', hint: 'Nose, hood, fenders, front bumper, engine bay' },
  { id: 'roof', label: 'Roof', hint: 'Windscreen, roof, pillars, side and rear quarter glass' },
  { id: 'sides', label: 'Sides', hint: 'Beltline, shoulder, sills, wheel arches, underbody' },
  { id: 'rear', label: 'Rear', hint: 'Tail, deck, rear window, rear bumper' },
  { id: 'finish', label: 'Finish', hint: 'Creases, window surrounds, bumper covers and era style (panel lines are in Panels)' }
];

/** Grille and intake openings are cut panels, so they sit in the Panels tab rather than Body. */
export const GRILLE_IDS = ['nose.grilleSize', 'nose.grilleHeight', 'nose.intakeSize', 'details.grilleDepth'];
export const isGrilleParam = (d: ParamDef) => GRILLE_IDS.includes(d.id);

/** Params that are edited in another tab (one home each): door and panel-line settings in Panels, surface export settings in Export, fairing in Sculpt. */
export const PANEL_IDS = ['layout.doors', 'layout.doorStyle', 'details.panelGap', 'details.flangeDepth'];
export const EXPORT_IDS = ['surface.adaptiveExport', 'surface.triangleBudget'];
export const SCULPT_IDS = ['surface.fairStrength'];
export const isPanelParam = (d: ParamDef) => PANEL_IDS.includes(d.id) || d.id.startsWith('panels.');
const ELSEWHERE = (d: ParamDef) => isGrilleParam(d) || isPanelParam(d) || EXPORT_IDS.includes(d.id) || SCULPT_IDS.includes(d.id);

const FORM = new Set(bodyFormParamDefs.map((d) => d.id));
const FRONT_DETAILS = ['details.cornerFront', 'details.edgeTop'];
const REAR_DETAILS = ['details.cornerRear', 'details.edgeTopRear'];
/** The four headline dimensions get their own group at the top of Size. */
const OVERALL = ['size.length', 'size.width', 'size.height', 'size.wheelbase'];

export function sectionOf(d: ParamDef): string | null {
  if (ELSEWHERE(d)) return null;
  const id = d.id;
  if (id.startsWith('size.')) return 'size';
  if (id.startsWith('layout.') || id.startsWith('cycle.')) return 'layout';
  if (id.startsWith('nose.') || id.startsWith('engineBay.') || FRONT_DETAILS.includes(id)) return 'front';
  if (id.startsWith('cabin.') || id.startsWith('pillars.')) return 'roof';
  if (id.startsWith('sides.') || id.startsWith('arches.') || id.startsWith('under.')) return 'sides';
  if (id.startsWith('rear.') || REAR_DETAILS.includes(id)) return 'rear';
  return 'finish';
}

/** The defs for one section: ordered most-used first (the additive form controls last) and regrouped where useful. */
export function sectionDefs(all: ParamDef[], section: string): ParamDef[] {
  const mine = all.filter((d) => sectionOf(d) === section);
  const ordered = [...mine.filter((d) => !FORM.has(d.id)), ...mine.filter((d) => FORM.has(d.id))];
  if (section !== 'size') return ordered;
  return ordered.map((d) => ({ ...d, group: OVERALL.includes(d.id) ? 'Overall size' : 'Stance' }) as ParamDef)
    .sort((a, b) => (a.group === b.group ? 0 : a.group === 'Overall size' ? -1 : 1));
}
