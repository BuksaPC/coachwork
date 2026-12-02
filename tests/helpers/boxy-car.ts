/** A boxy three-box car drawn only with straight segments (Volvo 240 / Defender style), on the traced sedan's dimensions. */
import { readFileSync } from 'node:fs';
import { normalizeDesign } from '../../src/core/pipeline';
import type { BlueprintCurve, CarDesign } from '../../src/core/design';

const line = (id: string, pts: [number, number][]): BlueprintCurve => ({ id, view: id === 'plan' || id === 'roofPlan' ? 'top' : id.startsWith('sec') ? 'front' : 'side', points: pts.map(([h, v]) => ({ h, v, corner: true })), visible: true });

export const BOXY: Record<string, [number, number][]> = {
  // side view (y, z): flat bonnet, near-vertical nose / tail, steep screen and back window, flat roof and boot
  top: [[-2.365, 0.55], [-2.355, 1.05], [-0.95, 1.07], [-0.6, 1.42], [0.95, 1.42], [1.3, 1.02], [2.35, 1.02], [2.365, 0.55]],
  wsSide: [[-0.95, 1.07], [-0.775, 1.245], [-0.6, 1.42]],
  // side glass: a straight-edged trapezoid under the roof, parallel to the A and C pillars (windscreen / rear window lines)
  dloF: [[-0.9, 0.98], [-0.64, 1.37], [0.93, 1.37], [1.2, 0.98]],
  rwSide: [[0.95, 1.42], [1.125, 1.22], [1.3, 1.02]],
  belt: [[-2.315, 0.93], [-0.95, 0.95], [1.2, 0.95], [2.315, 0.93]],
  rocker: [[-2.315, 0.3], [-1.2, 0.22], [1.2, 0.22], [2.315, 0.3]],
  // plan (x, y): square corners
  plan: [[0, -2.365], [0.91, -2.355], [0.92, -2.3], [0.92, 2.3], [0.91, 2.355], [0, 2.365]],
  secF: [[0, 0.35], [0.9, 0.4], [0.92, 1.04], [0, 1.07]],
  secM: [[0, 0.3], [0.92, 0.35], [0.92, 0.95], [0.84, 1.42], [0, 1.43]],
  secR: [[0, 0.3], [0.9, 0.35], [0.92, 1.0], [0, 1.02]]
};

export function boxyDesign(style: 'smooth' | 'sharp' = 'smooth', over: Record<string, [number, number][]> = {}): CarDesign {
  const d = normalizeDesign(JSON.parse(readFileSync(new URL('../fixtures/traced/sedan.autosave.json', import.meta.url), 'utf8')));
  const bp = d.body.blueprint!;
  const box = { ...BOXY, ...over };
  const curves = bp.curves.map((c) => (box[c.id] ? { ...line(c.id, box[c.id]), ...(c.row !== undefined ? { row: c.row } : {}), ...(c.station !== undefined ? { station: c.station } : {}), view: c.view } : c.points.length >= 3 ? { ...c, points: c.points.map((p) => ({ h: p.h, v: p.v, corner: true })) } : c));
  return { ...d, body: { ...d.body, blueprint: { ...bp, fit: undefined, lineStyle: 'straight', ...(style === 'sharp' ? { bodyStyle: 'sharp' as const } : {}), curves } } };
}
