import type { BodyResult } from '../core/contracts';
import type { CarDesign, Values } from '../core/design';
import type { Vec3 } from '../core/mesh';
import { bodyParamDefs } from './params';
import { ROW, ST } from './cage';
import { stationUV } from './build';

export type PillarHandle = { id: string; pillar: 'A' | 'B' | 'C' | 'D'; end: 'top' | 'base'; side: 'L' | 'R'; position: Vec3 };

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const number = (v: Values, id: string) => (typeof v[id] === 'number' ? (v[id] as number) : 0);
const longRoof = (d: CarDesign) => ['wagon', 'van', 'suv'].includes(d.body.template);

function anchors(design: CarDesign): Record<'A' | 'B' | 'C' | 'D', { base: number; top: number }> {
  const su = stationUV().su;
  const a = { base: su[ST.cowl], top: su[ST.header] };
  const d = { base: su[ST.deckStart], top: su[ST.roofEnd] };
  const c = longRoof(design)
    ? { base: lerp(a.base, d.base, 0.72), top: lerp(a.top, d.top, 0.68) }
    : d;
  const bt = clamp(typeof design.body.values['cabin.bPillar'] === 'number' ? (design.body.values['cabin.bPillar'] as number) : 0.55, 0.15, 0.9);
  const b = { base: lerp(a.base, c.base, bt), top: lerp(a.top, c.top, bt) };
  return { A: a, B: b, C: c, D: d };
}

export function pillarHandles(design: CarDesign, body: BodyResult): PillarHandle[] {
  const out: PillarHandle[] = [];
  const A = anchors(design);
  const L = Math.max(0.5, body.surface.layout.length);
  const sv = stationUV().sv;
  const pillars: ('A' | 'B' | 'C' | 'D')[] = longRoof(design) ? ['A', 'B', 'C', 'D'] : ['A', 'B', 'C'];
  for (const pillar of pillars) {
    if (pillar === 'B' && design.body.values['pillars.bPillarless'] === true) continue;
    const key = pillar.toLowerCase();
    for (const side of ['L', 'R'] as const)
      for (const end of ['base', 'top'] as const) {
        // A/C/D are already carried by the cage pins, including one-sided trims.
        const du = pillar === 'B' ? (number(design.body.values, `pillars.${key}.${end}`) + number(design.body.values, `pillars.${key}.${end}${side}`)) / L : 0;
        const u = clamp(A[pillar][end] + du, 0.01, 0.99);
        const leftV = end === 'base' ? sv[ROW.glassBase] : sv[ROW.rail];
        const v = side === 'L' ? leftV : 1 - leftV;
        const p = body.surface.pointAt(u, v).position;
        out.push({ id: `${pillar}_${side}_${end}`, pillar, end, side, position: [p[0], p[1], p[2]] });
      }
  }
  return out;
}

function setClamped(values: Values, id: string, value: number) {
  const def = bodyParamDefs.find((p) => p.id === id);
  values[id] = def?.kind === 'number' ? clamp(value, def.min, def.max) : value;
}

/** Converts a world-space handle drag directly to pillar parameters; it does not rebuild the body. */
export function movePillar(design: CarDesign, _body: BodyResult, handleId: string, delta: Vec3, symmetric: boolean): Values {
  const m = /^([ABCD])_([LR])_(top|base)$/.exec(handleId);
  const values: Values = { ...design.body.values };
  if (!m) return values;
  const pillar = m[1].toLowerCase(), side = m[2] as 'L' | 'R', end = m[3] as 'top' | 'base';
  const posId = `pillars.${pillar}.${end}${symmetric ? '' : side}`;
  setClamped(values, posId, number(values, posId) + delta[1]);
  const thickId = `pillars.${pillar}.thickness${symmetric ? '' : side}`;
  const outward = side === 'L' ? delta[0] : -delta[0];
  setClamped(values, thickId, number(values, thickId) + outward);
  const zId = end === 'top' ? 'size.height' : 'sides.beltline';
  setClamped(values, zId, number(values, zId) + delta[2]);
  return values;
}
