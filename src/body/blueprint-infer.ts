/** Stage one of drawing-first fitting. No preset names, metadata or stored fit offsets are read here. */
import type { BlueprintCurve, CarDesign, Values } from '../core/design';
import { bodyParamDefs } from './params';
import { sampleCurve } from './blueprint';
import { cabinValuesFromCurves } from './blueprint-features';
import { tireDims } from '../core/wheels';
import { ROW } from './cage';

export interface InferredSetting { id: string; value: string | number | boolean; source: string; approximate?: boolean }
export interface GlobalInference { design: CarDesign; values: Values; wheels: Values; inferred: InferredSetting[]; warnings: string[] }
const span = (c: BlueprintCurve, axis: 'h' | 'v') => [Math.min(...c.points.map(p => p[axis])), Math.max(...c.points.map(p => p[axis]))];
const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n));
const at = (c: BlueprintCurve | undefined, y: number, plan = false): number | undefined => {
  if (!c) return;
  const pts = sampleCurve(c.points), k = plan ? 1 : 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    if ((a[k] - y) * (b[k] - y) <= 0 && a[k] !== b[k]) return a[1 - k] + (b[1 - k] - a[1 - k]) * (y - a[k]) / (b[k] - a[k]);
  }
};

/** An arch lip constrains the axle centre and outer tyre envelope, not rim diameter or section width uniquely. */
function arch(c: BlueprintCurve | undefined) {
  if (!c || c.points.length < 3) return;
  const [a, b] = span(c, 'h'), [, z] = span(c, 'v');
  if (b - a < 0.25 || b - a > 1.8) return;
  return { y: (a + b) / 2, radius: clamp((z - 0.035) / 2, 0.18, 0.65) };
}

/** Tail classification needs both glass and the profile: a meaningful horizontal landing implies a notchback. */
export function drawnTail(d: CarDesign): string | undefined {
  const cs = d.body.blueprint?.curves ?? [], top = cs.find(c => c.id === 'top'), rw = cs.find(c => c.id === 'rwSide');
  if (!top || !rw) return;
  const low = rw.points.reduce((a, b) => a.v < b.v ? a : b);
  const last = top.points[top.points.length - 1];
  return last.h - low.h > 0.27 && Math.abs(last.v - low.v) < 0.2 ? 'notchback' : 'hatch';
}

/** Drawing tolerance for the floor height: nearer than this keeps the current ride height. */
const RIDE_TOLERANCE = 0.035;
const END_TOLERANCE = 0.1;

export function inferBlueprintGlobals(input: CarDesign): GlobalInference {
  const cs = input.body.blueprint?.curves ?? [], curve = (id: string) => cs.find(c => c.id === id);
  const values: Values = {}, wheels: Values = {}, inferred: InferredSetting[] = [], warnings: string[] = [];
  const put = (id: string, value: number | string | boolean, source: string, approximate = false) => {
    const def = bodyParamDefs.find(p => p.id === id);
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) return;
      const raw = value;
      if (def?.kind === 'number') value = clamp(value, def.min, def.max);
      if (Math.abs(raw - value) > 0.0001) warnings.push(`${id} held at the limit (${value}).`);
      value = Math.round(value * 1e5) / 1e5;
    }
    values[id] = value; inferred.push({ id, value, source, ...(approximate ? { approximate: true } : {}) });
  };
  const top = curve('top'), plan = curve('plan'), sec = curve('secM'), sill = curve('sill'), belt = curve('belt');
  const af = arch(curve('archF')), ar = arch(curve('archR'));
  if (af && ar) {
    put('size.wheelbase', ar.y - af.y, 'front/rear arch centres', true);
    if (Math.abs((af.y + ar.y) / 2) > 0.025) warnings.push('Arch centres are not symmetric about the axle origin; calibrate the drawing position.');
  }
  const wb = Number(values['size.wheelbase'] ?? input.body.values['size.wheelbase']);
  let yf: number | undefined, yr: number | undefined;
  if (top) {
    [yf, yr] = span(top, 'h');
    // The profile follows the upper skin; plan end caps provide true overall bounds when they are drawn.
    if (plan) { const [a, b] = span(plan, 'v'); yf = Math.min(yf, a); yr = Math.max(yr, b); }
    if (plan && plan.points[plan.points.length - 1].h > 0.1) warnings.push('Plan tail is not closed: rear overhang and tail plan shape are estimates from the upper profile.');
    // The rear end is the least certain bound (an unclosed plan tail is only an estimate): a length within a decimetre
    // of the current one is kept, so re-fitting a tuned car does not slide its rear panel lines.
    const cur = Number(input.body.values['size.length']), est = yr - yf + 0.04;
    put('size.length', Number.isFinite(cur) && Math.abs(est - cur) <= END_TOLERANCE ? cur : est, 'profile/plan longitudinal bounds', true);
    put('size.frontOverhang', -yf - wb / 2 + 0.02, 'front bound and front arch', true);
    inferred.push({ id: 'size.rearOverhang', value: Math.round((yr - wb / 2 + 0.02) * 1e5) / 1e5, source: 'rear bound and rear arch', approximate: true });
  }
  let floor = Number(input.body.values['size.rideHeight']);
  // A hand-placed floor or sill is only good to a few centimetres, but the engine bay rides on the ride height: an
  // estimate within that tolerance of the current value would lift the engine into a bonnet that was drawn over it.
  const near = (z: number) => Math.abs(z - floor) <= RIDE_TOLERANCE ? floor : z;
  if (sec) { floor = near(sec.points[0].v - 0.02); put('size.rideHeight', floor, 'cabin section floor centre', true); }
  else if (sill) { floor = near(Math.min(...sill.points.map(p => p.v)) - 0.025); put('size.rideHeight', floor, 'sill minus 25 mm skin allowance', true); }
  if (values['size.rideHeight'] !== undefined) floor = Number(values['size.rideHeight']);
  if (top) put('size.height', Math.max(...sampleCurve(top.points).map(p => p[1])) - floor, 'profile roof maximum');
  const width = Math.max(plan ? span(plan, 'h')[1] * 2 : 0, sec ? span(sec, 'h')[1] * 2 : 0);
  if (width > 0) {
    put('size.width', width, 'plan/cabin section maximum');
    for (const [axle, a] of [['front', af], ['rear', ar]] as const) {
      const half = a ? at(plan, a.y, true) ?? width / 2 : width / 2;
      // Section width cannot be determined from an arch drawn only in side view. Keep the tyre width default explicit.
      put(axle === 'front' ? 'size.trackFront' : 'size.trackRear', 2 * half - tireDims(input.wheels, axle).width, 'body width minus tyre section width', true);
    }
  }
  for (const [axle, a] of [['front', af], ['rear', ar]] as const) if (a) {
    const dims = tireDims(input.wheels, axle);
    // Preserve an existing near match; otherwise choose a plausible rim/sidewall split of the measured envelope.
    if (Math.abs(dims.radius - a.radius) > 0.025) {
      const rim = clamp(Math.round(a.radius * 2 * 0.62 / 0.0254), 10, 30);
      wheels[`${axle}.rimDiameterIn`] = rim;
      wheels[`${axle}.aspect`] = clamp((a.radius - rim * 0.0254 / 2) / dims.width * 100, 15, 100);
    }
    inferred.push({ id: `${axle}.tyreRadius`, value: a.radius, source: 'arch crown minus assumed 35 mm gap; rim/width not uniquely observable', approximate: true });
  }
  if (ar && af && Math.abs(ar.radius - af.radius) > 0.025) wheels.rearSameAsFront = false;
  if (belt) {
    const ws = curve('wsSide'), y = ws ? ws.points[0].h : 0;
    const z = at(belt, y) ?? belt.points[Math.floor(belt.points.length / 2)].v;
    put('sides.beltline', z - floor, 'belt at windscreen base');
    // The slope belongs to the greenhouse belt: a belt drawn on to the nose rises steeply over the bonnet, which is the
    // cowl and bonnet sliders' business, so measure from the windscreen base (when drawn) to the belt's rear end.
    const [a0, b] = span(belt, 'h'), a = ws && ws.points[0].h > a0 && ws.points[0].h < b - 0.5 ? ws.points[0].h : a0;
    put('sides.beltRise', ((at(belt, b) ?? z) - (at(belt, a) ?? z)) * wb / Math.max(0.1, b - a), 'belt longitudinal slope (windscreen base to rear)', true);
  }
  const ws = curve('wsSide'), rw = curve('rwSide');
  if (ws) {
    const base = ws.points.reduce((a, b) => a.v < b.v ? a : b);
    put('cabin.cowlRise', base.v - floor - Number(values['sides.beltline'] ?? input.body.values['sides.beltline']), 'windscreen base above belt');
    if (top && yf !== undefined) {
      const frontZ = at(top, yf + 0.1) ?? top.points[0].v;
      put('nose.hoodSlope', Math.atan2(base.v - frontZ, base.h - yf - 0.1) * 180 / Math.PI, 'bonnet-to-cowl rise', true);
      put('nose.height', (frontZ - floor) * 0.65, 'nose face below bonnet leading edge', true);
      const edge = top.points[0];
      put('nose.faceLean', Math.atan2(Math.max(0, edge.h - yf), Math.max(0.1, edge.v - floor - Number(values['nose.height']))) * 180 / Math.PI, 'profile leading edge versus plan nose tip', true);
    }
  }
  if (rw) {
    const base = rw.points.reduce((a, b) => a.v < b.v ? a : b);
    put('rear.deckHeight', base.v - floor, 'rear glass landing');
    if (yr !== undefined) {
      put('rear.deckLength', Math.max(0.02, yr - base.h - 0.05), 'rear glass landing to tail corner', true);
      if (top) {
        const edge = top.points[top.points.length - 1];
        put('rear.tailHeight', (edge.v - floor) * 0.65, 'tail tip below deck edge', true);
        put('rear.faceLean', Math.atan2(Math.max(0, yr - edge.h), Math.max(0.1, edge.v - floor - Number(values['rear.tailHeight']))) * 180 / Math.PI, 'profile trailing edge versus plan tail tip', true);
      }
    }
  }
  for (const glass of [ws, rw]) if (glass && top) {
    const miss = Math.max(...glass.points.map(p => Math.abs((at(top, p.h) ?? p.v) - p.v)));
    if (miss > 0.05) warnings.push(`${glass.id} and profile top disagree by up to ${(miss * 1000).toFixed(0)} mm; glass and profile are independent constraints.`);
  }
  const tail = drawnTail(input);
  if (tail) put('rear.tailType', tail, 'rear glass and profile landing', true);
  if (plan && width && yf !== undefined && yr !== undefined) {
    // Sample inside the end caps, not their centreline closures (which would falsely imply 100% taper).
    const f = at(plan, yf + 0.25, true), r = at(plan, yr - 0.25, true);
    if (f !== undefined) put('nose.planTaper', 1 - f / (width / 2), 'plan front quarter-metre width', true);
    if (r !== undefined) put('rear.taper', 1 - r / (width / 2), 'plan rear quarter-metre width', true);
    for (const [id, end, direction] of [['nose.planRoundness', yf, 1], ['rear.planRoundness', yr, -1]] as const) {
      const near = plan.points.filter(p => p.h > width * 0.3 && p.h < width * 0.48 && direction * (p.v - end) < 0.6);
      if (near.length) put(id, Math.min(...near.map(p => Math.abs(p.v - end))), 'plan face-to-corner setback', true);
    }
  }
  if (curve('doorR')) put('layout.doors', '4', 'rear door outline');
  else if (curve('doorF')) put('layout.doors', '2', 'front door only', true);
  let blueprint = input.body.blueprint;
  if (sec && sill && width > 0) {
    const z = at(sill, 0) ?? Math.min(...sill.points.map(p => p.v));
    const x = at(sec, z, true);
    if (x !== undefined) {
      // A broad, nearly flat floor under the sill uses the lip row; a tucked-under section uses sill-bottom.
      const row = x / (width / 2) > 0.9 ? ROW.lip : ROW.sillBottom;
      blueprint = { ...blueprint!, curves: cs.map(c => c.id === 'sill' ? { ...c, row } : c) };
      inferred.push({ id: 'sill.cageRow', value: row, source: 'section width at drawn sill height', approximate: true });
    }
  }
  let design: CarDesign = { ...input, wheels: { ...input.wheels, ...wheels }, body: { ...input.body, blueprint, values: { ...input.body.values, ...values } } };
  // Reuse the existing bracketed pin solver AFTER dimensions/heights/tail have been established.
  const cabin = cabinValuesFromCurves(design);
  for (const [id, v] of Object.entries(cabin)) put(id, v, 'windscreen/rear glass cabin pins');
  design = { ...design, body: { ...design.body, values: { ...design.body.values, ...values } } };
  if (!top) warnings.push('Draw the profile top to infer length, height and overhangs.');
  if (!af || !ar) warnings.push('Both arch lips are needed to infer wheelbase and tyre envelopes.');
  if (!plan && !sec) warnings.push('Draw a plan outline or cabin section to infer width and track.');
  return { design, values, wheels, inferred, warnings };
}
