/**
 * The control cage: one fixed topology for every body type.
 *
 * NS stations along the car (front to back) x RING points around each section (periodic). Ring index m:
 *   0 = bottom centreline, 1..12 = rows k1..k12 on the left (+x) side, 13 = roof centreline, 14..25 = k12..k1 right.
 * Rows (k) have fixed roles (floor, sill, arch lip, character line, shoulder, beltline, glass, roof ...). Stations
 * have fixed roles too, but on two "plans": the lower rows follow a plan pinned to the wheel arches, the upper rows
 * a plan pinned to the cabin (cowl, header, roof end, deck start), and the rows in between blend. That lets a van put
 * its windscreen over the front wheels without changing topology.
 *
 * Each cage vertex also carries crease sharpness for the subdivision: sharpV creases the row through the vertex
 * (a line running along the car), sharpU creases the station ring through it (a line running around the car).
 */
import { openWheels, tubHalfWidth } from './open-wheel';
import type { Values } from '../core/design';
import { num, numOrAuto, resolveParams, str, bool } from '../core/params';
import { tireDims } from '../core/wheels';
import { bodyParamDefs, type TailType } from './params';

/** Smallest run (m) of body corner kept in front of the front arch / behind the rear arch (see buildCage). */
const CORNER_RUN = 0.05;

export const NS = 42;
export const KH = 14; // rows per half including both centre rows
export const RING = 26;

export const ST = {
  noseCap: 0,
  noseFace: 1,
  noseCorner: 2,
  hoodFront: 3,
  fSupF: 5,
  fArch0: 6,
  fArch1: 12,
  fSupR: 13,
  cowl: 15,
  header: 18,
  roofEnd: 26,
  rSupF: 28,
  rArch0: 29,
  rArch1: 35,
  rSupR: 36,
  deckStart: 30,
  tailTop: 38,
  tailCorner: 39,
  tailFace: 40,
  tailCap: 41
} as const;

export const ROW = {
  bottom: 0,
  floor: 1,
  floorEdge: 2,
  sillBottom: 3,
  lip: 4,
  rocker: 5,
  char: 6,
  shoulder: 7,
  belt: 8,
  glassBase: 9,
  glassMid: 10,
  rail: 11,
  roofSide: 12,
  roof: 13
} as const;

/** Ring index of row k on side +1 (left, +x) or -1 (right). */
export const ringIndex = (k: number, side: number): number => (side > 0 || k === 0 || k === KH - 1 ? k : RING - k);
/** Row and side of ring index m. */
export const rowOf = (m: number): { k: number; side: number } => (m <= KH - 1 ? { k: m, side: m === 0 || m === KH - 1 ? 0 : 1 } : { k: RING - m, side: -1 });

export interface WheelInfo {
  corner: 'FL' | 'FR' | 'RL' | 'RR';
  axle: 'front' | 'rear';
  x: number; // signed
  y: number;
  z: number; // hub height
  radius: number;
  width: number;
}

export interface ArchInfo {
  axle: 'front' | 'rear';
  y: number;
  hz: number;
  radius: number; // tyre
  ra: number; // half span of the opening
  rz: number; // height above hub
  xIn: number; // liner inner wall |x|
  xOut: number; // lip |x|
  xc: number; // wheel centre |x|
  width: number; // tyre width
  /** Clearance poses used by the post-subdivision push: steering angle (deg, front only) and bump travel (m). */
  env: { steer: number; bump: number };
}

export interface CageInfo {
  values: Values;
  tail: TailType;
  open: boolean;
  openWheels: boolean;
  yF: number;
  yR: number;
  wheels: WheelInfo[];
  arches: ArchInfo[];
  /** Upper/lower plan y per station (regular, i.e. before the arch-lip warping). */
  yUp: number[];
  yLow: number[];
  pins: { cowl: number; header: number; roofEnd: number; deckStart: number; tailTop: number; hoodFront: number };
  heights: { floor: number; belt: number; roof: number; cowl: number; deck: number; hoodFront: number };
  zb: (y: number) => number;
  warnings: string[];
}

export interface Cage {
  pos: Float64Array; // (s * RING + m) * 3
  sharpU: Float32Array; // s * RING + m
  sharpV: Float32Array;
  info: CageInfo;
}

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const sm = (t: number) => {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
};
/** Polynomial smooth max with blend width k. */
const smax = (a: number, b: number, k: number) => {
  const h = clamp(0.5 + (0.5 * (a - b)) / k, 0, 1);
  return lerp(b, a, h) + k * h * (1 - h);
};
const rad = (d: number) => (d * Math.PI) / 180;

interface RowPt {
  x: number;
  y: number;
  z: number;
}

interface Lip {
  at(t: number): { y: number; z: number };
}

function makeLip(ya: number, hz: number, ra: number, rz: number, py: number, pz: number, zEnd0: number, grow: number): Lip {
  // polyline: vertical up at the front, superellipse arc, vertical down at the rear
  const zEnd = Math.min(zEnd0, hz + rz * 0.6);
  const pts: [number, number][] = [];
  const zStart = Math.min(zEnd, hz);
  if (zStart < hz - 1e-4) pts.push([ya - ra, zStart]);
  const nArc = 48;
  for (let i = 0; i <= nArc; i++) {
    const phi = Math.PI * (1 - i / nArc);
    const c = Math.cos(phi),
      s = Math.sin(phi);
    const dy = ra * Math.sign(c) * Math.pow(Math.abs(c), 2 / py);
    const dz = rz * Math.pow(Math.abs(s), 2 / pz);
    const z = hz + dz * grow;
    if (z < zEnd - 1e-6 && zEnd > hz) continue;
    pts.push([ya + dy * grow, z]);
  }
  if (zStart < hz - 1e-4) pts.push([ya + ra, zStart]);
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = cum[cum.length - 1];
  return {
    at(t: number) {
      const d = clamp(t, 0, 1) * total;
      let i = 1;
      while (i < cum.length - 1 && cum[i] < d) i++;
      const f = (d - cum[i - 1]) / Math.max(1e-9, cum[i] - cum[i - 1]);
      return { y: lerp(pts[i - 1][0], pts[i][0], f), z: lerp(pts[i - 1][1], pts[i][1], f) };
    }
  };
}

export function buildCage(values: Values, wheels: Values): Cage {
  const P = resolveParams(bodyParamDefs, values);
  const n = (id: string) => num(P, id);
  const warnings: string[] = [];

  const tail = str(P, 'rear.tailType') as TailType;
  const open = str(P, 'layout.roof') === 'open' && tail !== 'bed' ? true : str(P, 'layout.roof') === 'open';
  const exposed = openWheels(P);
  const tubHalf = exposed ? tubHalfWidth(P, wheels) : Infinity;
  const isBed = tail === 'bed';
  const cx = n('details.creaseSharpness');

  // ---- overall dimensions
  const wb = n('size.wheelbase');
  let L = n('size.length');
  // An overhang shorter than the wheel arch (opening half-span plus its edge margin) puts the arch edge station beyond the nose
  // tip: the nose stations fold back over the fender and the body crumples. Each overhang keeps a run of corner in front of
  // (behind) the arch.
  const archSpan = (axle: 'front' | 'rear') => (tireDims(wheels, axle).radius + n('arches.wheelGap')) * (str(P, 'arches.shape') === 'flattop' ? 1.06 : 1);
  const minOhF = archSpan('front') + 0.03 + CORNER_RUN, minOhR = archSpan('rear') + 0.03 + CORNER_RUN;
  if (L < wb + minOhF + minOhR) {
    warnings.push('Length is shorter than the wheelbase plus minimal overhangs; using the minimum.');
    L = wb + minOhF + minOhR;
  }
  const requestedOhF = n('size.frontOverhang') + n('engineBay.frontOverhang');
  const ohF = clamp(requestedOhF, minOhF, L - wb - minOhR);
  if (ohF !== requestedOhF) warnings.push(ohF < requestedOhF ? 'Front overhang leaves too little rear overhang; clamped.' : 'Front overhang is shorter than the wheel arch needs; clamped.');
  const yF = -wb / 2 - ohF;
  const yR = yF + L;
  const yAF = -wb / 2;
  const yAR = wb / 2;
  const W0 = n('size.width') / 2;
  const rh = n('size.rideHeight');
  const tanRake = Math.tan(rad(n('size.rake')));
  const zb = (y: number) => rh + y * tanRake;

  // ---- wheels and arches
  const tf = tireDims(wheels, 'front');
  const trr = tireDims(wheels, 'rear');
  const trackF = n('size.trackFront');
  const trackR = n('size.trackRear');
  const gap = n('arches.wheelGap');
  const shape = str(P, 'arches.shape');
  const [py, pz, spanK] = shape === 'square' ? [3.4, 3.4, 1.0] : shape === 'flattop' ? [4.5, 2.2, 1.06] : [2, 2, 1.0];

  const flareTaper = (y: number, ya: number, ra: number) => Math.exp(-Math.pow((y - ya) / (ra + 0.16), 4));

  // plan half width at shoulder level, before arch flares
  const taperF = n('nose.planTaper');
  const nl = Math.max(0.1, n('nose.length') + n('engineBay.noseLength'));
  const taperR = n('rear.taper');
  const tl = n('rear.tailLength');
  const rw = n('size.rearWidth');
  const waist = n('sides.waist');
  const Wplan = (y: number) => {
    let w = W0 * (1 + (rw - 1) * sm((y - yAF) / wb));
    const tfp = clamp((yF + nl - y) / nl, 0, 1);
    w *= 1 - taperF * tfp * tfp;
    const trp = clamp((y - (yR - tl)) / tl, 0, 1);
    w *= 1 - taperR * trp * trp;
    w -= waist * Math.exp(-Math.pow((y - (yAR - 0.75)) / 0.55, 2));
    return Math.min(tubHalf, Math.max(0.15, w));
  };

  const doorCurv = n('sides.doorCurvature');
  const tuck = n('sides.tuckUnder');
  const sideAt = (y: number) => Wplan(y) - doorCurv * 0.6; // lower side surface near the lip

  const archList: ArchInfo[] = [];
  const lips: Lip[] = [];
  const flareAmt: number[] = [];
  const archRows = (axle: 'front' | 'rear') => {
    const t = axle === 'front' ? tf : trr;
    const ya = axle === 'front' ? yAF : yAR;
    const track = axle === 'front' ? trackF : trackR;
    const ra = (t.radius + gap) * spanK;
    const rz = t.radius + gap;
    const xc = track / 2;
    let flare = n(axle === 'front' ? 'arches.flareFront' : 'arches.flareRear');
    const side = sideAt(ya) + flare;
    if (!exposed && bool(P, 'arches.autoCover')) flare += Math.max(0, xc + t.width / 2 + 0.012 - side);
    const steer = axle === 'front' ? n('arches.steerClearance') : 0;
    let xIn = xc - t.width / 2 - 0.035 - steer;
    if (xIn < 0.12) {
      warnings.push(`${axle} track too narrow for the wheel wells`);
      xIn = 0.12;
    }
    const xOut = sideAt(ya) + flare;
    archList.push({
      axle,
      y: ya,
      hz: t.radius,
      radius: t.radius,
      ra,
      rz,
      xIn,
      xOut,
      xc,
      width: t.width,
      env: { steer: axle === 'front' ? 24 : 0, bump: Math.min(0.03, gap * 0.8 + n('arches.wellDepth') * 0.3) }
    });
    flareAmt.push(exposed ? 0 : flare);
  };
  archRows('front');
  archRows('rear');
  const [aF, aR] = archList;
  const flareAt = (y: number) => flareAmt[0] * flareTaper(y, aF.y, aF.ra) + flareAmt[1] * flareTaper(y, aR.y, aR.ra);
  const wellTop = (y: number, x: number) => {
    if (exposed) return -Infinity;
    let best = -Infinity;
    const wd = n('arches.wellDepth');
    for (const a of archList) {
      const ramp = sm((Math.abs(x) - (a.xIn - 0.07)) / 0.06);
      if (ramp <= 0) continue;
      const dy = Math.abs(y - a.y) / (a.ra + 0.05);
      if (dy < 1) best = Math.max(best, a.hz + (a.rz + wd + 0.03) * Math.pow(1 - Math.pow(dy, py), 1 / pz) * ramp);
    }
    return best;
  };
  const archZ = (y: number) => {
    if (exposed) return -Infinity;
    let best = -Infinity;
    for (const a of archList) {
      const dy = Math.abs(y - a.y) / a.ra;
      if (dy < 1) best = Math.max(best, a.hz + a.rz * Math.pow(1 - Math.pow(dy, py), 1 / pz));
    }
    return best;
  };

  // ---- underside
  const frontLip = n('under.frontLip');
  const rearLip = n('under.rearLip');
  const diffL = n('under.diffuserLength');
  const diffA = Math.tan(rad(n('under.diffuserAngle')));
  const zFloor = (y: number) => {
    let r = 0;
    const yS = yAF - 0.05;
    if (y < yS) r = frontLip * Math.pow(clamp((yS - y) / (yS - yF), 0, 1), 1.6);
    const yD = yR - diffL;
    if (y > yD) r = Math.max(r, (y - yD) * diffA);
    const yE = yAR + 0.1;
    if (y > yE) r = Math.max(r, rearLip * Math.pow(clamp((y - yE) / (yR - yE), 0, 1), 1.6));
    return zb(y) + r;
  };
  const zSill = (y: number) => zFloor(y) + 0.025;
  const zLip0 = (y: number) => zSill(y) + 0.055;

  // ---- lower plan
  const e = 0.03;
  const rcF = clamp(n('details.cornerFront'), 0.02, 0.85 * (aF.y - aF.ra - e - yF));
  const rcR = clamp(n('details.cornerRear'), 0.02, 0.85 * (yR - (aR.y + aR.ra + e)));
  const yLow: number[] = new Array(NS).fill(0);
  yLow[3] = yF + rcF;
  yLow[5] = aF.y - aF.ra - e;
  yLow[4] = (yLow[3] + yLow[5]) / 2;
  yLow[13] = aF.y + aF.ra + e;
  yLow[28] = Math.max(aR.y - aR.ra - e, yLow[13] + 0.15);
  if (aR.y - aR.ra - e < yLow[13] + 0.15) warnings.push('Wheelbase too short for the wheel arches');
  yLow[36] = aR.y + aR.ra + e;
  yLow[38] = Math.max(yR - rcR, yLow[36] + 0.04);
  yLow[37] = (yLow[36] + yLow[38]) / 2;
  for (let s = 6; s <= 12; s++) yLow[s] = lerp(yLow[5], yLow[13], (s - 5) / 8);
  for (let s = 14; s <= 27; s++) yLow[s] = lerp(yLow[13], yLow[28], (s - 13) / 15);
  for (let s = 29; s <= 35; s++) yLow[s] = lerp(yLow[28], yLow[36], (s - 28) / 8);
  yLow[0] = yLow[1] = yLow[2] = yF;
  yLow[39] = yLow[40] = yLow[41] = yR;

  for (const a of archList) {
    const ySup = a.axle === 'front' ? yLow[5] : yLow[28];
    const zEnd = zLip0(ySup);
    lips.push(makeLip(a.y, a.hz, a.ra, a.rz, py, pz, zEnd, 1.025));
  }

  // ---- key heights and upper pins
  const height = n('size.height');
  const beltH = n('sides.beltline');
  const beltRise = n('sides.beltRise');
  const crown = n('cabin.roofCrown');
  const tanWs = Math.tan(rad(clamp(n('cabin.windscreenAngle'), 5, 89)));
  const tanRw = Math.tan(rad(clamp(n('rear.windowAngle'), 3, 89.5)));
  const deckH = n('rear.deckHeight');

  let yc = aF.y + n('cabin.aPillar') + n('cabin.position') + n('engineBay.hoodLength');
  yc = clamp(yc, yLow[3] + 0.2, yR - 0.8);
  const beltAtCowl = zb(yc) + beltH;
  const cowlZ = beltAtCowl + n('cabin.cowlRise') + n('engineBay.hoodHeightCowl');
  let roofTop = zb(yc) + height;
  if (roofTop < cowlZ + 0.12) {
    warnings.push('Roof is lower than the beltline; raised');
    roofTop = cowlZ + 0.12;
  }
  let yh = yc + Math.max(0.05, roofTop - crown - cowlZ) / tanWs;
  const pinnedRoof = str(P, 'cabin.roofAnchor') === 'end';
  let yre = pinnedRoof ? yAF + n('cabin.roofEnd') : yh + n('cabin.roofLength');
  const shapedTail = str(P, 'rear.profile') === 'shaped' && !isBed && !open && ['hatch', 'kammback', 'wagon'].includes(tail);
  const hatchAngle = numOrAuto(P, 'rear.hatchAngle');
  if (pinnedRoof) warnings.push('Roof length has no effect while the independent roof-end pin is enabled.');
  if (str(P, 'rear.profile') === 'legacy' && numOrAuto(P, 'rear.hatchAngle') !== undefined) warnings.push('C-pillar / hatch angle has no effect in Legacy tail shape; enable Distinct tail profiles.');
  if (str(P, 'rear.profile') === 'shaped' && !shapedTail && numOrAuto(P, 'rear.hatchAngle') !== undefined) warnings.push('C-pillar / hatch angle has no effect on this open, bed or deck-lid tail.');
  // steep rear windows (vans, wagons) run the greenhouse out to the tail face instead of stopping at the corner
  const boxy = shapedTail ? 1 : !isBed && !open ? sm((n('rear.windowAngle') - 50) / 30) * sm((0.15 - n('rear.deckLength')) / 0.15) : 0;
  const ytt = lerp(yLow[38], yR - 0.02 - Math.max(0, deckH - n('rear.tailHeight')) * Math.tan(rad(clamp(n('rear.faceLean'), 0, 60))), boxy);
  // A hatch has no horizontal deck. A Kamm tail ends its slope higher, then cuts vertically.
  // Wagon keeps a vertical outer gate; its centre glass can lean into the roof independently.
  const tailDeckH = shapedTail && tail === 'kammback' ? deckH + 0.18 : deckH;
  const deckZat = (y: number) => zb(y) + tailDeckH;
  let yds: number;
  if (isBed) yds = yre + 0.07;
  else if (open) yds = yre + Math.max(0.12, 0.3 * (deckZat(yre) - zb(yre)));
  else yds = Math.min(yre + Math.max(0.02, roofTop - crown - deckZat(yre)) / tanRw, ytt - n('rear.deckLength'));
  const requestedRoofEnd = yre;
  if (shapedTail) {
    yds = ytt - 0.012;
    if (tail === 'wagon') {
      yre = yds - 0.025;
      warnings.push('C-pillar angle and roof length/end yield to the vertical wagon gate; rear window angle controls its inset glass.');
    } else {
      const run = Math.max(0.02, roofTop - crown - deckZat(yds)) / tanRw;
      yre = Math.min(yre, yds - run);
      if (requestedRoofEnd > yre + 0.001) warnings.push(`Roof end limited by rear window angle and tail length (${((requestedRoofEnd - yre) * 1000).toFixed(0)} mm forward).`);
      else if (yre < yds - run - 0.001) warnings.push('Rear window angle limited by the earlier roof-end pin; the hatch must reach the tail without a deck.');
    }
    if (n('rear.deckLength') > 0) warnings.push('Deck length has no effect on hatch, kammback or wagon profiles (no horizontal deck).');
  }
  // keep the pins ordered
  const pinsRequested = [yc, yh, yre, yds];
  const minGap = [0.05, 0.05, 0.02, 0.012];
  yds = Math.min(yds, ytt - minGap[3]);
  yre = Math.min(yre, yds - minGap[2]);
  yh = Math.min(yh, yre - minGap[1]);
  yc = Math.min(yc, yh - minGap[0]);
  yc = Math.max(yc, yLow[3] + 0.12);
  yh = Math.max(yh, yc + minGap[0]);
  yre = Math.max(yre, yh + minGap[1]);
  yds = Math.max(yds, yre + minGap[2]);
  if ([yc, yh, yre, yds].some((pin, i) => Math.abs(pin - pinsRequested[i]) > 1e-6)) warnings.push('Cabin/roof pins limited by body length, rear glass angle or minimum deck length; some cabin sliders are constrained.');
  if (yds > ytt - 0.01) warnings.push('Cabin does not fit in the body length');

  // Pillars are independent offsets on the cabin solution, not a second set of window cuts.
  // Apply after resolving cabin rake/length so A-top does not translate the entire cabin.
  const rearPillar = tail === 'wagon' || tail === 'box' ? 'd' : 'c';
  if (n('cabin.cPillarRake') || ['a.base', 'a.top', 'c.base', 'c.top', ...(rearPillar === 'd' ? ['d.base', 'd.top'] : [])].some((id) => n(`pillars.${id}`) !== 0)) {
    yc += n('pillars.a.base');
    yh += n('pillars.a.top');
    yre += n('cabin.cPillarRake') + n('pillars.c.top') + (rearPillar === 'd' ? n('pillars.d.top') : 0);
    yds += n('pillars.c.base') + (rearPillar === 'd' ? n('pillars.d.base') : 0);
    const requestedPins = [yc, yh, yre, yds];
    yds = Math.min(yds, ytt - minGap[3]);
    yre = Math.min(yre, yds - minGap[2]);
    yh = Math.min(yh, yre - minGap[1]);
    yc = Math.min(yc, yh - minGap[0]);
    yc = Math.max(yc, yLow[3] + 0.12);
    yh = Math.max(yh, yc + minGap[0]);
    yre = Math.max(yre, yh + minGap[1]);
    yds = Math.max(yds, yre + minGap[2]);

    if ([yc, yh, yre, yds].some((pin, i) => Math.abs(pin - requestedPins[i]) > 1e-6)) warnings.push('Pillar offsets reached the cabin/deck limits; greenhouse pins kept ordered.');
  }

  const yUp: number[] = new Array(NS).fill(0);
  const pinIdx = [3, ST.cowl, ST.header, ST.roofEnd, ST.deckStart, ST.tailTop];
  const pinY = [yLow[3], yc, yh, yre, yds, ytt];
  for (let p = 0; p < pinIdx.length - 1; p++) {
    const a = pinIdx[p],
      b = pinIdx[p + 1];
    for (let s = a; s <= b; s++) {
      const f = (yLow[s] - yLow[a]) / Math.max(1e-9, yLow[b] - yLow[a]);
      yUp[s] = lerp(pinY[p], pinY[p + 1], f);
    }
  }
  if (isBed) {
    yUp[27] = yre + 0.004;
    yUp[28] = yre + 0.012;
    yUp[29] = yre + 0.03;
  }
  if (open) {
    yUp[19] = yh + 0.035;
    for (let s = 20; s < 26; s++) yUp[s] = lerp(yUp[19], yre, (s - 19) / 7);
  }
  for (const s of [0, 1, 2]) yUp[s] = yF;
  for (const s of [39, 40, 41]) yUp[s] = yR;

  const belt = (y: number) => zb(y) + beltH + beltRise * clamp((y - yc) / Math.max(0.3, yds - yc), 0, 1.3);

  // ---- per-station rows
  const shoulderW = n('sides.shoulderWidth');
  const shoulderDrop = n('sides.shoulderDrop');
  const charH = n('sides.charHeight');
  const charDepth = n('sides.charDepth');
  const charRise = n('sides.charRise');
  const sillH = n('sides.sillHeight');
  const sillFlare = n('sides.sillFlare');
  const band = n('arches.band');
  const flatness = n('under.flatness');
  const floorTuck = n('under.floorTuck');
  const intakeD = n('sides.sideIntake');
  const intakeL = n('sides.intakeLength');
  const intakeEnd = aR.y - aR.ra - 0.12;
  const intakeAt = (y: number) => (intakeD > 0 ? intakeD * sm((y - (intakeEnd - intakeL)) / (intakeL * 0.75)) * sm((intakeEnd - y) / 0.06) : 0);
  const fenderPeak = n('nose.fenderPeak');
  const haunch = n('rear.haunch');
  const haunchFade = (y: number) => 1 - n('rear.haunchBlend') * sm((y - yAR) / Math.max(0.05, ytt - yAR));
  const frontShoulder = (y: number) => n('nose.shoulderRise') * Math.exp(-Math.pow((y - yAF) / (aF.ra + 0.25), 2)) * sm((yc - y) / Math.max(0.1, yc - yAF)) * sm((y - yF) / 0.3);
  const peakAt = (y: number) =>
    fenderPeak * Math.exp(-Math.pow((y - aF.y) / (aF.ra + 0.45), 4)) * sm((y - yF) / 0.3) +
    haunch * Math.exp(-Math.pow((y - aR.y) / (aR.ra + 0.4), 4)) * sm((yR - y) / 0.3) * haunchFade(y) + frontShoulder(y);
  const hoodSlope = Math.tan(rad(n('nose.hoodSlope')));
  const hoodBulge = n('nose.hoodBulge') + n('engineBay.bulge');
  const hoodCamber = n('nose.hoodCamber');
  const deckCamber = n('rear.deckCamber');
  const ducktail = n('rear.ducktail');
  const tailDrop = n('rear.tailDrop');
  const camber = n('cabin.roofCamber');
  const tanTumble = Math.tan(rad(n('cabin.tumblehome')));
  const roofWidth = n('cabin.roofWidth');
  const roofTaper = n('cabin.roofTaper');
  const baseWidth = n('cabin.baseWidth');
  const glassCurve = n('cabin.sideGlassCurve');
  const wsCurve = n('cabin.windscreenCurve');
  const noseTipRel = n('nose.height') + n('engineBay.hoodHeightFront');

  const hoodEdgeLift = (y: number) => n('nose.hoodEdgeHeight') * (1 - sm((y - yF) / Math.max(0.1, yc - yF)));
  const hoodZ0 = (y: number) => {
    const t = clamp((y - yF) / Math.max(0.1, yc - yF), 0, 1);
    return cowlZ - (yc - y) * hoodSlope + n('engineBay.hoodHeightFront') * (1 - t) + hoodEdgeLift(y);
  }; // nominal hood centre without bulge
  const rearBayBulge = str(P, 'layout.enginePlacement') === 'front' ? 0 : n('engineBay.bulge');
  const deckZ = (y: number) => {
    const t = clamp((y - yds) / Math.max(0.05, ytt - yds), 0, 1);
    return deckZat(y) + ducktail * sm((y - (ytt - 0.35)) / 0.35) - tailDrop * sm(t) + rearBayBulge * Math.sin(Math.PI * t);
  };
  const roofZ = (y: number) => {
    const t = clamp((y - yh) / Math.max(0.05, yre - yh), 0, 1);
    const f = t < 0.42 ? (0.42 - t) / 0.42 : (t - 0.42) / 0.58;
    return zb(y) + height - crown * f * f;
  };

  type Upper = { pts: RowPt[] }; // rows 8..13 (x,z); y filled later
  const x8At = (y: number) => Wplan(y) - 0.022 + flareAt(y) * 0.12;

  const topSurface = (y: number, zc0: number, edgeDrop: number, bulge: number, toPillar: number, bonnet = false): RowPt[] => {
    const x8 = x8At(y);
    const pk = peakAt(y);
    const x9 = x8 - 0.03 - Math.max(0, pk) * 0.35;
    const z9 = zc0 - edgeDrop;
    const z8 = z9 + pk - (bonnet ? hoodEdgeLift(y) : 0);
    const fr = [1, lerp(0.92, 0.985, toPillar), lerp(0.78, 0.965, toPillar), lerp(0.45, 0.6, toPillar), 0];
    const pts: RowPt[] = [{ x: x8, y, z: z8 }];
    for (const f of fr) {
      const x = x9 * f;
      const q = x / x9;
      const b = bulge * (1 - sm(q / 0.62));
      pts.push({ x, y, z: zc0 - edgeDrop * q * q + b });
    }
    if (bonnet && n('nose.bonnetVDepth')) {
      // Reuse the roof-side row as a converging ridge: no topology changes, no floating trim.
      const t = clamp((y - yUp[3]) / Math.max(0.1, yc - yUp[3]), 0, 1);
      const depth = n('nose.bonnetVDepth');
      const q = lerp(pts[4].x / x9, 0.04 + 0.58 * t, sm(depth / 0.01));
      pts[4] = { x: x9 * q, y, z: zc0 - edgeDrop * q * q + bulge * (1 - sm(q / 0.62)) + depth * Math.sin(Math.PI * (0.1 + t * 0.8)) };
    }
    return pts;
  };
  const greenhouse = (y: number, zTop: number, t: number): RowPt[] => {
    const x8 = x8At(y);
    const pk = peakAt(y);
    const z9 = belt(y) + 0.012;
    const x9 = Math.min(x8 - 0.016, (Wplan(y) - 0.03) * baseWidth);
    let z11 = zTop - camber - 0.03;
    const upperLine = n('cabin.windowUpperLine');
    if (upperLine < 0) z11 = lerp(z11, lerp(roofZ(yh), roofZ(yre), t) - camber - 0.03, -upperLine);
    else if (upperLine > 0) z11 += 0.08 * upperLine * Math.sin(Math.PI * t);
    if (n('cabin.glassHeight') || upperLine) z11 = clamp(z11 + n('cabin.glassHeight'), z9 + 0.04, Math.max(z9 + 0.04, zTop - 0.008));
    const sideCurve = n('cabin.roofSideCurve');
    let x11 = (x9 - Math.max(0, z11 - z9) * tanTumble) * roofWidth * (1 - roofTaper * t);
    x11 = clamp(x11, 0.12, x9 - 0.005);
    return [
      { x: x8, y, z: belt(y) + pk },
      { x: x9, y, z: z9 },
      { x: (x9 + x11) / 2 + glassCurve, y, z: (z9 + z11) / 2 },
      { x: x11, y, z: z11 },
      { x: x11 * (0.6 + sideCurve * 0.18), y, z: zTop - camber * 0.38 - sideCurve * Math.max(0, zTop - z11) * 0.3 },
      { x: 0, y, z: zTop }
    ];
  };
  const tub = (y: number, rim: number, floorZ: number, rimW: number): RowPt[] => {
    const x8 = x8At(y);
    const x9 = x8 - rimW;
    const fz = Math.min(floorZ, rim - 0.08);
    return [
      { x: x8, y, z: rim + peakAt(y) * 0.5 },
      { x: x9, y, z: rim },
      { x: x9 - 0.008, y, z: lerp(rim, fz, 0.4) },
      { x: x9 - 0.016, y, z: fz + 0.03 },
      { x: x9 * 0.5, y, z: fz },
      { x: 0, y, z: fz }
    ];
  };
  const mix = (a: RowPt[], b: RowPt[], t: number): RowPt[] => a.map((p, i) => ({ x: lerp(p.x, b[i].x, t), y: lerp(p.y, b[i].y, t), z: lerp(p.z, b[i].z, t) }));

  const bedFloor = (y: number) => Math.max(zFloor(y) + 0.12, belt(y) - n('rear.bedDepth'));
  const cockpitFloor = (y: number) => zFloor(y) + 0.06;

  const upperAt = (s: number): Upper => {
    const y = yUp[s];
    if (s <= 3 || s < ST.cowl) {
      const t = clamp((y - yUp[3]) / Math.max(0.05, yc - yUp[3]), 0, 1);
      const bul = hoodBulge * Math.pow(Math.sin(Math.PI * clamp(t * 0.85 + 0.1, 0, 1)), 0.6);
      return { pts: topSurface(y, hoodZ0(y), hoodCamber, bul, sm((t - 0.72) / 0.28), true) };
    }
    const ghAt = (yy: number, tt: number) => greenhouse(yy, roofZ(yy), tt);
    const cowlCfg = (): RowPt[] => {
      const g = ghAt(yc, 0);
      const x9 = g[1].x;
      const x11 = x9 - 0.012;
      const z11 = g[1].z + 0.012;
      return [g[0], g[1], { x: (x9 + x11) / 2, y: yc, z: (g[1].z + z11) / 2 }, { x: x11, y: yc, z: z11 }, { x: x11 * 0.6, y: yc, z: cowlZ - hoodCamber * 0.36 }, { x: 0, y: yc, z: cowlZ }];
    };
    if (s === ST.cowl) return { pts: cowlCfg() };
    if (s < ST.header) {
      const t = (y - yc) / Math.max(1e-4, yh - yc);
      const a = cowlCfg();
      const b = ghAt(yh, 0);
      const r = mix(a, b, t);
      const side = ghAt(y, 0);
      r[0] = side[0];
      r[1] = side[1];
      const bow = wsCurve * Math.sin(Math.PI * t);
      r[4].z += bow * 0.7;
      r[5].z += bow;
      for (const p of r) p.y = y;
      return { pts: r };
    }
    if (s === ST.header) return { pts: ghAt(yh, 0) };
    if (s < ST.roofEnd || s === ST.roofEnd) {
      if (open) {
        const rim = belt(y) + 0.005;
        if (s === ST.header + 1) {
          const g = tub(y, rim, cockpitFloor(y), 0.06);
          return { pts: g };
        }
        return { pts: tub(y, rim, cockpitFloor(y), 0.06) };
      }
      return { pts: ghAt(y, (y - yh) / Math.max(0.05, yre - yh)) };
    }
    const deckCfg = (yy: number, toPillar: number) => topSurface(yy, deckZ(yy), deckCamber, 0, toPillar);
    if (s < ST.deckStart) {
      const t = (y - yre) / Math.max(1e-4, yds - yre);
      if (isBed) {
        const g = ghAt(yre, 1);
        const rim = belt(y) + 0.01;
        if (s === 27) {
          const r = g.map((p) => ({ ...p }));
          const zb2 = rim + 0.04;
          r[3].z = zb2 + 0.005;
          r[4].z = zb2 + 0.005;
          r[5].z = zb2;
          r[2].z = (r[1].z + r[3].z) / 2;
          r[2].x = (r[1].x + r[3].x) / 2;
          return { pts: r.map((p) => ({ ...p, y })) };
        }
        if (s === 28) return { pts: tub(y, rim, rim - 0.06, 0.045) };
        return { pts: tub(y, rim, bedFloor(y) + 0.05, 0.045) };
      }
      if (open) {
        const a = tub(yre, belt(yre) + 0.005, cockpitFloor(yre), 0.06);
        const b = deckCfg(yds, 1);
        const r = mix(a, b, sm(t));
        for (const p of r) p.y = y;
        return { pts: r };
      }
      const a = ghAt(yre, 1);
      const b = deckCfg(yds, 1);
      const r = mix(a, b, t);
      for (const p of r) p.y = y;
      return { pts: r };
    }
    if (isBed) return { pts: tub(y, belt(y) + 0.01, bedFloor(y), 0.045) };
    const t = clamp((y - yds) / Math.max(0.05, ytt - yds), 0, 1);
    return { pts: deckCfg(y, 1 - sm(t / 0.3)) };
  };

  const pos = new Float64Array(NS * RING * 3);
  const sharpU = new Float32Array(NS * RING);
  const sharpV = new Float32Array(NS * RING);
  const rowPts: RowPt[][] = []; // [s][k] left side

  const lowerAt = (s: number, up: Upper): RowPt[] => {
    const yr = yLow[s];
    const y67 = (k: number) => lerp(yr, yUp[s], k === 6 ? 0.34 : 0.67);
    const rows: RowPt[] = new Array(KH);
    // floor and sill
    const xSideLow = (y: number) => Wplan(y) - doorCurv - tuck + sillFlare + flareAt(y);
    const x4 = xSideLow(yr);
    const x3 = x4 - 0.035;
    const x2 = x3 - lerp(0.14, 0.035, flatness);
    const zf = zFloor(yr);
    rows[0] = { x: 0, y: yr, z: zf + floorTuck };
    rows[1] = { x: x2 * 0.55, y: yr, z: zf + floorTuck * 0.6 };
    rows[2] = { x: x2, y: yr, z: zf + (1 - flatness) * 0.04 };
    rows[3] = { x: x3, y: yr, z: zSill(yr) };
    rows[4] = { x: x4, y: yr, z: zLip0(yr) };
    // rocker
    let z5 = Math.max(zb(yr) + sillH, rows[4].z + 0.03);
    const aZ5 = archZ(yr);
    if (aZ5 > -Infinity) z5 = smax(z5, aZ5 + band, 0.05);
    rows[5] = { x: Wplan(yr) - doorCurv * 0.6 + flareAt(yr) - intakeAt(yr) * 0.4, y: yr, z: z5 };
    // character line and shoulder
    const y6 = y67(6);
    let z6 = zb(y6) + charH + (charRise * (y6 - yAF)) / wb;
    z6 = smax(z6, z5 + 0.03, 0.04);
    rows[6] = { x: Wplan(y6) + charDepth - doorCurv * 0.22 + flareAt(y6) * 0.8 - intakeAt(y6), y: y6, z: z6 };
    const y7 = y67(7);
    const z8 = up.pts[0].z;
    let z7 = z8 - shoulderDrop;
    z7 = smax(z7, z6 + 0.03, 0.04);
    rows[7] = { x: Wplan(y7) + shoulderW * haunchFade(y7) + flareAt(y7) * 0.4 - intakeAt(y7) * 0.35, y: y7, z: z7 };
    for (let k = 8; k < KH; k++) rows[k] = { ...up.pts[k - 8] };
    if (rows[8].z < rows[7].z + 0.015) rows[8].z = rows[7].z + 0.015;
    if (rows[9].z < rows[8].z - 0.25) rows[9].z = rows[8].z - 0.25;
    // everything outboard of the well liners must stay above the well ceiling (fender humps on low hoods)
    for (let k = 5; k < KH; k++) {
      const r = rows[k];
      const wt = wellTop(r.y, r.x);
      if (wt > -Infinity) r.z = smax(r.z, wt, 0.03);
    }
    for (let k = 6; k <= 8; k++) if (rows[k].z < rows[k - 1].z + 0.012) rows[k].z = rows[k - 1].z + 0.012;
    return rows;
  };

  // regular stations first
  for (let s = 3; s <= 38; s++) rowPts[s] = lowerAt(s, upperAt(s));

  if (shapedTail && tail === 'wagon') {
    const drop = Math.max(0.02, roofZ(yre) - deckZ(yds));
    const requested = yds - drop / tanRw;
    const glassTop = Math.max(yh + 0.05, requested);
    if (glassTop !== requested) warnings.push('Rear window angle limited by the windscreen header in the inset wagon glass.');
    for (let station = ST.header + 1; station < ST.deckStart; station++) {
      const weight = station <= ST.roofEnd ? (station - ST.header) / (ST.roofEnd - ST.header) : (ST.deckStart - station) / (ST.deckStart - ST.roofEnd);
      // Keep the outer rail vertical; slope just the rear glass and its roof-centre landing.
      rowPts[station][ROW.roofSide].y += (glassTop - yre) * weight * 0.6;
      rowPts[station][ROW.roof].y += (glassTop - yre) * weight;
    }
  }
  // Auto leaves the rail on the solved glass slope, even when an earlier roof pin wins.
  // Only a numeric override should rake the outer pillar independently of that glass.
  if (shapedTail && tail !== 'wagon' && hatchAngle !== undefined) {
    const drop = Math.max(0.02, roofTop - crown - deckZat(yds));
    const desiredRun = drop / Math.tan(rad(hatchAngle));
    const sideEnd = Math.max(yh + 0.05, yds - desiredRun);
    if (sideEnd !== yds - desiredRun) warnings.push('C-pillar / hatch angle limited by the windscreen header.');
    const delta = sideEnd - yre;
    for (let station = ST.header + 1; station < ST.deckStart; station++) {
      const weight = station <= ST.roofEnd ? (station - ST.header) / (ST.roofEnd - ST.header) : (ST.deckStart - station) / (ST.deckStart - ST.roofEnd);
      // Side rail only: feather to the centreline, so the rear glass centre retains its own angle.
      for (let k: number = ROW.glassMid; k < ROW.roof; k++) rowPts[station][k].y += delta * weight * (k === ROW.roofSide ? 0.6 : 1);
    }
  }

  // arch stations: lip, well ceiling, liner bottom
  const archSt = [
    { a: archList[0], lip: lips[0], s0: ST.fArch0 },
    { a: archList[1], lip: lips[1], s0: ST.rArch0 }
  ];
  for (const { a, lip, s0 } of exposed ? [] : archSt) {
    const wd = n('arches.wellDepth');
    for (let i = 0; i <= 6; i++) {
      const s = s0 + i;
      const r = rowPts[s];
      const p = lip.at(i / 6);
      const xLip = Math.max(a.xOut, a.xIn + 0.04);
      const lift = sm((p.z - (a.hz - 0.05)) / 0.12);
      r[4] = { x: xLip, y: p.y, z: p.z };
      r[3] = { x: a.xIn, y: p.y, z: p.z + wd * lift };
      r[2] = { x: a.xIn, y: p.y, z: zFloor(p.y) + 0.02 };
      r[1] = { ...r[1], x: Math.min(r[1].x, a.xIn * 0.6) };
      if (r[5].z < p.z + 0.02) r[5].z = p.z + 0.02;
      if (r[5].x < xLip - 0.02) r[5].x = xLip - 0.005;
    }
  }

  // caps
  const capFront = (rows: RowPt[]) => {
    const blunt = n('nose.bluntness');
    const zTop = rows[13].z;
    const zTip = clamp(zb(yF) + noseTipRel, rows[2].z + 0.03, zTop - 0.3 * (zTop - rows[2].z));
    const tl1 = Math.tan(rad(clamp(n('nose.faceLean'), -30, 80)));
    const tch = Math.tan(rad(clamp(n('nose.chin'), -30, 80)));
    const yLim = yLow[3] - 0.015;
    const yFace0 = (z: number) => yF + (z >= zTip ? (z - zTip) * tl1 : (zTip - z) * tch);
    const setback = (x: number) => (1 - blunt) * 0.4 * W0 * Math.pow(x / W0, 2);
    const rT = n('details.edgeTop') + n('nose.hoodEdgeRoundness');
    const rB = 0.05;
    const zMax = Math.max(...rows.map((r) => r.z));
    const zMin = Math.min(...rows.map((r) => r.z));
    // rows stay horizontal across the face (no folds); the top and bottom edges bend back in side view instead
    const edgeBend = (z: number) => {
      const q = clamp((z - (zMax - rT)) / Math.max(0.01, rT), 0, 1);
      const b = clamp((zMin + rB - z) / rB, 0, 1);
      return rT * q * q * 0.9 + rB * b * b * 0.8;
    };
    const yFace = (z: number) => Math.min(yLim, yFace0(z) + edgeBend(z));
    const c2: RowPt[] = [],
      c1: RowPt[] = [],
      c0: RowPt[] = [];
    for (let k = 0; k < KH; k++) {
      const p0 = rows[k];
      const sb = (x: number, z: number) => Math.min(yLim, yFace(z) + Math.min(setback(x), (yLim - yFace(z)) * 0.85));
      // continue the hood slope over the corner so steep hoods do not end in a flat shelf
      const drop = k >= 8 ? Math.max(0, (yLow[3] - yFace(p0.z)) * Math.max(0, hoodSlope) * 0.6) : 0;
      const legacyZ = Math.max(zTip + 0.03, p0.z - drop);
      // Legacy caps collapsed the lower supports onto the tip plane. A lower-face edit
      // progressively restores those supports, so the chin can actually rake below the bumper.
      const restoreChin = k <= ROW.rocker ? sm(Math.abs(n('nose.lowerFaceRake')) / 15) : 0;
      const p = { ...p0, z: lerp(legacyZ, p0.z, restoreChin) };
      c2.push({ x: p.x * 0.985, y: sb(p.x, p.z), z: p.z });
      const z1 = p.z;
      c1.push({ x: p.x * 0.55, y: sb(p.x * 0.55, z1), z: z1 });
      const z0 = p.z;
      c0.push({ x: 0, y: yFace(z0), z: z0 });
    }
    return [c0, c1, c2];
  };
  const capRear = (rows: RowPt[]) => {
    const blunt = n('rear.bluntness');
    const zTop = Math.max(rows[13].z, rows[9].z);
    const zTip = clamp(zb(yR) + n('rear.tailHeight'), rows[2].z + 0.03, zTop - 0.03);
    const tl1 = Math.tan(rad(clamp(n('rear.faceLean'), -30, 80)));
    const tch = Math.tan(rad(clamp(n('rear.chin'), -30, 80)));
    const yLim = yLow[38] + 0.015;
    const yFace0 = (z: number) => yR - (z >= zTip ? (z - zTip) * tl1 : (zTip - z) * tch);
    const setback = (x: number) => (1 - blunt) * 0.4 * W0 * Math.pow(x / W0, 2);
    const rT = n('details.edgeTopRear') + n('rear.topRoll');
    const rB = 0.05;
    const zMax = Math.max(...rows.map((r) => r.z));
    const zMin = Math.min(...rows.map((r) => r.z));
    // rows stay horizontal across the face (no folds); the top and bottom edges bend back in side view instead
    const edgeBend = (z: number) => {
      const q = clamp((z - (zMax - rT)) / Math.max(0.01, rT), 0, 1);
      const b = clamp((zMin + rB - z) / rB, 0, 1);
      return rT * q * q * 0.9 + rB * b * b * 0.8;
    };
    const yFace = (z: number) => Math.max(yLim, yFace0(z) - edgeBend(z));
    const c2: RowPt[] = [],
      c1: RowPt[] = [],
      c0: RowPt[] = [];
    for (let k = 0; k < KH; k++) {
      const p = rows[k];
      const inner = isBed && k >= 10 ? 0.06 : 0;
      const yl = Math.max(yLim, p.y + 0.008 + inner);
      const sb = (x: number, z: number) => Math.max(yl, yFace(z) - Math.min(setback(x), (yFace(z) - yl) * 0.85)) - inner;
      c2.push({ x: p.x * 0.985, y: sb(p.x, p.z), z: p.z });
      const z1 = p.z;
      c1.push({ x: p.x * 0.55, y: sb(p.x * 0.55, z1), z: z1 });
      const z0 = p.z;
      c0.push({ x: 0, y: Math.max(yl, yFace(z0)) - inner, z: z0 });
    }
    return [c2, c1, c0];
  };
  const [f0, f1, f2] = capFront(rowPts[3]);
  // splitter: the lowest face rows run forward as a lip
  const splitter = n('nose.splitter');
  if (splitter > 0) {
    for (const ring of [f0, f1, f2]) {
      for (const [k, w] of [[0, 1], [1, 1], [2, 1], [3, 0.25]] as const) ring[k].y -= splitter * w;
    }
    for (const k of [0, 1, 2]) rowPts[3][k].y -= splitter * 0.5;
  }
  rowPts[0] = f0;
  rowPts[1] = f1;
  rowPts[2] = f2;
  const [r39, r40, r41] = capRear(rowPts[38]);
  rowPts[39] = r39;
  rowPts[40] = r40;
  rowPts[41] = r41;

  // Local body bumper volumes share the shell and panel ownership, not fixture geometry.
  // Re-use low face rows as bar supports. Zero protrusion is exactly the legacy cage.
  for (const [front, start, end, prefix] of [[true, 0, 4, 'nose'], [false, 37, 41, 'rear']] as const) {
    const protrusion = n(`${prefix}.bumperProtrusion`);
    if (!protrusion) continue;
    const centre = zb(front ? yF : yR) + n(`${prefix}.bumperHeight`);
    const half = n(`${prefix}.bumperThickness`) / 2;
    for (let station: number = start; station <= end; station++) {
      const fade = front ? (station <= 2 ? 1 : station === 3 ? 0.7 : 0) : station >= 39 ? 1 : station === 38 ? 0.7 : 0;
      for (let k = 0; k < KH; k++) {
        const p = rowPts[station][k];
        // Dedicated bottom/top edges on the face make thickness independent of existing row spacing.
        if (front ? station <= 2 : station >= 39) {
          if (k <= 2) p.z = Math.min(p.z, centre - half - 0.025);
          if (k >= 3 && k <= 5) p.z = centre + (k - 4) * half;
        }
        const band = clamp(1 - Math.max(0, Math.abs(p.z - centre) - half) / 0.04, 0, 1);
        p.y += (front ? -1 : 1) * protrusion * band * fade;
      }
    }
  }
  const vNose = n('nose.vShape'), centreHeight = n('nose.faceHeightCentre');
  if (vNose || centreHeight) {
    for (let station = 0; station < ST.cowl; station++) for (let k = 0; k < KH; k++) {
      const p = rowPts[station][k];
      const fade = station <= 3 ? 1 : 1 - sm((yUp[station] - yUp[3]) / Math.max(0.1, yc - yUp[3]));
      const centre = 1 - clamp(p.x / W0, 0, 1);
      p.y -= vNose * centre * fade;
      if (k >= ROW.char) p.z += centreHeight * centre * fade;
    }
  }

  // Additive face shaping. Use the bumper line (not the tip) as the split-rake pivot.
  // A bounded, monotone fade into each overhang keeps cap rings in front of the regular stations.
  const upperRake = Math.tan(rad(n('nose.upperFaceRake'))), lowerRake = Math.tan(rad(n('nose.lowerFaceRake')));
  const frontRoll = n('nose.hoodEdgeRoundness'), rearRoll = n('rear.topRoll');
  const frontForms = upperRake || lowerRake || frontRoll || n('nose.planRoundness');
  const rearForms = rearRoll || n('rear.planRoundness') || n('rear.tumbleUnder') || n('rear.faceConvexity');
  if (frontForms) for (let s = 0; s < ST.cowl; s++) {
    const fade = s <= 3 ? 1 : 1 - sm((yUp[s] - yUp[3]) / Math.max(0.1, yc - yUp[3]));
    const planFade = s <= 2 ? 1 : s === 3 ? 0.3 : 0;
    for (let k = 0; k < KH; k++) {
      const p = rowPts[s][k];
      const dz = p.z - (zb(yF) + n('nose.bumperHeight'));
      const shift = dz > 0 ? dz * upperRake : -dz * lowerRake;
      p.y += clamp(shift, -0.15, Math.max(0.05, yc - yUp[3]) * 0.4) * (k <= ROW.rocker && s >= ST.fSupF ? 0 : fade);
      p.y += n('nose.planRoundness') * Math.pow(p.x / W0, 2) * planFade;
      if (k >= ROW.glassBase) p.z -= frontRoll * (s <= 2 ? 0.45 : s === 3 ? 0.15 : 0) * (k - ROW.belt) / (ROW.roof - ROW.belt);
    }
  }
  if (rearForms) for (let s: number = ST.rSupR; s < NS; s++) {
    const fade = sm((yLow[s] - yLow[ST.rSupR]) / Math.max(0.05, yR - yLow[ST.rSupR]));
    const planFade = s >= 39 ? 1 : s === 38 ? 0.3 : 0;
    const rows = rowPts[s];
    const top = Math.max(rows[ROW.glassBase].z, rows[ROW.roof].z);
    const bottom = rows[ROW.floorEdge].z;
    const tip = clamp(zb(yR) + n('rear.tailHeight'), bottom + 0.03, Math.max(bottom + 0.03, top - 0.03));
    for (let k = 0; k < KH; k++) {
      const p = rows[k];
      p.y -= n('rear.planRoundness') * Math.pow(p.x / W0, 2) * planFade;
      const under = Math.max(0, zb(yR) + n('rear.bumperHeight') - p.z) * Math.tan(rad(n('rear.tumbleUnder'))) * fade;
      p.y -= under;
      p.x = Math.max(0, p.x - under * 0.25);
      const q = (p.z - tip) / Math.max(0.04, p.z >= tip ? top - tip : tip - bottom);
      p.y -= n('rear.faceConvexity') * Math.min(1, q * q) * fade;
      if (k >= ROW.glassBase) p.z -= rearRoll * (s >= 39 ? 0.5 : s === 38 ? 0.15 : 0) * (k - ROW.belt) / (ROW.roof - ROW.belt);
    }
  }

  // Small overhangs can run out of room for a requested roll/rake. Limit the new
  // face deformation, not the wheel-pinned support, and never reverse a cap strip.
  if (frontForms) {
    for (let s = 2; s >= 0; s--) for (let k = 0; k < KH; k++) rowPts[s][k].y = Math.min(rowPts[s][k].y, rowPts[s + 1][k].y - 0.001);
  }
  if (rearForms) {
    for (let s = 39; s < NS; s++) for (let k = 0; k < KH; k++) rowPts[s][k].y = Math.max(rowPts[s][k].y, rowPts[s - 1][k].y + 0.001);
  }

  // write positions (mirror right side)
  for (let s = 0; s < NS; s++) {
    for (let k = 0; k < KH; k++) {
      const p = rowPts[s][k];
      if (!Number.isFinite(p.x + p.y + p.z)) throw new Error(`cage NaN at s${s} k${k}`);
      for (const side of k === 0 || k === KH - 1 ? [1] : [1, -1]) {
        const m = ringIndex(k, side);
        const o = (s * RING + m) * 3;
        pos[o] = k === 0 || k === KH - 1 ? 0 : Math.min(tubHalf, p.x) * side;
        pos[o + 1] = p.y;
        pos[o + 2] = p.z;
      }
    }
  }

  // One-sided advanced trims use the same pinned stations and feather through the roof centre.
  // Lower wheel-pinned rows remain untouched; global cabin sliders still supply the base shape.
  if (Object.entries(P).some(([id, value]) => /^pillars\.[acd]\.(base|top)[LR]$/.test(id) && value !== 0)) {
    for (let station = 3; station <= ST.tailTop; station++) for (let m = 0; m < RING; m++) {
      const { k, side } = rowOf(m);
      if (k < ROW.belt) continue;
      const top = clamp((k - ROW.glassBase) / (ROW.rail - ROW.glassBase), 0, 1);
      const upper = clamp((k - ROW.belt) / (ROW.glassBase - ROW.belt), 0, 1);
      const sample = (suffix: string) => {
        const a = lerp(n(`pillars.a.base${suffix}`), n(`pillars.a.top${suffix}`), top);
        const r = lerp(n(`pillars.c.base${suffix}`) + (rearPillar === 'd' ? n(`pillars.d.base${suffix}`) : 0), n(`pillars.c.top${suffix}`) + (rearPillar === 'd' ? n(`pillars.d.top${suffix}`) : 0), top);
        const start = lerp(ST.cowl, ST.header, top), end = lerp(ST.deckStart, ST.roofEnd, top);
        if (station < start) return a * clamp((station - 3) / (start - 3), 0, 1);
        if (station > end) return r * clamp((ST.tailTop - station) / (ST.tailTop - end), 0, 1);
        return lerp(a, r, (station - start) / Math.max(1, end - start));
      };
      const l = sample('L'), r = sample('R');
      const centreBlend = clamp((k - ROW.rail) / (ROW.roof - ROW.rail), 0, 1);
      pos[(station * RING + m) * 3 + 1] += upper * lerp(side < 0 ? r : l, (l + r) / 2, centreBlend);
    }
  }

  // ---- creases
  const setV = (s: number, k: number, v: number) => {
    sharpV[s * RING + ringIndex(k, 1)] = Math.max(sharpV[s * RING + ringIndex(k, 1)], v);
    sharpV[s * RING + ringIndex(k, -1)] = Math.max(sharpV[s * RING + ringIndex(k, -1)], v);
  };
  const setU = (s: number, k: number, v: number) => {
    sharpU[s * RING + ringIndex(k, 1)] = Math.max(sharpU[s * RING + ringIndex(k, 1)], v);
    sharpU[s * RING + ringIndex(k, -1)] = Math.max(sharpU[s * RING + ringIndex(k, -1)], v);
  };
  const isArch = (s: number) => (s >= ST.fArch0 && s <= ST.fArch1) || (s >= ST.rArch0 && s <= ST.rArch1);
  const lipS = n('arches.lipSharpness') * cx;
  const shS = n('sides.shoulderSharpness') * cx;
  const chS = n('sides.charSharpness') * cx;
  const hr = n('cabin.headerRadius');
  for (let s = 1; s < NS - 1; s++) {
    const capFade = s <= 2 || s >= 39 ? 0.4 : 1;
    if (!exposed && isArch(s)) {
      setV(s, 2, 4);
      setV(s, 3, 4);
      setV(s, 4, lipS);
    } else {
      setV(s, 4, 0.6 * cx * capFade);
      setV(s, 3, 0.3 * cx * capFade);
    }
    setV(s, 6, chS * capFade);
    setV(s, 8, shS * capFade);
    const cabin = s >= ST.cowl && s <= ST.roofEnd;
    const rg = s > ST.roofEnd && s < ST.deckStart;
    if (open && s > ST.header && s <= ST.deckStart) {
      setV(s, 9, 2.5 * cx);
      setV(s, 11, 2.5);
    } else if (isBed && s >= ST.deckStart - 2 && s <= ST.tailTop) {
      setV(s, 9, 2.5 * cx);
      setV(s, 11, 2.5);
      setV(s, 8, Math.max(shS, 2) * capFade);
    } else if (cabin || rg) {
      setV(s, 9, 2.6 * cx);
      setV(s, 11, (s === ST.cowl ? 1.2 : 1.4) * cx * (1 - n('cabin.roofSideCurve') * 0.8));
    } else {
      setV(s, 9, 0.8 * cx * capFade);
    }
  }
  // arch ends: crisp front/rear walls of the wheel wells
  for (const s of exposed ? [] : [ST.fSupF, ST.fArch0, ST.fArch1, ST.fSupR, ST.rSupF, ST.rArch0, ST.rArch1, ST.rSupR]) for (let k = 1; k <= 4; k++) setU(s, k, 3);
  for (const [prefix, stations] of [['nose', [0, 1, 2, 3]], ['rear', [38, 39, 40, 41]]] as const) {
    if (n(`${prefix}.bumperProtrusion`) > 0) for (const station of stations) for (const k of [3, 5]) setV(station, k, 3.5 * cx);
  }
  // cabin stations
  const crossTop = (s: number, v: number, from = 11) => {
    for (let k = from; k < KH; k++) setU(s, k, v);
  };
  crossTop(ST.cowl, 2.2 * cx);
  if (!open) crossTop(ST.header, (1 - hr) * 3 * cx + 0.3);
  else crossTop(ST.header, 3);
  if (!open && !isBed) {
    crossTop(ST.roofEnd, 1.2 * cx);
    crossTop(ST.deckStart, 1.1 * cx);
  }
  if (isBed) for (const s of [ST.roofEnd, 27, 28, 29, ST.deckStart]) crossTop(s, 3, 9);
  if (open) for (const s of [ST.header + 1, ST.roofEnd]) crossTop(s, 2.5, 10);
  crossTop(ST.tailTop, Math.min(3, (0.8 + ducktail * 30) * cx) * (1 - sm(rearRoll / 0.14)), 8);
  crossTop(ST.hoodFront, 0.6 * cx * (1 - sm(frontRoll / 0.14)), 8);
  for (let s = ST.hoodFront; s < ST.cowl; s++) {
    const fade = 1 - sm((yUp[s] - yUp[3]) / Math.max(0.1, yc - yUp[3]));
    for (const k of [ROW.shoulder, ROW.belt, ROW.glassBase]) setV(s, k, n('nose.fenderSharpness') * cx * fade);
    if (n('nose.bonnetVDepth')) setV(s, ROW.roofSide, 3.5 * cx * sm(n('nose.bonnetVDepth') / 0.01));
  }
  crossTop(ST.tailCorner, isBed ? 3 : 0, 9);
  if (splitter > 0.005) for (let s = 0; s <= 3; s++) setV(s, 2, 3);

  const info: CageInfo = {
    values: P,
    tail,
    open,
    openWheels: exposed,
    yF,
    yR,
    wheels: [
      { corner: 'FL', axle: 'front', x: trackF / 2, y: aF.y, z: tf.radius, radius: tf.radius, width: tf.width },
      { corner: 'FR', axle: 'front', x: -trackF / 2, y: aF.y, z: tf.radius, radius: tf.radius, width: tf.width },
      { corner: 'RL', axle: 'rear', x: trackR / 2, y: aR.y, z: trr.radius, radius: trr.radius, width: trr.width },
      { corner: 'RR', axle: 'rear', x: -trackR / 2, y: aR.y, z: trr.radius, radius: trr.radius, width: trr.width }
    ],
    arches: archList,
    yUp,
    yLow,
    pins: { cowl: yc, header: yh, roofEnd: yre, deckStart: yds, tailTop: ytt, hoodFront: yLow[3] },
    heights: { floor: zb(0), belt: belt(0), roof: roofTop, cowl: cowlZ, deck: deckZat(yre), hoodFront: hoodZ0(yLow[3]) },
    zb,
    warnings
  };
  return { pos, sharpU, sharpV, info };
}
