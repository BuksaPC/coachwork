/**
 * Definitions of the panel-line curves (bonnet / boot / bumper seams; doors are feature curves) of Blueprint mode. Pure data, so the
 * blueprint editor and the projection code share it without import cycles. Handle coordinates follow the blueprint
 * sections: side (h, v) = (y, z); top (x, y); front (x, z); rear (world x, z); half lines store x >= 0 (mirrored).
 */
import type { ReferenceView } from '../core/design';

export interface PanelLineDef {
  id: string;
  label: string;
  view: ReferenceView;
  /** Panel this line belongs to ('door_F', 'door_R', 'hood', 'trunk', 'bumper_F', 'bumper_R'). */
  panel: string;
  /** Closed outline drawn on one side only. Otherwise a half line, mirrored across the car centre. */
  closed: boolean;
  kind: 'section';
  /** Unused (shared shape with the character-curve definitions). */
  row?: number;
  station?: number;
  axis?: 'x' | 'z';
  /** Position in the panel's chain (half lines are joined in this order: centre/underside first). */
  order: number;
}

const D = (id: string, label: string, view: ReferenceView, panel: string, closed: boolean, order = 0): PanelLineDef => ({ id, label, view, panel, closed, kind: 'section', order });

export const PANEL_LINE_DEFS: PanelLineDef[] = [
  D('pl.bumpFSide', 'Front bumper / fender split', 'side', 'bumper_F', false, 0),
  D('pl.bumpRSide', 'Rear bumper split', 'side', 'bumper_R', false, 0),
  D('pl.hood', 'Bonnet outline (half)', 'top', 'hood', false),
  D('pl.trunkTop', 'Boot lid outline (half)', 'top', 'trunk', false, 0),
  D('pl.bumpFFront', 'Bumper / bonnet front edge (half)', 'front', 'bumper_F', false, 1),
  D('pl.trunkRear', 'Boot lid rear outline (half)', 'rear', 'trunk', false, 1),
  D('pl.bumpRRear', 'Rear bumper split (half)', 'rear', 'bumper_R', false, 1)
];
/**
 * Door outlines are blueprint feature curves (doorF / doorR in blueprint-feature-defs.ts), the one source of the door
 * lines. Designs saved with the former panel-line door outlines are migrated on load (normalizeBlueprint).
 */
export const LEGACY_DOOR_LINES: Record<string, 'doorF' | 'doorR'> = { 'pl.doorF': 'doorF', 'pl.doorR': 'doorR' };
export const panelLineDef = (id: string) => PANEL_LINE_DEFS.find((d) => d.id === id);
export const isPanelLineId = (id: string) => id.startsWith('pl.');
