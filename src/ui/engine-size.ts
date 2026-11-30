/** Live engine-size readout shared by the Engine tab: displacement from bore/stroke (or the reverse). Pure, no DOM. */
import { resolveCfg } from '../engine/config';
import { syncBoreStroke } from '../engine/config';
import { resolveParams, type ParamValue } from '../core/params';
import { engineParamDefs } from '../engine/params';

export interface SizeReadout {
  mode: 'displacement' | 'boreStroke';
  cylinders: number;
  litres: number;
  cc: number;
  perCylinderCc: number;
  boreMm: number;
  strokeMm: number;
  /** bore / stroke */
  ratio: number;
  rotary: boolean;
  /** Stroke package multiplier already applied to strokeMm and litres (1 = standard, 1.1 stroker, 0.9 destroked). */
  strokeFactor: number;
}

export function engineSizeReadout(values: Record<string, ParamValue>): SizeReadout {
  const v = resolveParams(engineParamDefs, values);
  const cfg = resolveCfg(values);
  const rotary = v['layout.type'] === 'rotary';
  const cyl = cfg.cyl;
  const mode = v['bottom.sizing'] === 'displacement' ? 'displacement' : 'boreStroke';
  if (rotary) return { mode, cylinders: cyl, litres: cfg.dispL, cc: cfg.dispL * 1000, perCylinderCc: (cfg.dispL * 1000) / Math.max(1, cyl), boreMm: 0, strokeMm: 0, ratio: 0, rotary, strokeFactor: 1 };
  const s = resolveParams(engineParamDefs, syncBoreStroke(v, mode));
  // The crank package changes the stroke the engine really has: show that stroke and the displacement the model uses.
  const bore = s['bottom.bore'] as number, stroke = cfg.stroke;
  const strokeFactor = stroke / (s['bottom.stroke'] as number);
  const litres = (Math.PI / 4) * bore * bore * stroke * cyl * 1000;
  return { mode, cylinders: cyl, litres, cc: litres * 1000, perCylinderCc: (litres * 1000) / cyl, boreMm: bore * 1000, strokeMm: stroke * 1000, ratio: bore / stroke, rotary, strokeFactor };
}
