/** Interior: seats, dashboard, console, shifter, pedals, steering wheel, carpet and roll cage. */
import type { CarLayout } from '../core/contracts';
import type { CarDesign, Values } from '../core/design';
import type { MeshData, PropAnim } from '../core/mesh';
import { resolveParams, type ParamDef } from '../core/params';
import {
  Kit, MB, RAD, add, bar, boxC, circleSection, clamp, frameFromZ, lathe, mBasis, mRotX, mRotY, mTrans, mmul, norm, rectSection, slab, sub, sweep, tube,
  type P2, type V3
} from './geom';
import { cParam, mm, nParam, bParam } from './fixture-lib';

export const interiorParamDefs: ParamDef[] = [
  cParam('seats.front', 'Front seats', 'Seats', 'comfort', [['bucket', 'Sport bucket'], ['comfort', 'Comfort'], ['bench', 'Bench'], ['racing', 'Racing shell'], ['none', 'None']]),
  cParam('seats.rear', 'Rear seats', 'Seats', 'bench', [['bench', 'Bench'], ['comfort', 'Individual comfort'], ['bucket', 'Sport bucket'], ['racing', 'Racing shell'], ['none', 'None']]),
  cParam('seats.trim', 'Seat trim', 'Seats', 'plain', [['plain', 'Plain'], ['contrast', 'Contrast insert'], ['quilted', 'Quilted ribs']]),
  nParam('seats.recline', 'Seat-back angle', 'Seats', 5, 55, 1, 18, { unit: '°' }),
  cParam('dash.style', 'Dashboard', 'Dashboard', 'sport', [['sport', 'Sport (hooded binnacle)'], ['flat', 'Flat / minimal'], ['wrap', 'Deep wrap-around']]),
  cParam('dash.gauges', 'Instruments', 'Dashboard', 'analog', [['analog', 'Analogue dials'], ['digital', 'Digital screen'], ['none', 'None']]),
  bParam('dash.screen', 'Centre screen', 'Dashboard', true),
  bParam('console.show', 'Centre console', 'Dashboard', true),
  cParam('shifter', 'Gear lever', 'Controls', 'manual', [['manual', 'Manual stick'], ['sequential', 'Sequential'], ['auto', 'Automatic gate'], ['none', 'None (paddles / buttons)']]),
  cParam('steering.style', 'Steering wheel', 'Controls', 'round', [['round', 'Round'], ['flat', 'Flat-bottom'], ['racing', 'Racing'], ['yoke', 'Yoke']]),
  mm('steering.diameter', 'Wheel diameter', 'Controls', 0.25, 0.5, 0.37, 0.005),
  mm('steering.grip', 'Rim thickness', 'Controls', 0.02, 0.05, 0.032, 0.002),
  cParam('cage', 'Roll cage', 'Safety', 'none', [['none', 'None'], ['half', 'Half cage'], ['full', 'Full cage']]),
  bParam('floor.carpet', 'Floor carpet', 'Floor', true)
];

type SeatStyle = 'bucket' | 'comfort' | 'bench' | 'racing';
type SeatTrim = 'plain' | 'contrast' | 'quilted';

/** Per-style seat proportions: every type has its own silhouette (see seat()). */
interface SeatSpec {
  w: number; // single-seat width
  bh: number; // half back-rest height
  cushT: number; // cushion thickness
  backT: number; // back-pad thickness
  p: number; // superellipse squareness of pads (2 = soft, 6 = flat slab)
  cushBolster: number; // side bolster height above the cushion pad (0 = none)
  backBolster: number; // wing height in front of the back pad
  bolsterW: number;
  headrest: 'none' | 'post' | 'integrated' | 'wings';
}
const SEAT_SPEC: Record<SeatStyle, SeatSpec> = {
  bench: { w: 0.54, bh: 0.34, cushT: 0.1, backT: 0.09, p: 6, cushBolster: 0, backBolster: 0, bolsterW: 0, headrest: 'post' },
  comfort: { w: 0.56, bh: 0.38, cushT: 0.15, backT: 0.17, p: 2.5, cushBolster: 0.025, backBolster: 0.025, bolsterW: 0.07, headrest: 'post' },
  bucket: { w: 0.5, bh: 0.4, cushT: 0.1, backT: 0.1, p: 3, cushBolster: 0.06, backBolster: 0.085, bolsterW: 0.055, headrest: 'integrated' },
  racing: { w: 0.46, bh: 0.36, cushT: 0.06, backT: 0.05, p: 3.4, cushBolster: 0.07, backBolster: 0.1, bolsterW: 0.05, headrest: 'wings' }
};
/** Default seat width of a style (before fitting it to the cabin). */
export function seatWidth(style: SeatStyle): number {
  return SEAT_SPEC[style].w;
}

function seat(k: Kit, style: SeatStyle, x0: number, w0: number, hip: V3, recline0: number, headrests: number[], cab: CarLayout['cabin'], trim: SeatTrim = 'plain'): void {
  const sp = SEAT_SPEC[style];
  // fit inside the cabin box: width, back-rest height (shrinks) and recline (reduced when the rear wall is close)
  const x = x0;
  const w = Math.max(0.3, Math.min(w0, 2 * Math.min(cab.max[0] - x, x - cab.min[0]) - 0.04));
  const bh0 = sp.bh;
  const ext = style === 'comfort' ? 0.34 : 0.16; // headroom the head restraint needs above the back pad
  let recline = recline0;
  const availZ = cab.max[2] - (hip[2] - 0.05) - 0.05;
  const sc = Math.min(1, Math.max(0.55, availZ / ((2 * bh0 + ext) * Math.cos(recline * RAD))));
  const topLen = (2 * bh0 + ext) * sc;
  const availY = cab.max[1] - 0.02 - (hip[1] + 0.19);
  if (Math.sin(recline * RAD) * topLen > availY) recline = Math.max(2, Math.asin(Math.max(0, availY) / topLen) / RAD);
  const bh = bh0 * sc;
  const fabric = k.m('interior_seat');
  const shell = k.m(style === 'racing' ? 'carbon' : 'interior_seat');
  const frame = k.m('metal_bare');
  const black = k.m('trim_black');
  const depth = 0.5;
  const cz = hip[2] - 0.075;
  const cy = hip[1] - 0.17;
  const isBench = style === 'bench';
  const cushT = sp.cushT;
  // seat pad centre-line sits at cz + cushT/2 so thick cushions rise above the base instead of sinking
  const padTop = cz - 0.05 + cushT;
  const fq = Math.min(0.045, cushT * 0.4, sp.backT * 0.45);
  // cushion pad
  slab(fabric, { cx: x, cy, z0: cz - 0.05, hx: w / 2, hy: depth / 2, depth: cushT, p: sp.p, fillet: fq, n: 18 });
  // cushion side bolsters (sport = soft rolls, racing = thin shell walls with a cut-out at the knee)
  if (sp.cushBolster > 0) {
    const mb = style === 'racing' ? shell : fabric;
    for (const sx of [-1, 1]) {
      const bx = x + sx * (w / 2 - sp.bolsterW / 2);
      slab(mb, { cx: bx, cy: cy + (style === 'racing' ? 0.05 : 0), z0: cz - 0.05 + cushT * 0.4, hx: sp.bolsterW / 2, hy: depth * (style === 'racing' ? 0.36 : 0.42), depth: cushT * 0.6 + sp.cushBolster, p: 2.4, fillet: Math.min(0.03, sp.bolsterW * 0.45), taper: style === 'racing' ? 0.25 : 0, n: 12 });
    }
  }
  if (style === 'comfort') {
    // soft thigh-support roll at the front edge
    slab(fabric, { cx: x, cy: cy - depth / 2 + 0.03, z0: cz - 0.05 + cushT * 0.5, hx: w * 0.4, hy: 0.04, depth: cushT * 0.55 + 0.02, p: 2.6, fillet: 0.02, n: 12 });
  }
  if (style === 'racing') {
    // moulded tub under the pad
    slab(shell, { cx: x, cy, z0: cz - 0.075, hx: w / 2 + 0.005, hy: depth / 2 + 0.01, depth: 0.03, p: 3.4, fillet: 0.012, n: 14 });
  }
  // rails
  for (const sx of [-1, 1]) boxC(frame, [x + sx * w * 0.3, cy, cz - 0.09], [0.03, depth * 0.8, 0.05]);
  // backrest
  const r = recline * RAD;
  const m = mmul(mTrans(x, hip[1] + 0.07, hip[2] - 0.05), mRotX(Math.PI / 2 - r));
  const T = sp.backT;
  const bw = isBench ? w - 0.01 : w - 0.01;
  fabric.at(m, () => slab(fabric, { cx: 0, cy: bh, z0: -T / 2, hx: bw / 2, hy: bh, depth: T, p: sp.p, fillet: Math.min(0.04, T * 0.45), n: 18 }));
  if (sp.backBolster > 0) {
    // wings: tall rolls wrapping forward from the pad edges (racing: carbon shell with high thin walls)
    if (style === 'racing') {
      // carbon wings that wrap inward toward the shoulders and taper toward the top
      for (const sx of [-1, 1]) {
        const wm = mmul(mTrans(sx * (w / 2 - 0.045), 0, T / 2 - 0.02), mRotY(sx * 0.45));
        shell.at(m, () => shell.at(wm, () => slab(shell, { cx: 0, cy: bh * 0.85, z0: 0, hx: sp.bolsterW, hy: bh * 0.8, depth: sp.backBolster, p: 2.6, fillet: 0.03, taper: 0.35, n: 12 })));
      }
    } else for (const sx of [-1, 1]) fabric.at(m, () => slab(fabric, { cx: sx * (w / 2 - sp.bolsterW / 2 - 0.005), cy: bh * 0.82, z0: T / 2 - 0.02, hx: sp.bolsterW / 2, hy: bh * 0.72, depth: sp.backBolster + 0.02, p: 2.4, fillet: Math.min(0.04, sp.bolsterW * 0.45), n: 12 }));
  }
  if (style === 'comfort') {
    // lumbar cushion
    fabric.at(m, () => slab(fabric, { cx: 0, cy: bh * 0.55, z0: T / 2 - 0.01, hx: w * 0.3, hy: 0.09, depth: 0.04, p: 2.2, fillet: 0.03, n: 12 }));
  }
  if (style === 'racing') {
    // full carbon shell behind the pad, rising above the shoulders
    shell.at(m, () => slab(shell, { cx: 0, cy: bh + 0.015, z0: -T / 2 - 0.03, hx: w * 0.3, hy: bh + 0.015, depth: 0.03, p: 2.6, fillet: 0.012, n: 16 }));
    for (const sx of [-1, 1]) {
      const sm = mmul(mTrans(sx * w * 0.32, 0, -T / 2 - 0.03), mRotY(sx * 0.55));
      shell.at(m, () => shell.at(sm, () => slab(shell, { cx: sx * 0.03, cy: bh + 0.015, z0: 0, hx: 0.06, hy: bh + 0.015, depth: 0.03, p: 2.6, fillet: 0.012, taper: 0.1, n: 12 })));
    }
    // harness slots (dark) at shoulder height and belts
    for (const sx of [-1, 1]) {
      black.at(m, () => boxC(black, [sx * w * 0.2, bh * 1.55, 0], [0.05, 0.018, T + 0.01]));
      black.at(m, () => boxC(black, [sx * w * 0.2, bh * 1.0, T / 2 + 0.006], [0.05, bh * 1.1, 0.006]));
    }
    // lap belts + buckle
    boxC(frame, [x, cy - 0.06, padTop + 0.01], [0.05, 0.05, 0.015]);
  }
  // quilting / contrast insert panels (trim option)
  if (style !== 'racing' || trim !== 'plain') {
    const iw = w * (style === 'bucket' ? 0.4 : 0.55);
    if (trim === 'contrast') {
      const ins = black;
      ins.at(m, () => slab(ins, { cx: 0, cy: bh * 0.95, z0: T / 2 - 0.005, hx: iw / 2, hy: bh * 0.72, depth: 0.014, p: 3.5, fillet: 0.005, n: 12 }));
      slab(ins, { cx: x, cy, z0: padTop - 0.004, hx: iw / 2, hy: depth * 0.36, depth: 0.014, p: 3.5, fillet: 0.005, n: 12 });
    } else if (trim === 'quilted') {
      const ribs = Math.max(3, Math.round((bh * 2) / 0.1));
      for (let i = 0; i < ribs; i++) {
        const yy = ((i + 0.5) / ribs) * bh * 1.7 + bh * 0.1;
        fabric.at(m, () => bar(fabric, [-iw / 2, yy, T / 2 + 0.002], [iw / 2, yy, T / 2 + 0.002], 0.006, 5));
      }
      for (let i = 0; i < 5; i++) {
        const yy = cy - depth * 0.38 + (i / 4) * depth * 0.76;
        bar(fabric, [x - iw / 2, yy, padTop + 0.002], [x + iw / 2, yy, padTop + 0.002], 0.006, 5);
      }
    }
  }
  if (isBench) {
    // split-bench piping: a seam every ~45 cm on pad and back
    const nseam = Math.max(1, Math.round(w / 0.45)) - 1;
    for (let i = 1; i <= nseam; i++) {
      const sx = x - w / 2 + (w * i) / (nseam + 1);
      bar(frame, [sx, cy - depth * 0.46, padTop + 0.002], [sx, cy + depth * 0.46, padTop + 0.002], 0.006, 5);
      frame.at(m, () => bar(frame, [sx - x, 0.03, T / 2 + 0.002], [sx - x, bh * 2 - 0.03, T / 2 + 0.002], 0.006, 5));
    }
  }
  if (style === 'comfort') {
    // armrests on both flanks, carried by a side frame that rises from the cushion
    const armTop = padTop + 0.2;
    for (const sx of [-1, 1]) {
      const ax = x + sx * (w / 2 - 0.012);
      boxC(fabric, [ax, cy + 0.14, (padTop - 0.03 + armTop) / 2], [0.04, 0.3, armTop - padTop + 0.03]);
      slab(fabric, { cx: ax, cy: cy + 0.12, z0: armTop - 0.04, hx: 0.032, hy: 0.16, depth: 0.05, p: 2.6, fillet: 0.02, n: 12 });
    }
  }
  // headrests
  for (const hx of headrests) {
    if (sp.headrest === 'integrated') {
      // head-hugging pad built into the top of the back
      fabric.at(m, () => slab(fabric, { cx: hx - x, cy: bh * 2 - 0.035, z0: T / 2 - 0.02, hx: w * 0.27, hy: 0.09 * sc, depth: 0.08, p: 2.6, fillet: 0.03, n: 14 }));
    } else if (sp.headrest === 'wings') {
      // fixed carbon wings either side of the head with a thin pad between
      shell.at(m, () => {
        for (const sx of [-1, 1]) slab(shell, { cx: hx - x + sx * w * 0.36, cy: bh * 2 - 0.05, z0: -0.02, hx: 0.025, hy: 0.075 * sc, depth: 0.12, p: 3, fillet: 0.012, n: 10 });
      });
      fabric.at(m, () => slab(fabric, { cx: hx - x, cy: bh * 2 - 0.05, z0: T / 2 - 0.01, hx: w * 0.26, hy: 0.06 * sc, depth: 0.04, p: 3, fillet: 0.015, n: 12 }));
    } else if (style === 'comfort') {
      // big plush head restraint on tall posts
      fabric.at(m, () => slab(fabric, { cx: hx - x, cy: bh * 2 + 0.12 * sc, z0: -0.06, hx: 0.12, hy: 0.09 * sc, depth: 0.13, p: 2.3, fillet: 0.05, n: 14 }));
      for (const sx of [-0.06, 0.06]) frame.at(m, () => bar(frame, [hx - x + sx, bh * 2 - 0.06, 0], [hx - x + sx, bh * 2 + 0.06, 0], 0.008, 5));
    } else {
      // bench: slim low head restraint
      fabric.at(m, () => slab(fabric, { cx: hx - x, cy: bh * 2 + 0.04 * sc, z0: -0.03, hx: 0.085, hy: 0.04 * sc, depth: 0.06, p: 4, fillet: 0.02, n: 12 }));
      for (const sx of [-0.04, 0.04]) frame.at(m, () => bar(frame, [hx - x + sx, bh * 2 - 0.03, 0], [hx - x + sx, bh * 2 + 0.01, 0], 0.005, 5));
    }
  }
}

/** Pitch-only frame for a part facing the driver: x = car left, local z toward the eye (in the YZ plane), origin at p. */
function pitchFrame(p: V3, eye: V3): { M: ReturnType<typeof mBasis>; pitch: number } {
  const dy = eye[1] - p[1],
    dz = eye[2] - p[2];
  const pitch = Math.atan2(-dy, dz);
  const c = Math.cos(pitch),
    s = Math.sin(pitch);
  return { M: mBasis([1, 0, 0], [0, c, s], [0, -s, c], p), pitch };
}

interface GaugeSpec {
  func: 'speedo' | 'tacho' | 'fuel' | 'temp';
  dx: number;
  r: number;
  /** Needle rest angle (deg, CCW from the dial's +x as the driver sees it) and clockwise travel. */
  startDeg: number;
  sweepDeg: number;
}
const GAUGES: GaugeSpec[] = [
  { func: 'speedo', dx: -0.09, r: 0.052, startDeg: 225, sweepDeg: 270 },
  { func: 'tacho', dx: 0.09, r: 0.052, startDeg: 225, sweepDeg: 270 },
  { func: 'fuel', dx: -0.2, r: 0.03, startDeg: 210, sweepDeg: 120 },
  { func: 'temp', dx: 0.2, r: 0.03, startDeg: 210, sweepDeg: 120 }
];

/** Static dial face (bezel, black face, tick marks). The needle is a separate prop mesh. */
function dialFace(k: Kit, M: ReturnType<typeof mBasis>, g: GaugeSpec): void {
  const r = g.r;
  k.m('trim_chrome').at(M, () => lathe(k.m('trim_chrome'), [[r, 0], [r, 0.008], [r * 0.9, 0.009], [r * 0.9, 0.001]], { n: 24, closedI: true }));
  k.m('trim_black').at(M, () => lathe(k.m('trim_black'), [[r * 0.9, 0.001], [r * 0.9, 0.003], [0, 0.003]], { n: 24 }));
  const ticks = g.sweepDeg > 200 ? 10 : 4;
  k.m('trim_chrome').at(M, () => {
    const mb = k.m('trim_chrome');
    for (let i = 0; i <= ticks; i++) {
      const a = (g.startDeg - (g.sweepDeg * i) / ticks) * RAD;
      const c = Math.cos(a),
        s = Math.sin(a);
      bar(mb, [r * 0.74 * c, r * 0.74 * s, 0.0035], [r * 0.86 * c, r * 0.86 * s, 0.0035], 0.0012, 4);
    }
  });
}

/** Needle mesh for one gauge: pivot at the dial centre, pointing along its rest angle; rotates about the local z axis. */
function needle(g: GaugeSpec, pos: V3, pitch: number): MeshData[] {
  const nk = new Kit('gauge');
  const mb = nk.m('light_indicator');
  const a = g.startDeg * RAD;
  // built in the dial's local frame, then flagged as a prop (vehicle-space positions come from the frame below)
  const M = mBasis([1, 0, 0], [0, Math.cos(pitch), Math.sin(pitch)], [0, -Math.sin(pitch), Math.cos(pitch)], pos);
  mb.at(M, () => {
    bar(mb, [-g.r * 0.12 * Math.cos(a), -g.r * 0.12 * Math.sin(a), 0.0055], [g.r * 0.78 * Math.cos(a), g.r * 0.78 * Math.sin(a), 0.0055], 0.0015, 4);
    lathe(mb, [[0, 0.004], [g.r * 0.11, 0.004], [g.r * 0.11, 0.0075], [0, 0.0085]], { n: 14 });
  });
  const prop: PropAnim = { func: g.func, origin: pos, pitch, sweepDeg: g.sweepDeg };
  return nk.done(`gauge_needle_${g.func}`).map((m) => ({ ...m, prop }));
}

function steering(k: Kit, kStatic: Kit, v: Values, c: V3, eye: V3): number {
  const style = v['steering.style'] as string;
  const D = (v['steering.diameter'] as number) * (style === 'racing' ? 0.92 : 1);
  const g = (v['steering.grip'] as number) / 2;
  // pitchFrame's local +y points down the dash (its +z faces the driver); the wheel is built with +y up, so roll it 180 degrees about its axis.
  const { pitch } = pitchFrame(c, eye);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const M = mBasis([-1, 0, 0], [0, -cp, -sp], [0, -sp, cp], c);
  const R = D / 2 - g;
  const grip = k.m('interior'),
    spoke = k.m('trim_black'),
    chrome = k.m('trim_chrome');
  let path: V3[] = [];
  let closed = true;
  const circ = (a0: number, a1: number, n: number, r = R): V3[] => Array.from({ length: n + 1 }, (_, i): V3 => {
    const a = a0 + ((a1 - a0) * i) / n;
    return [r * Math.cos(a), r * Math.sin(a), 0];
  });
  if (style === 'round') path = circ(0, Math.PI * 2, 36).slice(0, -1);
  else if (style === 'flat' || style === 'racing') {
    const cut = 0.8 * R;
    const da = Math.acos(cut / R);
    path = circ(-Math.PI / 2 + da, (3 * Math.PI) / 2 - da, 32);
    if (style === 'racing') {
      const cutTop = 0.9 * R;
      path = path.filter((p) => p[1] <= cutTop);
    }
  } else {
    closed = false;
    const yk = [0.55, 0.3, 0, -0.3, -0.6, -0.85];
    const left: V3[] = yk.map((yy, i): V3 => [-R * (1 - 0.1 * Math.sin((i / 5) * Math.PI)) * 0.95 + (yy < -0.5 ? R * 0.15 : 0), R * yy, 0]);
    path = [...left, [-R * 0.45, -R * 0.95, 0], [R * 0.45, -R * 0.95, 0], ...left.map((p): V3 => [-p[0], p[1], 0]).reverse()];
  }
  grip.at(M, () => tube(grip, path, g, 10, { closed }));
  // spokes and hub
  const hubR = 0.045;
  spoke.at(M, () => {
    const arms: V3[] = style === 'yoke' ? [[-R * 0.98, 0, 0], [R * 0.98, 0, 0]] : style === 'racing' ? [[-R, 0, 0], [R, 0, 0], [0, -R * 0.98, 0]] : [[-R, 0, 0], [R, 0, 0], [0, -R * 0.9, 0]];
    for (const a of arms) {
      const L = Math.hypot(a[0], a[1]);
      const dir = [a[0] / L, a[1] / L];
      const frames = [0, 1].map((t) => ({ p: [dir[0] * (hubR * 0.6 + t * (L - hubR * 0.6)), dir[1] * (hubR * 0.6 + t * (L - hubR * 0.6)), -0.01] as V3, a: [-dir[1], dir[0], 0] as V3, b: [0, 0, 1] as V3 }));
      sweep(spoke, frames, rectSection(style === 'racing' ? 0.035 : 0.022, 0.014, 0.003));
    }
    lathe(spoke, [[hubR, -0.03], [hubR, 0.012], [hubR * 0.8, 0.02], [0, 0.02]], { n: 24 });
    lathe(spoke, [[0, -0.03], [hubR, -0.03]], { n: 24 });
  });
  chrome.at(M, () => lathe(chrome, [[hubR * 0.55, 0.0195], [hubR * 0.55, 0.0215], [0, 0.0215]], { n: 20 }));
  // column (static, stays in the interior flexbody)
  tube(kStatic.m('trim_black'), [c, add(c, [0, -0.28, -0.07])], 0.022, 10);
  return pitch;
}

/** Dashboard sections along x, built from (y,z) profiles. */
function dashboard(k: Kit, layout: CarLayout, v: Values, zt: number, driverX: number): void {
  const cab = layout.cabin;
  const x0 = cab.min[0] + 0.03,
    x1 = cab.max[0] - 0.03;
  const y0 = cab.min[1];
  const zb = Math.max(layout.floorZ + 0.3, cab.min[2] + 0.1);
  const wrap = v['dash.style'] === 'wrap';
  const D = wrap ? 0.5 : 0.38;
  const hooded = v['dash.style'] === 'sport';
  const rows = 30;
  const frames = [];
  for (let i = 0; i <= rows; i++) frames.push({ p: [x0 + ((x1 - x0) * i) / rows, 0, 0] as V3, a: [0, 1, 0] as V3, b: [0, 0, 1] as V3 });
  const section = (i: number): P2[] => {
    const x = x0 + ((x1 - x0) * i) / rows;
    const edge = i === 0 || i === rows ? 0.04 : 0;
    const bump = hooded ? 0.06 * Math.exp(-Math.pow((x - driverX) / 0.28, 4)) : 0;
    const t = zt + bump;
    const dd = D - edge;
    return [[y0 + edge, zb], [y0 + dd * 0.5, zb], [y0 + dd - 0.02, zb + 0.16], [y0 + dd, t - 0.07], [y0 + dd - 0.08, t - 0.01], [y0 + 0.1, t], [y0 + edge, t - 0.03]];
  };
  sweep(k.m('interior'), frames, section);
}

function rollCage(k: Kit, layout: CarLayout, full: boolean): void {
  const m = k.m('metal_bare');
  const cab = layout.cabin;
  const cw = cab.max[0] - 0.07;
  const zf = layout.floorZ + 0.06;
  const zt = cab.max[2] - 0.07;
  const rearSeat = Math.max(...layout.seats.map((s) => s[1]));
  const yr = rearSeat + 0.28;
  const r = 0.021;
  tube(m, [[-cw, yr, zf], [-cw, yr, zt - 0.1], [-cw + 0.1, yr, zt], [cw - 0.1, yr, zt], [cw, yr, zt - 0.1], [cw, yr, zf]], r, 8);
  for (const sx of [-1, 1]) bar(m, [sx * (cw - 0.08), yr, zt], [sx * (cw - 0.1), yr + 0.7, zf + 0.15], r * 0.9, 8);
  bar(m, [-cw, yr, zt - 0.1], [cw, yr, zf + 0.35], r * 0.8, 8);
  bar(m, [cw, yr, zt - 0.1], [-cw, yr, zf + 0.35], r * 0.8, 8);
  if (full) {
    const yf = cab.min[1] + 0.42;
    tube(m, [[-cw, yf, zf], [-cw, yf, zt - 0.2], [-cw + 0.12, yf - 0.25, zt - 0.02], [-cw + 0.12, yr, zt - 0.02]], r, 8);
    tube(m, [[cw, yf, zf], [cw, yf, zt - 0.2], [cw - 0.12, yf - 0.25, zt - 0.02], [cw - 0.12, yr, zt - 0.02]], r, 8);
    bar(m, [-cw + 0.12, yf - 0.25, zt - 0.02], [cw - 0.12, yf - 0.25, zt - 0.02], r, 8);
    for (const sx of [-1, 1]) {
      bar(m, [sx * cw, yf, zf + 0.25], [sx * cw, yr, zf + 0.5], r * 0.8, 8);
      bar(m, [sx * cw, yf, zf + 0.5], [sx * cw, yr, zf + 0.25], r * 0.8, 8);
    }
  }
}

/** All seats of the car, grouped into rows (front row = the driver's row). */
export function buildSeats(k: Kit, layout: CarLayout, v: Values): void {
  const seats = layout.seats;
  const recline = v['seats.recline'] as number;
  const trim = v['seats.trim'] as SeatTrim;
  const driver = seats[0] ?? [0.37, 0.05, 0.42];
  // seats grouped into rows by y
  const rows = new Map<number, V3[]>();
  seats.forEach((s) => {
    const key = Math.round(s[1] / 0.3);
    rows.set(key, [...(rows.get(key) ?? []), s]);
  });
  const rowList = [...rows.entries()].sort((a, b) => a[0] - b[0]);
  const frontKey = Math.round(driver[1] / 0.3);
  for (const [key, row] of rowList) {
    const style = (key === frontKey ? v['seats.front'] : v['seats.rear']) as SeatStyle | 'none';
    if (style === 'none') continue;
    if (style === 'bench') {
      const xs = row.map((s) => s[0]);
      const lo = Math.min(...xs) - 0.25,
        hi = Math.max(...xs) + 0.25;
      const hip = row[0];
      seat(k, 'bench', (lo + hi) / 2, hi - lo, hip, recline, xs, layout.cabin, trim);
    } else for (const s of row) seat(k, style, s[0], seatWidth(style), s, recline, [s[0]], layout.cabin, trim);
  }
}

export function buildInterior(design: CarDesign, layout: CarLayout): MeshData[] {
  const v = resolveParams(interiorParamDefs, design.interior);
  const k = new Kit('interior');
  const ks = new Kit('steer');
  const seats = layout.seats;
  const eye = layout.driverEye;
  const driver = seats[0] ?? [0.37, 0.05, 0.42];
  buildSeats(k, layout, v);
  const rows = new Map<number, V3[]>();
  seats.forEach((s) => {
    const key = Math.round(s[1] / 0.3);
    rows.set(key, [...(rows.get(key) ?? []), s]);
  });
  const frontKey = Math.round(driver[1] / 0.3);
  // dashboard
  const sw = layout.steeringWheel;
  const zt = Math.min(sw[2] + 0.1, eye[2] - 0.15);
  dashboard(k, layout, v, zt, driver[0]);
  const y0 = layout.cabin.min[1];
  const gauges = v['dash.gauges'] as string;
  const dpos = (dx: number): V3 => [driver[0] + dx, y0 + 0.3, zt - 0.015];
  if (v['dash.style'] === 'sport') slab(k.m('interior'), { cx: driver[0], cy: y0 + 0.3, z0: zt + 0.02, hx: 0.3, hy: 0.09, depth: 0.05, p: 3, fillet: 0.02, n: 20 });
  const needles: MeshData[] = [];
  if (gauges === 'analog') {
    for (const g of GAUGES) {
      const p = dpos(g.dx);
      const { M, pitch } = pitchFrame(p, eye);
      dialFace(k, M, g);
      needles.push(...needle(g, p, pitch));
    }
  } else if (gauges === 'digital') {
    const p = dpos(0);
    const [x, y, z] = frameFromZ(norm(sub(eye, p)), [-1, 0, 0]);
    k.m('glass_tinted').at(mBasis(x, y, z, p), () => slab(k.m('glass_tinted'), { hx: 0.16, hy: 0.055, z0: 0, depth: 0.008, p: 4, fillet: 0.003, n: 16 }));
    k.m('light_head').at(mBasis(x, y, z, p), () => slab(k.m('light_head'), { hx: 0.14, hy: 0.04, z0: 0.0075, depth: 0.002, p: 4, n: 16 }));
  }
  if (v['dash.screen']) {
    const mid = (layout.cabin.min[0] + layout.cabin.max[0]) / 2;
    const p: V3 = [mid, y0 + 0.28, zt + 0.0];
    const [x, y, z] = frameFromZ(norm(sub(eye, p)), [-1, 0, 0]);
    k.m('trim_black').at(mBasis(x, y, z, p), () => {
      slab(k.m('trim_black'), { hx: 0.12, hy: 0.075, z0: -0.01, depth: 0.025, p: 4, fillet: 0.006, n: 16 });
      slab(k.m('glass_tinted'), { hx: 0.105, hy: 0.06, z0: 0.0145, depth: 0.004, p: 4, n: 16 });
    });
  }
  // console + shifter
  const front = rows.get(frontKey) ?? [driver];
  const cx = front.length > 1 ? front.reduce((a, s) => a + s[0], 0) / front.length : driver[0] > 0 ? driver[0] - 0.3 : driver[0] + 0.3;
  const consoleTop = driver[2] + 0.02;
  if (v['console.show']) {
    const cy0 = y0 + 0.2,
      cy1 = driver[1] + 0.3;
    slab(k.m('interior'), { cx, cy: (cy0 + cy1) / 2, z0: layout.floorZ + 0.03, hx: 0.11, hy: (cy1 - cy0) / 2, depth: consoleTop - layout.floorZ - 0.03, p: 3.5, fillet: 0.03, n: 20 });
  }
  const sh = v.shifter as string;
  const sy = driver[1] - 0.3;
  if (sh !== 'none') {
    const base: V3 = [cx, sy, consoleTop];
    const lever = k.m('metal_bare'),
      knob = k.m('trim_black');
    if (sh === 'manual') {
      bar(lever, add(base, [0, 0, 0]), add(base, [0, -0.02, 0.17]), 0.008, 8);
      knob.at(mTrans(base[0], base[1] - 0.02, base[2] + 0.17), () => lathe(knob, [[0.012, 0], [0.025, 0.025], [0.02, 0.05], [0, 0.055]], { n: 14 }));
      k.m('interior').at(mTrans(base[0], base[1], base[2]), () => lathe(k.m('interior'), [[0.05, 0], [0.025, 0.03], [0.012, 0.03]], { n: 14 }));
    } else if (sh === 'sequential') {
      bar(lever, add(base, [0, 0, 0]), add(base, [0, 0.01, 0.1]), 0.01, 8);
      boxC(knob, add(base, [0, 0.01, 0.115]), [0.03, 0.03, 0.04]);
      k.m('interior').at(mTrans(base[0], base[1], base[2]), () => lathe(k.m('interior'), [[0.05, 0], [0.03, 0.02], [0.012, 0.02]], { n: 14 }));
    } else {
      boxC(k.m('trim_black'), add(base, [0, 0, 0.004]), [0.06, 0.22, 0.008]);
      bar(lever, add(base, [0, 0.03, 0.006]), add(base, [0, -0.03, 0.1]), 0.01, 8);
      knob.at(mTrans(base[0], base[1] - 0.035, base[2] + 0.105), () => lathe(knob, [[0.014, 0], [0.018, 0.03], [0.012, 0.045], [0, 0.05]], { n: 12 }));
    }
  }
  // pedals
  const py = clamp(driver[1] - 0.66, layout.cabin.min[1] + 0.1, driver[1]);
  const pz = layout.floorZ + 0.18;
  const manual = sh === 'manual' || sh === 'sequential';
  const pedals: [number, number, number][] = [[driver[0] - 0.01, 0.07, 0.11], [driver[0] - 0.12, 0.05, 0.1]];
  if (manual) pedals.push([driver[0] + 0.1, 0.07, 0.11]);
  for (const [px, pw, ph] of pedals) {
    k.m('trim_black').at(mmul(mTrans(px, py, pz), mRotX(0.5)), () => {
      boxC(k.m('metal_bare'), [0, 0, 0], [pw, 0.012, ph]);
      boxC(k.m('trim_black'), [0, 0.008, 0], [pw * 0.9, 0.004, ph * 0.9]);
    });
    bar(k.m('trim_black'), [px, py + 0.04, pz + 0.12], [px, py + 0.12, pz + 0.38], 0.008, 6);
  }
  // carpet
  if (v['floor.carpet']) boxC(k.m('interior'), [(layout.cabin.min[0] + layout.cabin.max[0]) / 2, (layout.cabin.min[1] + layout.cabin.max[1]) / 2 + 0.02, layout.floorZ + 0.035], [layout.cabin.max[0] - layout.cabin.min[0] - 0.08, layout.cabin.max[1] - layout.cabin.min[1] - 0.04, 0.02]);
  // cage
  if (v.cage !== 'none') rollCage(k, layout, v.cage === 'full');
  // steering wheel
  const pitch = steering(ks, k, v, sw, eye);
  const out: MeshData[] = [];
  for (const m of k.done('interior')) out.push(m);
  out.push(...needles);
  const wheelProp: PropAnim = { func: 'steering', origin: sw, pitch };
  for (const m0 of ks.done('steering')) {
    const m = { ...m0, prop: wheelProp };
    const nm = m.material === 'interior' ? 'steering_wheel' : m.material === 'trim_black' ? 'steering_wheel_hub' : `steering_wheel_${m.material}`;
    out.push({ ...m, name: nm });
  }
  return out;
}

export type { MB };
export { circleSection };
