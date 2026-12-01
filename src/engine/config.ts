/** Resolved, typed engine configuration shared by the simulator, mesh builder and sound. */
import { resolveParams, numOrAuto, type ParamValue } from '../core/params';
import { customConfig, type CustomCfg } from './custom';
import { engineParamDefs } from './params';

export type LayoutType = 'inline' | 'v' | 'flat' | 'w' | 'vr' | 'rotary' | 'single';
export type Aspiration = 'na' | 'turbo' | 'twin_turbo' | 'twin_scroll' | 'sequential' | 'compound' | 'quad_turbo' | 'roots' | 'twin_screw' | 'centrifugal' | 'twincharge';

export interface FuelInfo { id: string; spec: string; ron: number; lhv: number; afr: number; coolK: number; flame: number; diesel: boolean }
export const FUELS: Record<string, FuelInfo> = {
  gas91: { id: 'gas91', spec: 'gasoline', ron: 91, lhv: 43.5, afr: 14.7, coolK: 0, flame: 1, diesel: false },
  gas95: { id: 'gas95', spec: 'gasoline', ron: 95, lhv: 43.5, afr: 14.7, coolK: 0, flame: 1, diesel: false },
  gas98: { id: 'gas98', spec: 'gasoline', ron: 98, lhv: 43.5, afr: 14.7, coolK: 0, flame: 1, diesel: false },
  gas100: { id: 'gas100', spec: 'gasoline', ron: 100, lhv: 43.5, afr: 14.7, coolK: 0, flame: 1, diesel: false },
  race110: { id: 'race110', spec: 'gasoline', ron: 110, lhv: 43.8, afr: 14.7, coolK: 0, flame: 1.03, diesel: false },
  e85: { id: 'e85', spec: 'e85', ron: 105, lhv: 29.2, afr: 9.8, coolK: 22, flame: 1.08, diesel: false },
  methanol: { id: 'methanol', spec: 'methanol', ron: 109, lhv: 19.9, afr: 6.47, coolK: 45, flame: 1.12, diesel: false },
  lpg: { id: 'lpg', spec: 'lpg', ron: 105, lhv: 46.1, afr: 15.5, coolK: 3, flame: 1.02, diesel: false },
  cng: { id: 'cng', spec: 'cng', ron: 120, lhv: 48.0, afr: 17.2, coolK: 0, flame: 0.94, diesel: false },
  diesel: { id: 'diesel', spec: 'diesel', ron: 0, lhv: 42.8, afr: 14.5, coolK: 0, flame: 0.45, diesel: true }
};

export type FuelChoice = 'gasoline' | 'gas91' | 'gas95' | 'gas98' | 'gas100' | 'race110' | 'diesel' | 'lpg' | 'cng' | 'e85' | 'methanol';

/** Convert an existing engine to a practical baseline tune for another fuel. Geometry is deliberately preserved. */
export function convertFuel(values: Record<string, ParamValue>, fuel: FuelChoice): Record<string, ParamValue> {
  const id = fuel === 'gasoline' ? 'gas95' : fuel;
  const out: Record<string, ParamValue> = { ...values, 'fuel.type': id };
  if (id === 'diesel') {
    out['bottom.compression'] = 16.5;
    out['fuel.system'] = 'direct';
    out['top.cam'] = 'economy';
    out['fuel.timing'] = 0.1;
    out['misc.redline'] = 4800;
    if (out['ind.aspiration'] === undefined || out['ind.aspiration'] === 'na') out['ind.aspiration'] = 'turbo';
    if (out['ind.boost'] === undefined || Number(out['ind.boost']) < 1.2) out['ind.boost'] = 1.5;
  } else {
    const cr = id === 'cng' ? 12.5 : id === 'methanol' ? 12 : id === 'e85' ? 11.5 : id === 'lpg' ? 11 : id === 'gas91' ? 9.5 : id === 'gas98' || id === 'gas100' || id === 'race110' ? 11 : 10.5;
    out['bottom.compression'] = cr;
    out['fuel.system'] = id === 'cng' || id === 'lpg' ? 'port' : 'direct';
    out['fuel.timing'] = 0.25;
    out['misc.redline'] = 6800;
    out['top.cam'] = 'road';
    if (values['fuel.type'] === 'diesel') {
      out['ind.aspiration'] = 'na';
      out['ind.boost'] = 1;
    }
  }
  return out;
}

/** One bank (row) of cylinders. phi is the tilt from vertical toward +x in radians. */
export interface Row {
  phi: number;
  /** Journal rod offset between banks (a shorter bank need not be centred on it). */
  yOff: number;
  /** Cylinder y positions (engine-centred, before the final bounding-box centring) and indices (1-based). */
  cyls: { y: number; n: number; lat: number }[];
  staggered: boolean;
}

export interface EngineCfg {
  v: Record<string, ParamValue>;
  x: CustomCfg;
  layout: LayoutType;
  cyl: number; // reported cylinder count (rotors for rotary)
  rows: Row[];
  rotors: number;
  bore: number;
  stroke: number;
  deck: number;
  spacing: number;
  rodLength: number;
  rodRatio: number;
  chamberL: number;
  dispL: number; // 4-stroke-equivalent displacement for the cycle model
  dispLNominal: number; // nominal (marketing) displacement
  cr: number;
  block: string; gasket: string; crank: string; rods: string; pistons: string; balance: boolean;
  head: string; valvetrain: string; valves: number; vvt: string; vvl: boolean; cam: number; springs: string;
  asp: Aspiration;
  turbos: number;
  turboD: number; turboAR: number; boost: number; extWG: boolean; bov: boolean; antiLag: boolean;
  blowerL: number; blowerRatio: number; scType: 'roots' | 'twinscrew' | 'centrifugal' | null;
  ic: string; icSize: number;
  intake: string; carbCount: number; barrels: number; runner: number; plenum: number; filter: string;
  fuelSys: string; fuel: FuelInfo; mixture: number; timing: number;
  manifold: string; exhD: number; cats: number; muffler: string;
  lube: string; cooling: number; redline: number; flywheel: number; tune: number;
  fire: 'even' | 'odd'; crossplane: boolean; bankAngle: number;
  hybrid: 'none' | 'mild' | 'full' | 'plugin'; hybridPlacement: 'crank' | 'front_axle' | 'rear_axle';
  motorKw: number; motorNm: number; motorMaxRpm: number; batteryKWh: number; batteryVoltage: number;
  batteryChemistry: string; regen: number; hybridStrategy: string;
  reference?: { label: string; kw: number; nm: number };
  notes: string[];
}

const CAM = ['economy', 'road', 'sport', 'race', 'extreme'];
/** Only topologically degenerate multi-bank layouts need a minimum; never round to an even count. */
export function snapCylinders(layout: LayoutType, n: number): number {
  if (layout === 'single') return 1;
  return Math.min(24, Math.max(['v', 'flat', 'w'].includes(layout) ? 2 : 1, Math.round(n)));
}

/** Previously calibrated hardware envelopes. New losses are incremental outside these envelopes. */
export function unusualLayout(c: EngineCfg): boolean {
  switch (c.layout) {
    case 'inline': return c.cyl < 2 || c.cyl > 8;
    case 'v': return c.cyl % 2 !== 0 || c.cyl > 16 || (c.cyl === 8 && c.bankAngle !== 90);
    case 'flat': return c.cyl % 2 !== 0 || c.cyl > 12;
    case 'w': return ![8, 12, 16, 18].includes(c.cyl);
    case 'vr': return c.cyl < 5 || c.cyl > 8;
    default: return false;
  }
}

/** Keep the direct displacement controls and advanced bore/stroke controls mathematically consistent. */
export function syncBoreStroke(values: Record<string, ParamValue>, sizing?: 'displacement' | 'boreStroke'): Record<string, ParamValue> {
  const v = resolveParams(engineParamDefs, values);
  const layout = v['layout.type'] as LayoutType;
  if (layout === 'rotary') return { ...values };
  const cylinders = snapCylinders(layout, v['layout.cylinders'] as number);
  const mode = sizing ?? v['bottom.sizing'] as 'displacement' | 'boreStroke';
  if (mode === 'displacement') {
    const litres = v['bottom.displacement'] as number;
    const ratio = v['bottom.ratio'] as number;
    const stroke = Math.cbrt((litres / 1000 * 4) / (Math.PI * cylinders * ratio * ratio));
    return { ...values, 'bottom.sizing': mode, 'bottom.bore': stroke * ratio, 'bottom.stroke': stroke };
  }
  const bore = v['bottom.bore'] as number;
  const stroke = v['bottom.stroke'] as number;
  return {
    ...values, 'bottom.sizing': mode,
    'bottom.displacement': Math.PI / 4 * bore * bore * stroke * cylinders * 1000,
    'bottom.ratio': bore / stroke
  };
}

const BORE_STROKE_IDS = new Set(['bottom.bore', 'bottom.stroke', 'layout.cylinders', 'layout.type']);
const DISPLACEMENT_IDS = new Set(['bottom.displacement', 'bottom.ratio']);

/**
 * Applies one edit to an engine's values and keeps the four size numbers (displacement, bore/stroke ratio, bore, stroke)
 * consistent. Editing bore, stroke or cylinders makes displacement follow (pi/4 x bore^2 x stroke x cylinders);
 * editing displacement or the bore/stroke ratio rescales bore and stroke. The mode that was edited last is recorded in
 * 'bottom.sizing' so the simulation and the UI agree on which numbers are the inputs.
 */
export function setEngineValue(values: Record<string, ParamValue>, id: string, value: ParamValue): Record<string, ParamValue> {
  const next = { ...values, [id]: value };
  const mode = id === 'bottom.sizing' ? value as 'displacement' | 'boreStroke' : BORE_STROKE_IDS.has(id) ? 'boreStroke' : DISPLACEMENT_IDS.has(id) ? 'displacement' : undefined;
  if (!mode || next['layout.type'] === 'rotary' || next.type === 'electric') return next;
  // start from a consistent triple in the OLD mode, so the number the user did not touch is what they last saw
  const base = id === 'layout.type' ? next : { ...syncBoreStroke(values), [id]: value };
  return syncBoreStroke(base, mode);
}

/** Size numbers as the user should see them: always consistent, whichever mode the values were saved in. */
export function withSyncedSize(values: Record<string, ParamValue>): Record<string, ParamValue> {
  if (values['layout.type'] === 'rotary' || values.type === 'electric') return values;
  try {
    const s = syncBoreStroke(values);
    return { ...values, 'bottom.bore': s['bottom.bore'], 'bottom.stroke': s['bottom.stroke'], 'bottom.displacement': s['bottom.displacement'], 'bottom.ratio': s['bottom.ratio'] };
  } catch { return values; }
}

export function resolveCfg(values: Record<string, ParamValue>): EngineCfg {
  let v = resolveParams(engineParamDefs, values);
  const notes: string[] = [];
  const layout = v['layout.type'] as LayoutType;
  const rotors = Math.round(v['layout.type'] === 'rotary' ? (v['rotary.rotors'] as number) : 0);
  const cylReq = v['layout.cylinders'] as number;
  const cyl = layout === 'rotary' ? rotors : snapCylinders(layout, cylReq);
  if (!['rotary', 'single'].includes(layout) && cylReq !== cyl) notes.push(`${layout.toUpperCase()}: built ${cyl} cylinders, requested ${cylReq}; ${cylReq < 2 && ['v', 'flat', 'w'].includes(layout) ? 'at least two cylinders are needed to form two banks' : 'cylinder counts must be whole numbers'}.`);
  if (layout !== 'rotary') v = { ...v, 'layout.cylinders': cyl };
  const rotary = layout === 'rotary';
  if (!rotary) v = resolveParams(engineParamDefs, syncBoreStroke(v));
  const bore = rotary ? 0.0 : (v['bottom.bore'] as number);
  const x = customConfig(v);
  const exducer = numOrAuto(v, 'ind.exducerDiameter');
  if (exducer !== undefined) x.trim = Math.max(10, Math.min(100, 100 * (Number(v['ind.turboSize']) / exducer) ** 2));
  const stroke = rotary ? 0.0 : (v['bottom.stroke'] as number) * (x.crankPreset === 'stroker' ? 1.1 : x.crankPreset === 'destroked' ? 0.9 : 1);
  const chamberL = v['rotary.size'] as number;
  const fuel = FUELS[v['fuel.type'] as string] ?? FUELS.gas95;
  const wall = layout === 'rotary' ? 0 : fuel.diesel ? 0.013 : v['bottom.block'] === 'iron' ? 0.008 : 0.0095;
  const spacing = bore + wall;
  const compressionHeight = 0.032 * (bore / 0.086);
  const rodLength = x.customRod && !rotary ? x.rodLength : Math.max(0.05, Number(v['bottom.deck']) - stroke / 2 - compressionHeight);
  const requiredDeck = rodLength + stroke / 2 + compressionHeight;
  const deck = x.customRod && !rotary ? Math.max(Number(v['bottom.deck']), requiredDeck) : Number(v['bottom.deck']);
  if (x.customRod && !rotary && requiredDeck < deck - 0.008) notes.push('Rod/piston stack is below the deck: a taller compression-height piston is required.');
  const dispL = rotary ? 2 * chamberL * rotors : (Math.PI / 4) * bore * bore * stroke * cyl * 1000;
  const bankAngle = layout === 'flat' ? 180 : layout === 'vr' ? 15 : layout === 'w' ? (v['layout.bankAngle'] as number) : layout === 'v' ? (v['layout.bankAngle'] as number) : 0;

  // rows
  const rows: Row[] = [];
  const mk = (count: number, start: number, pitch: number, stagger: boolean): Row['cyls'] =>
    Array.from({ length: count }, (_, k) => ({ y: (k - (count - 1) / 2) * pitch, n: start + k, lat: stagger ? (k % 2 ? 1 : -1) * 0.02 : 0 }));
  if (layout === 'inline' || layout === 'single' || layout === 'rotary') rows.push({ phi: 0, yOff: 0, cyls: mk(cyl, 1, spacing, false), staggered: false });
  else if (layout === 'vr') rows.push({ phi: 0, yOff: 0, cyls: mk(cyl, 1, spacing * 0.6, true), staggered: true });
  else if (layout === 'v' || layout === 'flat') {
    const half = Math.ceil(cyl / 2);
    const off = layout === 'flat' ? 0.026 : 0.017;
    const phi = (bankAngle / 2) * (Math.PI / 180);
    rows.push({ phi: -phi, yOff: -off, cyls: mk(half, 1, spacing, false).map((c) => ({ ...c, y: c.y - off })), staggered: false });
    rows.push({ phi: phi, yOff: off, cyls: mk(half, half + 1, spacing, false).slice(0, cyl - half).map((c) => ({ ...c, y: c.y + off })), staggered: false });
  } else {
    const half = Math.ceil(cyl / 2);
    const phi = (bankAngle / 2) * (Math.PI / 180);
    rows.push({ phi: -phi, yOff: 0, cyls: mk(half, 1, spacing * 0.6, true), staggered: true });
    rows.push({ phi: phi, yOff: 0, cyls: mk(half, half + 1, spacing * 0.6, true).slice(0, cyl - half), staggered: true });
  }

  // The legacy boxer-four order uses odd/even bank numbering, unlike the bank-sequential flat-six.
  // Preserve its order and mesh geometry while assigning TDC events to the actual opposing bores.
  if (layout === 'flat' && cyl === 4) {
    rows[0].cyls.forEach((q, i) => { q.n = 1 + 2 * i; });
    rows[1].cyls.forEach((q, i) => { q.n = 2 + 2 * i; });
  }

  const asp = v['ind.aspiration'] as Aspiration;
  const turboCount = { turbo: 1, twin_turbo: 2, twin_scroll: 1, sequential: 2, compound: 2, quad_turbo: 4, twincharge: 1 }[asp as string] ?? 0;
  const scType = asp === 'roots' ? 'roots' : asp === 'twin_screw' || asp === 'twincharge' ? 'twinscrew' : asp === 'centrifugal' ? 'centrifugal' : null;
  let valvetrain = v['top.valvetrain'] as string;
  if (rotary) valvetrain = 'none';
  const intake = v['intake.type'] as string;
  const cam = rotary ? 2.5 : x.customCam ? Math.max(0, Math.min(4.5, ((x.intakeDuration + x.exhaustDuration) / 2 - 192) / 30)) : CAM.indexOf(v['top.cam'] as string);
  let fire = (v['layout.fire'] as string) === 'odd' ? 'odd' : 'even';
  if (layout !== 'v' || ![6, 10].includes(cyl)) fire = 'even';
  if (layout === 'v' && cyl === 6 && bankAngle <= 65 && fire === 'even') fire = 'even';

  const hybrid = v['hybrid.kind'] as EngineCfg['hybrid'];
  const reference = v['reference.enabled'] === true
    ? { label: v['reference.label'] as string, kw: v['reference.kw'] as number, nm: v['reference.nm'] as number } : undefined;

  return {
    v, x, layout, cyl, rows, rotors, bore, stroke, deck, spacing, rodLength, rodRatio: stroke > 0 ? rodLength / stroke : 0, chamberL, dispL,
    dispLNominal: rotary ? chamberL * rotors : dispL, cr: v['bottom.compression'] as number,
    block: v['bottom.block'] as string, gasket: String(v['bottom.gasket'] ?? 'mls'), crank: v['bottom.crank'] as string, rods: v['bottom.rods'] as string, pistons: v['bottom.pistons'] as string, balance: v['bottom.balance'] as boolean,
    head: v['top.head'] as string, valvetrain, valves: Math.round(v['top.valves'] as number), vvt: valvetrain === 'ohv' || rotary ? 'none' : (v['top.vvt'] as string), vvl: rotary ? false : (v['top.vvl'] as boolean), cam, springs: valvetrain === 'pneumatic' || valvetrain === 'desmo' ? 'race' : (v['top.springs'] as string),
    asp, turbos: turboCount, turboD: v['ind.turboSize'] as number, turboAR: v['ind.turboAR'] as number, boost: asp === 'na' ? 0 : (v['ind.boost'] as number), extWG: v['ind.extWastegate'] as boolean, bov: v['ind.bov'] as boolean, antiLag: turboCount > 0 && (v['ind.antiLag'] as boolean),
    blowerL: v['ind.blowerSize'] as number, blowerRatio: v['ind.blowerPulley'] as number, scType,
    ic: asp === 'na' ? 'none' : (v['ind.intercooler'] as string), icSize: v['ind.intercoolerSize'] as number,
    intake, carbCount: Math.round(v['intake.carbCount'] as number), barrels: Math.round(v['intake.barrels'] as number), runner: v['intake.runner'] as number, plenum: v['intake.plenum'] as number, filter: v['intake.filter'] as string,
    fuelSys: v['fuel.system'] as string, fuel, mixture: v['fuel.mixture'] as number, timing: v['fuel.timing'] as number,
    manifold: v['exh.manifold'] as string, exhD: v['exh.diameter'] as number, cats: Math.round(v['exh.cats'] as number), muffler: v['exh.muffler'] as string,
    lube: v['misc.lube'] as string, cooling: v['misc.cooling'] as number, redline: v['misc.redline'] as number, flywheel: v['misc.flywheel'] as number, tune: v['misc.tune'] as number,
    fire: fire as 'even' | 'odd', crossplane: v['layout.crank'] === 'crossplane', bankAngle,
    hybrid, hybridPlacement: hybrid === 'mild' ? 'crank' : v['hybrid.placement'] as EngineCfg['hybridPlacement'],
    motorKw: v['hybrid.power'] as number, motorNm: v['hybrid.torque'] as number, motorMaxRpm: v['hybrid.maxRpm'] as number,
    batteryKWh: v['hybrid.battery'] as number, batteryVoltage: v['hybrid.voltage'] as number,
    batteryChemistry: v['hybrid.chemistry'] as string, regen: v['hybrid.regen'] as number, hybridStrategy: v['hybrid.strategy'] as string,
    reference, notes
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Firing order

const interleave = (a: number[], b: number[]): number[] => {
  const out: number[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (i < a.length) out.push(a[i]);
    if (i < b.length) out.push(b[i]);
  }
  return out;
};
const range = (from: number, n: number): number[] => Array.from({ length: n }, (_, i) => from + i);
const even = (n: number): number[] => Array(n).fill(720 / n);

const INLINE_ORDERS: Record<number, number[]> = { 2: [1, 2], 3: [1, 2, 3], 4: [1, 3, 4, 2], 5: [1, 2, 4, 5, 3], 6: [1, 5, 3, 6, 2, 4], 7: [1, 2, 4, 6, 7, 5, 3], 8: [1, 6, 2, 5, 8, 3, 7, 4] };

const inlineOrder = (n: number): number[] => INLINE_ORDERS[n]
  ?? (n > 8 && n % 2 === 0 ? [...range(1, n / 2), ...range(n / 2 + 1, n / 2).reverse()] : range(1, n));

function eventPattern(events: { n: number; angle: number }[]): { order: number[]; intervals: number[] } {
  events.sort((a, b) => a.angle - b.angle || a.n - b.n);
  return {
    order: events.map(e => e.n),
    // Zero intervals are simultaneous firings, not an invented even beat.
    intervals: events.map((e, i) => i + 1 < events.length ? events[i + 1].angle - e.angle : 720 + events[0].angle - e.angle)
  };
}

/** Explicit TDC events: shared V pins, opposed boxer throws, and split-pin staggered W/VR rows.
 * A missing cylinder removes its event, not a fraction of every remaining interval.
 */
function constructedPattern(c: EngineCfg): { order: number[]; intervals: number[] } {
  const m = Math.ceil(c.cyl / 2);
  const sequence = inlineOrder(m);
  const phase = new Map(sequence.map((n, i) => [n, i * 720 / m]));
  const events: { n: number; angle: number }[] = [];
  if (c.layout === 'vr') {
    // Split pins retain even firing at the fixed narrow bank angle.
    return { order: inlineOrder(c.cyl), intervals: even(c.cyl) };
  }
  for (let k = 0; k < m; k++) {
    const a = phase.get(k + 1)!;
    events.push({ n: k + 1, angle: a });
    if (k < c.cyl - m) {
      // Boxer pairs reach TDC together and fire on opposite revolutions.
      // V/W: partner on the same journal reaches TDC after 360 - bank angle.
      const offset = c.layout === 'flat' ? 360 : 360 - c.bankAngle;
      events.push({ n: m + k + 1, angle: (a + offset) % 720 });
    }
  }
  return eventPattern(events);
}

/** Firing order (1-based cylinders) and crank angles between consecutive firings (sums to 720; rotary: 2 firings per rotor). */
export function firingPattern(c: EngineCfg): { order: number[]; intervals: number[] } {
  const n = c.cyl;
  if (c.layout === 'v' && n === 8 && c.bankAngle !== 90) {
    const base = firingPattern({ ...c, bankAngle: 90 });
    let angle = 0;
    return eventPattern(base.order.map((n, i) => {
      const event = { n, angle: (angle + (n > 4 ? 90 - c.bankAngle : 0) + 720) % 720 };
      angle += base.intervals[i];
      return event;
    }));
  }
  if (unusualLayout(c) && ['v', 'flat', 'w', 'vr'].includes(c.layout)) return constructedPattern(c);
  switch (c.layout) {
    case 'rotary': {
      const order: number[] = [];
      for (let k = 0; k < 2; k++) for (let r = 1; r <= n; r++) order.push(r);
      return { order, intervals: even(order.length) };
    }
    case 'single': return { order: [1], intervals: [720] };
    case 'inline':
    case 'vr': {
      const order = inlineOrder(n);
      if (n === 2) return { order, intervals: [360, 360] };
      return { order, intervals: even(n) };
    }
    case 'flat': {
      if (n === 2) return { order: [1, 2], intervals: [360, 360] };
      if (n === 4) return { order: [1, 3, 2, 4], intervals: even(4) };
      if (n === 6) return { order: [1, 6, 2, 4, 3, 5], intervals: even(6) };
      if (n === 8 && c.crossplane) return { order: [1, 5, 4, 2, 6, 3, 7, 8], intervals: even(8) };
      if (n === 12) return { order: [1, 12, 5, 8, 3, 10, 6, 7, 2, 11, 4, 9], intervals: even(12) };
      return { order: interleave(range(1, n / 2), range(n / 2 + 1, n / 2)), intervals: even(n) };
    }
    case 'w': return { order: interleave(range(1, n / 2), range(n / 2 + 1, n / 2)), intervals: even(n) };
    case 'v': {
      const a = c.bankAngle;
      if (n === 2) return { order: [1, 2], intervals: [360 - a, 360 + a] };
      if (n === 4) return { order: [1, 3, 4, 2], intervals: even(4) };
      if (n === 6) {
        const order = [1, 4, 2, 5, 3, 6];
        return c.fire === 'odd' ? { order, intervals: Array.from({ length: 6 }, (_, i) => i % 2 ? a : 240 - a) } : { order, intervals: even(6) };
      }
      if (n === 8) return c.crossplane ? { order: [1, 5, 4, 2, 6, 3, 7, 8], intervals: even(8) } : { order: [1, 5, 3, 7, 4, 8, 2, 6], intervals: even(8) };
      if (n === 10) {
        const order = [1, 6, 5, 10, 2, 7, 3, 8, 4, 9];
        return c.fire === 'odd' ? eventPattern(order.map((n, i) => ({ n, angle: (Math.floor(i / 2) * 144 + (i % 2 ? a : 0)) % 720 }))) : { order, intervals: even(10) };
      }
      if (n === 12) return { order: [1, 7, 5, 11, 3, 9, 6, 12, 2, 8, 4, 10], intervals: even(12) };
      return { order: interleave(range(1, n / 2), range(n / 2 + 1, n / 2)), intervals: even(n) };
    }
  }
}
