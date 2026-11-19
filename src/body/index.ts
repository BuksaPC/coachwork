/**
 * STUB — replaced by the body module. Public API (keep these names and signatures):
 *   BODY_TYPES, bodyParamDefs, bodyPreset(type), buildBody(design), applyBrush(design, body, stroke), defaultCuts(design)
 */
import type { BodyResult } from '../core/contracts';
import type { CarDesign, PanelCut, SculptLayer, Values } from '../core/design';
import type { ParamDef } from '../core/params';
import type { Vec3 } from '../core/mesh';
import { box } from '../core/shapes';
import { mockSurface } from '../core/mock-surface';

export const BODY_TYPES: { id: string; label: string }[] = [{ id: 'coupe', label: 'Coupe' }];

export const bodyParamDefs: ParamDef[] = [
  { kind: 'number', id: 'size.wheelbase', label: 'Wheelbase', group: 'Size', min: 1.5, max: 4.5, step: 0.01, default: 2.65, unit: 'm', softMin: 2, softMax: 3.4 }
];

export function bodyPreset(_type: string): Values {
  return { 'size.wheelbase': 2.65 };
}

export type BrushKind = 'grab' | 'smooth' | 'inflate' | 'flatten' | 'crease' | 'pinch';

export interface BrushStroke {
  kind: BrushKind;
  /** World-space hit point and normal under the cursor at the stroke start. */
  point: Vec3;
  normal: Vec3;
  /** For grab: world-space drag delta since the stroke start. Others: ignored. */
  delta: Vec3;
  radius: number; // metres
  strength: number; // 0..1
  symmetric: boolean;
  /** Invert the brush (e.g. deflate, sharpen). */
  invert: boolean;
}

export function buildBody(_design: CarDesign): BodyResult {
  const surface = mockSurface();
  return {
    meshes: [box('body_shell', 'body', 'paint', surface.bounds.min, surface.bounds.max)],
    surface,
    panels: [],
    cage: { positions: new Float32Array(), edges: new Uint32Array() },
    warnings: ['Body module not built yet (stub)']
  };
}

export function applyBrush(design: CarDesign, _body: BodyResult, _stroke: BrushStroke): SculptLayer {
  return design.body.sculpt;
}

export function defaultCuts(_design: CarDesign): PanelCut[] {
  return [];
}
