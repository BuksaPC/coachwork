/**
 * Default panel cuts, glass openings, recesses and trim regions, all as (u,v) regions.
 *
 * Most lines follow fixed stations/rows (so they are stable across sliders), lines given in metres along the car
 * (door edges, B-pillar) are converted to u with a probe over the unsculpted surface.
 */
import type { BodyBlueprint, PanelCut } from '../core/design';
import { blueprintDoorCuts, blueprintGlass } from './blueprint-features';
import type { MaterialId } from '../core/mesh';
import { num, str, bool } from '../core/params';
import { KH, NS, ROW, ST, type CageInfo } from './cage';
import { stationUV } from './build';
import type { SurfaceGrid } from './grid';
import type { GlassPane, Op, Region, UV } from './mesher';

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Queries on the unsculpted surface used to place cut lines given in metres. */
export class Probe {
  constructor(
    readonly g: SurfaceGrid,
    readonly info: CageInfo
  ) {}
  /** Bilinear evaluation of one coordinate (0 x, 1 y, 2 z) of the probe surface. */
  coordAt(u: number, v: number, c: number): number {
    const { U, V, pos, us, vs } = this.g;
    let i = 0;
    while (i < U - 2 && us[i + 1] <= u) i++;
    let j = 0;
    while (j < V - 1 && vs[j + 1] <= v) j++;
    const j1 = (j + 1) % V;
    const v1 = j1 === 0 ? 1 : vs[j1];
    const s = clamp((u - us[i]) / Math.max(1e-12, us[i + 1] - us[i]), 0, 1);
    const t = clamp((v - vs[j]) / Math.max(1e-12, v1 - vs[j]), 0, 1);
    const P = (a: number, b: number) => pos[(a * V + b) * 3 + c];
    return (P(i, j) * (1 - s) + P(i + 1, j) * s) * (1 - t) + (P(i, j1) * (1 - s) + P(i + 1, j1) * s) * t;
  }
  /** u where the line at parameter v first reaches y (front to back), refined on the bilinear surface. */
  uAtY(v: number, y: number): number {
    let u = this.uAtY0(v, y);
    // secant refinement: the linear blend between grid lines is off on sheared parts of the grid
    let u0 = Math.max(0, u - 0.002);
    let f0 = this.coordAt(u0, v, 1) - y;
    for (let k = 0; k < 6; k++) {
      const f = this.coordAt(u, v, 1) - y;
      if (Math.abs(f) < 1e-5 || Math.abs(f - f0) < 1e-12) break;
      const un = clamp(u - (f * (u - u0)) / (f - f0), 0, 1);
      u0 = u;
      f0 = f;
      u = un;
    }
    return u;
  }
  private uAtY0(v: number, y: number): number {
    const { U, V, pos, us, vs } = this.g;
    let j = 0;
    while (j < V - 1 && vs[j + 1] <= v) j++;
    const j1 = (j + 1) % V;
    const v1 = j1 === 0 ? 1 : vs[j1];
    const t = clamp((v - vs[j]) / Math.max(1e-9, v1 - vs[j]), 0, 1);
    const line = (jj: number) => {
      for (let i = 0; i < U - 1; i++) {
        const a = pos[(i * V + jj) * 3 + 1],
          b = pos[((i + 1) * V + jj) * 3 + 1];
        if (a <= y && b > y) return us[i] + ((us[i + 1] - us[i]) * (y - a)) / (b - a);
      }
      return y < pos[jj * 3 + 1] ? 0 : 1;
    };
    return lerp(line(j), line(j1), t);
  }
  /** v on the left side (rows 0..13) where the section at u reaches height z (search between rows k0..k1). */
  vAtZ(u: number, z: number, k0: number, k1: number): number {
    const { U, V, pos, us } = this.g;
    let i = 0;
    while (i < U - 2 && us[i + 1] <= u) i++;
    const f = (V / 26) | 0;
    const { sv } = stationUV();
    let prev = pos[(i * V + k0 * f) * 3 + 2];
    for (let k = k0 * f + 1; k <= k1 * f; k++) {
      const zz = pos[(i * V + k) * 3 + 2];
      if ((prev - z) * (zz - z) <= 0 && zz !== prev) {
        const t = (z - prev) / (zz - prev);
        const va = this.vOfLine(k - 1),
          vb = this.vOfLine(k);
        return lerp(va, vb, t);
      }
      prev = zz;
    }
    return z < pos[(i * V + k0 * f) * 3 + 2] ? sv[k0] : sv[k1];
  }
  /** u where the line at parameter v first reaches |x| >= x from the front (or from the back when fromBack). */
  uAtX(v: number, x: number, fromBack = false, uLimit = 1): number {
    const { U, V, pos, us, vs } = this.g;
    let j = 0;
    while (j < V - 1 && vs[j + 1] <= v) j++;
    const j1 = (j + 1) % V;
    const v1 = j1 === 0 ? 1 : vs[j1];
    const t = clamp((v - vs[j]) / Math.max(1e-9, v1 - vs[j]), 0, 1);
    const line = (jj: number) => {
      for (let k = 0; k < U - 1; k++) {
        const i = fromBack ? U - 1 - k : k;
        const i2 = fromBack ? i - 1 : i + 1;
        const a = Math.abs(pos[(i * V + jj) * 3]),
          b = Math.abs(pos[(i2 * V + jj) * 3]);
        if (a <= x && b > x) {
          const uu = us[i] + ((us[i2] - us[i]) * (x - a)) / (b - a);
          return fromBack ? Math.max(uu, uLimit) : Math.min(uu, uLimit);
        }
        if (fromBack ? us[i2] < uLimit : us[i2] > uLimit) return uLimit;
      }
      return uLimit;
    };
    return lerp(line(j), line(j1), t);
  }
  vOfLine(j: number): number {
    return this.g.vs[j];
  }
}

const mirrorLoop = (loop: UV[]): UV[] => loop.map(([u, v]) => [u, 1 - v] as UV).reverse();

export interface Layout2D {
  cuts: PanelCut[];
  /** The cut set the layout used (stored cuts, with door loops from the blueprint door curves, or `cuts`). */
  used: PanelCut[];
  ops: Op[];
  panes: GlassPane[];
}

/** Row parameter: V(k) for the left side, Vm(k, t) between rows k and k+1. */
const Vk = (k: number) => stationUV().sv[k];
const Vm = (k: number, t: number) => lerp(Vk(k), Vk(Math.min(KH - 1, k + 1)), t);
const Us = (s: number) => stationUV().su[clamp(s, 0, NS - 1)];
const Um = (s: number, t: number) => lerp(Us(s), Us(s + 1), t);

/** Rounded rectangle-ish loop helper (chamfered corners) in uv. */
function chamfer(loop: UV[], c: number): UV[] {
  if (c <= 0) return loop;
  const out: UV[] = [];
  const n = loop.length;
  for (let i = 0; i < n; i++) {
    const p = loop[(i + n - 1) % n],
      q = loop[i],
      r = loop[(i + 1) % n];
    const d1 = Math.hypot(q[0] - p[0], q[1] - p[1]),
      d2 = Math.hypot(r[0] - q[0], r[1] - q[1]);
    const k1 = Math.min(c, d1 * 0.45) / (d1 || 1),
      k2 = Math.min(c, d2 * 0.45) / (d2 || 1);
    out.push([q[0] + (p[0] - q[0]) * k1, q[1] + (p[1] - q[1]) * k1], [q[0] + (r[0] - q[0]) * k2, q[1] + (r[1] - q[1]) * k2]);
  }
  return out;
}

interface DoorSpan {
  id: string;
  yFront: number;
  yFrontTop: number;
  yRear: number;
  yRearTop: number;
}

/** Common pillar offsets are already in the cage pins; only asymmetric trims are added here. */
function sidePins(info: CageInfo, side: 'L' | 'R') {
  const n = (id: string) => num(info.values, `pillars.${id}${side}`);
  const d = info.tail === 'wagon' || info.tail === 'box';
  return { ...info.pins, cowl: info.pins.cowl + n('a.base'), header: info.pins.header + n('a.top'),
    roofEnd: info.pins.roofEnd + n('c.top') + (d ? n('d.top') : 0), deckStart: info.pins.deckStart + n('c.base') + (d ? n('d.base') : 0) };
}

/** Positions (metres) of doors, pillars and windows along the car. */
function sideLayout(info: CageInfo, side: 'L' | 'R' = 'L') {
  const P = info.values;
  const n = (id: string) => num(P, id) + (id.startsWith('pillars.') ? num(P, `${id}${side}`) : 0);
  const [aF, aR] = info.arches;
  const pins = sidePins(info, side);
  const doors = str(P, 'layout.doors');
  const open = info.open;
  // side window (DLO) span
  const dloFront = pins.cowl;
  const dloFrontTop = pins.header;
  const cpw = Math.max(0.005, n('cabin.cPillarWidth') + n('pillars.c.thickness'));
  const dloRearTop = open ? pins.roofEnd : Math.max(pins.header + 0.2, pins.roofEnd - cpw * 0.6);
  const dloRearBottom = open ? pins.roofEnd : clamp(pins.roofEnd - cpw + 0.55 * (pins.deckStart - pins.roofEnd), dloRearTop - 0.25, pins.deckStart - cpw * 0.7);
  const yDF = Math.max(aF.y + aF.ra + 0.1, pins.cowl + 0.04) + n('panels.doorFront');
  const yDFTop = yDF + n('pillars.a.top') - n('pillars.a.base');
  const archRearFront = aR.y - aR.ra - 0.07;
  const spans: DoorSpan[] = [];
  const pillarless = bool(P, 'pillars.bPillarless');
  const bpw = pillarless ? 0 : Math.max(0, n('cabin.bPillarWidth') + n('pillars.b.thickness'));
  let bPillar = 0;
  if (doors === '2') {
    const len = clamp(1.12 * (n('size.length') / 4.45) + 0.05, 0.8, 1.6);
    const yR = Math.min(yDF + len, archRearFront, dloRearBottom + 0.12) + n('panels.doorRear') + n('pillars.b.base');
    spans.push({ id: 'door_F', yFront: yDF, yFrontTop: yDFTop, yRear: yR, yRearTop: Math.min(yR + 0.02 + n('pillars.b.top') - n('pillars.b.base'), dloRearTop + 0.08) });
    bPillar = yR;
  } else if (doors === '4') {
    const yB = lerp(yDF, Math.min(dloRearBottom, archRearFront), n('cabin.bPillar')) + n('pillars.b.base');
    const yBT = yB + n('pillars.b.top') - n('pillars.b.base');
    bPillar = yB;
    spans.push({ id: 'door_F', yFront: yDF, yFrontTop: yDFTop, yRear: yB - bpw * 0.3, yRearTop: yBT - bpw * 0.3 });
    const yRr = Math.min(archRearFront, Math.max(yB + 0.45, dloRearBottom + 0.05)) + n('panels.doorRear');
    spans.push({ id: 'door_R', yFront: yB + bpw * 0.5, yFrontTop: yBT + bpw * 0.5, yRear: yRr, yRearTop: Math.max(yBT + 0.4, Math.min(yRr, dloRearTop + 0.06)) });
  }
  return { dloFront, dloFrontTop, dloRearTop, dloRearBottom, spans, bPillar, bpw, yDF };
}

export function computeLayout2D(probe: Probe, cutsIn: PanelCut[] | null, blueprint?: BodyBlueprint): Layout2D {
  const info = probe.info;
  const P = info.values;
  const n = (id: string) => num(P, id);
  const tail = info.tail;
  const open = info.open;
  const gap = n('details.panelGap');
  const flange = n('details.flangeDepth');
  const frameless = bool(P, 'panels.frameless') || open;
  const sides = { L: sideLayout(info, 'L'), R: sideLayout(info, 'R') };
  const side = sides.L;
  const vb = lerp(Vk(ROW.lip), Vk(ROW.rocker), 0.35 + 0.55 * n('panels.doorBottom'));
  const vTopDoor = frameless ? Vm(ROW.belt, 0.75) : Vm(ROW.glassMid, 0.82);
  const vHoodSide = Vm(ROW.belt, 0.4);
  const vLip = Vm(ROW.sillBottom, 0.55);
  const sampleV = (a: number, b: number, count: number) => Array.from({ length: count + 1 }, (_, i) => lerp(a, b, i / count));

  // ------------------------------------------------------------------ cuts
  const cuts: PanelCut[] = [];
  const hingeDoor = str(P, 'layout.doorStyle');
  // hood
  {
    const u0 = Um(ST.hoodFront, 0.15),
      u1 = Um(ST.cowl - 1, 0.35);
    const loop = chamfer(
      [
        [u0, vHoodSide],
        [u1, vHoodSide],
        [u1, 1 - vHoodSide],
        [u0, 1 - vHoodSide]
      ],
      0.006
    );
    cuts.push({ id: 'hood', kind: 'hood', side: 'C', loop, hinge: 'rear', gap });
  }
  // front bumper (wraps the whole nose)
  const vBL = lerp(Vk(ROW.rocker), Vk(ROW.belt), 0.25 + 0.6 * n('panels.bumperLineFront'));
  const uBt = Um(ST.hoodFront, 0.6);
  const uHf = Um(ST.hoodFront, 0.15);
  {
    const uU = Us(4),
      u5 = Um(ST.fSupF, 0.5),
      u6 = Um(ST.fArch0, 0.15);
    // Blueprint-fitted arches: the bumper's rear edge must not run along the arch lip crease / end wall (the gap groove there
    // shreds the lip); it keeps above the lip row. Template bodies keep their lines.
    const vEdge = blueprint?.enabled ? lerp(Vk(ROW.lip), Vk(ROW.rocker), 0.5) : Vk(ROW.lip);
    const left: UV[] = [
      [uU, Vk(1)],
      [u5, Vk(1)],
      [u5, vEdge],
      [u6, vEdge],
      [u6, vBL],
      [uBt, vBL],
      [uBt, vHoodSide],
      [uHf, vHoodSide]
    ];
    const right = mirrorLoop(left);
    const loop: UV[] = [[0, 0], [uU, 0], ...left, ...right, [uU, 1], [0, 1]];
    cuts.push({ id: 'bumper_F', kind: 'bumper_front', side: 'C', loop, hinge: 'none', gap });
  }
  // rear bumper
  const zBumper = info.zb(info.yR) + n('rear.bumperHeight');
  const vBR = clamp(probe.vAtZ(Us(ST.tailFace), zBumper, ROW.floorEdge, ROW.belt), Vk(ROW.lip) + 0.01, Vk(ROW.belt) - 0.01);
  {
    const uU = Us(37),
      u36 = Um(ST.rSupR - 1, 0.5),
      u35 = Um(ST.rArch1, 0.85);
    const left: UV[] = [
      [uU, Vk(1)],
      [u36, Vk(1)],
      [u36, Vk(ROW.lip)],
      [u35, Vk(ROW.lip)],
      [u35, vBR],
      [1, vBR]
    ];
    // underside at the corner station, up the arch end, along the bumper line to the face centre and mirrored
    const full: UV[] = [[uU, 0], ...left.slice(0, -1), [1, vBR], [1, 1 - vBR], ...mirrorLoop(left).slice(1), [uU, 1], [1, 1], [1, 0]];
    cuts.push({ id: 'bumper_R', kind: 'bumper_rear', side: 'C', loop: full.reverse(), hinge: 'none', gap });
  }
  // trunk / hatch / tailgate
  {
    const vFace = lerp(Vk(ROW.belt), vBR, clamp(n('panels.trunkFace'), 0, 1)) + 0.004;
    const vF = Math.max(vFace, vBR + 0.006);
    const u39 = Us(ST.tailCorner);
    let loop: UV[] | null = null;
    let hinge: PanelCut['hinge'] = 'top';
    const deckLen = info.pins.tailTop - info.pins.deckStart;
    if (tail === 'bed') {
      loop = [
        [Um(ST.tailTop, 0.5), vF],
        [1, vF],
        [1, 1 - vF],
        [Um(ST.tailTop, 0.5), 1 - vF]
      ];
      hinge = 'bottom';
    } else if (open || tail === 'notchback' || (tail === 'fastback' && deckLen > 0.45)) {
      const u0 = Um(ST.deckStart, 0.3);
      loop = [
        [u0, vHoodSide],
        [u39, vHoodSide],
        [u39, vF],
        [1, vF],
        [1, 1 - vF],
        [u39, 1 - vF],
        [u39, 1 - vHoodSide],
        [u0, 1 - vHoodSide]
      ];
    } else {
      // hatch / liftback / tailgate from the roof end
      const u0 = Um(ST.roofEnd, 0.35);
      const vs = Vm(ROW.glassMid, 0.55);
      loop = [
        [u0, vs],
        [Us(ST.deckStart), Vm(ROW.glassBase, 0.2)],
        [Us(ST.tailTop), vHoodSide],
        [u39, vHoodSide],
        [u39, vF],
        [1, vF],
        [1, 1 - vF],
        [u39, 1 - vF],
        [u39, 1 - vHoodSide],
        [Us(ST.tailTop), 1 - vHoodSide],
        [Us(ST.deckStart), 1 - Vm(ROW.glassBase, 0.2)],
        [u0, 1 - vs]
      ];
    }
    if (loop) cuts.push({ id: 'trunk', kind: 'trunk', side: 'C', loop, hinge, gap });
  }
  // doors
  const doorHinge: PanelCut['hinge'] = hingeDoor === 'gullwing' ? 'gullwing' : hingeDoor === 'scissor' ? 'scissor' : 'front';
  for (const sideId of ['L', 'R'] as const) for (const d of sides[sideId].spans) {
    const vsF = sampleV(vb, vTopDoor, 22);
    const front: UV[] = vsF.map((v) => {
      const t = clamp((v - Vk(ROW.belt)) / Math.max(1e-6, vTopDoor - Vk(ROW.belt)), 0, 1);
      return [probe.uAtY(sideId === 'L' ? v : 1 - v, lerp(d.yFront, d.yFrontTop, t)), v];
    });
    const rear: UV[] = vsF
      .map((v) => {
        const t = clamp((v - Vk(ROW.belt)) / Math.max(1e-6, vTopDoor - Vk(ROW.belt)), 0, 1);
        return [probe.uAtY(sideId === 'L' ? v : 1 - v, lerp(d.yRear, d.yRearTop, t)), v] as UV;
      })
      .reverse();
    // counter-clockwise: bottom front -> bottom rear -> up the rear edge -> top front -> down the front edge
    const ccw: UV[] = [front[0], ...rear.slice().reverse(), ...front.slice(1).reverse()];
    const fixed = ccw.filter((p, i) => i === 0 || Math.hypot(p[0] - ccw[i - 1][0], p[1] - ccw[i - 1][1]) > 1e-6);
    const left = chamfer(fixed, 0.004);
    cuts.push({ id: `${d.id}${sideId}`, kind: 'door', side: sideId, loop: sideId === 'L' ? left : mirrorLoop(left), hinge: doorHinge, gap });
  }
  // Open-wheel tubs have no shell fender panels. Cycle fenders are separate meshes.
  if (!info.openWheels) {
    const u6 = Um(ST.fArch0, 0.15);
    const u13 = Um(ST.fSupR, 0.2);
    const yDoor = side.spans.length ? side.spans[0].yFront : side.yDF;
    const vsF = sampleV(vb, vHoodSide, 16);
    const doorEdge: UV[] = vsF.map((v) => [probe.uAtY(v, yDoor), v]);
    const left: UV[] = [
      [u6, vLip],
      [u13, vLip],
      [u13, vb],
      ...doorEdge,
      [uBt, vHoodSide],
      [uBt, vBL],
      [u6, vBL]
    ];
    cuts.push({ id: 'fender_FL', kind: 'fender', side: 'L', loop: left, hinge: 'none', gap });
    cuts.push({ id: 'fender_FR', kind: 'fender', side: 'R', loop: mirrorLoop(left), hinge: 'none', gap });
  }

  // the blueprint door curves are the only door lines: they also override the doors of a stored cut set
  const user = cutsIn && cutsIn.length ? (blueprint?.enabled ? cutsIn.map((c) => ({ ...c })) : cutsIn) : null;
  blueprintDoorCuts(probe.g, blueprint, user ?? cuts, !user);
  const used = user ?? cuts;
  const cuts2 = expandCuts(used);

  // ------------------------------------------------------------------ glass
  const panes: GlassPane[] = [];
  const ops: Op[] = [];
  const holes: { name: string; region: Region; doorOf?: string }[] = [];
  const apw = Math.max(0.005, n('cabin.aPillarWidth') + n('pillars.a.thickness'));
  const vRail = Vk(ROW.rail);
  // windscreen
  {
    const vl = (side: 'L' | 'R') => lerp(vRail, Vk(ROW.roofSide), clamp((apw + n(`pillars.a.thickness${side}`)) / 0.22, 0.12, 0.9));
    const vL = vl('L'), vR = 1 - vl('R');
    const leftPins = sidePins(info, 'L'), rightPins = sidePins(info, 'R');
    const u0 = probe.uAtY(vL, leftPins.cowl), u1 = probe.uAtY(vL, leftPins.header);
    const u0R = probe.uAtY(vR, rightPins.cowl), u1R = probe.uAtY(vR, rightPins.header);
    holes.push({
      name: 'glass_windscreen',
      region: {
        loops: [
          chamfer(
            [
              [u0, vL],
              [u1, vL],
              [u1R, vR],
              [u0R, vR]
            ],
            0.008
          )
        ]
      }
    });
  }
  if (!open) {
    const dPillar = tail === 'wagon' || tail === 'box';
    const cpw = Math.max(0.005, n('cabin.cPillarWidth') + n(dPillar ? 'pillars.d.thickness' : 'pillars.c.thickness'));
    // rear window
    if (tail === 'bed') {
      const vL = Vm(ROW.rail, 0.45);
      holes.push({
        name: 'glass_rear',
        region: { loops: [chamfer([[Um(ST.roofEnd, 0.2), vL], [Um(ST.roofEnd, 0.8), vL], [Um(ST.roofEnd, 0.8), 1 - vL], [Um(ST.roofEnd, 0.2), 1 - vL]], 0.003)] }
      });
    } else {
      const rearPillar = dPillar ? 'd' : 'c';
      const vl = (side: 'L' | 'R') => lerp(vRail, Vk(ROW.roofSide), clamp((cpw + n(`pillars.${rearPillar}.thickness${side}`)) / 0.4, 0.15, 0.85) * 0.8);
      const vL = vl('L'), vR = 1 - vl('R');
      const leftPins = sidePins(info, 'L'), rightPins = sidePins(info, 'R');
      const u0 = probe.uAtY(vL, leftPins.roofEnd), u1 = probe.uAtY(vL, leftPins.deckStart);
      const u0R = probe.uAtY(vR, rightPins.roofEnd), u1R = probe.uAtY(vR, rightPins.deckStart);
      holes.push({ name: 'glass_rear', region: { loops: [chamfer([[u0, vL], [u1, vL], [u1R, vR], [u0R, vR]], 0.008)] } });
    }
    // side windows: split by the door spans
    const vbG = Vm(ROW.glassBase, 0.22);
    const vtG = Vm(ROW.glassMid, 0.62);
    const vsG = sampleV(vbG, vtG, 10);
    for (const sideId of ['L', 'R'] as const) {
      const side = sides[sideId];
      const edge = (y0: number, y1: number): UV[] => vsG.map((v, i) => [probe.uAtY(sideId === 'L' ? v : 1 - v, lerp(y0, y1, i / (vsG.length - 1))), v]);
      const win = (name: string, yF0: number, yF1: number, yR0: number, yR1: number, doorOf?: string) => {
        const fr = edge(yF0, yF1);
        const rr = edge(yR0, yR1);
        // ccw: bottom-front, bottom-rear, up the rear edge, back along the top, down the front edge
        const ccw: UV[] = [fr[0], ...rr, ...fr.slice(1).reverse()];
        if (rr[0][0] - fr[0][0] < 0.004 && rr[rr.length - 1][0] - fr[fr.length - 1][0] < 0.004) return;
        holes.push({ name: name.slice(0, -1) + sideId, region: { loops: [sideId === 'L' ? chamfer(ccw, 0.005) : mirrorLoop(chamfer(ccw, 0.005))] }, doorOf });
      };
      const frame = bool(P, 'pillars.bPillarless') ? 0.004 : Math.max(0.004, 0.035 + (n('pillars.b.thickness') + n(`pillars.b.thickness${sideId}`)) / 2);
      const doorsL = cuts2.filter((c) => c.kind === 'door' && c.side === sideId);
      const fDoor = side.spans[0];
      const rDoor = side.spans[1];
      const yFront0 = side.dloFront + 0.02;
      const qw = bool(P, 'cabin.quarterWindow');
      // Zero retains the exact legacy partition; clamp divider travel at both ends
      // so growing quarter glass cannot consume or overlap the adjacent door pane.
      const growth = qw ? n('cabin.quarterGlassSize') : 0;
      const dividerMove = (front0: number, front1: number, min0: number, min1: number) => clamp(growth,
        -Math.max(0, Math.min(side.dloRearBottom - front0 - 0.06, side.dloRearTop - front1 - 0.025)),
        Math.max(0, Math.min(front0 - min0 - 0.12, front1 - min1 - 0.12)));
      if (fDoor) {
        const twoDoorMove = !rDoor && growth ? dividerMove(fDoor.yRear + side.bpw,
          Math.min(fDoor.yRearTop, side.dloRearTop - 0.15) + side.bpw, yFront0, side.dloFrontTop) : 0;
        const yB = fDoor.yRear - frame - twoDoorMove;
        win('glass_side_FL', Math.max(yFront0, fDoor.yFront + frame), side.dloFrontTop + 0.01, yB, Math.min(fDoor.yRearTop - frame, side.dloRearTop) - twoDoorMove, doorsL[0]?.id);
        if (rDoor && growth) {
          const front0 = rDoor.yRear + frame, front1 = rDoor.yRearTop + frame;
          const move = dividerMove(front0, front1, rDoor.yFront, rDoor.yFrontTop);
          win('glass_side_RL', rDoor.yFront + frame, rDoor.yFrontTop + frame, Math.min(rDoor.yRear - frame - move, side.dloRearBottom), Math.min(rDoor.yRearTop - frame - move, side.dloRearTop), doorsL[1]?.id);
          if (side.dloRearBottom - rDoor.yRear + move > 0.12) win('glass_quarter_L', front0 - move, front1 - move, side.dloRearBottom, side.dloRearTop);
        } else if (rDoor) {
          win('glass_side_RL', rDoor.yFront + frame, rDoor.yFrontTop + frame, Math.min(rDoor.yRear - frame, side.dloRearBottom), Math.min(rDoor.yRearTop - frame, side.dloRearTop), doorsL[1]?.id);
          if (qw && side.dloRearBottom - rDoor.yRear > 0.12) win('glass_quarter_L', rDoor.yRear + frame, rDoor.yRearTop + frame, side.dloRearBottom, side.dloRearTop);
        } else if (qw && growth) {
          win('glass_quarter_L', fDoor.yRear + side.bpw - twoDoorMove, Math.min(fDoor.yRearTop, side.dloRearTop - 0.15) + side.bpw - twoDoorMove, side.dloRearBottom, side.dloRearTop);
        } else if (qw) {
          win('glass_quarter_L', fDoor.yRear + side.bpw, Math.min(fDoor.yRearTop, side.dloRearTop - 0.15) + side.bpw, side.dloRearBottom, side.dloRearTop);
        }
      } else {
        win('glass_side_L', yFront0, side.dloFront + 0.01, side.dloRearBottom, side.dloRearTop);
      }
    }
  }
  blueprintGlass(probe.g, blueprint, holes, cuts2);
  const glassMat: MaterialId = 'glass';
  for (const h of holes) {
    ops.push({ type: 'hole', region: h.region, sealDepth: 0.022, sealMaterial: 'rubber' });
    let part = 'glass';
    if (h.doorOf) part = h.doorOf;
    else if (h.name === 'glass_rear') {
      const tr = cuts2.find((c) => c.kind === 'trunk');
      if (tr && containsCentroid(tr.loop, (h.region as { loops: UV[][] }).loops[0])) part = partName(tr);
    }
    panes.push({ name: h.name, part, region: h.region, overlap: 0.014, inset: 0.008, material: glassMat });
  }

  // ------------------------------------------------------------------ panels
  for (const c of cuts2) {
    if (!c.loop || c.loop.length < 3) continue;
    ops.push({ type: 'panel', region: { loops: [c.loop] }, part: partName(c), gap: Math.max(0.001, c.gap || gap), depth: flange });
  }

  // ------------------------------------------------------------------ recesses
  // grille and lower intake: rectangles on the nose face (width in metres, heights from the face section)
  const W0 = n('size.width') / 2;
  const faceU = Us(ST.noseCorner);
  const zFaceBot = info.zb(info.yF) + n('under.frontLip') + 0.05;
  const zFaceTop = info.heights.hoodFront;
  const faceOpening = (zc: number, h: number, halfW: number, depth: number, material: MaterialId) => {
    const va = probe.vAtZ(faceU, zc - h / 2, ROW.floorEdge, ROW.belt),
      vb2 = probe.vAtZ(faceU, zc + h / 2, ROW.floorEdge, ROW.belt);
    if (vb2 - va < 0.004) return;
    const vsO = sampleV(va, vb2, 5);
    const edge: UV[] = vsO.map((v) => [probe.uAtX(v, halfW, false, faceU), v]);
    const lp: UV[] = chamfer([[0, va], ...edge, [0, vb2]], 0.003);
    ops.push({ type: 'recess', region: { loops: [lp, mirrorLoop(lp)] }, depth, material });
  };
  const grille = n('nose.grilleSize');
  if (grille > 0.02) {
    const h = 0.05 + 0.17 * grille;
    const zc = lerp(zFaceBot + 0.12 + h / 2, zFaceTop - 0.05 - h / 2, n('nose.grilleHeight'));
    faceOpening(zc, h, W0 * (0.18 + 0.45 * grille), n('details.grilleDepth'), 'grille_mesh');
  }
  const intake = n('nose.intakeSize');
  if (intake > 0.02) {
    const h = 0.03 + 0.1 * intake;
    faceOpening(zFaceBot + 0.03 + h / 2, h, W0 * (0.25 + 0.5 * intake), 0.04, 'grille_mesh');
  }
  if (n('sides.sideIntake') > 0.015) {
    const aR = info.arches[1];
    const y1 = aR.y - aR.ra - 0.13,
      y0 = y1 - n('sides.intakeLength') * 0.8;
    const va = Vm(ROW.rocker, 0.6),
      vb2 = Vm(ROW.char, 0.7);
    const lp: UV[] = chamfer([[probe.uAtY(va, y0 + 0.15), va], [probe.uAtY(va, y1), va], [probe.uAtY(vb2, y1), vb2], [probe.uAtY(vb2, y0), vb2]], 0.004);
    ops.push({ type: 'recess', region: { loops: [lp, mirrorLoop(lp)] }, depth: 0.06, material: 'trim_black' });
  }

  // ------------------------------------------------------------------ materials
  const vUnder = Vm(ROW.floorEdge, 0.6);
  ops.push({ type: 'material', region: { fn: (u, v) => u < Us(ST.hoodFront) || u > Us(ST.tailTop) ? 1 : (Math.min(v, 1 - v) - vUnder) * 4 }, material: 'trim_black', cellwise: true });
  // wheel well liners: below the lip inside the arch stations
  const vLiner = Vm(ROW.sillBottom, 0.82);
  const wells: [number, number][] = [
    [Um(ST.fSupF, 0.3), Um(ST.fSupR - 1, 0.7)],
    [Um(ST.rSupF, 0.3), Um(ST.rSupR - 1, 0.7)]
  ];
  if (!info.openWheels) ops.push({
    type: 'material',
    region: {
      fn: (u, v) => {
        const vv = Math.min(v, 1 - v);
        let best = 1;
        for (const [a, b] of wells) best = Math.min(best, Math.max(a - u, u - b));
        return Math.max(best * 6, (vv - vLiner) * 4);
      }
    },
    material: 'trim_black',
    cellwise: true
  });
  if (bool(P, 'layout.lowerTrim')) {
    const vT = Vm(ROW.lip, 0.75);
    ops.push({ type: 'material', region: { fn: (_u, v) => (Math.min(v, 1 - v) - vT) * 4 }, material: 'trim_black', cellwise: true });
  }
  if (bool(P, 'layout.twoToneRoof') && !open) {
    const u0 = Um(ST.header, 0.05),
      u1 = Um(ST.roofEnd, 0.1);
    const vR = Vm(ROW.rail, 0.35);
    ops.push({ type: 'material', region: { loops: [[[u0, vR], [u1, vR], [u1, 1 - vR], [u0, 1 - vR]]] }, material: 'paint2' });
  }

  return { cuts, used, ops, panes };
}

export function partName(c: PanelCut): string {
  return c.id;
}

/** 'LR' cuts are mirrored to both sides as `<id>L` (loop as given, mirrored onto the left if needed) and `<id>R`. */
export function expandCuts(cuts: PanelCut[]): PanelCut[] {
  const out: PanelCut[] = [];
  for (const c of cuts) {
    if (c.side !== 'LR' || !Array.isArray(c.loop) || c.loop.length < 3) {
      out.push(c);
      continue;
    }
    const meanV = c.loop.reduce((a, p) => a + p[1], 0) / c.loop.length;
    const left = meanV <= 0.5 ? c.loop : mirrorLoop(c.loop);
    out.push({ ...c, id: `${c.id}L`, side: 'L', loop: left }, { ...c, id: `${c.id}R`, side: 'R', loop: mirrorLoop(left) });
  }
  return out;
}

function containsCentroid(loop: [number, number][], other: [number, number][]): boolean {
  let cu = 0,
    cv = 0;
  for (const p of other) {
    cu += p[0];
    cv += p[1];
  }
  cu /= other.length;
  cv /= other.length;
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const a = loop[i],
      b = loop[j];
    if (a[1] > cv !== b[1] > cv && cu < ((b[0] - a[0]) * (cv - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
