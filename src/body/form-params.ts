/** Additive form controls. Zero always retains the legacy cage and window layout. */
import type { NumberParam } from '../core/params';

const control = (group: string, id: string, label: string, min: number, max: number, unit: string,
  marks: [number, string][], help: string): NumberParam => ({
  kind: 'number', group, id, label, min, max, default: 0,
  step: unit === '°' ? 0.5 : unit === '%' ? 0.01 : unit === '' ? 0.05 : 0.001,
  unit, displayScale: unit === 'mm' ? 1000 : unit === '%' ? 100 : 1,
  marks: marks.map(([value, label]) => ({ value, label })), help
});
const nose = 'Nose face', tail = 'Rounded tail', glass = 'Greenhouse', fender = 'Fender shoulder';
export const bodyFormParamDefs: NumberParam[] = [
  control(nose, 'nose.upperFaceRake', 'Upper face rake adjustment', -20, 50, '°', [[0, 'Default'], [15, 'Sloped'], [35, 'Swept']], 'Additional rearward lean above the front bumper centre, independent of the lower face. Fades into the hood; zero retains the saved profile.'),
  control(nose, 'nose.lowerFaceRake', 'Lower face rake adjustment', -15, 55, '°', [[0, 'Default'], [20, 'Tucked'], [45, 'Deep tuck']], 'Additional tuck below the front bumper centre. Does not move the upper face or the wheel openings.'),
  control(nose, 'nose.hoodEdgeRoundness', 'Hood leading-edge roll', 0, 0.18, 'mm', [[0, 'Default'], [0.06, 'Rolled'], [0.14, 'Soft']], 'Adds a rolled transition from the hood into the face, softening its transverse crease without rounding the whole hood.'),
  control(nose, 'nose.hoodEdgeHeight', 'Hood edge above lamp line', -0.12, 0.18, 'mm', [[-0.08, 'Low'], [0, 'Default'], [0.1, 'High']], 'Raises the hood leading edge relative to the fender/lamp shoulder. Fades to zero at the cowl; fixture anchor values remain unchanged.'),
  control(nose, 'nose.planRoundness', 'Nose plan curvature', 0, 0.35, 'mm', [[0, 'Default'], [0.12, 'Rounded'], [0.28, 'Swept']], 'Sets back the outer front face in plan view over its full height, independently of the side taper and V-nose projection.'),
  control(nose, 'nose.bonnetVDepth', 'Bonnet V crease depth', 0, 0.06, 'mm', [[0, 'Off'], [0.015, 'Subtle'], [0.04, 'Crisp']], 'Embosses two crisp bonnet ridges converging from the cowl toward the nose centre. These are part of the shell, not fixtures or editable lines.'),
  control(tail, 'rear.planRoundness', 'Tail plan roundness', 0, 0.35, 'mm', [[0, 'Default'], [0.12, 'Rounded'], [0.28, 'Swept']], 'Rounds the rear face corners in plan view over the whole height, separately from boat-tail width taper.'),
  control(tail, 'rear.topRoll', 'Deck-to-tail roll radius', 0, 0.22, 'mm', [[0, 'Default'], [0.07, 'Rolled'], [0.18, 'Soft']], 'Rolls the deck edge down into the tail face. Also relaxes the deck-edge crease; zero keeps the saved deck edge.'),
  control(tail, 'rear.tumbleUnder', 'Tail tumble-under', 0, 55, '°', [[0, 'Default'], [20, 'Tucked'], [45, 'Deep tuck']], 'Tucks the tail forward and slightly inward below the rear bumper line, fading out before the rear wheel.'),
  control(tail, 'rear.faceConvexity', 'Tail face convexity', 0, 0.22, 'mm', [[0, 'Default'], [0.07, 'Convex'], [0.18, 'Round']], 'Rounds the tail vertically about Tail tip height. The tip is limited between the floor and actual deck, so deck height and tail height stay ordered.'),
  control(tail, 'rear.haunchBlend', 'Haunch-to-tail blend', 0, 1, '%', [[0, 'Default'], [0.5, 'Blended'], [1, 'Smooth']], 'Feathers the rear fender haunch and shoulder bulge into the deck and tail after the rear axle, without lowering the arch lip.'),
  control(glass, 'cabin.glassHeight', 'Daylight height adjustment', -0.2, 0.15, 'mm', [[-0.12, 'Low glass'], [0, 'Default'], [0.08, 'Tall glass']], 'Raises or lowers the side-window roof rail independently of the beltline and roof centre. Limited to leave glass height and a positive roof crown.'),
  control(glass, 'cabin.windowUpperLine', 'Window upper-line shape', -1, 1, '%', [[-1, 'Straight'], [0, 'Default'], [1, 'Arched']], 'Straight aligns the roof rail between its end heights; Arched bows it upward. Neither moves the beltline or the roof centre.'),
  control(glass, 'cabin.cPillarRake', 'Rear pillar fast / formal', -0.4, 0.4, 'mm', [[-0.3, 'Fast'], [0, 'Default'], [0.3, 'Formal']], 'Moves the rear roof landing forward for a fast pillar or rearward for a formal one, keeping the deck/glass base fixed. Body length can limit the travel.'),
  control(glass, 'cabin.quarterGlassSize', 'Rear quarter glass growth', -0.3, 0.4, 'mm', [[-0.15, 'Smaller'], [0, 'Default'], [0.25, 'Larger']], 'Moves the quarter-glass divider forward to grow the fixed rear pane, taking space from the rear door pane. Requires Rear quarter window; limited by the available opening.'),
  control(glass, 'cabin.roofSideCurve', 'Roof-to-rail curvature', 0, 1, '%', [[0, 'Default'], [0.5, 'Round'], [1, 'Soft']], 'Rounds the roof shoulders into the rail by changing the cross-section and relaxing the rail crease. Does not change the beltline.'),
  control(fender, 'nose.shoulderRise', 'Front wheel shoulder rise', 0, 0.18, 'mm', [[0, 'Off'], [0.05, 'Raised'], [0.13, 'Pronounced']], 'Lifts a shoulder ridge over the front wheel and blends it back into the cabin beltline. The hood centre and arch lip stay fixed.'),
  control(fender, 'nose.fenderSharpness', 'Fender top crispness', 0, 4, '', [[0, 'Default'], [2, 'Crisp'], [4, 'Hard']], 'Adds a crease along the front fender shoulder and hood-side boundary, fading into the beltline at the cowl. Does not sharpen the roof or rear fenders.')
];
