/**
 * Sanity of the inferred end shapes. Dimensions measured off a trace (plan corner setback, taper, face lean ...) are
 * individually plausible but a short nose or tail combined with a large corner setback crumples the end of the slider body the
 * fit starts from, and the fit then has to carry that crumple. After inferring, each risky end slider is tried at a gentler
 * value; a change is kept when it clearly smooths the front or rear of the plain body. Smoothness outranks the drawn plan corner.
 */
import type { CarDesign } from '../core/design';
import { bodyParamDefs } from './params';
import { buildShape } from './build';
import { regionMetrics } from './surface-metrics';

const RISKY: [string, string][] = [
  ['nose.planRoundness', 'front corner roundness'], ['rear.planRoundness', 'rear corner roundness'],
  ['nose.planTaper', 'front plan taper'], ['rear.taper', 'rear plan taper'],
  ['nose.faceLean', 'front face lean'], ['rear.faceLean', 'rear face lean'],
  ['details.cornerFront', 'front corner radius'], ['details.cornerRear', 'rear corner radius']
];
/** Only a clear improvement (degrees of 95th-percentile normal change) justifies leaving the drawn value. */
const GAIN = 3;

function roughness(d: CarDesign): number {
  const { blueprint: _drop, ...body } = d.body;
  const g = buildShape({ ...d, body: { ...body, sculpt: { topology: '', offsets: {} }, morphs: [], lines: [] } }, 2).grid;
  const m = regionMetrics(g, ['nose', 'tail', 'hood']);
  return m.nose.p95Jump + m.tail.p95Jump * 2 + m.hood.p95Jump * 2;
}

export function saneEnds(design: CarDesign, notes: string[]): CarDesign {
  let d = design, cost = roughness(d);
  const changed: string[] = [];
  for (let pass = 0; pass < 2; pass++) for (const [id, label] of RISKY) {
    const def = bodyParamDefs.find((p) => p.id === id), cur = Number(d.body.values[id]);
    if (!def || def.kind !== 'number' || !Number.isFinite(cur)) continue;
    const dflt = Number(def.default);
    if (Math.abs(cur - dflt) < 1e-6) continue;
    let best: { v: number; c: number } | undefined;
    for (const v of [dflt, dflt + (cur - dflt) * 0.5]) {
      const c = roughness({ ...d, body: { ...d.body, values: { ...d.body.values, [id]: v } } });
      if (c < cost - GAIN && (!best || c < best.c)) best = { v, c };
    }
    if (best) { d = { ...d, body: { ...d.body, values: { ...d.body.values, [id]: best.v } } }; cost = best.c; if (!changed.includes(label)) changed.push(label); }
  }
  if (changed.length) notes.push(`To keep the nose and tail smooth, the ${changed.join(', ')} ${changed.length > 1 ? 'were' : 'was'} eased towards a plainer shape than your plan outline asks for.`);
  return d;
}
