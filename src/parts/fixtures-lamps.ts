/**
 * Modern lamp assemblies with real housings: projector LED headlights with an L / C / eyebrow DRL signature, slim split
 * headlights, matrix LED headlights, and taillights with C / L signatures, stacked 3D blades or a smoked lens.
 *
 * Frame (same as the other lights): +Z out of the body, +Y up, +X outboard (the mirrored side flips it). Every
 * housing starts below z = 0 so it is sunk into the panel and the part is seated by the usual fixture transform;
 * DRL and lamp elements use the light_* materials so they glow and export like the existing lamps.
 */
import type { MaterialId } from '../core/mesh';
import { Kit, boxC, extrude, lathe, mTrans, type P2 } from './geom';
import { bParam, cParam, defFixture, mm, n, nParam, s, b as bv, slabInto, type FixtureType } from './fixture-lib';

const ARCS = 18;
const toneMat = (t: string): MaterialId => (t === 'amber' ? 'light_indicator' : 'light_head');

/** Filled ribbon along a polyline with a per-point half thickness (CCW polygon). */
function ribbon(pts: P2[], half: (t: number) => number): P2[] {
  const lo: P2[] = [], hi: P2[] = [];
  pts.forEach(([x, y], i) => {
    const a = pts[Math.max(0, i - 1)], c = pts[Math.min(pts.length - 1, i + 1)];
    const dx = c[0] - a[0], dy = c[1] - a[1], L = Math.hypot(dx, dy) || 1;
    const nx = -dy / L, ny = dx / L, h = half(i / (pts.length - 1));
    lo.push([x - nx * h, y - ny * h]);
    hi.push([x + nx * h, y + ny * h]);
  });
  return [...lo, ...hi.reverse()];
}
/** Annular sector in (x, y), CCW. */
function sector(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): P2[] {
  const out: P2[] = [], inn: P2[] = [];
  for (let i = 0; i <= ARCS; i++) {
    const a = a0 + ((a1 - a0) * i) / ARCS;
    out.push([cx + r1 * Math.cos(a), cy + r1 * Math.sin(a)]);
    inn.push([cx + r0 * Math.cos(a), cy + r0 * Math.sin(a)]);
  }
  return [...out, ...inn.reverse()];
}
const rect = (x0: number, y0: number, x1: number, y1: number): P2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/** One projector module: black bezel ring, chrome reflector bowl and a convex emissive lens. Base at z = zb. */
function projector(k: Kit, cx: number, cy: number, r: number, zb: number): void {
  k.at(mTrans(cx, cy, zb), () => {
    const bz = k.m('trim_black'), ch = k.m('trim_chrome'), ln = k.m('light_head');
    lathe(bz, [[r * 1.18, -0.004], [r * 1.18, 0.012], [r * 1.02, 0.014], [r * 1.02, 0.004]], { n: 32, closedI: true });
    lathe(ch, [[r * 1.02, 0.014], [r * 0.7, 0.002], [r * 0.5, -0.002], [0, -0.002]], { n: 32 });
    lathe(ln, [[r * 0.52, 0.002], [r * 0.5, 0.01], [r * 0.3, 0.016], [0, 0.018]], { n: 32 });
    lathe(bz, [[r * 0.54, 0.0], [r * 0.54, 0.004], [r * 0.5, 0.004]], { n: 32, closedI: true });
  });
}

export const modern_headlight = defFixture({
  id: 'modern_headlight',
  label: 'Modern LED headlight',
  category: 'Lights',
  mirrorable: true,
  anchor: { u: 0.012, v: 0.3 },
  conform: 0.02,
  params: [
    cParam('style', 'Style', 'Headlight', 'projector', [['projector', 'Projector with DRL signature'], ['split', 'Slim split (DRL over main beam)'], ['matrix', 'Matrix LED']]),
    mm('width', 'Width', 'Headlight', 0.1, 0.7, 0.26, 0.005),
    mm('height', 'Height', 'Headlight', 0.03, 0.25, 0.09, 0.005),
    cParam('drlShape', 'DRL shape', 'Headlight', 'eyebrow', [['eyebrow', 'Eyebrow'], ['l', 'L-shape'], ['c', 'C-shape'], ['bar', 'Straight bar']]),
    nParam('cells', 'Matrix columns', 'Headlight', 2, 14, 1, 6, { visible: (v) => v.style === 'matrix' }),
    cParam('tone', 'DRL colour', 'Headlight', 'white', [['white', 'White'], ['amber', 'Amber']]),
    cParam('bezel', 'Bezel', 'Headlight', 'black', [['black', 'Black'], ['chrome', 'Chrome']]),
    bParam('lensCover', 'Clear lens cover', 'Headlight', false)
  ],
  make(k, v) {
    const w = n(v, 'width'), h = n(v, 'height'), style = s(v, 'style'), drl = toneMat(s(v, 'tone'));
    const hx = w / 2, hy = h / 2, top = 0.012;
    const frame = k.m(s(v, 'bezel') === 'chrome' ? 'trim_chrome' : 'trim_black');
    slabInto(k.m('carbon'), 0, 0, -0.022, hx, hy, 0.022 + top, 5, Math.min(hx, hy) * 0.3); // gloss near-black interior
    // thin bezel rim around the lens opening
    const rim = Math.min(0.006, hy * 0.12);
    extrude(frame, rect(-hx * 0.9, hy * 0.9 - rim, hx * 0.9, hy * 0.9), top - 0.002, top + 0.004);
    extrude(frame, rect(-hx * 0.9, -hy * 0.9, hx * 0.9, -hy * 0.9 + rim), top - 0.002, top + 0.004);
    const L = k.m(drl === 'light_indicator' ? 'light_indicator' : 'light_head');
    if (style === 'projector') {
      const r = Math.min(hy * 0.62, hx * 0.22), c1 = -hx + hx * 0.55;
      const cy = -hy * 0.12;
      projector(k, c1, cy, r, top - 0.002);
      projector(k, c1 + r * 2.7, cy - hy * 0.05, r * 0.62, top - 0.002);
      const t = Math.max(0.004, Math.min(hy * 0.16, 0.012));
      const e = top + 0.004;
      switch (s(v, 'drlShape')) {
        case 'c':
          extrude(L, sector(c1, cy, r * 1.34, r * 1.34 + t * 1.2, Math.PI * 0.2, Math.PI * 1.35), top - 0.002, e + 0.004);
          break;
        case 'l':
          extrude(L, rect(-hx + hx * 0.08, hy - hy * 0.34, hx * 0.94, hy - hy * 0.34 + t * 1.2), top - 0.002, e + 0.004);
          extrude(L, rect(hx * 0.94 - t * 1.2, -hy * 0.6, hx * 0.94, hy - hy * 0.34 + t * 1.2), top - 0.002, e + 0.004);
          break;
        case 'bar':
          extrude(L, rect(-hx * 0.92, hy - hy * 0.3, hx * 0.92, hy - hy * 0.3 + t), top - 0.002, e + 0.004);
          break;
        default: {
          // eyebrow: arched ribbon that thins toward the outboard tip
          const pts: P2[] = Array.from({ length: 16 }, (_, i): P2 => {
            const u = i / 15;
            return [-hx * 0.9 + u * hx * 1.8, hy * 0.5 + Math.sin(u * Math.PI) * hy * 0.16 - u * hy * 0.12];
          });
          extrude(L, ribbon(pts, (u) => t * (1.1 - 0.85 * u) * 0.7 + 0.0005), top - 0.002, e + 0.004);
        }
      }
    } else if (style === 'split') {
      const t = Math.max(0.004, hy * 0.22);
      // thin DRL on top ending in a pointed outboard tip
      extrude(L, [[-hx * 0.96, hy - t * 2.1], [hx * 0.96, hy - t * 0.9], [hx * 0.96, hy - t * 0.2], [-hx * 0.96, hy - t * 1.0]], top - 0.002, top + 0.008);
      // main-beam row: three small projector modules under a smoked glass band
      const r = Math.min(hy * 0.26, hx * 0.09), cy = -hy * 0.32;
      for (let i = 0; i < 3; i++) projector(k, -hx * 0.55 + i * (hx * 0.55), cy, r, top - 0.002);
      slabInto(k.m('glass_tinted_optical'), 0, cy, top + 0.006, hx * 0.94, r * 1.35, 0.004, 4, 0.002);
    } else {
      // matrix: array of small emissive cells in a chrome grid
      const cols = Math.round(n(v, 'cells')), rows = hy > 0.035 ? 2 : 1, m = hx * 0.07;
      const cw = (w - 2 * m) / cols, rh = (h * 0.78 - 0.01) / rows;
      slabInto(k.m('trim_chrome'), 0, -hy * 0.1, top - 0.002, hx - m * 0.6, rh * rows / 2 + 0.004, 0.006, 4, 0.002);
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const x = -hx + m + cw * (c + 0.5), y = -hy * 0.1 + (r - (rows - 1) / 2) * rh;
        boxC(k.m('light_head'), [x, y, top + 0.01], [cw * 0.78, rh * 0.74, 0.016]);
      }
      extrude(L, rect(-hx * 0.94, hy * 0.74, hx * 0.94, hy * 0.74 + Math.max(0.004, hy * 0.1)), top - 0.002, top + 0.008);
    }
    if (bv(v, 'lensCover')) slabInto(k.m('glass_clear'), 0, 0, top + 0.012, hx * 0.97, hy * 0.97, 0.003, 5, Math.min(hx, hy) * 0.28);
  }
});

export const modern_taillight = defFixture({
  id: 'modern_taillight',
  label: 'Modern LED taillight',
  category: 'Lights',
  mirrorable: true,
  anchor: { u: 0.988, v: 0.3 },
  conform: 0.02,
  params: [
    cParam('style', 'Style', 'Taillight', 'c', [['c', 'C-shaped signature'], ['l', 'L-shaped signature'], ['blades', '3D blades'], ['smoked', 'Smoked lens']]),
    mm('width', 'Width', 'Taillight', 0.08, 1.8, 0.26, 0.005),
    mm('height', 'Height', 'Taillight', 0.03, 0.3, 0.09, 0.005),
    nParam('blades', 'Blades', 'Taillight', 2, 24, 1, 6, { visible: (v) => v.style === 'blades' }),
    bParam('indicator', 'Amber indicator', 'Taillight', true),
    bParam('reverse', 'Reverse lamp', 'Taillight', false)
  ],
  make(k, v) {
    const w = n(v, 'width'), h = n(v, 'height'), style = s(v, 'style');
    const hx = w / 2, hy = h / 2, top = 0.01;
    const red = k.m('light_tail');
    slabInto(k.m('carbon'), 0, 0, -0.022, hx, hy, 0.022 + top, 5, Math.min(hx, hy) * 0.3);
    const smoke = (x: number, y: number, hxx: number, hyy: number, z: number): void => slabInto(k.m('glass_tinted_optical'), x, y, z, hxx, hyy, 0.004, 5, Math.min(hxx, hyy) * 0.25);
    const lamps = (): void => {
      if (bv(v, 'indicator')) extrude(k.m('light_indicator'), rect(-hx * 0.9, -hy * 0.86, hx * 0.5, -hy * 0.86 + Math.max(0.004, hy * 0.14)), top - 0.002, top + 0.008);
      if (bv(v, 'reverse')) boxC(k.m('light_reverse'), [hx * 0.72, -hy * 0.55, top + 0.004], [Math.min(hx * 0.2, 0.03), hy * 0.2, 0.012]);
    };
    if (style === 'c') {
      smoke(0, 0, hx * 0.96, hy * 0.96, top + 0.002);
      const r = hy * 0.7, cx = -hx * 0.2 + Math.min(0, hx * 0.2 - r);
      const t = Math.max(0.004, hy * 0.16);
      extrude(red, sector(cx, 0, r - t, r, Math.PI * 0.5, Math.PI * 1.5), top - 0.002, top + 0.008);
      extrude(red, rect(cx, r - t, hx * 0.82, r), top - 0.002, top + 0.008);
      extrude(red, rect(cx, -r, hx * 0.82, -r + t), top - 0.002, top + 0.008);
      extrude(red, rect(cx - r * 0.4, -t * 0.5, hx * 0.6, t * 0.5), top - 0.002, top + 0.006);
    } else if (style === 'l') {
      smoke(0, 0, hx * 0.96, hy * 0.96, top + 0.002);
      const t = Math.max(0.005, hy * 0.2);
      extrude(red, rect(-hx * 0.9, hy * 0.82 - t, hx * 0.9, hy * 0.82), top - 0.002, top + 0.008);
      extrude(red, rect(hx * 0.9 - t * 1.4, -hy * 0.6, hx * 0.9, hy * 0.82), top - 0.002, top + 0.008);
      extrude(red, rect(-hx * 0.9, -hy * 0.1 - t * 0.35, hx * 0.5, -hy * 0.1 + t * 0.35), top - 0.002, top + 0.006);
    } else if (style === 'blades') {
      const c = Math.max(2, Math.round(n(v, 'blades'))), pitch = (w * 0.92) / c;
      for (let i = 0; i < c; i++) {
        const u = c > 1 ? i / (c - 1) : 0, bh = hy * (0.55 + 0.4 * (1 - Math.abs(u - 0.5) * 2) * 0.6 + 0.3 * u), z = top - 0.002;
        // stepped depth: each blade stands taller than the one inboard, giving a 3D fin stack
        slabInto(red, -hx * 0.92 + pitch * (i + 0.5), 0, z, Math.max(0.0015, pitch * 0.18), Math.min(hy * 0.94, bh), 0.01 + 0.012 * u, 4, pitch * 0.05);
      }
    } else {
      // smoked: dark lens over two rows of red LED cells
      const cols = Math.max(3, Math.round(w / 0.045));
      const cw = (w * 0.84) / cols;
      for (let r = 0; r < 2; r++) for (let c = 0; c < cols; c++) boxC(red, [-hx * 0.84 + cw * (c + 0.5), (r ? -1 : 1) * hy * 0.32, top + 0.002], [cw * 0.6, hy * 0.34, 0.006]);
      smoke(0, 0, hx * 0.97, hy * 0.97, top + 0.01);
    }
    lamps();
  }
});

export const LAMP_TYPES: FixtureType[] = [modern_headlight, modern_taillight];
