/** Stage one of drawing-first fitting. No preset names, metadata or stored fit offsets are read here. */
import type { BlueprintCurve, CarDesign, Values } from '../core/design';
import { bodyParamDefs } from './params';
import { sampleCurve } from './blueprint';
import { curveWords, paramWords } from './blueprint-words';
import { cabinValuesFromCurves } from './blueprint-features';
import { tireDims } from '../core/wheels';
import { ROW, RING, buildCage } from './cage';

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


/**
 * Drawing tolerance for the floor height: nearer than this keeps the current ride height (a drawn floor is only that good).
 * Measured, not just assumed: without it the Golf refit takes the section floor (30 mm higher than its tuned 0.15 m), the cage
 * rows re-stack and the profile-top fit loses 8 mm RMS (3.0 -> 11.0) and the shoulder 18 mm. The result is therefore
 * start-dependent within this band; a blank start (default ride height) lands where the drawing puts it outside the band.
 */
const RIDE_TOLERANCE = 0.035;

export function inferBlueprintGlobals(input: CarDesign): GlobalInference {
  const cs = input.body.blueprint?.curves ?? [], curve = (id: string) => cs.find(c => c.id === id);
  const values: Values = {}, wheels: Values = {}, inferred: InferredSetting[] = [], warnings: string[] = [];
  const put = (id: string, value: number | string | boolean, source: string, approximate = false) => {
    const def = bodyParamDefs.find(p => p.id === id);
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) return;
      const raw = value;
      if (def?.kind === 'number') value = clamp(value, def.min, def.max);
      if (Math.abs(raw - value) > 0.0001) warnings.push(`The ${paramWords(id)} your drawing asks for is beyond what the body can do, so it was held at its limit.`);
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
    if (plan && plan.points[plan.points.length - 1].h > 0.1) {
      warnings.push('Plan tail is not closed: rear overhang and tail plan shape are estimates from the upper profile.');
      // The profile ends where the deck edge starts to roll over: the tail extends past it by that edge radius.
      yr += 0.9 * Number(input.body.values['details.edgeTopRear']);
    }
    put('size.length', yr - yf + 0.04, 'profile/plan longitudinal bounds', true);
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
        // Below the tail tip the face tucks back (chin) as far as the drawn sill end does.
        const tip = floor + Number(values['rear.tailHeight']), end = sill?.points[sill.points.length - 1];
        if (end && end.v < tip - 0.03) put('rear.chin', Math.atan(Math.max(0, yr - end.h) / (tip - end.v)) * 180 / Math.PI, 'drawn sill end behind the tail tip', true);
      }
    }
  }
  for (const glass of [ws, rw]) if (glass && top) {
    const miss = Math.max(...glass.points.map(p => Math.abs((at(top, p.h) ?? p.v) - p.v)));
    if (miss > 0.05) warnings.push(`The ${curveWords(glass.id)} and the roofline are ${(miss * 1000).toFixed(0)} mm apart in places; the glass and the roofline are fitted separately, so a small step can show where they meet.`);
  }
  const tail = drawnTail(input);
  if (tail) put('rear.tailType', tail, 'rear glass and profile landing', true);
  if (plan && width && yf !== undefined && yr !== undefined) {
    // Corner radius: where the drawn half-width has recovered to the width a little further in (circular corner).
    const corners: Record<number, number> = { 1: 0.15, [-1]: 0.15 };
    const tailDrawn = plan.points[plan.points.length - 1].h <= 0.1;
    for (const [id, end, dir] of [['details.cornerFront', yf, 1], ['details.cornerRear', yr, -1]] as const) {
      if (dir < 0 && !tailDrawn) continue;
      const ref = at(plan, end + dir * 0.6, true);
      if (ref === undefined) continue;
      let d = 0.02;
      for (; d < 0.6; d += 0.01) { const w = at(plan, end + dir * d, true); if (w !== undefined && w >= 0.8 * ref) break; }
      corners[dir] = d; put(id, d, 'plan corner radius (width recovers over the end)', true);
    }
    // The cage narrows the plan by taper * ((L - d) / L)^2 over the last L metres: fit taper and L together to the drawn
    // half-width profile (skipping the corner radius at the very end) rather than trusting one sample.
    const fitTaper = (end: number, dir: 1 | -1) => {
      const d0 = Math.max(0.15, corners[dir]);
      let best: { L: number; t: number; err: number } | undefined;
      for (let L = 0.3; L <= 1.6001; L += 0.05) {
        let sqq = 0, srq = 0, srr = 0;
        for (let d = d0; d <= L + 0.4; d += 0.05) {
          const w = at(plan, end + dir * d, true);
          if (w === undefined) continue;
          const r = 1 - w / (width / 2), q = d >= L ? 0 : ((L - d) / L) ** 2;
          sqq += q * q; srq += r * q; srr += r * r;
        }
        const t = clamp(sqq > 0 ? srq / sqq : 0, 0, 0.5), err = srr - 2 * t * srq + t * t * sqq;
        if (!best || err < best.err - 1e-6) best = { L, t, err };
      }
      return best;
    };
    const fn = fitTaper(yf, 1), fr = fitTaper(yr, -1);
    if (fn) { put('nose.planTaper', fn.t, 'plan front half-width profile', true); put('nose.length', fn.L, 'plan front taper length', true); }
    // An untraced tail (plan not closed) says nothing about the rear taper or corner: leave those at the cage defaults.
    if (fr && tailDrawn) { put('rear.taper', fr.t, 'plan rear half-width profile', true); put('rear.tailLength', fr.L, 'plan rear taper length', true); }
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
  // The lip-row sill is not fitted on the end caps (the underside rise shapes it there), so the rise sliders must
  // come from the drawn sill ends: the lip row's height is linear in each slider, solved from two cage builds.
  const sillRow = blueprint?.curves.find(c => c.id === 'sill')?.row;
  if (sill && sillRow === ROW.lip) {
    const base = { ...design.body.values, ...values };
    const z0 = buildCage({ ...base, 'under.frontLip': 0, 'under.rearLip': 0 }, design.wheels);
    const z1 = buildCage({ ...base, 'under.frontLip': 0.3, 'under.rearLip': 0.3 }, design.wheels);
    // Without a lower-face rake the nose cap collapses its lower rows onto the tip plane, far above a drawn low sill.
    const c0 = (z0.pos[(0 * RING + ROW.lip) * 3 + 2]), drawn0 = sill.points[0].v;
    if (drawn0 !== undefined && drawn0 < c0 - 0.03 && yf !== undefined) {
      // A full restore needs a 15 degree rake, whose tuck adds to the chin: the drawn sill end (y0, drawn0) sits
      // (zTip - drawn0) * tan(chin) + (bumper line - drawn0) * tan(15) behind the nose tip.
      put('nose.lowerFaceRake', 15, 'drawn sill below the nose tip plane', true);
      const tuck = Math.max(0, Number(base['size.rideHeight']) + Number(base['nose.bumperHeight']) - drawn0) * Math.tan(15 * Math.PI / 180);
      put('nose.chin', Math.atan(Math.max(0, sill.points[0].h - yf - tuck) / (c0 - drawn0)) * 180 / Math.PI, 'drawn sill end behind the nose tip', true);
    }
    for (const [id, s] of [['under.frontLip', 4], ['under.rearLip', 37]] as const) {
      const i = (s * RING + ROW.lip) * 3, y = z0.pos[i + 1], drawn = at(sill, y);
      const dz = (z1.pos[i + 2] - z0.pos[i + 2]) / 0.3;
      if (drawn !== undefined && dz > 0.1) put(id, Math.max(0, (drawn - z0.pos[i + 2]) / dz), 'drawn sill end height at the lip row', true);
    }
    design = { ...design, body: { ...design.body, values: { ...design.body.values, ...values } } };
  }
  // Reuse the existing bracketed pin solver AFTER dimensions/heights/tail have been established.
  const cabin = cabinValuesFromCurves(design);
  for (const [id, v] of Object.entries(cabin)) put(id, v, 'windscreen/rear glass cabin pins');
  design = { ...design, body: { ...design.body, values: { ...design.body.values, ...values } } };
  if (!top) warnings.push('Draw the roofline (the top line of the side view) so the length, height and overhangs can be worked out.');
  if (!af || !ar) warnings.push('Both arch lips are needed to infer wheelbase and tyre envelopes.');
  if (!plan && !sec) warnings.push('Draw a plan outline or cabin section to infer width and track.');
  return { design, values, wheels, inferred, warnings };
}
