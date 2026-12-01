/**
 * The fixture catalogue the user installs from: categories, ~130 variants (each a FIXTURE_TYPES id plus a parameter
 * set) and semantic placement on the real body surface. New cars start with no fixtures.
 *
 * Installed instances remember their variant in `values._variant` (extra keys in the values bag are ignored by the
 * fixture builders), which is how `fixtureCategoryOf` maps an instance back to its category.
 */
import type { BodySurface, SurfacePoint } from '../core/contracts';
import type { FixtureInstance, Values } from '../core/design';
import type { MeshData } from '../core/mesh';
import { FIXTURE_TYPES, endFace, refineUV, type Face } from './fixtures';
import { clamp, type V3 } from './geom';
import { fixtureFrame } from './fixture-transform';

export interface FixtureCategory {
  id: string; // e.g. 'front_lights'
  label: string; // e.g. 'Front lights'
  /** One installed set per car (headlights, grille, main spoiler, exhaust...): installing replaces the current one. */
  exclusive: boolean;
  description?: string;
}

export interface FixtureVariant {
  id: string; // unique, e.g. 'headlight_projector_twin'
  label: string; // e.g. 'Twin projectors'
  category: string; // FixtureCategory.id
  /** FIXTURE_TYPES id this variant instantiates, with these parameter values. */
  type: string;
  values: Values;
  description?: string;
  /** Default mirrored pair (lights, mirrors, flares...). */
  mirror: boolean;
}

/** Ordered for display. */
export const FIXTURE_CATEGORIES: FixtureCategory[] = [
  { id: 'front_lights', label: 'Front lights', exclusive: false, description: 'Headlights; install several (they are placed beside each other)' },
  { id: 'rear_lights', label: 'Rear lights', exclusive: false, description: 'Taillights; install several (they are placed beside each other)' },
  { id: 'indicators_fog', label: 'Indicators & fog lights', exclusive: false },
  { id: 'grilles', label: 'Grilles', exclusive: true },
  { id: 'intakes', label: 'Lower & side intakes', exclusive: false },
  { id: 'front_lips', label: 'Front lips & splitters', exclusive: true },
  { id: 'spoilers', label: 'Spoilers & wings', exclusive: true },
  { id: 'diffusers', label: 'Diffusers', exclusive: true },
  { id: 'side_skirts', label: 'Side skirts', exclusive: true, description: 'Skirts, running boards and side steps' },
  { id: 'fenders', label: 'Fenders', exclusive: false, description: 'Flares, arch trims and vents' },
  { id: 'hood', label: 'Hood', exclusive: false, description: 'Scoops, vents, louvres and bulges' },
  { id: 'mirrors', label: 'Mirrors', exclusive: true },
  { id: 'exhausts', label: 'Exhausts', exclusive: true },
  { id: 'roof', label: 'Roof', exclusive: false, description: 'Racks, scoops, light bars, antennas, roof spoilers' },
  { id: 'bumpers', label: 'Bumpers & guards', exclusive: false, description: 'Bull bars, nudge bars, tow hooks, guards' },
  { id: 'utility', label: 'Off-road & utility', exclusive: false, description: 'Snorkels, spare wheels, tow hitches and ladders' },
  { id: 'plates_badges', label: 'Plates & badges', exclusive: false },
  { id: 'details', label: 'Details', exclusive: false, description: 'Wipers, door handles, mud flaps, louvres, canards' }
];

// ---------------------------------------------------------------------------------------------------------------
// Variant table

interface VariantDef extends FixtureVariant {
  /** Placement rule, see PLACERS. */
  place: string;
  /** Parameter -> fraction of the body width (metres = fraction * width). */
  fit?: Record<string, number>;
  /** Parameter -> fraction of the nose / tail face height. */
  fitR?: Record<string, number>;
}

const defs: VariantDef[] = [];
function add(category: string, id: string, label: string, description: string, type: string, values: Values, place: string, o: { mirror?: boolean; fit?: Record<string, number>; fitR?: Record<string, number> } = {}): void {
  defs.push({ id, label, description, category, type, values, place, mirror: o.mirror ?? false, fit: o.fit, fitR: o.fitR });
}
const PAIR = { mirror: true };

// Front lights
const FL = 'front:0.68:0.72';
add('front_lights', 'hl_round', 'Round single', 'Classic single round headlamp with a chrome bezel.', 'headlight', { style: 'round', bezel: 'chrome' }, FL, { mirror: true, fit: { width: 0.1, height: 0.1 } });
add('front_lights', 'hl_round_twin', 'Twin round', 'Two round lamps per side in one housing.', 'headlight', { style: 'twin_round', bezel: 'black' }, FL, { mirror: true, fit: { width: 0.22, height: 0.105 } });
add('front_lights', 'hl_round_quad', 'Quad round', 'Four small round lamps in a 2 x 2 grid.', 'headlight', { style: 'quad_round', bezel: 'chrome' }, FL, { mirror: true, fit: { width: 0.13, height: 0.09 } });
add('front_lights', 'hl_rect', 'Rectangular', 'Plain black-bezel rectangular headlamp with a daytime strip.', 'headlight', { style: 'rectangular', bezel: 'black' }, FL, { mirror: true, fit: { width: 0.16, height: 0.058 } });
add('front_lights', 'hl_rect_chrome', 'Rectangular chrome', 'Rectangular headlamp with a bright chrome bezel.', 'headlight', { style: 'rectangular', bezel: 'chrome', drl: false }, FL, { mirror: true, fit: { width: 0.15, height: 0.062 } });
add('front_lights', 'hl_projector', 'Projector cluster', 'Twin projector lenses with an LED daytime bar.', 'headlight', { style: 'projector', bezel: 'black' }, FL, { mirror: true, fit: { width: 0.16, height: 0.065 } });
add('front_lights', 'hl_slim_led', 'Slim LED strip', 'A thin modern LED light blade.', 'headlight', { style: 'led_strip', bezel: 'black' }, FL, { mirror: true, fit: { width: 0.17, height: 0.032 } });
add('front_lights', 'hl_popup', 'Pop-up', 'Retractable round lamps raised on a hinge.', 'headlight', { style: 'popup', popAngle: 70 }, FL, { mirror: true, fit: { width: 0.1, height: 0.06 } });
add('front_lights', 'hl_slot', 'Hidden slot', 'A dark panel with a razor-thin light slit.', 'headlight', { style: 'slot' }, FL, { mirror: true, fit: { width: 0.17, height: 0.055 } });
add('front_lights', 'hl_wedge', 'Angular wedge', 'Sharp, faceted wedge-shaped lamp.', 'headlight', { style: 'wedge' }, FL, { mirror: true, fit: { width: 0.17, height: 0.06 } });

add('front_lights', 'hl_projector_indicator', 'Projectors with indicators', 'Projector cluster with a separate amber turn strip.', 'headlight', { style: 'projector', indicator: true }, FL, { mirror: true, fit: { width: 0.18, height: 0.065 } });

add('front_lights', 'hl_triple_round', 'Triple round cluster', 'Three chrome-ringed lamps in a shaped lens (2000s Italian style).', 'headlight', { style: 'triple_round', bezel: 'chrome', drl: false }, FL, { mirror: true, fit: { width: 0.25, height: 0.085 } });

add('front_lights', 'hl_slim_projector', 'Slim projector', 'A narrow modern projector headlight with an LED daytime edge.', 'headlight', { style: 'projector', bezel: 'black' }, FL, { mirror: true, fit: { width: 0.15, height: 0.04 } });
add('front_lights', 'hl_light_bar_front', 'Full-width light bar', 'A segmented LED bar spanning the whole nose.', 'light_strip', { style: 'bar', tone: 'white', height: 0.016, segments: 16 }, 'front0:0.66', { fit: { length: 0.74 } });
add('front_lights', 'hl_drl_signature', 'LED DRL signature', 'Hooked daytime-running strip, one per side.', 'light_strip', { style: 'signature', tone: 'white', height: 0.014, hook: 0.045 }, 'front:0.62:0.8', { mirror: true, fit: { length: 0.16 } });
add('front_lights', 'hl_drl_blade', 'LED DRL blade', 'Slim tapered daytime-running blade, one per side.', 'light_strip', { style: 'blade', tone: 'white', height: 0.02 }, 'front:0.62:0.8', { mirror: true, fit: { length: 0.17 } });
add('front_lights', 'hl_mod_projector_eyebrow', 'Projector LED, eyebrow DRL', 'Projector headlight under an arched LED eyebrow.', 'modern_headlight', { style: 'projector', drlShape: 'eyebrow' }, FL, { mirror: true, fit: { width: 0.15, height: 0.05 } });
add('front_lights', 'hl_mod_projector_l', 'Projector LED, L-shaped DRL', 'Projector headlight with an L-shaped daytime signature.', 'modern_headlight', { style: 'projector', drlShape: 'l' }, FL, { mirror: true, fit: { width: 0.15, height: 0.05 } });
add('front_lights', 'hl_mod_projector_c', 'Projector LED, C-shaped DRL', 'Projector headlight ringed by a C-shaped daytime signature.', 'modern_headlight', { style: 'projector', drlShape: 'c' }, FL, { mirror: true, fit: { width: 0.15, height: 0.055 } });
add('front_lights', 'hl_mod_split', 'Slim split headlight', 'A thin DRL blade over a lower main-beam row.', 'modern_headlight', { style: 'split' }, FL, { mirror: true, fit: { width: 0.16, height: 0.042 } });
add('front_lights', 'hl_mod_matrix', 'Matrix LED headlight', 'A grid of small LED cells with a DRL line.', 'modern_headlight', { style: 'matrix', cells: 6 }, FL, { mirror: true, fit: { width: 0.16, height: 0.05 } });

// Rear lights
const RL = 'rear:0.72:0.62';
add('rear_lights', 'tl_round', 'Round single', 'One round lamp per side with a reverse lamp centre.', 'taillight', { style: 'round' }, RL, { mirror: true, fit: { width: 0.07, height: 0.07 } });
add('rear_lights', 'tl_round_twin', 'Round twin', 'Two round lamps per side.', 'taillight', { style: 'twin_round' }, RL, { mirror: true, fit: { width: 0.13, height: 0.065 } });
add('rear_lights', 'tl_cluster', 'Block cluster', 'Tail, indicator and reverse sections in one block.', 'taillight', { style: 'cluster' }, RL, { mirror: true, fit: { width: 0.13, height: 0.055 } });
add('rear_lights', 'tl_strip', 'Thick strip', 'A broad horizontal strip lamp.', 'taillight', { style: 'strip', segments: 6 }, RL, { mirror: true, fit: { width: 0.14, height: 0.045 } });
add('rear_lights', 'tl_led_slim', 'Slim LED strip', 'A slender segmented LED line.', 'taillight', { style: 'strip', segments: 12 }, RL, { mirror: true, fit: { width: 0.17, height: 0.022 } });
add('rear_lights', 'tl_bar_full', 'Full-width bar', 'One LED bar spanning the whole tail.', 'taillight', { style: 'bar', segments: 18 }, 'rear0:0.62', { fit: { width: 0.8, height: 0.026 } });
add('rear_lights', 'tl_bar_tall', 'Full-width tall bar', 'A deep full-width light bar.', 'taillight', { style: 'bar', segments: 4 }, 'rear0:0.6', { fit: { width: 0.78, height: 0.045 } });
add('rear_lights', 'tl_light_bar_rear', 'Full-width rear light bar', 'A red segmented LED bar across the whole tail.', 'light_strip', { style: 'bar', tone: 'red', height: 0.02, segments: 24 }, 'rear0:0.64', { fit: { length: 0.78 } });
add('rear_lights', 'tl_modern_slim', 'Modern slim tail light', 'A slender wrapped LED tail light, one per side.', 'light_strip', { style: 'wrap', tone: 'red', height: 0.026 }, 'rear:0.66:0.64', { mirror: true, fit: { length: 0.2 } });
add('rear_lights', 'tl_mod_c', 'C-signature LED tail light', 'Smoked housing with a C-shaped LED signature.', 'modern_taillight', { style: 'c' }, RL, { mirror: true, fit: { width: 0.15, height: 0.05 } });
add('rear_lights', 'tl_mod_l', 'L-signature LED tail light', 'Smoked housing with an L-shaped LED signature.', 'modern_taillight', { style: 'l' }, RL, { mirror: true, fit: { width: 0.15, height: 0.05 } });
add('rear_lights', 'tl_mod_blades', '3D blade tail light', 'Stacked LED fins standing out of a black housing.', 'modern_taillight', { style: 'blades', blades: 6 }, RL, { mirror: true, fit: { width: 0.15, height: 0.05 } });
add('rear_lights', 'tl_mod_blades_full', 'Full-width 3D blade bar', 'A row of LED blades spanning the whole tail.', 'modern_taillight', { style: 'blades', blades: 22, indicator: false }, 'rear0:0.62', { fit: { width: 0.8, height: 0.03 } });
add('rear_lights', 'tl_mod_smoked', 'Smoked LED tail light', 'Dark smoked lens over rows of LED cells.', 'modern_taillight', { style: 'smoked' }, RL, { mirror: true, fit: { width: 0.15, height: 0.05 } });
add('rear_lights', 'tl_vertical', 'Vertical stack', 'Tall three-stage vertical lamps at the corners.', 'taillight', { style: 'vertical' }, 'rear:0.85:0.6', { mirror: true, fit: { width: 0.045, height: 0.17 } });

add('rear_lights', 'tl_rect_segments', '1970s rectangular block', 'Horizontal red, amber and white segmented lenses.', 'taillight', { style: 'rect_segments' }, RL, { mirror: true, fit: { width: 0.19, height: 0.08 } });
add('rear_lights', 'tl_round_in_rect', 'Round-in-rectangle cluster', 'Twin round lamps recessed in a shaped rectangular housing.', 'taillight', { style: 'round_in_rect' }, RL, { mirror: true, fit: { width: 0.2, height: 0.075 } });
add('rear_lights', 'tl_wraparound', 'Wraparound cluster', 'Segmented lens that curves into the rear corner.', 'taillight', { style: 'wraparound' }, 'rear:0.8:0.6', { mirror: true, fit: { width: 0.17, height: 0.08 } });

// Indicators and fog lights
add('indicators_fog', 'ind_lens', 'Indicator lens', 'Small amber lens on the nose corner.', 'indicator', { style: 'lens' }, 'front:0.82:0.42', { mirror: true, fit: { width: 0.05, height: 0.022 } });
add('indicators_fog', 'ind_bar', 'Slim indicator bar', 'A thin amber strip.', 'indicator', { style: 'bar' }, 'front:0.8:0.5', { mirror: true, fit: { width: 0.1, height: 0.012 } });
add('indicators_fog', 'ind_side_marker', 'Side marker', 'Amber repeater on the front fender.', 'indicator', { style: 'sidemarker' }, 'flank:front', { mirror: true, fit: { width: 0.04, height: 0.015 } });
add('indicators_fog', 'ind_rear', 'Rear indicator', 'Amber lens on the tail corner.', 'indicator', { style: 'lens' }, 'rear:0.86:0.46', { mirror: true, fit: { width: 0.05, height: 0.022 } });
add('indicators_fog', 'fog_round_chrome', 'Round fog light, chrome', 'Chrome-ringed round fog lamp.', 'foglight', { style: 'round', bezel: 'chrome' }, 'front:0.55:0.16', { mirror: true, fit: { size: 0.055 } });
add('indicators_fog', 'fog_round_black', 'Round fog light, black', 'Blacked-out round fog lamp.', 'foglight', { style: 'round', bezel: 'black' }, 'front:0.55:0.16', { mirror: true, fit: { size: 0.05 } });
add('indicators_fog', 'fog_rect', 'Rectangular fog light', 'Slim rectangular driving lamp.', 'foglight', { style: 'rect', bezel: 'black' }, 'front:0.55:0.16', { mirror: true, fit: { size: 0.07 } });
add('indicators_fog', 'aux_pod_chrome', 'Driving light pods, chrome', 'Pair of chrome round auxiliary driving lights on the bumper.', 'driving_pod', { bezel: 'chrome' }, 'front:0.55:0.34', { mirror: true, fit: { size: 0.065 } });
add('indicators_fog', 'aux_pod_black', 'Driving light pods, black', 'Pair of black round auxiliary driving lights on the bumper.', 'driving_pod', { bezel: 'black' }, 'front:0.55:0.34', { mirror: true, fit: { size: 0.065 } });
add('indicators_fog', 'ditch_round', 'A-pillar ditch lights, round', 'Pair of small round lamps at the A-pillar base aimed forwards.', 'ditch_light', { style: 'round' }, 'ditch', { mirror: true, fit: { size: 0.046 } });
add('indicators_fog', 'ditch_square', 'A-pillar ditch lights, square', 'Pair of compact square lamps at the A-pillar base.', 'ditch_light', { style: 'square' }, 'ditch', { mirror: true, fit: { size: 0.046 } });
add('indicators_fog', 'reverse_light', 'Reverse light', 'White reversing lamp low on the tail.', 'reverselight', {}, 'rear:0.5:0.2', { mirror: true, fit: { width: 0.045, height: 0.02 } });
add('indicators_fog', 'brake_light_high', 'High-mount brake light', 'Third brake light at the roof edge.', 'brakelight3', {}, 'roofedge:0.06', { fit: { width: 0.22 } });

// Grilles
add('plates_badges', 'grille_bar_lit', 'Illuminated grille bar', 'A glowing white light bar across the nose, grille-style.', 'light_strip', { style: 'bar', tone: 'white', height: 0.012, segments: 1 }, 'front0:0.5', { fit: { length: 0.36 } });
add('plates_badges', 'badge_lit_ring', 'Illuminated badge', 'A glowing ring emblem on the nose.', 'illum_badge', { shape: 'ring', size: 0.09, tone: 'white' }, 'front0:0.88');
add('plates_badges', 'badge_lit_rear', 'Illuminated rear badge', 'A glowing red ring emblem on the tail.', 'illum_badge', { shape: 'ring', size: 0.085, tone: 'red' }, 'rear0:0.8');
const GR = 'front0:0.66';
add('grilles', 'grille_mesh', 'Fine mesh', 'Rectangular grille with a woven mesh.', 'grille', { style: 'mesh', shape: 'rect', finish: 'chrome', frame: 0.018 }, GR, { fit: { width: 0.3 }, fitR: { height: 0.28 } });
add('grilles', 'grille_honeycomb', 'Honeycomb', 'Trapezoid grille with hexagonal cells.', 'grille', { style: 'honeycomb', shape: 'trapezoid', finish: 'black', count: 14 }, GR, { fit: { width: 0.32 }, fitR: { height: 0.3 } });
add('grilles', 'grille_bars', 'Horizontal bars', 'Chrome horizontal bars in a chrome frame.', 'grille', { style: 'bars', shape: 'rect', finish: 'chrome', count: 6 }, GR, { fit: { width: 0.3 }, fitR: { height: 0.3 } });
add('grilles', 'grille_slats', 'Vertical slats', 'Oval grille with vertical slats.', 'grille', { style: 'slats', shape: 'oval', finish: 'chrome', count: 9 }, GR, { fit: { width: 0.27 }, fitR: { height: 0.32 } });
add('grilles', 'grille_eggcrate', 'Egg-crate', 'Chunky two-level crossed bars.', 'grille', { style: 'eggcrate', shape: 'rect', finish: 'black', count: 8 }, GR, { fit: { width: 0.3 }, fitR: { height: 0.3 } });
add('grilles', 'grille_twin', 'Twin openings', 'Two oval openings side by side.', 'grille', { style: 'mesh', shape: 'twin', finish: 'chrome', frame: 0.014, count: 6 }, GR, { fit: { width: 0.32 }, fitR: { height: 0.3 } });
add('grilles', 'grille_closed', 'Closed panel', 'A smooth closed nose panel for a clean EV look.', 'grille', { style: 'solid', shape: 'rect', finish: 'body', frame: 0.012 }, GR, { fit: { width: 0.28 }, fitR: { height: 0.2 } });
add('grilles', 'grille_wide', 'Wide mouth', 'Wide trapezoid air intake with honeycomb.', 'grille', { style: 'honeycomb', shape: 'trapezoid', finish: 'black', count: 22 }, 'front0:0.3', { fit: { width: 0.5 }, fitR: { height: 0.32 } });
add('grilles', 'grille_slot', 'Slim slot', 'Narrow bar-style slot low on the nose.', 'grille', { style: 'bars', shape: 'rect', finish: 'black', count: 3, frame: 0.01 }, 'front0:0.35', { fit: { width: 0.38 }, fitR: { height: 0.14 } });
add('grilles', 'grille_hex', 'Hexagon', 'Hexagonal grille with mesh.', 'grille', { style: 'mesh', shape: 'hex', finish: 'chrome' }, GR, { fit: { width: 0.28 }, fitR: { height: 0.3 } });

add('grilles', 'grille_scudetto', 'Scudetto shield', 'Italian shield with a chrome surround and deep mesh infill.', 'grille', { shape: 'shield', style: 'diamond', frameStyle: 'chrome', frame: 0.012, material: 'blackGloss', count: 14 }, 'front0:0.48', { fit: { width: 0.18 }, fitR: { height: 0.72 } });

add('intakes', 'intake_recessed', 'Recessed lower intake', 'Body-cut mirrored lower bumper openings.', 'side_intake', { shape: 'trapezoid', style: 'honeycomb', cutIntoBody: true, cutDepth: 0.065, frameStyle: 'body', frame: 0.01 }, 'front:0.65:0.22', { mirror: true });
add('intakes', 'intake_brake_duct', 'Front corner brake ducts', 'Small mesh ducts in the outer corners of the nose.', 'side_intake', { shape: 'rounded', style: 'mesh', finish: 'chrome', frameStyle: 'chrome', frame: 0.012, radius: 0.03, material: 'blackGloss', count: 6 }, 'front:0.8:0.14', { mirror: true, fit: { width: 0.075 }, fitR: { height: 0.3 } });
add('intakes', 'intake_side_rear', 'Side intake ahead of the rear wheel', 'Slatted air scoop on the flank behind the doors.', 'side_intake', { shape: 'rounded', style: 'slats', finish: 'black', frameStyle: 'thin', frame: 0.012, radius: 0.04, material: 'blackGloss', count: 5, width: 0.16, height: 0.4 }, 'flankrear', PAIR);
add('intakes', 'intake_lower_wide', 'Large central lower intake', 'One broad trapezoid mouth low in the bumper.', 'side_intake', { shape: 'trapezoid', style: 'honeycomb', finish: 'chrome', frameStyle: 'chrome', frame: 0.014, material: 'blackGloss', count: 18 }, 'front0:0.3', { fit: { width: 0.58 }, fitR: { height: 0.26 } });
add('intakes', 'intake_triple', 'Triple lower intakes', 'A central mouth flanked by two smaller openings.', 'side_intake', { shape: 'rounded', style: 'bars', finish: 'chrome', frameStyle: 'chrome', frame: 0.012, radius: 0.025, material: 'blackGloss', count: 4 }, 'triple', { fitR: { height: 0.2 } });

// Front lips and splitters
const SP = 'splitter';
add('front_lips', 'lip_chin', 'Chin lip', 'A subtle black chin spoiler.', 'splitter', { depth: 0.045, thickness: 0.012, endFins: false, rods: 0, material: 'black' }, SP, { fit: { span: 0.78 } });
add('front_lips', 'lip_carbon', 'Carbon lip', 'Thin carbon front lip.', 'splitter', { depth: 0.07, thickness: 0.01, endFins: false, rods: 0, material: 'carbon' }, SP, { fit: { span: 0.8 } });
add('front_lips', 'splitter_plain', 'Splitter', 'Flat carbon splitter.', 'splitter', { depth: 0.2, thickness: 0.012, endFins: false, rods: 0, material: 'carbon' }, SP, { fit: { span: 0.8 } });
add('front_lips', 'splitter_rods', 'Splitter with rods', 'Splitter braced by support rods.', 'splitter', { depth: 0.22, thickness: 0.014, endFins: true, rods: 3, material: 'carbon' }, SP, { fit: { span: 0.82 } });
add('front_lips', 'splitter_aggressive', 'Aggressive splitter', 'Deep splitter with end fins, upturned edge and rods.', 'splitter', { depth: 0.34, thickness: 0.02, endFins: true, rods: 4, upturn: true, material: 'carbon' }, SP, { fit: { span: 0.9 } });
add('front_lips', 'splitter_body', 'Body-colour lip', 'Paint-matched lip spoiler.', 'splitter', { depth: 0.09, thickness: 0.014, endFins: false, rods: 0, material: 'paint' }, SP, { fit: { span: 0.86 } });
add('front_lips', 'lip_rally', 'Rally lip', 'Short upturned black lip for rough roads.', 'splitter', { depth: 0.1, thickness: 0.012, endFins: false, rods: 0, upturn: true, material: 'black' }, SP, { fit: { span: 0.7 } });

// Spoilers and wings
const SW = 'deck';
add('front_lips', 'formula_front_wing', 'Formula front wing', 'Full-track two-element wing mounted on the narrow nose.', 'spoiler', { style: 'biplane', span: 1.7, chord: 0.24, height: 0.04, thickness: 0.025, pylons: 1, endplates: true, endplateHeight: 0.16, material: 'carbon' }, 'formula_wing');
add('spoilers', 'endplate_rear_wing', 'Endplate rear wing', 'Wide rear wing with tall endplates and narrow-tub pylons.', 'spoiler', { style: 'pedestal', span: 1.45, chord: 0.3, height: 0.24, thickness: 0.035, pylons: 1, endplates: true, endplateHeight: 0.22, material: 'carbon' }, 'deck');
add('spoilers', 'sp_lip', 'Lip spoiler', 'A small neat lip on the trailing edge.', 'spoiler', { style: 'lip', chord: 0.08, thickness: 0.035, material: 'paint' }, SW, { fit: { span: 0.62 } });
add('spoilers', 'sp_gurney', 'Gurney strip', 'A tiny upright strip.', 'spoiler', { style: 'lip', chord: 0.05, thickness: 0.05, material: 'black' }, SW, { fit: { span: 0.6 } });
add('spoilers', 'sp_ducktail', 'Ducktail', 'Flicked-up tail kick.', 'spoiler', { style: 'ducktail', chord: 0.16, thickness: 0.03, angle: 8, material: 'paint' }, SW, { fit: { span: 0.68 } });
add('spoilers', 'sp_whale', 'Whale tail', 'A large moulded tail shelf.', 'spoiler', { style: 'ducktail', chord: 0.32, thickness: 0.08, angle: 14, material: 'paint' }, SW, { fit: { span: 0.78 } });
add('spoilers', 'sp_pedestal', 'Pedestal wing', 'Wing on two plate pylons.', 'spoiler', { style: 'pedestal', chord: 0.24, height: 0.13, endplates: true, material: 'carbon' }, SW, { fit: { span: 0.75 } });
add('spoilers', 'sp_low_wing', 'Low wing', 'Compact low-profile wing.', 'spoiler', { style: 'pedestal', chord: 0.16, height: 0.07, endplates: false, thickness: 0.03, material: 'carbon' }, SW, { fit: { span: 0.66 } });
add('spoilers', 'sp_swan', 'Swan-neck wing', 'Race wing hung from curved mounts.', 'spoiler', { style: 'swan', chord: 0.26, height: 0.16, endplates: true, material: 'carbon' }, SW, { fit: { span: 0.8 } });
add('spoilers', 'sp_gt', 'GT wing', 'Big track wing with tall end plates.', 'spoiler', { style: 'swan', chord: 0.34, height: 0.24, angle: 11, endplates: true, endplateHeight: 0.2, thickness: 0.05, material: 'carbon' }, SW, { fit: { span: 0.88 } });
add('spoilers', 'sp_active', 'Active rear wing', 'Pedestal wing that rises with speed (BeamNG active aero).', 'spoiler', { style: 'pedestal', chord: 0.24, height: 0.08, endplates: true, active: 'speed-raise', material: 'carbon' }, SW, { fit: { span: 0.76 } });
add('spoilers', 'sp_biplane', 'Biplane wing', 'Two stacked wing elements.', 'spoiler', { style: 'biplane', chord: 0.26, height: 0.14, endplates: true, material: 'carbon' }, SW, { fit: { span: 0.8 } });

// Diffusers
const DF = 'diffuser';
add('diffusers', 'diff_4', 'Four-fin diffuser', 'Compact diffuser with four fins.', 'diffuser', { fins: 4, angle: 10, length: 0.26, endplates: true }, DF, { fit: { span: 0.5 } });
add('diffusers', 'diff_6', 'Six-fin diffuser', 'Road-sport diffuser.', 'diffuser', { fins: 6, angle: 12, length: 0.3 }, DF, { fit: { span: 0.55 } });
add('diffusers', 'diff_9', 'Wide nine-fin diffuser', 'Wide race diffuser.', 'diffuser', { fins: 9, angle: 14, length: 0.34, height: 0.11 }, DF, { fit: { span: 0.7 } });
add('diffusers', 'diff_steep', 'Steep ramp diffuser', 'Steep ramp with five fins.', 'diffuser', { fins: 5, angle: 22, length: 0.28, height: 0.1 }, DF, { fit: { span: 0.55 } });
add('diffusers', 'diff_open', 'Open tray', 'Simple tray with end plates only.', 'diffuser', { fins: 0, angle: 8, length: 0.22, endplates: true }, DF, { fit: { span: 0.6 } });

// Side skirts
add('side_skirts', 'skirt_subtle', 'Subtle skirt', 'Thin body-colour sill extension.', 'side_skirt', { height: 0.06, depth: 0.03, material: 'paint' }, 'flank_low', PAIR);
add('side_skirts', 'skirt_wide', 'Wide skirt', 'Deeper body-colour skirt.', 'side_skirt', { height: 0.1, depth: 0.06, material: 'paint' }, 'flank_low', PAIR);
add('side_skirts', 'skirt_aggressive', 'Aggressive skirt', 'Deep carbon skirt with a pronounced lip.', 'side_skirt', { height: 0.13, depth: 0.09, material: 'carbon' }, 'flank_low', PAIR);
add('side_skirts', 'skirt_black', 'Black skirt', 'Black sill cladding.', 'side_skirt', { height: 0.09, depth: 0.045, material: 'black' }, 'flank_low', PAIR);
add('side_skirts', 'step_ribbed', 'Running board', 'Ribbed black running board.', 'running_board', { style: 'ribbed' }, 'flank_low', PAIR);
add('side_skirts', 'step_tube', 'Tube side bar', 'Chrome tube side step.', 'running_board', { style: 'tube', finish: 'chrome' }, 'flank_low', PAIR);
add('side_skirts', 'step_flat', 'Flat sill step', 'Low flat step plate.', 'running_board', { style: 'flat', depth: 0.1 }, 'flank_low', PAIR);

// Fenders
add('fenders', 'flare_boxy', 'Bolt-on riveted flare', 'Square bolt-on flares with rivets.', 'fender_flare', { style: 'boxy', flare: 0.04, band: 0.05, material: 'black' }, 'flares', PAIR);
add('fenders', 'flare_smooth', 'Smooth wide-body flare', 'Rounded, body-colour wide-body arches.', 'fender_flare', { style: 'smooth', flare: 0.06, band: 0.07, material: 'paint' }, 'flares', PAIR);
add('fenders', 'flare_offroad', 'Off-road flare', 'Chunky black plastic flares with rivets.', 'fender_flare', { style: 'offroad', flare: 0.05, band: 0.09 }, 'flares', PAIR);
add('fenders', 'arch_trim_thin', 'Thin arch trim', 'A slim black arch moulding.', 'fender_flare', { style: 'trim', flare: 0.012, band: 0.022 }, 'flares', PAIR);
add('fenders', 'arch_trim_chrome', 'Chrome arch trim', 'Bright chrome arch edging.', 'fender_flare', { style: 'chrome', flare: 0.014, band: 0.022 }, 'flares', PAIR);
add('fenders', 'arch_trim_rugged', 'Rugged arch trim', 'Wide matte arch cladding.', 'fender_flare', { style: 'rugged', flare: 0.02, band: 0.06 }, 'flares', PAIR);
add('fenders', 'vent_gills', 'Fender gills', 'Four chrome gills behind the front wheel.', 'fender_vent', { slots: 4, finish: 'chrome', slant: 25 }, 'flank:front2', PAIR);
add('fenders', 'vent_slots', 'Fender slots', 'Two black slots behind the front wheel.', 'fender_vent', { slots: 2, finish: 'black', slant: 18, width: 0.14 }, 'flank:front2', PAIR);
add('fenders', 'vent_louvre', 'Wide louvre vent', 'Six-bar wide louvre vent.', 'fender_vent', { slots: 6, finish: 'body', slant: 30, width: 0.26, height: 0.12 }, 'flank:front2', PAIR);

// Hood
const HD = 'hood:0';
add('hood', 'hood_scoop_ramp', 'Ram-air scoop', 'Forward-facing ramp scoop.', 'hood_scoop', { style: 'ramp', length: 0.5, height: 0.07 }, HD, { fit: { width: 0.2 } });
add('hood', 'hood_scoop_twin', 'Twin scoops', 'Two narrow scoops.', 'hood_scoop', { style: 'dual', length: 0.5, height: 0.06 }, HD, { fit: { width: 0.3 } });
add('hood', 'hood_bulge', 'Power bulge', 'A closed raised bulge.', 'hood_scoop', { style: 'bulge', length: 0.7, height: 0.05 }, HD, { fit: { width: 0.18 } });
add('hood', 'hood_naca_single', 'NACA duct', 'Centre flush duct.', 'naca_duct', { width: 0.16, length: 0.34 }, HD);
add('hood', 'hood_naca_twin', 'Twin NACA ducts', 'A flush duct each side.', 'naca_duct', { width: 0.13, length: 0.3 }, 'hood:0.22', PAIR);
add('hood', 'hood_louvres_6', 'Louvres', 'Six raised louvres.', 'louvres', { count: 6, height: 0.02 }, HD, { fit: { width: 0.22 } });
add('hood', 'hood_louvres_wide', 'Wide louvres', 'Ten wide louvres.', 'louvres', { count: 10, pitch: 0.045, height: 0.018 }, HD, { fit: { width: 0.38 } });
add('hood', 'hood_vent_slots', 'Vent slots', 'Three flat vent slots.', 'louvres', { count: 3, pitch: 0.06, height: 0.008 }, HD, { fit: { width: 0.3 } });

// Mirrors
add('mirrors', 'mirror_classic', 'Classic stalk', 'Stalk-mounted oval mirror.', 'mirror', { style: 'classic', housing: 'body' }, 'mirror', PAIR);
add('mirrors', 'mirror_classic_black', 'Classic, black', 'Classic mirror with a black housing.', 'mirror', { style: 'classic', housing: 'black' }, 'mirror', PAIR);
add('mirrors', 'mirror_aero', 'Aero blade', 'Streamlined blade mount.', 'mirror', { style: 'aero', housing: 'body' }, 'mirror', PAIR);
add('mirrors', 'mirror_aero_carbon', 'Carbon aero', 'Aero mirror in carbon.', 'mirror', { style: 'aero', housing: 'carbon' }, 'mirror', PAIR);
add('mirrors', 'mirror_door', 'Door-mounted', 'Short base fitted directly on the door.', 'mirror', { style: 'door', housing: 'body' }, 'mirror', PAIR);
add('mirrors', 'mirror_camera', 'Camera mirror', 'Slim arm with a rearward camera pod instead of a glass mirror.', 'mirror', { style: 'camera', housing: 'black', width: 0.12, height: 0.06, stalk: 0.04 }, 'mirror', PAIR);
add('mirrors', 'mirror_small', 'Compact', 'Small, neat mirror.', 'mirror', { style: 'classic', housing: 'black', width: 0.14, height: 0.09, stalk: 0.04 }, 'mirror', PAIR);

// Exhausts
add('exhausts', 'exh_round', 'Round pair', 'Twin round tips.', 'exhaust_tip', { style: 'round' }, 'rear:0.6:0.02', PAIR);
add('exhausts', 'exh_oval', 'Oval pair', 'Twin oval tips.', 'exhaust_tip', { style: 'oval' }, 'rear:0.6:0.02', PAIR);
add('exhausts', 'exh_round_large', 'Large round pair', 'Fat round tips.', 'exhaust_tip', { style: 'round', radius: 0.055, length: 0.1 }, 'rear:0.6:0.02', PAIR);
add('exhausts', 'exh_quad', 'Quad tips', 'Four tips in a row.', 'exhaust_tip', { style: 'quad' }, 'rear0:0.02');
add('exhausts', 'exh_centre', 'Centre single', 'One large central tip.', 'exhaust_tip', { style: 'centre' }, 'rear0:0.02');
add('exhausts', 'exh_side', 'Side pipes', 'Pipes along the sills.', 'exhaust_tip', { style: 'side' }, 'flank_low', PAIR);

// Roof
add('roof', 'roof_rack', 'Roof rack', 'Rails and three cross bars.', 'roof_rack', { length: 1.1 }, 'roof:0', { fit: { width: 0.5 } });
add('roof', 'roof_rack_heavy', 'Heavy-duty rack', 'Tall rack with five cross bars.', 'roof_rack', { bars: 5, clearance: 0.09, length: 1.3 }, 'roof:0', { fit: { width: 0.55 } });
add('roof', 'roof_light_bar', 'Light bar', 'Long LED bar on the windscreen header.', 'light_bar', { segments: 12 }, 'roof:-0.4', { fit: { length: 0.45 } });
add('roof', 'roof_light_bar_short', 'Short light bar', 'Compact four-segment bar.', 'light_bar', { segments: 4, length: 0.4 }, 'roof:-0.4');
add('roof', 'roof_antenna_whip', 'Whip antenna', 'Thin whip mast.', 'antenna', { style: 'whip' }, 'roof:0.4');
add('roof', 'roof_antenna_shark', 'Shark-fin antenna', 'Low fin housing.', 'antenna', { style: 'shark' }, 'roof:0.4');
add('roof', 'roof_lidar', 'Lidar sensor pod', 'Spinning lidar puck on the roof, above the windscreen header.', 'sensor_pod', { style: 'lidar', radius: 0.07, height: 0.11 }, 'roof:-0.75');
add('roof', 'roof_sensor_dome', 'Sensor dome', 'Low sensor dome on the roof.', 'sensor_pod', { style: 'dome', radius: 0.08, height: 0.07, glow: false }, 'roof:-0.75');
add('roof', 'roof_glass_panel', 'Panoramic glass roof', 'A large tinted glass panel with a black surround.', 'glass_roof', { thickness: 0.014 }, 'roofglass');
add('roof', 'roof_scoop', 'Roof scoop', 'Forward-facing scoop on the roof.', 'hood_scoop', { style: 'ramp', width: 0.3, length: 0.4, height: 0.06 }, 'roof:-0.2');
add('roof', 'roof_box_slim_black', 'Slim roof box, black', 'Low aerodynamic cargo box in black.', 'roof_box', { length: 1.4, height: 0.2, material: 'black' }, 'roofbox', { fit: { width: 0.34 } });
add('roof', 'roof_box_slim_body', 'Slim roof box, body colour', 'Low aerodynamic cargo box painted to match.', 'roof_box', { length: 1.4, height: 0.2, material: 'paint' }, 'roofbox', { fit: { width: 0.34 } });
add('roof', 'roof_box_large_black', 'Large roof box, black', 'Tall full-length cargo box in black.', 'roof_box', { length: 1.9, height: 0.36, material: 'black' }, 'roofbox', { fit: { width: 0.5 } });
add('roof', 'roof_box_large_body', 'Large roof box, body colour', 'Tall full-length cargo box painted to match.', 'roof_box', { length: 1.9, height: 0.36, material: 'paint' }, 'roofbox', { fit: { width: 0.5 } });
add('roof', 'roof_rails_black', 'Roof rails, black', 'A pair of low longitudinal rails along the roof edges.', 'roof_rails', { finish: 'black' }, 'roofrails', PAIR);
add('roof', 'roof_rails_silver', 'Roof rails, silver', 'Bright silver longitudinal roof rails.', 'roof_rails', { finish: 'chrome' }, 'roofrails', PAIR);
add('roof', 'roof_spoiler', 'Roof spoiler', 'Lip at the roof trailing edge.', 'spoiler', { style: 'lip', chord: 0.1, thickness: 0.04, material: 'black' }, 'roofedge:0.05', { fit: { span: 0.6 } });

// Bumpers and guards
add('bumpers', 'bull_bar_chrome', 'Chrome bull bar', 'Full-height chrome bull bar with skid plate.', 'bull_bar', { finish: 'chrome' }, 'front0:0.2', { fit: { width: 0.5 } });
add('bumpers', 'bull_bar_black', 'Black bull bar', 'Blacked-out heavy bar.', 'bull_bar', { finish: 'black', tube: 0.03 }, 'front0:0.2', { fit: { width: 0.55 } });
add('bumpers', 'bull_bar_low', 'Low bar', 'Short bar protecting the lower nose.', 'bull_bar', { finish: 'chrome', height: 0.3 }, 'front0:0.2', { fit: { width: 0.48 } });
add('bumpers', 'nudge_bar', 'Nudge bar', 'Single low chrome tube.', 'nudge_bar', { finish: 'chrome' }, 'front0:0.3', { fit: { width: 0.4 } });
add('bumpers', 'nudge_bar_twin', 'Twin nudge bar', 'Two low black tubes.', 'nudge_bar', { finish: 'black', bars: 2 }, 'front0:0.3', { fit: { width: 0.42 } });
add('bumpers', 'tow_hook_front', 'Front tow hook', 'Tow eye on the nose.', 'tow_hook', {}, 'front:0.35:0.1');
add('bumpers', 'tow_hook_rear', 'Rear tow hook', 'Tow eye at the tail.', 'tow_hook', {}, 'rear:0.35:0.1');
add('bumpers', 'guard_bars', 'Bumper bars', 'Vertical guard bars at the corners.', 'bumper_guard', { style: 'bars' }, 'front:0.82:0.35', PAIR);
add('bumpers', 'guard_horns', 'Over-rider horns', 'Chrome bumper horns.', 'bumper_guard', { style: 'horn' }, 'front:0.78:0.3', PAIR);
add('bumpers', 'guard_rear', 'Rear corner guards', 'Corner plates for the tail.', 'bumper_guard', { style: 'plate', finish: 'black' }, 'rear:0.85:0.3', PAIR);

for (const end of ['front', 'rear']) for (const [style, label, height] of [['chrome_blade', '1970s chrome blade', 0.1], ['rubber', 'Black plastic bar', 0.14], ['sculpted', 'Body-colour sculpted', 0.26]] as const)
  add('bumpers', `bumper_${end}_${style}`, `${end === 'front' ? 'Front' : 'Rear'} ${label}`, 'Full-width breakaway bumper with adjustable wrap, recess and overriders.', 'bumper', { style, height, wrap: 0.14 }, `${end}0:0.25`, { fit: { width: 0.92 } });

// Off-road and utility
add('utility', 'snorkel_round', 'Snorkel, round ram head', 'Raised air intake up the A-pillar with a round forward-facing ram head.', 'snorkel', { style: 'round' }, 'snorkel', { fit: { radius: 0.02 } });
add('utility', 'snorkel_square', 'Snorkel, square head', 'Raised air intake up the A-pillar with a square forward head.', 'snorkel', { style: 'square' }, 'snorkel', { fit: { radius: 0.02 } });
add('utility', 'spare_exposed', 'Rear spare wheel', 'Exposed tyre and rim carried on the tail.', 'spare_wheel', { cover: 'none' }, 'spare', { fit: { radius: 0.19, width: 0.115 } });
add('utility', 'spare_cover_body', 'Spare wheel, body-colour cover', 'Rear spare wheel under a painted soft cover.', 'spare_wheel', { cover: 'paint' }, 'spare', { fit: { radius: 0.19, width: 0.115 } });
add('utility', 'spare_cover_black', 'Spare wheel, black cover', 'Rear spare wheel under a black soft cover.', 'spare_wheel', { cover: 'black' }, 'spare', { fit: { radius: 0.19, width: 0.115 } });
add('utility', 'hitch_ball', 'Ball tow hitch', 'Towbar with a chrome tow ball under the rear bumper.', 'tow_hitch', { style: 'ball' }, 'hitch');
add('utility', 'hitch_receiver', 'Receiver hitch', 'Square 2-inch receiver with a hitch pin.', 'tow_hitch', { style: 'receiver' }, 'hitch');
add('utility', 'rear_ladder', 'Rear ladder', 'Two rails and rungs up the tailgate towards the roof.', 'rear_ladder', {}, 'ladder', { fit: { width: 0.21 } });

// Plates and badges
for (const [k, label] of [['eu', 'EU'], ['us', 'US'], ['jp', 'JP']] as const) {
  add('plates_badges', `plate_front_${k}`, `Front plate (${label})`, `${label}-size front number plate.`, 'license_plate', { size: k }, 'front0:0.24');
  add('plates_badges', `plate_rear_${k}`, `Rear plate (${label})`, `${label}-size rear number plate.`, 'license_plate', { size: k }, 'rear0:0.24');
}
for (const [k, label] of [['ring', 'Ring'], ['shield', 'Shield'], ['wing', 'Wings'], ['star', 'Star'], ['chevron', 'Chevron']] as const)
  add('plates_badges', `badge_${k}`, `${label} badge`, `Abstract ${label.toLowerCase()} emblem on the nose.`, 'badge', { shape: k, size: 0.085 }, 'front0:0.88');
add('plates_badges', 'badge_rear_ring', 'Rear badge', 'Ring emblem on the tail.', 'badge', { shape: 'ring', size: 0.08 }, 'rear0:0.8');

// Details
add('details', 'wiper', 'Windscreen wiper', 'A wiper blade at the windscreen base.', 'wiper', {}, 'wiper', { fit: { length: 0.28 } });
add('details', 'fuel_filler_round', 'Fuel filler, round flap', 'Round body-colour fuel flap on the right rear fender.', 'fuel_filler', { shape: 'round', finish: 'body' }, 'fuel', { fit: { size: 0.058 } });
add('details', 'fuel_filler_square', 'Fuel filler, square flap', 'Square fuel flap with a chrome-ring cap on the right rear fender.', 'fuel_filler', { shape: 'square', finish: 'body', cap: true }, 'fuel', { fit: { size: 0.056 } });
add('details', 'wiper_rear', 'Rear window wiper', 'A wiper blade at the base of the rear glass.', 'wiper', { angle: 4 }, 'rearwiper', { fit: { length: 0.2 } });
add('details', 'deflector_smoked', 'Window wind deflectors', 'Smoked visors above the front side windows.', 'wind_deflector', { edge: 'none' }, 'visor', PAIR);
add('details', 'deflector_chrome', 'Wind deflectors, chrome edge', 'Smoked visors with a bright lower edge trim.', 'wind_deflector', { edge: 'chrome' }, 'visor', PAIR);
add('details', 'hood_pins_chrome', 'Hood pins', 'Pair of chrome pins with lanyard clips at the hood front.', 'hood_pin', { style: 'pin', finish: 'chrome' }, 'hoodpins', PAIR);
add('details', 'hood_pins_flip', 'Flip-over hood latches', 'Pair of black race-style flip-over hood pins.', 'hood_pin', { style: 'flip', finish: 'black' }, 'hoodpins', PAIR);
add('details', 'handle_pull', 'Pull handles', 'Body-colour pull bars on the front doors.', 'door_handle', { style: 'pull', finish: 'body' }, 'door', PAIR);
add('details', 'handle_chrome', 'Chrome handles', 'Chrome pull bars.', 'door_handle', { style: 'pull', finish: 'chrome' }, 'door', PAIR);
add('details', 'handle_flush', 'Flush handles', 'Flush recessed levers.', 'door_handle', { style: 'flush', finish: 'body' }, 'door', PAIR);
add('details', 'flaps_rear', 'Rear mud flaps', 'Black flaps behind the rear wheels.', 'mud_flap', { style: 'plain' }, 'flaps:rear', PAIR);
add('details', 'flaps_front', 'Front mud flaps', 'Flaps behind the front wheels.', 'mud_flap', { style: 'bevel', width: 0.18, height: 0.22 }, 'flaps:front', PAIR);
add('details', 'flaps_all', 'Mud flaps (all four)', 'Sport flaps at every wheel.', 'mud_flap', { style: 'sport' }, 'flaps:all', PAIR);
add('details', 'window_louvres', 'Rear window louvres', 'Slatted louvres over the rear glass.', 'window_louvres', {}, 'louvres', { fit: { width: 0.4 } });
add('details', 'canard_single', 'Dive planes', 'Single canard each side of the nose.', 'canard', { count: 1 }, 'front:0.88:0.1', PAIR);
add('details', 'canard_double', 'Double dive planes', 'Stacked canards.', 'canard', { count: 2, tilt: 20 }, 'front:0.88:0.12', PAIR);

export const FIXTURE_VARIANTS: FixtureVariant[] = defs.map((d) => ({ id: d.id, label: d.label, category: d.category, type: d.type, values: d.values, description: d.description, mirror: d.mirror }));
const DEF = new Map(defs.map((d) => [d.id, d]));
const CATEGORY = new Map(FIXTURE_CATEGORIES.map((c) => [c.id, c]));

// ---------------------------------------------------------------------------------------------------------------
// Placement

interface Ctx {
  s: BodySurface;
  bw: number;
  front: Face;
  rear: Face;
  yBase: number;
  belt: number;
}
const ctxCache = new WeakMap<BodySurface, Ctx>();

const fallbackFace = (s: BodySurface, front: boolean): Face => {
  const { min, max } = s.bounds;
  const zLo = min[2] + 0.2;
  return {
    zLo,
    zHi: zLo + 0.35,
    halfWidth: () => (max[0] - min[0]) * 0.3,
    at(x, z) {
      const h = s.raycast([x, front ? min[1] - 1 : max[1] + 1, z], [0, front ? 1 : -1, 0]) ?? s.project([x, front ? min[1] : max[1], z]);
      return { u: h.u, v: h.v };
    }
  };
};

function context(s: BodySurface): Ctx {
  const cached = ctxCache.get(s);
  if (cached) return cached;
  const { min, max } = s.bounds;
  const lay = s.layout;
  const bw = max[0] - min[0];
  let yBase = lay.cabin.min[1];
  let prev: number | null = null;
  for (let y = Math.max(min[1] + 0.3, lay.cabin.min[1] - 0.35); y < lay.cabin.min[1] + 0.2; y += 0.02) {
    const h = s.raycast([bw * 0.2, y, max[2] + 1], [0, 0, -1]);
    if (!h) continue;
    if (prev !== null && h.position[2] - prev > 0.012) {
      yBase = Math.max(y, lay.cabin.min[1] - 0.06);
      break;
    }
    prev = h.position[2];
  }
  const c: Ctx = {
    s,
    bw,
    front: endFace(s, true) ?? fallbackFace(s, true),
    rear: endFace(s, false) ?? fallbackFace(s, false),
    yBase,
    belt: lay.cabin.min[2] + 0.6 * (lay.cabin.max[2] - lay.cabin.min[2])
  };
  ctxCache.set(s, c);
  return c;
}

interface Placed {
  a: { u: number; v: number };
  mirror?: boolean;
  values?: Values;
  offset?: number;
  rotation?: number;
  key?: string;
}
const down = (c: Ctx, x: number, y: number) => c.s.raycast([x, y, c.s.bounds.max[2] + 1], [0, 0, -1]);
const flank = (c: Ctx, y: number, z: number) => c.s.raycast([c.s.bounds.max[0] + 1, y, z], [-1, 0, 0]);
/** Flank hit near (y, z), retrying at nearby stations when the first ray misses (arches, body ends). */
const flankNear = (c: Ctx, y: number, z: number): SurfacePoint | null => {
  for (const [dy, dz] of [[0, 0], [0, 0.08], [0, -0.08], [0.1, 0], [-0.1, 0], [0.2, 0.1], [-0.2, 0.1], [0.3, 0.15], [-0.3, 0.15], [0, -0.16], [0, -0.24], [0, -0.32]]) {
    const h = flank(c, y + dy, z + dz);
    if (h && Math.abs(h.normal[0]) > 0.4) return h;
  }
  return null;
};

/** Rear-most station of the roof / deck (top surface that faces up), then `back` metres forward. */
function trailingEdge(c: Ctx, back: number): SurfacePoint | null {
  const { max } = c.s.bounds;
  for (let y = max[1] - 0.01; y > max[1] - 1.4; y -= 0.02) {
    const h = down(c, 0, y);
    if (h && h.normal[2] > 0.8) return down(c, 0, y - back) ?? h;
  }
  return null;
}

/** Rotation about the surface normal (deg) that turns the fixture's local +x toward the world direction `dir`. */
function rotationToAlign(s: BodySurface, a: { u: number; v: number }, dir: V3): number {
  const f = fixtureFrame(s, a.u, a.v);
  const t = dir.map((x, i) => x - f.z[i] * (dir[0] * f.z[0] + dir[1] * f.z[1] + dir[2] * f.z[2])) as V3;
  const tx = t[0] * f.x[0] + t[1] * f.x[1] + t[2] * f.x[2], ty = t[0] * f.y[0] + t[1] * f.y[1] + t[2] * f.y[2];
  return Math.hypot(tx, ty) < 1e-6 ? 0 : (Math.atan2(ty, tx) * 180) / Math.PI;
}

type Placer = (c: Ctx, d: VariantDef, args: string[]) => Placed[];

function endPlace(c: Ctx, front: boolean, xf: number, zf: number, d: VariantDef): Placed[] {
  const f = front ? c.front : c.rear;
  const rg = f.zHi - f.zLo;
  const z = Math.min(f.zLo + zf * rg, f.zLo + (front ? 0.5 : d.type === 'taillight' ? 0.42 : 0.4));
  const x = xf * f.halfWidth(z);
  const a = f.at(x, z);
  return a ? [{ a, mirror: x > 0.01 && d.mirror }] : [];
}

let curSurface: BodySurface | null = null;
const at = (h: SurfacePoint | null, extra: Partial<Placed> = {}): Placed[] => (h ? [{ a: curSurface ? refineUV(curSurface, h) : { u: h.u, v: h.v }, ...extra }] : []);

/** Longitudinal extent (y) of the flat part of the roof along the centreline. */
function roofSpan(c: Ctx): [number, number] {
  const lay = c.s.layout;
  const top = c.s.bounds.max[2];
  let lo = Infinity,
    hi = -Infinity;
  for (let y = lay.cabin.min[1]; y < lay.cabin.max[1] + 0.3; y += 0.03) {
    const h = down(c, 0, y);
    if (h && h.normal[2] > 0.9 && h.position[2] > top - 0.12) {
      lo = Math.min(lo, y);
      hi = Math.max(hi, y);
    }
  }
  if (!(hi > lo)) {
    lo = lay.cabin.min[1] + 0.3;
    hi = lay.cabin.max[1] - 0.3;
  }
  return [lo, hi];
}

const PLACERS: Record<string, Placer> = {
  formula_wing(c) {
    return at(down(c, 0, c.s.bounds.min[1] + 0.22));
  },
  front: (c, d, [xf, zf]) => endPlace(c, true, +xf, +zf, d),
  rear: (c, d, [xf, zf]) => endPlace(c, false, +xf, +zf, d),
  front0: (c, d, [zf]) => endPlace(c, true, 0, +zf, d),
  rear0: (c, d, [zf]) => endPlace(c, false, 0, +zf, d),
  splitter(c) {
    const z = c.front.zLo + 0.03;
    const a = c.front.at(0, z);
    // A nose cone may be much narrower than the sidepods. A body lip should fit the nose, not float beside it.
    const narrow = c.bw < c.s.layout.trackFront - c.s.layout.wheelWidthFront - 0.04;
    return a ? [{ a, ...(narrow ? { values: { span: Math.max(0.3, c.front.halfWidth(z) * 1.8) } } : {}) }] : [];
  },
  diffuser(c) {
    const a = c.rear.at(0, c.rear.zLo + 0.05);
    return a ? [{ a }] : [];
  },
  deck(c, d) {
    const style = String(d.values.style ?? 'lip');
    const back = style === 'ducktail' ? 0.1 : style === 'lip' ? 0.05 : 0.26;
    return at(trailingEdge(c, back), { offset: style === 'ducktail' || style === 'lip' ? -0.008 : 0 });
  },
  roofedge: (c, _d, [back]) => at(trailingEdge(c, +back), { offset: -0.004 }),
  roof(c, _d, [f]) {
    const [lo, hi] = roofSpan(c);
    return at(down(c, 0, (lo + hi) / 2 + +f * (hi - lo) * 0.5));
  },
  roofglass(c) {
    const [lo, hi] = roofSpan(c);
    const y = (lo + hi) / 2;
    let x = 0;
    for (let xx = 0.04; xx < c.bw / 2; xx += 0.02) {
      const h = down(c, xx, y);
      if (!h || h.normal[2] < 0.82) break;
      x = xx;
    }
    return at(down(c, 0, y), { offset: -0.004, values: { width: Math.max(0.3, 2 * (x - 0.1)), length: Math.max(0.4, (hi - lo) * 0.72) } });
  },
  roofbox(c, d) {
    const [lo, hi] = roofSpan(c);
    const length = Math.max(0.5, Math.min(Number(d.values.length ?? 1.5), (hi - lo) * 0.94));
    return at(down(c, 0, (lo + hi) / 2), { values: { length } });
  },
  roofrails(c) {
    const [lo, hi] = roofSpan(c);
    const y = (lo + hi) / 2;
    let x = 0;
    for (let xx = 0.04; xx < c.bw / 2; xx += 0.02) {
      const h = down(c, xx, y);
      if (!h || h.normal[2] < 0.82) break;
      x = xx;
    }
    const inset = clamp(x - 0.07, 0.12, c.bw / 2);
    return at(down(c, inset, y), { mirror: true, values: { length: Math.min(2.4, Math.max(0.4, (hi - lo) * 1.05)) } });
  },
  snorkel(c) {
    const lay = c.s.layout;
    const top = lay.cabin.max[2];
    let h: SurfacePoint | null = null;
    const archTop = lay.hubZFront + lay.wheelRadiusFront * 0.85;
    // the fender / cowl beside the A-pillar foot; never down in a wheel arch
    for (const dy of [-0.1, -0.25, 0.05, 0.2])
      for (const dz of [0.22, 0.14, 0.3, 0.06, 0.0]) {
        const k = flankNear(c, c.yBase + dy, c.belt - dz);
        if (k && k.position[2] > archTop && k.normal[0] > 0.55 && k.normal[2] < 0.7) {
          h = k;
          break;
        }
      }
    if (!h) return [];
    let yTop = c.yBase + 0.5;
    let zTop = top;
    for (let y = c.yBase; y < c.yBase + 1.2; y += 0.03) {
      const t = down(c, 0, y);
      if (t && t.position[2] > top - 0.1) {
        yTop = y;
        zTop = t.position[2];
        break;
      }
    }
    const H = clamp(zTop - h.position[2] - 0.02, 0.3, 1.3);
    const rake = clamp((Math.atan2(yTop - h.position[1], H) * 180) / Math.PI, 0, 50);
    const upper = flank(c, h.position[1] + (yTop - h.position[1]) * 0.9, h.position[2] + H * 0.9);
    const tuck = upper ? clamp(h.position[0] - upper.position[0], 0, 0.22) : 0.04;
    return at(h, { values: { height: H, rake, tuck } });
  },
  spare(c, d) {
    const f = c.rear;
    const { min } = c.s.bounds;
    const mid = (f.zLo + f.zHi) / 2;
    const R0 = (d.fit?.radius ?? 0.19) * c.bw;
    const R = Math.min(R0, Math.max(0.2, f.halfWidth(mid) * 0.95));
    const zc = Math.max(mid, min[2] + 0.3 + R);
    const a = f.at(0, zc) ?? f.at(0, mid);
    return a ? [{ a, values: { radius: R } }] : [];
  },
  hitch(c) {
    const a = c.rear.at(0, c.rear.zLo + 0.03);
    return a ? [{ a }] : [];
  },
  ladder(c) {
    const f = c.rear;
    const a = f.at(0, f.zLo + 0.3);
    if (!a) return [];
    const pz = c.s.pointAt(a.u, a.v).position[2];
    const H = clamp(Math.min(c.s.layout.cabin.max[2] - pz - 0.1, f.zHi - pz + 0.15), 0.3, 1.6);
    return [{ a, values: { height: H } }];
  },
  fuel(c) {
    const lay = c.s.layout;
    const z = Math.min(Math.max(lay.hubZRear + lay.wheelRadiusRear + 0.12, c.belt - 0.2), c.belt - 0.05);
    const y = Math.min(lay.rearAxleY + 0.2, c.s.bounds.max[1] - 0.35);
    return at(flankNear(c, y, z));
  },
  rearwiper(c) {
    const lay = c.s.layout;
    const zTarget = c.belt + 0.4 * (lay.cabin.max[2] - c.belt);
    for (const dz of [0, -0.06, 0.06, -0.12, 0.12]) {
      const h = c.s.raycast([0, c.s.bounds.max[1] + 1, zTarget + dz], [0, -1, 0]);
      if (h && h.normal[1] > 0.25 && h.position[2] > c.belt - 0.02) return at(h);
    }
    return [];
  },
  visor(c, d) {
    // the real front side window (glass pane extent and top-edge heights come with the body); open cars have none
    const w = c.s.frontSideWindow;
    if (!w) return [];
    const yMid = (w.yFront + w.yRear) / 2;
    const zTop = (w.zFront + w.zRear) / 2;
    const h = flank(c, yMid, zTop - 0.02);
    if (!h) return [];
    // the window top edge in the side view, relative to where the fixture frame's own along-car axis already points
    const dy = w.yRearZ - w.yFrontZ,
      dz = w.zRear - w.zFront;
    const fy = fixtureFrame(c.s, h.u, h.v).y;
    const pitch = (Math.atan2(dz, dy) - Math.asin(clamp(fy[2], -1, 1))) * (180 / Math.PI);
    return at(h, { mirror: d.mirror, values: { length: Math.max(0.2, Math.hypot(dy, dz) - 0.04), pitch: clamp(pitch, -45, 45) } });
  },
  hoodpins(c, d) {
    const x0 = 0.22 * c.bw;
    for (let x = x0; x > 0.05; x -= 0.04) {
      for (let y = c.s.bounds.min[1] + 0.1; y < c.yBase - 0.2; y += 0.02) {
        const h = down(c, x, y);
        if (h && h.normal[2] > 0.85) return at(down(c, x, y + 0.1) ?? h, { mirror: d.mirror });
      }
    }
    return [];
  },
  ditch(c, d) {
    for (const dy of [-0.05, -0.15, 0.05, -0.3, 0.15])
      for (let x = 0.4 * c.bw; x > 0.1; x -= 0.03) {
        const h = down(c, x, c.yBase + dy);
        if (h && h.normal[2] > 0.3) return at(h, { mirror: d.mirror });
      }
    return [];
  },
  flankrear(c, d) {
    const lay = c.s.layout;
    const y = lay.rearAxleY - lay.wheelRadiusRear * 1.75;
    let h: SurfacePoint | null = null;
    for (const dz of [0.22, 0.3, 0.14, 0.4]) {
      h = flankNear(c, y, c.belt - dz);
      if (h) break;
    }
    return at(h, { mirror: d.mirror });
  },
  triple(c, d) {
    const f = c.front;
    const rg = f.zHi - f.zLo;
    const z = Math.min(f.zLo + 0.12 * rg, f.zLo + 0.4);
    const half = f.halfWidth(z);
    const centre = f.at(0, z);
    const side = f.at(0.62 * half, z);
    const out: Placed[] = [];
    const h = clamp(0.2 * rg, 0.05, 0.5);
    if (centre) out.push({ a: centre, key: 'c', values: { width: 0.5 * half, height: h } });
    if (side) out.push({ a: side, key: 's', mirror: d.mirror, values: { width: 0.34 * half, height: h * 0.85 } });
    return out;
  },
  hood(c, d, [xf]) {
    const y = (c.s.bounds.min[1] + 0.4 + c.yBase) / 2;
    const x = +xf * c.bw * 0.5;
    return at(down(c, x, y), { mirror: x > 0.01 && d.mirror });
  },
  wiper: (c) => at(down(c, c.bw * 0.12, c.yBase + 0.05)),
  mirror: (c, d) => at(flankNear(c, c.yBase + 0.3, c.belt + 0.02), { mirror: d.mirror }),
  door(c, d) {
    const y = (c.s.layout.seats[0]?.[1] ?? 0.2) + 0.3;
    return at(flank(c, y, c.belt - 0.08), { mirror: d.mirror });
  },
  flank(c, d, [where]) {
    const lay = c.s.layout;
    const y = where === 'front2' ? lay.frontAxleY + lay.wheelRadiusFront * 1.35 : Math.max(c.s.bounds.min[1] + 0.35, lay.frontAxleY - lay.wheelRadiusFront * 1.2);
    const z = c.belt - (where === 'front2' ? 0.22 : 0.2);
    let h = flankNear(c, y, z);
    for (let dy = 0.3; !h && dy < 1.4; dy += 0.15) h = flankNear(c, c.s.bounds.min[1] + dy, z) ?? flankNear(c, c.s.bounds.min[1] + dy, z - 0.2);
    return at(h, { mirror: d.mirror });
  },
  flank_low(c, d) {
    const { min, max } = c.s.bounds;
    const y = (c.s.layout.frontAxleY + c.s.layout.rearAxleY) / 2;
    for (let z = min[2] + 0.04; z < max[2]; z += 0.015) {
      const h = flank(c, y, z);
      if (h && Math.abs(h.normal[0]) > 0.5) return at(h, { mirror: d.mirror });
    }
    return [];
  },
  flares(c, d) {
    const lay = c.s.layout;
    const out: Placed[] = [];
    for (const [key, y, R, hubZ] of [['f', lay.frontAxleY, lay.wheelRadiusFront, lay.hubZFront], ['r', lay.rearAxleY, lay.wheelRadiusRear, lay.hubZRear]] as const) {
      const h = flank(c, y, hubZ + 0.7 * R);
      if (h) out.push({ key, a: refineUV(c.s, h), mirror: d.mirror, values: { radius: R * 1.04 + 0.015, centre: h.position[2] - hubZ } });
    }
    return out;
  },
  flaps(c, d, [which]) {
    const lay = c.s.layout;
    const out: Placed[] = [];
    for (const [key, y, R, hubZ] of [['f', lay.frontAxleY, lay.wheelRadiusFront, lay.hubZFront], ['r', lay.rearAxleY, lay.wheelRadiusRear, lay.hubZRear]] as const) {
      if ((which === 'rear' && key === 'f') || (which === 'front' && key === 'r')) continue;
      let h: SurfacePoint | null = null;
      for (const k of [1.08, 0.95, 0.8]) h = h ?? flankNear(c, y + (key === 'r' ? 1 : 1) * R * k * (y > 0 ? Math.min(1, (c.s.bounds.max[1] - y) / (R * 1.4)) : 1), hubZ - R * 0.45);
      if (h) {
        const a = refineUV(c.s, h);
        // The flap hangs down (+x local); the surface u direction is vertical here, so aim local x at world down.
        out.push({ key, a, mirror: d.mirror, rotation: rotationToAlign(c.s, a, [0, 0, -1]), values: { height: clamp(h.position[2] - c.s.bounds.min[2] - 0.1, 0.1, d.values.height ? Number(d.values.height) : 0.26) } });
      }
    }
    return out;
  },
  louvres(c) {
    const { max } = c.s.bounds;
    const zs: SurfacePoint[] = [];
    for (let z = c.rear.zHi + 0.04; z < max[2]; z += 0.02) {
      const h = c.s.raycast([0, max[1] + 1, z], [0, -1, 0]);
      if (h && h.normal[1] > 0.25 && h.normal[2] > 0.15 && h.normal[2] < 0.9) zs.push(h);
    }
    return zs.length ? at(zs[Math.floor(zs.length / 2)]) : at(trailingEdge(c, 0.2));
  }
};

function valuesFor(d: VariantDef, bw: number, rg: number): Values {
  const v: Values = { ...d.values };
  for (const [k, f] of Object.entries(d.fit ?? {})) v[k] = f * bw;
  for (const [k, f] of Object.entries(d.fitR ?? {})) v[k] = clamp(f * rg, 0.05, 0.5);
  if (LIGHT_CATEGORIES.has(d.category) && typeof v.height === 'number') {
    v.height = Math.min(v.height, Math.max(0.025, rg * 0.65));
    if (d.values.style === 'round' && typeof v.width === 'number') v.width = v.height = Math.min(v.width, v.height);
  }
  return v;
}

const LIGHT_CATEGORIES = new Set(['front_lights', 'rear_lights', 'indicators_fog']);

interface Footprint {
  width: number;
  height: number;
}

/** The actual local-frame footprint, so unusual lamp styles and user-edited sizes still get enough room. */
function fixtureFootprint(typeId: string, values: Values, rotation = 0): Footprint {
  const type = FIXTURE_TYPES.find((t) => t.id === typeId);
  if (!type) return { width: 0.1, height: 0.06 };
  const meshes = type.build(values, [1, 1, 1]);
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity;
  for (const m of meshes)
    for (let i = 0; i < m.positions.length; i += 3) {
      x0 = Math.min(x0, m.positions[i]);
      x1 = Math.max(x1, m.positions[i]);
      y0 = Math.min(y0, m.positions[i + 1]);
      y1 = Math.max(y1, m.positions[i + 1]);
    }
  const w = Number.isFinite(x1 - x0) ? x1 - x0 : 0.1;
  const h = Number.isFinite(y1 - y0) ? y1 - y0 : 0.06;
  const a = Math.abs(rotation * Math.PI / 180);
  return {
    width: Math.max(0.02, Math.abs(Math.cos(a)) * w + Math.abs(Math.sin(a)) * h),
    height: Math.max(0.02, Math.abs(Math.sin(a)) * w + Math.abs(Math.cos(a)) * h)
  };
}

interface OccupiedLight extends Footprint {
  p: V3;
}

function lightOccupancy(surface: BodySurface, existing: FixtureInstance[]): OccupiedLight[] {
  const out: OccupiedLight[] = [];
  for (const e of existing) {
    if (!LIGHT_CATEGORIES.has(fixtureCategoryOf(e) ?? '')) continue;
    const fp = fixtureFootprint(e.type, e.values, e.rotation);
    const add = (v: number) => out.push({ p: surface.pointAt(e.anchor.u, v).position, ...fp });
    add(e.anchor.v);
    const vm = ((1 - e.anchor.v) % 1 + 1) % 1;
    const vn = ((e.anchor.v % 1) + 1) % 1;
    if (e.mirror && Math.abs(vm - vn) > 0.02 && Math.abs(vm - vn) < 0.98) add(vm);
  }
  return out;
}

/** End-face lights share an x/z plane; keep their real mesh footprints separated by a visible gap. */
function clearOfLights(points: V3[], fp: Footprint, occupied: OccupiedLight[]): boolean {
  const gap = 0.018;
  return points.every((p) =>
    occupied.every((o) => {
      // Front and rear lamps have similar x/z coordinates but are metres apart along y.
      if (Math.abs(p[1] - o.p[1]) > 0.45) return true;
      return Math.abs(p[0] - o.p[0]) >= (fp.width + o.width) / 2 + gap || Math.abs(p[2] - o.p[2]) >= (fp.height + o.height) / 2 + gap;
    })
  );
}

/** Preferred spot, then inboard, outboard and rows below (above is the last fallback). */
function placeEndLight(c: Ctx, d: VariantDef, front: boolean, xf: number, zf: number, occupied: OccupiedLight[]): Placed[] {
  const face = front ? c.front : c.rear;
  const rg = face.zHi - face.zLo;
  const z0 = Math.min(face.zLo + zf * rg, face.zLo + (front ? 0.5 : d.type === 'taillight' ? 0.42 : 0.4));
  const values = valuesFor(d, Math.min(c.bw, Math.max(0.2, face.halfWidth(z0) * 2)), rg);
  const fp = fixtureFootprint(d.type, values);
  const candidates: { x: number; z: number; score: number }[] = [];
  const addCandidate = (x: number, z: number, bonus = 0) => {
    const half = face.halfWidth(z);
    if (z - fp.height / 2 < face.zLo - 0.01 || z + fp.height / 2 > face.zHi + 0.02) return;
    if (d.mirror ? x < fp.width / 2 + 0.006 || x + fp.width / 2 > half + 0.015 : Math.abs(x) + fp.width / 2 > half + 0.015) return;
    const desiredX = xf * half;
    // Inboard wins ties, then outboard; below is preferred to above.
    const score = Math.abs(x - desiredX) + Math.abs(z - z0) * 1.5 + (x > desiredX ? 0.004 : 0) + (z > z0 ? 0.08 : 0) + bonus;
    candidates.push({ x, z, score });
  };
  const zStep = fp.height + 0.018;
  for (const z of [z0, z0 - zStep, z0 + zStep, z0 - 2 * zStep]) {
    const half = face.halfWidth(z),
      x0 = xf * half,
      xStep = fp.width + 0.018;
    for (const x of d.mirror ? [x0, x0 - xStep, x0 + xStep, x0 - 2 * xStep, x0 + 2 * xStep] : [x0]) addCandidate(x, z, -0.02);
  }
  // Dense fallback packs a long run of installed catalogue lights without ever reusing occupied space.
  for (let z = face.zLo + fp.height / 2; z <= face.zHi - fp.height / 2 + 0.001; z += Math.max(0.012, fp.height * 0.35)) {
    const half = face.halfWidth(z);
    if (d.mirror) {
      for (let x = fp.width / 2 + 0.007; x <= half - fp.width / 2 + 0.001; x += Math.max(0.012, fp.width * 0.3)) addCandidate(x, z);
    } else addCandidate(0, z);
  }
  candidates.sort((a, b) => a.score - b.score);
  for (const { x, z } of candidates) {
    const a = face.at(x, z);
    if (!a) continue;
    const p = c.s.pointAt(a.u, a.v).position;
    const points = d.mirror ? [p, c.s.pointAt(a.u, 1 - a.v).position] : [p];
    // This also prevents the two members of a mirrored pair meeting across the centreline.
    if (d.mirror && Math.abs(points[0][0] - points[1][0]) < fp.width + 0.012) continue;
    if (clearOfLights(points, fp, occupied)) return [{ a, mirror: d.mirror, values }];
  }
  // Very low noses can be shorter than a catalogue lamp's nominal height. Preserve the semantic first-install
  // placement there; collision-free packing remains mandatory once another light occupies the face.
  if (occupied.length === 0) return endPlace(c, front, xf, zf, d).map((p) => ({ ...p, values }));
  return [];
}

/**
 * Creates the instance(s) for a variant, placed sensibly on this body (semantic placement on the real surface).
 * Exclusive categories: the caller removes existing fixtures of the same category (see fixtureCategoryOf).
 * Returned ids are unique against `existing` (fixtures this install replaces do not count).
 */
export function installFixture(variantId: string, surface: BodySurface, existing: FixtureInstance[]): FixtureInstance[] {
  const d = DEF.get(variantId);
  if (!d) return [];
  const c = context(surface);
  curSurface = surface;
  const [name, ...args] = d.place.split(':');
  const exclusive = CATEGORY.get(d.category)?.exclusive;
  let placed: Placed[];
  if (LIGHT_CATEGORIES.has(d.category) && ['front', 'rear', 'front0', 'rear0'].includes(name)) {
    const centred = name.endsWith('0');
    placed = placeEndLight(c, d, name.startsWith('front'), centred ? 0 : +args[0], +(centred ? args[0] : args[1]), lightOccupancy(surface, existing));
  } else placed = PLACERS[name]?.(c, d, args) ?? [];
  const taken = new Set(existing.filter((e) => !(exclusive && fixtureCategoryOf(e) === d.category)).map((e) => e.id));
  const f = /^rear/.test(d.place) || d.category === 'rear_lights' || d.category === 'diffusers' ? c.rear : c.front;
  const rg = f.zHi - f.zLo;
  return placed.map((p) => {
    const base = p.key ? `${d.id}_${p.key}` : d.id;
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}_${n}`;
    taken.add(id);
    const fitWidth = d.type === 'bumper'
      ? Math.min(c.bw, Math.max(0.2, f.halfWidth(surface.pointAt(p.a.u, p.a.v).position[2]) * 2)) : c.bw;
    return {
      id,
      type: d.type,
      values: { ...valuesFor(d, fitWidth, rg), ...(p.values ?? {}), ...(d.type === 'mirror' ? { doorFrame: true } : {}), _variant: d.id },
      anchor: p.a,
      offset: p.offset ?? (d.type === 'license_plate' ? 0.045 : 0),
      rotation: p.rotation ?? 0,
      scale: [1, 1, 1] as V3,
      mirror: p.mirror ?? false
    };
  });
}

const templateCache = new WeakMap<BodySurface, Map<string, FixtureInstance | null>>();

/**
 * Like installFixture, but puts the part at an anchor the caller chose (a drag-and-drop onto the body) instead of at
 * the semantic spot. Values, offset and rotation come from the variant's normal placement; mirrored variants get
 * their pair on the opposite side unless the drop is on the centreline. Ids are unique against `existing`.
 */
export function installFixtureAt(variantId: string, surface: BodySurface, existing: FixtureInstance[], anchor: { u: number; v: number }): FixtureInstance[] {
  const d = DEF.get(variantId);
  if (!d) return [];
  let cache = templateCache.get(surface);
  if (!cache) templateCache.set(surface, (cache = new Map()));
  let tpl = cache.get(variantId);
  if (tpl === undefined) {
    tpl = installFixture(variantId, surface, [])[0] ?? null;
    cache.set(variantId, tpl);
  }
  const c = context(surface);
  const f = /^rear/.test(d.place) || d.category === 'rear_lights' || d.category === 'diffusers' ? c.rear : c.front;
  const rg = f.zHi - f.zLo;
  const exclusive = CATEGORY.get(d.category)?.exclusive;
  const taken = new Set(existing.filter((e) => !(exclusive && fixtureCategoryOf(e) === d.category)).map((e) => e.id));
  let id = d.id;
  for (let n = 2; taken.has(id); n++) id = `${d.id}_${n}`;
  const x = surface.pointAt(clamp(anchor.u, 0, 1), anchor.v).position[0];
  const fitWidth = d.type === 'bumper' ? Math.min(c.bw, Math.max(0.2, f.halfWidth(surface.pointAt(anchor.u, anchor.v).position[2]) * 2)) : c.bw;
  return [{
    id,
    type: d.type,
    values: tpl ? { ...tpl.values } : { ...valuesFor(d, fitWidth, rg), ...(d.type === 'mirror' ? { doorFrame: true } : {}), _variant: d.id },
    anchor: { u: clamp(anchor.u, 0, 1), v: ((anchor.v % 1) + 1) % 1 },
    offset: tpl?.offset ?? (d.type === 'license_plate' ? 0.045 : 0),
    rotation: tpl?.rotation ?? 0,
    scale: [1, 1, 1],
    mirror: d.mirror && Math.abs(x) > 0.02
  }];
}

/** Category of an installed fixture (by its variant, else by its type), or null if unknown. */
export function fixtureCategoryOf(instance: FixtureInstance): string | null {
  const vid = instance.values?._variant;
  if (typeof vid === 'string' && DEF.has(vid)) return DEF.get(vid)!.category;
  const counts = new Map<string, number>();
  for (const d of defs) if (d.type === instance.type) counts.set(d.category, (counts.get(d.category) ?? 0) + 1);
  if (counts.size === 0) return null;
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

const previewCache = new Map<string, MeshData[]>();
/** The variant's meshes in its local fixture frame (origin at the anchor, +Z out of the surface), for thumbnails. */
export function variantPreviewMeshes(variantId: string): MeshData[] {
  const d = DEF.get(variantId);
  if (!d) return [];
  let m = previewCache.get(variantId);
  if (!m) {
    const type = FIXTURE_TYPES.find((t) => t.id === d.type);
    m = type ? type.build(valuesFor(d, 1.8, 0.4), [1, 1, 1]) : [];
    previewCache.set(variantId, m);
  }
  return m;
}
