/**
 * Role registry of the Blueprint editor: every kind of line you can draw (profile top, beltline, side windows, door
 * cuts, bonnet seam ...) with its category, view, open / closed shape and ONE colour and line style. The editor, the
 * legend, the curve list, the fidelity list, the built-car overlay and scripts/blueprint-overlay.ts all read this
 * module, so a role looks the same everywhere. Pure data (no UI imports).
 *
 * Colours: a family per category (body shape warm yellow / orange / brown, glass blue / cyan, panel seams red / pink /
 * magenta, wheel arches violet, openings green / lime), every role different from every other role of its view in CIE Lab
 * distance, and line style (solid / dashed / dotted) as a second cue. Strokes are drawn over a dark casing so they read
 * on the dark editor and over white blueprint images alike.
 */
import type { ReferenceView } from '../core/design';
import { ALL_BLUEPRINT_CURVES } from './blueprint';
import { PANEL_LINE_DEFS } from './panel-line-defs';
import { ROLE_DOCS, type RoleDoc } from './blueprint-role-docs';
export type { RoleDoc };

export type RoleCategory = 'body' | 'glass' | 'seams' | 'arches' | 'openings';
export type LineStyle = 'solid' | 'dashed' | 'dotted';
/** Storage of the role: 'curves' (cage curves and feature curves) or 'panelLines'. */
export type RoleStore = 'curves' | 'panelLines';

export interface RoleInfo {
  id: string;
  /** Full name (the curve definition's label). */
  label: string;
  /** Short name for legends and menus. */
  short: string;
  category: RoleCategory;
  /** Views the role can be drawn in (one per role today: the curve's plane). */
  views: ReferenceView[];
  /** Closed outline (loop) or open line. Half curves (sections, plan, half panel lines) are open and mirrored. */
  closed: boolean;
  /** How the build reads the curve. */
  kind: 'outline' | 'section' | 'loop' | 'line' | 'panel';
  store: RoleStore;
  color: string;
  style: LineStyle;
  /** Half curve: handles hold x >= 0 and the editor mirrors them across the centre line. */
  half: boolean;
  /** What / where / controls / tips text (blueprint-role-docs.ts). */
  doc: RoleDoc;
}

export const CATEGORIES: { id: RoleCategory; label: string; family: string }[] = [
  { id: 'body', label: 'Body shape', family: 'yellows, oranges, browns' },
  { id: 'glass', label: 'Glass', family: 'blues, cyans' },
  { id: 'seams', label: 'Panel seams', family: 'reds, pinks, magentas' },
  { id: 'arches', label: 'Wheel arches', family: 'purples, violets' },
  { id: 'openings', label: 'Openings / details', family: 'greens, limes' }
];

/** id -> [category, short name, colour, line style] */
const SPEC: Record<string, [RoleCategory, string, string, LineStyle]> = {
  top: ['body', 'Profile top', '#ffe14a', 'solid'],
  shoulder: ['body', 'Shoulder', '#ff9a1f', 'solid'],
  belt: ['body', 'Beltline', '#c9b458', 'dashed'],
  rocker: ['body', 'Rocker', '#d4531c', 'solid'],
  rail: ['body', 'Roof rail', '#ffc9a3', 'dotted'],
  sill: ['body', 'Sill bottom', '#a8692c', 'dashed'],
  plan: ['body', 'Plan outline', '#ffd000', 'solid'],
  roofPlan: ['body', 'Roof plan', '#c97a2b', 'dashed'],
  secF: ['body', 'Front section', '#ffb347', 'solid'],
  secM: ['body', 'Cabin section', '#a07a2c', 'dashed'],
  secR: ['body', 'Rear section', '#ffd88a', 'solid'],
  dloF: ['glass', 'Front side window', '#3aa0ff', 'solid'],
  dloR: ['glass', 'Rear side window', '#00e5ff', 'solid'],
  dloQ: ['glass', 'Quarter window', '#b3c7ff', 'dashed'],
  wsSide: ['glass', 'Windscreen (side)', '#2f6dff', 'solid'],
  rwSide: ['glass', 'Rear window (side)', '#9fe8ff', 'dotted'],
  wsFront: ['glass', 'Windscreen (front)', '#16c1e0', 'solid'],
  rwRear: ['glass', 'Rear window (rear)', '#7ee0d0', 'solid'],
  archF: ['arches', 'Front arch lip', '#a259ff', 'solid'],
  archR: ['arches', 'Rear arch lip', '#d6a8ff', 'dashed'],
  doorF: ['openings', 'Front door', '#3ddc5c', 'solid'],
  doorR: ['openings', 'Rear door', '#c5f03a', 'dashed'],
  opHeadF: ['openings', 'Headlamp (front)', '#7dff6b', 'solid'],
  opHeadS: ['openings', 'Headlamp (side)', '#3fe08a', 'solid'],
  opGrille: ['openings', 'Grille', '#00b050', 'dashed'],
  opPlateF: ['openings', 'Front plate', '#b8ff00', 'solid'],
  opIntake: ['openings', 'Lower intake', '#2e9e8a', 'dashed'],
  opFogF: ['openings', 'Fog lamp', '#a6e6a1', 'dotted'],
  opBumpF: ['openings', 'Front bumper', '#8fbf2a', 'dashed'],
  opBumpFS: ['openings', 'Front bumper (side)', '#58a64a', 'dashed'],
  opSideInd: ['openings', 'Side indicator', '#5cf0c4', 'solid'],
  opTailR: ['openings', 'Tail lamp (rear)', '#4dff9a', 'solid'],
  opTailS: ['openings', 'Tail lamp (side)', '#25f428', 'solid'],
  opPlateR: ['openings', 'Rear plate', '#f2ff66', 'solid'],
  opExhaust: ['openings', 'Exhaust tip', '#17b890', 'dotted'],
  opBumpR: ['openings', 'Rear bumper', '#6fb83a', 'dashed'],
  opBumpRS: ['openings', 'Rear bumper (side)', '#e3f7b0', 'dashed'],
  'pl.bumpFSide': ['seams', 'Front bumper split', '#ff4d4d', 'solid'],
  'pl.bumpRSide': ['seams', 'Rear bumper split', '#ff8fb8', 'dashed'],
  'pl.hood': ['seams', 'Bonnet', '#e8185c', 'solid'],
  'pl.trunkTop': ['seams', 'Boot lid', '#ff7ad9', 'solid'],
  'pl.bumpFFront': ['seams', 'Front bumper edge', '#ff6b6b', 'dashed'],
  'pl.trunkRear': ['seams', 'Boot lid (rear)', '#e035c8', 'solid'],
  'pl.bumpRRear': ['seams', 'Rear bumper split (rear)', '#c23a96', 'dashed']
};

const VIEW_NAME: Record<ReferenceView, string> = { side: 'Side', top: 'Top', front: 'Front', rear: 'Rear' };
export const viewName = (v: ReferenceView) => VIEW_NAME[v];

function build(): RoleInfo[] {
  const out: RoleInfo[] = [];
  for (const d of ALL_BLUEPRINT_CURVES) {
    const [category, short, color, style] = SPEC[d.id];
    out.push({ id: d.id, label: d.label, short, category, views: [d.view], closed: d.kind === 'loop', kind: d.kind, store: 'curves', color, style, half: d.view !== 'side' && d.kind !== 'loop' && d.kind !== 'line', doc: ROLE_DOCS[d.id] });
  }
  for (const d of PANEL_LINE_DEFS) {
    const [category, short, color, style] = SPEC[d.id];
    out.push({ id: d.id, label: d.label, short, category, views: [d.view], closed: d.closed, kind: 'panel', store: 'panelLines', color, style, half: d.view !== 'side' && !d.closed, doc: ROLE_DOCS[d.id] });
  }
  return out;
}
export const ROLES: RoleInfo[] = build();
export const roleInfo = (id: string): RoleInfo | undefined => ROLES.find((r) => r.id === id);
export const rolesForView = (view: ReferenceView): RoleInfo[] => ROLES.filter((r) => r.views.includes(view));
export const rolesInCategory = (c: RoleCategory, view?: ReferenceView): RoleInfo[] => ROLES.filter((r) => r.category === c && (!view || r.views.includes(view)));
export const NEUTRAL = '#8a94a3';
export const roleColor = (id: string): string => roleInfo(id)?.color ?? NEUTRAL;
export const roleStyle = (id: string): LineStyle => roleInfo(id)?.style ?? 'solid';

/** SVG stroke-dasharray in screen pixels (the editor strokes are non-scaling). */
export const DASH: Record<LineStyle, string | undefined> = { solid: undefined, dashed: '9 5', dotted: '2 5' };
/** Dash pattern in image pixels for the PNG overlay: [on, off] or null for solid. */
export const DASH_PX: Record<LineStyle, [number, number] | null> = { solid: null, dashed: [12, 7], dotted: [2, 6] };

/** Casing under every stroke: dark, so light colours read over white blueprint images. */
export const HALO = '#0b0e12';
export const EDITOR_BG = '#14181d';

/** Built-car overlay lines (thin, pale): by segment kind; arch lips use their role's colour. */
export const BUILT_STYLE: Record<'silhouette' | 'glass' | 'cut' | 'arch' | 'wheel' | 'fixture', { color: string; label: string }> = {
  silhouette: { color: '#f5f5f5', label: 'Built silhouette' },
  glass: { color: '#d6f4ff', label: 'Built glass' },
  cut: { color: '#ffd9ea', label: 'Built panel cuts' },
  arch: { color: '#e6ccff', label: 'Built arch lips' },
  wheel: { color: '#9aa4b2', label: 'Wheels' },
  fixture: { color: '#ffffff', label: 'Built fixtures (linked to opening outlines)' }
};

/* ---------------------------------------------------------------- colour maths (tests and tools) */
const lin = (c: number) => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
export const hexToRgb = (hex: string): [number, number, number] => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
export function hexToLab(hex: string): [number, number, number] {
  const [r, g, b] = hexToRgb(hex).map(lin);
  const X = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047, Y = 0.2126 * r + 0.7152 * g + 0.0722 * b, Z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
}
/** CIE76 colour difference (about 2.3 is a just-noticeable difference; above 15 reads as clearly different). */
export function colorDistance(a: string, b: string): number {
  const p = hexToLab(a), q = hexToLab(b);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}
/** WCAG contrast ratio of two colours. */
export function contrastRatio(a: string, b: string): number {
  const L = (h: string) => { const [r, g, bl] = hexToRgb(h).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
  const x = L(a), y = L(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Roles worth drawing for a body type (the "Missing lines" checklist), in the order to suggest them. */
export function importantRoles(template: string | undefined): string[] {
  const t = (template ?? '').toLowerCase();
  const ids = ['top', 'belt', 'rocker', 'sill', 'plan', 'dloF', 'dloR', 'wsSide', 'rwSide', 'doorF', 'doorR', 'archF', 'archR', 'pl.hood', 'pl.trunkTop', 'pl.bumpFSide', 'pl.bumpRSide'];
  const drop = new Set<string>();
  if (/coupe|sport/.test(t)) { drop.add('dloR'); drop.add('doorR'); }
  if (/pickup|van/.test(t)) drop.add('pl.trunkTop');
  return ids.filter((i) => !drop.has(i));
}
