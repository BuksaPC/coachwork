/**
 * Wheels: procedural tyres (profile + tread patterns), rims, brake discs and calipers.
 * Everything is built in a canonical wheel frame (axis = +Z pointing OUT of the car, radial = XY) and then placed
 * on the hub with a proper rotation so the rim face points outward on both sides.
 */
import type { CarLayout, TireSpec, WheelBuild } from '../core/contracts';
import type { CarDesign, Values } from '../core/design';
import type { MeshData, Vec3 } from '../core/mesh';
import { resolveParams, type ParamDef } from '../core/params';
import { tireDims, WHEEL_SIZE_IDS, type TireDims } from '../core/wheels';
import { TYRE_COMPOUNDS, compoundOf } from '../core/tyre-compounds';
import {
  MB, RAD, add, applyMat, bar, clamp, extrude, lathe, lerp, mBasis, mul, sectorPoly, smooth, sweep, rectSection, tube,
  type P2, type V3
} from './geom';

const sizeDefs = (axle: 'front' | 'rear', d: { rim: number; w: number; asp: number; rw: number }): ParamDef[] => {
  // Front values sit with the rims and tyres; rear values (shown when not "same as front") sit in "Front / rear".
  const rear = axle === 'rear';
  const label = (t: string) => (rear ? `Rear ${t.toLowerCase()}` : t);
  const vis = rear ? (v: Values) => v[WHEEL_SIZE_IDS.rearSameAsFront] !== true : undefined;
  return [
    { id: WHEEL_SIZE_IDS.rimDiameterIn(axle), label: label('Rim diameter'), group: rear ? WHEEL_AXLE_GROUP : 'Rims', kind: 'number', min: 10, max: 30, step: 1, default: d.rim, unit: 'in', softMin: 13, softMax: 24, visible: vis },
    { id: WHEEL_SIZE_IDS.tireWidthMm(axle), label: label('Tyre width'), group: rear ? WHEEL_AXLE_GROUP : 'Tyres', kind: 'number', min: 100, max: 500, step: 5, default: d.w, unit: 'mm', softMin: 155, softMax: 335, visible: vis },
    { id: WHEEL_SIZE_IDS.aspect(axle), label: label('Aspect ratio'), group: rear ? WHEEL_AXLE_GROUP : 'Tyres', kind: 'number', min: 15, max: 100, step: 5, default: d.asp, unit: '%', softMin: 25, softMax: 75, visible: vis },
    { id: WHEEL_SIZE_IDS.rimWidthIn(axle), label: label('Rim width'), group: rear ? WHEEL_AXLE_GROUP : 'Rims', kind: 'number', min: 3, max: 18, step: 0.5, default: d.rw, unit: 'in', softMin: 5.5, softMax: 12, visible: vis }
  ];
};
const WHEEL_AXLE_GROUP = 'Front / rear';

const opt = (...vals: [string, string][]) => vals.map(([value, label]) => ({ value, label }));

const wheelParamDefsRaw: ParamDef[] = [
  { id: WHEEL_SIZE_IDS.rearSameAsFront, label: 'Rear same as front', group: WHEEL_AXLE_GROUP, kind: 'boolean', default: true },
  ...sizeDefs('front', { rim: 17, w: 225, asp: 45, rw: 8 }),
  ...sizeDefs('rear', { rim: 17, w: 225, asp: 45, rw: 8 }),
  { id: 'tire.type', label: 'Tyre type', group: 'Tyres', kind: 'choice', default: 'road', options: opt(['road', 'Road'], ['sport', 'Sport'], ['slick', 'Slick'], ['allterrain', 'All-terrain'], ['offroad', 'Off-road mud']) },
  { id: 'tire.compound', label: 'Compound', group: 'Tyres', kind: 'choice', default: 'standard', help: 'Sets tyre grip, load sensitivity and rolling resistance in the analysis and the BeamNG tyre. Details under the Wheels settings.', options: TYRE_COMPOUNDS.map((c) => ({ value: c.id, label: c.label })) },
  { id: 'tire.pressure', label: 'Pressure', group: 'Tyres', kind: 'number', min: 10, max: 70, step: 1, default: 32, unit: 'psi', softMin: 22, softMax: 45 },
  { id: 'tire.whitewall', label: 'White wall', group: 'Tyres', kind: 'boolean', default: false },
  { id: 'rim.style', label: 'Rim style', group: 'Rims', kind: 'choice', default: 'fivespoke', options: opt(['fivespoke', '5-spoke'], ['multispoke', 'Multi-spoke'], ['split', 'Split-spoke'], ['mesh', 'Mesh / cross-lace'], ['turbine', 'Turbine / aero disc'], ['steelie', 'Steel wheel with holes'], ['steel_hubcap', '1970s steel + chrome hubcap'], ['dished', 'Deep-dish'], ['monoblock', 'Monoblock racing'], ['wire', 'Wire wheel']) },
  { id: 'rim.finish', label: 'Rim finish', group: 'Rims', kind: 'choice', default: 'rim', options: opt(['rim', 'Alloy (rim colour)'], ['trim_chrome', 'Chrome'], ['trim_black', 'Black'], ['carbon', 'Carbon fibre']) },
  { id: 'rim.spokes', label: 'Spoke count', group: 'Rims', kind: 'number', min: 3, max: 60, step: 1, default: 5, help: 'Wire wheels use it as the number of wires.' },
  { id: 'rim.spokeWidth', label: 'Spoke width', group: 'Rims', kind: 'number', min: 0.15, max: 1, step: 0.05, default: 0.5 },
  { id: 'rim.twist', label: 'Spoke twist', group: 'Rims', kind: 'number', min: -90, max: 90, step: 1, default: 0, unit: '°' },
  { id: 'rim.dish', label: 'Dish depth', group: 'Rims', kind: 'number', min: 0, max: 0.14, step: 0.005, default: 0.03, unit: 'mm', displayScale: 1000 },
  { id: 'rim.lip', label: 'Lip height', group: 'Rims', kind: 'number', min: 0, max: 0.035, step: 0.001, default: 0.004, unit: 'mm', displayScale: 1000 },
  { id: 'rim.centerCap', label: 'Centre cap', group: 'Rims', kind: 'boolean', default: true },
  { id: 'rim.lugs', label: 'Lug nuts', group: 'Rims', kind: 'number', min: 3, max: 8, step: 1, default: 5 },
  { id: 'brake.disc', label: 'Disc surface', group: 'Brake look', kind: 'choice', help: 'Drilled and slotted discs shed heat and gas better (analysis, and the exported venting coefficient).', default: 'plain', options: opt(['plain', 'Plain'], ['drilled', 'Cross-drilled'], ['slotted', 'Slotted'], ['both', 'Drilled and slotted']) },
  { id: 'brake.pistons', label: 'Caliper pistons', group: 'Brake look', kind: 'number', min: 1, max: 8, step: 1, default: 4, help: 'Analysis uses 1, 2, 4 or 6 (nearest). More pistons: more even pad pressure and pad area.' },
  { id: 'brake.caliperAngle', label: 'Caliper position', group: 'Brake look', kind: 'number', min: -180, max: 180, step: 5, default: 30, unit: '°', help: 'Angle from the rear horizontal, positive = up.' }
];

/** Panel order, top-down: rims, then tyres, then front / rear, then brakes (shown in Chassis > Brakes). Ids never change. */
const WHEEL_ORDER = [
  'rim.style', 'front.rimDiameterIn', 'front.rimWidthIn', 'rim.finish', 'rim.spokes', 'rim.spokeWidth', 'rim.twist', 'rim.dish', 'rim.lip', 'rim.centerCap', 'rim.lugs',
  'front.tireWidthMm', 'front.aspect', 'tire.type', 'tire.compound', 'tire.pressure', 'tire.whitewall',
  WHEEL_SIZE_IDS.rearSameAsFront, 'rear.rimDiameterIn', 'rear.tireWidthMm', 'rear.aspect', 'rear.rimWidthIn',
  'brake.disc', 'brake.pistons', 'brake.caliperAngle'
];
export const wheelParamDefs: ParamDef[] = [...wheelParamDefsRaw].sort((x, y) => {
  const ix = WHEEL_ORDER.indexOf(x.id), iy = WHEEL_ORDER.indexOf(y.id);
  return (ix < 0 ? 99 : ix) - (iy < 0 ? 99 : iy);
});

const TYPE_GRIP: Record<string, number> = { road: 1, sport: 1.03, slick: 1, allterrain: 0.92, offroad: 0.85 };

// ---------------------------------------------------------------------------------------------------------------
// Tyre

type TreadFn = (f: number, sn: number) => number;
const band = (x: number, c: number, w: number, soft: number) => 1 - smooth(w / 2, w / 2 + soft, Math.abs(x - c));
const frac = (x: number) => x - Math.floor(x);
/** 1 when the point on the pattern lies inside a pocket of period 1 (pocket from 0 to width), soft edges. */
const pocket = (phase: number, width: number, soft: number) => {
  const p = frac(phase);
  return Math.min(smooth(0, soft, p), 1 - smooth(width, width + soft, p));
};

const TREADS: Record<string, { fn: TreadFn; depth: number; n: number; rows: number; half: number; lugs: boolean }> = {
  road: {
    depth: 0.007, n: 72, rows: 30, half: 0.8, lugs: false,
    fn: (_f, sn) => (Math.abs(sn) > 1 ? 0 : Math.max(band(Math.abs(sn), 0.27, 0.1, 0.07), band(Math.abs(sn), 0.62, 0.1, 0.07), band(sn, 0, 0.04, 0.04) * 0.6))
  },
  sport: {
    depth: 0.007, n: 120, rows: 30, half: 0.82, lugs: false,
    fn: (f, sn) => {
      if (Math.abs(sn) > 1) return 0;
      const diag = Math.abs(sn) > 0.15 ? pocket(f * 30 + sn * 0.5, 0.22, 0.08) : 0;
      return Math.max(band(Math.abs(sn), 0.55, 0.1, 0.06), diag * 0.85);
    }
  },
  slick: { depth: 0, n: 72, rows: 6, half: 0.9, lugs: false, fn: () => 0 },
  allterrain: {
    depth: 0.011, n: 120, rows: 32, half: 0.78, lugs: true,
    fn: (f, sn) => {
      if (Math.abs(sn) > 1.3) return 0;
      const fade = 1 - smooth(1.1, 1.3, Math.abs(sn));
      return Math.max(pocket(f * 28 + Math.abs(sn) * 0.15, 0.3, 0.08) * fade, band(sn, 0, 0.08, 0.06) * 0.7);
    }
  },
  offroad: {
    depth: 0.02, n: 144, rows: 30, half: 0.72, lugs: true,
    fn: (f, sn) => {
      if (Math.abs(sn) > 1.45) return 0;
      const fade = 1 - smooth(1.2, 1.45, Math.abs(sn));
      const stagger = sn > 0 ? 0.5 : 0;
      return Math.max(pocket(f * 16 + stagger, 0.44, 0.07) * fade, band(sn, 0, 0.12, 0.05));
    }
  }
};

interface TyreOpts {
  dims: TireDims;
  type: string;
  whitewall: boolean;
  pressure: number;
}

function buildTyre(o: TyreOpts): { tire: MB; wall: MB } {
  const { dims } = o;
  const tr = TREADS[o.type] ?? TREADS.road;
  const R = dims.radius,
    rimR = dims.rimRadius;
  const halfW = dims.width / 2;
  const rimHalf = dims.rimWidth / 2;
  const sidewall = R - rimR;
  const bead = Math.min(rimHalf + 0.004, halfW * 0.93);
  const treadHalf = halfW * tr.half;
  const shR = Math.min(0.42 * sidewall, 0.05);
  const a = halfW - treadHalf;
  const rBead = rimR + 0.004;
  const bulge = clamp(36 / Math.max(o.pressure, 10), 0.6, 1.5); // low pressure: fuller bulge near the bead
  const swPoint = (t: number): [number, number] => {
    const r = lerp(R - shR, rBead, t);
    const guard = 0.003 * (smooth(0.72, 0.8, t) * (1 - smooth(0.9, 0.97, t)));
    const s = bead + (halfW - bead) * (1 - Math.pow(t, 1.6 + 0.5 * bulge)) + guard;
    return [s, r];
  };
  type PP = { s: number; r: number; sn: number | null };
  const pos: PP[] = [];
  for (let k = 1; k <= 4; k++) {
    const ph = (k / 4) * (Math.PI / 2);
    const s = treadHalf + a * Math.sin(ph);
    pos.push({ s, r: R - shR + shR * Math.cos(ph), sn: s / treadHalf });
  }
  for (let k = 1; k <= 8; k++) {
    const [s, r] = swPoint(k / 8);
    pos.push({ s, r, sn: null });
  }
  pos.push({ s: bead - 0.012, r: rimR - 0.003, sn: null });
  const neg = pos.map((p) => ({ s: -p.s, r: p.r, sn: p.sn === null ? null : -p.sn })).reverse();
  const tread: PP[] = [];
  for (let k = 0; k < tr.rows; k++) {
    const sn = -1 + (2 * k) / (tr.rows - 1);
    tread.push({ s: sn * treadHalf, r: R - 0.0015 * sn * sn, sn });
  }
  const prof = [...neg, ...tread, ...pos];
  const n = tr.n;
  const rows: V3[][] = prof.map((p) => {
    const row: V3[] = [];
    for (let j = 0; j < n; j++) {
      const th = (j / n) * Math.PI * 2;
      let r = p.r;
      if (p.sn !== null && tr.depth > 0) r -= tr.depth * tr.fn(j / n, p.sn);
      row.push([r * Math.cos(th), r * Math.sin(th), p.s]);
    }
    return row;
  });
  const tire = new MB('rubber_tire');
  tire.grid(rows, { closedI: true, closedJ: true });
  const wall = new MB('plate');
  if (o.whitewall) {
    for (const side of [1, -1]) {
      const ring: [number, number][] = [];
      for (let k = 0; k <= 5; k++) ring.push(swPoint(0.3 + (0.3 * k) / 5));
      const pts = ring.map(([s, r]): P2 => [r, side * (s + 0.0013)]);
      if (side < 0) pts.reverse();
      lathe(wall, pts, { n: Math.max(48, n) });
    }
  }
  return { tire, wall };
}

// ---------------------------------------------------------------------------------------------------------------
// Polar plate (faces with omitted "hole" cells)

function polarPlate(b: MB, r0: number, r1: number, zOf: (r: number) => number, nr: number, nt: number, hole: (i: number, j: number) => boolean, flip: boolean): void {
  const base = b.pos.length / 3;
  for (let i = 0; i <= nr; i++) {
    const r = lerp(r0, r1, i / nr);
    for (let j = 0; j < nt; j++) {
      const a = (j / nt) * Math.PI * 2;
      b.vert([r * Math.cos(a), r * Math.sin(a), zOf(r)]);
    }
  }
  for (let i = 0; i < nr; i++)
    for (let j = 0; j < nt; j++) {
      if (hole(i, j)) continue;
      const j1 = (j + 1) % nt;
      const A = base + i * nt + j,
        B = base + i * nt + j1,
        C = base + (i + 1) * nt + j,
        D = base + (i + 1) * nt + j1;
      // default winding faces -z (t_j x t_i); flip for +z
      if (flip) {
        b.tri(A, C, B);
        b.tri(B, C, D);
      } else {
        b.tri(A, B, C);
        b.tri(B, D, C);
      }
    }
}

// ---------------------------------------------------------------------------------------------------------------
// Rim

interface RimOpts {
  dims: TireDims;
  style: string;
  spokes: number;
  spokeWidth: number;
  twist: number;
  dish: number;
  lip: number;
  centerCap: boolean;
  lugs: number;
}

interface RimGeo {
  rim: MB;
  chrome: MB;
  black: MB;
  zFace: number;
  hubR: number;
  zHub: number;
  innerR: number;
}

function thickLoop(path: P2[], thick: number): P2[] {
  // path in (r, z); outside is the right-hand side of travel
  const inner: P2[] = path.map((p, i) => {
    const a = path[Math.max(0, i - 1)],
      c = path[Math.min(path.length - 1, i + 1)];
    let dr = c[0] - a[0],
      dz = c[1] - a[1];
    const l = Math.hypot(dr, dz) || 1;
    dr /= l;
    dz /= l;
    return [p[0] - dz * thick, p[1] + dr * thick];
  });
  return [...path, ...inner.reverse()];
}

function buildRim(o: RimOpts, mat: 'rim' | 'trim_chrome' | 'trim_black' | 'carbon'): RimGeo {
  const { dims } = o;
  const rimR = dims.rimRadius;
  const rh = dims.rimWidth / 2;
  const rim = new MB(mat);
  const chrome = new MB('trim_chrome');
  const black = new MB('trim_black');
  const style = o.style;
  const dish = style === 'dished' ? Math.max(o.dish, 0.07) : o.dish;
  const rl = Math.min(rimR + 0.011 + o.lip + (style === 'dished' ? 0.006 : 0), rimR + 0.4 * (dims.radius - rimR));
  const rw = rimR - 0.024;
  const nn = 48;
  // barrel
  const half: P2[] = [
    [rw, 0], [rw, rh - 0.045], [rimR - 0.004, rh - 0.025], [rimR, rh - 0.012], [rimR, rh], [rimR + 0.005, rh + 0.002], [rl - 0.003, rh + 0.004], [rl, rh + 0.001]
  ];
  const full: P2[] = [...half.slice(1).reverse().map(([r, z]): P2 => [r, -z]), ...half];
  lathe(rim, thickLoop(full, 0.003), { n: nn, closedI: true });
  const zf = clamp(rh - dish, -rh + 0.06, rh - 0.005);
  const innerR = (zf <= rh - 0.045 ? rw - 0.003 : rimR - 0.007) + 0.004;
  const hubR = clamp(rimR * 0.27, 0.045, 0.075);
  const k = 0.006 + Math.min(0.03, 0.2 * dish);
  const flat = style === 'monoblock';
  const zs = (t: number) => zf - (flat ? 0.004 : k) * Math.pow(1 - t, 1.4);
  const r0 = hubR * 0.7;
  const S = 6;
  const nsp = Math.max(3, Math.round(o.spokes));
  const twist = o.twist * RAD;
  const sweepSpoke = (theta0: number, tw: number, widthAt: (t: number, r: number) => number, thick: number, chamfer: number) => {
    const frames = [];
    for (let i = 0; i <= S; i++) {
      const t = i / S;
      const r = lerp(r0, innerR, t);
      const th = theta0 + tw * t;
      const p: V3 = [r * Math.cos(th), r * Math.sin(th), zs(t)];
      frames.push({ p, a: [-Math.sin(th), Math.cos(th), 0] as V3, b: [0, 0, 1] as V3 });
    }
    sweep(rim, frames, (i) => {
      const t = i / S;
      return rectSection(Math.max(0.004, widthAt(t, lerp(r0, innerR, t))), thick, chamfer);
    });
  };
  const wmax = (r: number) => (2 * Math.PI * r) / nsp;
  const wf = o.spokeWidth;
  const plate = (holes: number, withHoles: boolean) => {
    const nt = Math.max(24, holes * 6);
    polarPlate(rim, hubR * 0.9, innerR, (r) => zs(clamp((r - r0) / (innerR - r0), 0, 1)), 6, nt, (i, j) => withHoles && i >= 2 && i <= 3 && j % 6 >= 2 && j % 6 <= 3, true);
  };
  switch (style) {
    case 'multispoke':
      for (let i = 0; i < nsp; i++) sweepSpoke((i / nsp) * Math.PI * 2, twist, (t) => lerp(0.013, 0.018, t) * (0.6 + wf), 0.012, 0.002);
      break;
    case 'split':
      for (let i = 0; i < nsp; i++)
        for (const d of [-1, 1]) {
          const base = (i / nsp) * Math.PI * 2;
          sweepSpoke(base, twist + d * (Math.PI / nsp) * 0.6, (t) => lerp(0.02, 0.045, t) * (0.5 + wf), 0.014, 0.003);
        }
      break;
    case 'mesh':
      for (let i = 0; i < nsp; i++)
        for (const d of [-1, 1]) sweepSpoke((i / nsp) * Math.PI * 2, twist + d * (Math.PI / nsp) * 1.6, () => 0.011 * (0.6 + wf), 0.009, 0.001);
      break;
    case 'turbine':
      plate(nsp, false);
      for (let i = 0; i < nsp; i++)
        sweepSpoke((i / nsp) * Math.PI * 2, (twist || 40 * RAD) , (_t, r) => Math.min(wmax(r) * 0.95, 0.012 + wmax(r) * wf * 1.4), 0.006, 0.001);
      break;
    case 'steel_hubcap':
    case 'steelie': {
      const holes = nsp > 5 ? nsp : 8;
      plate(holes, false);
      const rh2 = (r0 + innerR) * 0.55;
      const tHole = clamp((rh2 - r0) / (innerR - r0), 0, 1);
      for (let i = 0; i < holes; i++) {
        const a = (i / holes) * Math.PI * 2;
        black.at([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, rh2 * Math.cos(a), rh2 * Math.sin(a), zs(tHole) + 0.0015, 1], () => {
          lathe(black, [[0.024, 0], [0.019, 0.001], [0, 0.001]], { n: 16 });
        });
      }
      break;
    }
    case 'monoblock':
      for (let i = 0; i < nsp; i++) sweepSpoke((i / nsp) * Math.PI * 2, twist, (_t, r) => Math.min(wmax(r) * 0.8, 0.03 + wf * 0.06), 0.022, 0.006);
      break;
    case 'wire': {
      const wires = clamp(nsp < 12 ? 36 : nsp, 12, 60);
      for (let i = 0; i < wires; i++) {
        const side = i % 2 ? 1 : -1;
        const th = (i / wires) * Math.PI * 2;
        const th2 = th + side * 0.5 * ((Math.PI * 2) / wires) * 4;
        bar(rim, [0.03 * Math.cos(th), 0.03 * Math.sin(th), zf + side * 0.012 - 0.02], [innerR * Math.cos(th2), innerR * Math.sin(th2), zf + side * 0.02], 0.0013, 4);
      }
      lathe(rim, [[0.035, zf - 0.034], [0.035, zf - 0.006], [0.01, zf - 0.006]], { n: 16 });
      break;
    }
    default: // fivespoke, dished
      for (let i = 0; i < nsp; i++) {
        const w0 = 0.018 + 0.05 * wf;
        sweepSpoke((i / nsp) * Math.PI * 2, twist, (t, r) => Math.min(wmax(r) * 0.9, lerp(w0 * 0.9, w0 * 1.25, t)), 0.024, 0.006);
      }
  }
  // hub boss
  const zh = zs(0);
  lathe(rim, [[hubR, zh - 0.014], [hubR, zh + 0.006], [0, zh + 0.006]], { n: 28 });
  // lug nuts and centre cap (chrome)
  const boltR = hubR * 0.7;
  const lugs = Math.round(o.lugs);
  for (let i = 0; i < lugs; i++) {
    const a = (i / lugs) * Math.PI * 2 + Math.PI / 2;
    chrome.at([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, boltR * Math.cos(a), boltR * Math.sin(a), zh + 0.006, 1], () =>
      lathe(chrome, [[0.0085, 0], [0.0085, 0.014], [0.006, 0.018], [0, 0.018]], { n: 6 })
    );
  }
  if (style === 'steel_hubcap') {
    const r = rimR * 0.62;
    lathe(chrome, [[r, zf + 0.004], [r, zf + 0.012], [r * 0.86, zf + 0.03], [r * 0.4, zf + 0.042], [0, zf + 0.045]], { n: 48 });
  }
  if (o.centerCap && style !== 'steel_hubcap') {
    const c = boltR * 0.95;
    chrome.at([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, zh + 0.006, 1], () =>
      lathe(chrome, [[c * 1.3, 0.0], [c * 1.3, 0.006], [c * 1.1, 0.014], [c * 0.5, 0.02], [0, 0.022]], { n: 28 })
    );
  }
  return { rim, chrome, black, zFace: zf, hubR, zHub: zh, innerR };
}

// ---------------------------------------------------------------------------------------------------------------
// Brakes

function buildDisc(rimR: number, hubR: number, zd: number, style: string): { disc: MB; dR: number } {
  const disc = new MB('brake_disc');
  const dR = clamp(rimR - 0.045, 0.045, rimR * 0.88);
  const rin = Math.max(hubR * 1.3, dR * 0.62);
  const nt = 72;
  const drilled = style === 'drilled' || style === 'both';
  const slotted = style === 'slotted' || style === 'both';
  const hole = (i: number, j: number) => {
    if (i < 1 || i > 3) return false;
    if (drilled && (i % 2 === 0 ? j % 3 === 0 : j % 3 === 1)) return true;
    if (slotted && (j + i) % 6 === 0) return true;
    return false;
  };
  const th = 0.012;
  polarPlate(disc, rin, dR, () => zd + th, 5, nt, hole, true);
  polarPlate(disc, rin, dR, () => zd - th, 5, nt, hole, false);
  lathe(disc, [[dR, zd - th], [dR, zd + th]], { n: nt });
  const hh = hubR * 1.15;
  lathe(disc, [[rin, zd - th], [rin, zd + th], [hh, zd + 0.024], [hh, zd - 0.024]], { n: 36, closedI: true });
  return { disc, dR };
}

function buildCaliper(dR: number, zd: number, thetaC: number, pistons: number): { cal: MB; pis: MB } {
  const cal = new MB('brake_caliper');
  const pis = new MB('metal_bare');
  const span = clamp(0.075 / dR, 0.2, 0.55);
  const a0 = thetaC - span,
    a1 = thetaC + span;
  const th = 0.012;
  const r0 = dR - 0.06,
    r1 = dR + 0.014;
  extrude(cal, sectorPoly(r0, r1, a0, a1, 8), zd + th + 0.005, zd + th + 0.036);
  extrude(cal, sectorPoly(r0, r1, a0, a1, 8), zd - th - 0.036, zd - th - 0.005);
  extrude(cal, sectorPoly(dR - 0.004, r1, a0, a1, 8), zd - th - 0.036, zd + th + 0.036);
  const count = clamp(Math.round(pistons), 1, 8);
  const cols = Math.max(1, Math.ceil(count / 2));
  const rowsN = count === 1 ? 1 : 2;
  const rp = count <= 2 ? 0.016 : count <= 4 ? 0.0125 : 0.0095;
  const zTop = zd + th + 0.036;
  let placed = 0;
  for (let c = 0; c < cols; c++)
    for (let rr = 0; rr < rowsN && placed < count; rr++, placed++) {
      const ang = thetaC + (cols === 1 ? 0 : (c / (cols - 1) - 0.5) * span * 1.2);
      const rad = rowsN === 1 ? dR - 0.025 : dR - 0.025 + (rr === 0 ? -0.014 : 0.014);
      pis.at([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, rad * Math.cos(ang), rad * Math.sin(ang), zTop, 1], () =>
        lathe(pis, [[rp, -0.001], [rp, 0.004], [0, 0.004]], { n: 14 })
      );
    }
  return { cal, pis };
}

// ---------------------------------------------------------------------------------------------------------------

export interface WheelParams {
  v: Values;
}

export function buildWheels(design: CarDesign, layout: CarLayout): WheelBuild {
  const v = resolveParams(wheelParamDefs, design.wheels);
  const str = (id: string) => v[id] as string;
  const nm = (id: string) => v[id] as number;
  const specs: Record<'front' | 'rear', TireSpec> = {} as never;
  const meshes: MeshData[] = [];
  const grip = compoundOf(str('tire.compound')).grip * (TYPE_GRIP[str('tire.type')] ?? 1);
  const finish = str('rim.finish') as 'rim' | 'trim_chrome' | 'trim_black' | 'carbon';
  for (const axle of ['front', 'rear'] as const) {
    const dims = tireDims(v, axle);
    const rimOpts: RimOpts = {
      dims,
      style: str('rim.style'),
      spokes: nm('rim.spokes'),
      spokeWidth: nm('rim.spokeWidth'),
      twist: nm('rim.twist'),
      dish: nm('rim.dish'),
      lip: nm('rim.lip'),
      centerCap: v['rim.centerCap'] as boolean,
      lugs: nm('rim.lugs')
    };
    const { tire, wall } = buildTyre({ dims, type: str('tire.type'), whitewall: v['tire.whitewall'] as boolean, pressure: nm('tire.pressure') });
    const rimGeo = buildRim(rimOpts, finish);
    const zd = clamp(rimGeo.zFace - 0.075, -dims.rimWidth / 2 + 0.045, dims.rimWidth / 2 - 0.05);
    const { disc, dR } = buildDisc(dims.rimRadius, rimGeo.hubR, zd, str('brake.disc'));
    specs[axle] = { radius: dims.radius, rimRadius: dims.rimRadius, width: dims.width, grip, pressurePsi: nm('tire.pressure'), brakeDiscRadius: dR, compound: str('tire.compound'), brakeDisc: str('brake.disc'), brakePistons: nm('brake.pistons') };
    const corners = axle === 'front' ? (['FL', 'FR'] as const) : (['RL', 'RR'] as const);
    for (const corner of corners) {
      const left = corner[1] === 'L';
      const track = axle === 'front' ? layout.trackFront : layout.trackRear;
      const origin: V3 = [(left ? 1 : -1) * (track / 2), axle === 'front' ? layout.frontAxleY : layout.rearAxleY, axle === 'front' ? layout.hubZFront : layout.hubZRear];
      const m = left ? mBasis([0, 1, 0], [0, 0, 1], [1, 0, 0], origin) : mBasis([0, -1, 0], [0, 0, 1], [-1, 0, 0], origin);
      const wheelPart = `wheel_${corner}`,
        hubPart = `hub_${corner}`;
      const push = (b: MB, name: string, part: string) => {
        const mesh = b.build(name, part);
        if (mesh) meshes.push(applyMat(mesh, m));
      };
      push(tire, `tire_${corner}`, wheelPart);
      push(wall, `tirewall_${corner}`, wheelPart);
      push(rimGeo.rim, `rim_${corner}`, wheelPart);
      push(rimGeo.chrome, `lugs_${corner}`, wheelPart);
      push(rimGeo.black, `rimdark_${corner}`, wheelPart);
      push(disc, `disc_${corner}`, wheelPart);
      const ang = nm('brake.caliperAngle') * RAD;
      const { cal, pis } = buildCaliper(dR, zd, left ? ang : Math.PI - ang, nm('brake.pistons'));
      push(cal, `caliper_${corner}`, hubPart);
      push(pis, `pistons_${corner}`, hubPart);
      const knuckle = new MB('metal_bare');
      lathe(knuckle, [[rimGeo.hubR * 1.1, zd - 0.075], [rimGeo.hubR * 1.1, zd - 0.015], [0, zd - 0.015]], { n: 20, closedI: false });
      lathe(knuckle, [[0, zd - 0.075], [rimGeo.hubR * 1.1, zd - 0.075]], { n: 20 });
      push(knuckle, `knuckle_${corner}`, hubPart);
    }
  }
  // silence unused helper imports kept for style variants
  void add; void mul; void tube;
  return { meshes, front: specs.front, rear: specs.rear };
}

export type { Vec3 };

/** Creation/apply-only presets: loading a saved design never changes wheel sizes or style. */
export const WHEEL_ERA_PRESETS: { id: string; label: string; values: Values }[] = [
  { id: 'seventies', label: '1970s · 13 inch steel + hubcaps', values: { 'front.rimDiameterIn': 13, 'front.tireWidthMm': 175, 'front.aspect': 70, 'front.rimWidthIn': 5, rearSameAsFront: true, 'rim.style': 'steel_hubcap', 'rim.finish': 'rim', 'rim.lugs': 4, 'rim.dish': 0.025 } },
  { id: 'eighties', label: '1980s · 15 inch cross-lace', values: { 'front.rimDiameterIn': 15, 'front.tireWidthMm': 195, 'front.aspect': 55, 'front.rimWidthIn': 6, rearSameAsFront: true, 'rim.style': 'mesh', 'rim.spokes': 12, 'rim.dish': 0.03 } },
  { id: 'modern', label: '2000s · 17 inch multi-spoke', values: { 'front.rimDiameterIn': 17, 'front.tireWidthMm': 225, 'front.aspect': 50, 'front.rimWidthIn': 7.5, rearSameAsFront: true, 'rim.style': 'multispoke', 'rim.spokes': 10, 'rim.lugs': 5, 'rim.dish': 0.03 } }
];
