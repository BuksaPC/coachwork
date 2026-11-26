/**
 * Blueprint "feature" curves: lines of the drawing that are not cage rows or stations but openings and edges of the
 * built car (side windows, windscreen, rear window, door cuts, wheel-arch lips). Kept free of runtime imports so
 * src/body/blueprint.ts can list them without an import cycle; the logic lives in blueprint-features.ts.
 *
 *  loop: closed outline (handles run around it; the last joins the first).
 *  line: open curve with free handles (not a function of y).
 */
import type { BlueprintCurveDef } from './blueprint';
import { OPENINGS } from './blueprint-opening-defs';

export const FEATURE_CURVES: BlueprintCurveDef[] = [
  { id: 'dloF', label: 'Front side window (DLO)', view: 'side', kind: 'loop' },
  { id: 'dloR', label: 'Rear side window (DLO)', view: 'side', kind: 'loop' },
  { id: 'dloQ', label: 'Quarter window (DLO)', view: 'side', kind: 'loop' },
  { id: 'wsSide', label: 'Windscreen edge, base to header (side)', view: 'side', kind: 'line' },
  { id: 'rwSide', label: 'Rear window edge, top to bottom (side)', view: 'side', kind: 'line' },
  { id: 'archF', label: 'Front wheel-arch lip', view: 'side', kind: 'line' },
  { id: 'archR', label: 'Rear wheel-arch lip', view: 'side', kind: 'line' },
  { id: 'doorF', label: 'Front door cut', view: 'side', kind: 'loop' },
  { id: 'doorR', label: 'Rear door cut', view: 'side', kind: 'loop' },
  { id: 'wsFront', label: 'Windscreen outline (front)', view: 'front', kind: 'loop' },
  { id: 'rwRear', label: 'Rear window outline (rear)', view: 'rear', kind: 'loop' },
  // lamps, grille, plates, intakes, exhaust and bumper outlines: drive the matching fixtures (blueprint-openings.ts)
  ...OPENINGS.map((o): BlueprintCurveDef => ({ id: o.id, label: o.label, view: o.view, kind: 'loop' }))
];
