/** General housing outlines and recessed optical assemblies. Local XY metres, normal +Z. */
import type { Values } from '../core/design';
import type { ParamDef } from '../core/params';
import { Kit, lathe, mTrans, type P2 } from './geom';
import { bParam, cParam, mm, roundLamp, slabInto } from './fixture-lib';
import { grilleOutline, parseGrillePoints } from './grille';

export const HOUSING_SHAPES: [string, string][] = [['teardrop', 'Swept angular teardrop'], ['almond', 'Almond'], ['rectangle', 'Rectangle'], ['trapezoid', 'Trapezoid'], ['polygon', 'Freeform polygon']];
export const HOUSING_LAMPS: [string, string][] = [['single', 'Single round'], ['twin', 'Twin round'], ['triple', 'Triple round'], ['projector', 'Projector pair'], ['led', 'LED strip']];
export function housingParams(): ParamDef[] {
  const opts = [cParam('housingShape', 'Housing outline', 'Body housing', 'teardrop', HOUSING_SHAPES), cParam('housingLamps', 'Lamps inside housing', 'Body housing', 'triple', HOUSING_LAMPS), mm('housingDepth', 'Housing depth', 'Body housing', 0.025, 0.18, 0.065, 0.001), mm('housingEdge', 'Housing edge radius', 'Body housing', 0, 0.03, 0.004, 0.001)];
  return [{ ...bParam('housing', 'Recessed housing with flush lens', 'Body housing', false), help: 'Cuts a closed pocket in the body, places the selected optics on its floor and adds a clear cover following the original skin. Off preserves the original lamp assembly.' }, ...opts.map((p) => ({ ...p, visible: (v: Values) => v.housing === true }))];
}
export function housingOutline(shape: string, w: number, h: number, points?: unknown): P2[] {
  let p: P2[];
  switch (shape) {
    case 'almond': p = Array.from({ length: 40 }, (_, i) => { const a = i * Math.PI / 20; return [Math.cos(a), Math.sin(a) * (0.65 + 0.35 * Math.abs(Math.sin(a)))]; }); break;
    case 'rectangle': return grilleOutline('rounded', w, h, Math.min(w, h) * 0.16)[0];
    case 'trapezoid': return grilleOutline('trapezoid', w, h)[0];
    case 'polygon': p = parseGrillePoints(points); break;
    default: p = [[-1, -0.35], [-0.88, -0.86], [0.5, -0.72], [1, 0.08], [0.88, 0.9], [-0.55, 1], [-1, 0.45]];
  }
  return p.map(([x, y]) => [x * w / 2, y * h / 2]);
}
export function makeHousingLamps(k: Kit, v: Values, tail = false): void {
  const w = v.width as number, h = v.height as number, style = v.housingLamps as string;
  const lens = tail ? 'light_tail' : 'light_head';
  if (style === 'led') {
    slabInto(k.m(lens), 0, 0, 0.006, w * 0.37, h * 0.12, 0.014, 5, 0.004);
    return;
  }
  if (!tail && v.indicator === true) slabInto(k.m('light_indicator'), 0, -h * 0.22, 0.01, w * 0.28, h * 0.04, 0.012, 4, 0.002);
  const count = style === 'single' ? 1 : style === 'triple' ? 3 : 2;
  const poly = housingOutline(v.housingShape as string, w, h, v.housingPoints);
  // Pack inside the cross-section; leaves space for the tapered outer tip of any preset.
  const crossings: number[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    if ((a[1] > 0) !== (b[1] > 0)) crossings.push(a[0] + (b[0] - a[0]) * -a[1] / (b[1] - a[1]));
  }
  const lo = Math.min(...crossings), hi = Math.max(...crossings);
  const r = Math.min((hi - lo) * 0.74 / (2 * count), h * 0.31);
  for (let i = 0; i < count; i++) {
    const x = (lo + hi) / 2 + (i - (count - 1) / 2) * (hi - lo) * 0.72 / count;
    k.at(mTrans(x, 0, 0.014), () => {
      roundLamp(k, r, style === 'projector' ? 'trim_chrome' : 'trim_black', lens, 0.022);
      if (tail && ((i === count - 1 && v.reverse === true) || (i === 0 && v.indicator === true))) {
        const mat = i === count - 1 && v.reverse === true ? 'light_reverse' : 'light_indicator';
        lathe(k.m(mat), [[r * 0.28, 0.022], [0, 0.024]], { n: 20 });
      }
    });
  }
}
