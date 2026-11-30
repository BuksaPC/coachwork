/** Body details: grilles, mirrors, handles, wipers, exhaust, plates, badges, vents and scoops. */
import type { MaterialId } from '../core/mesh';
import {
  MB, PI2, bar, boxC, circlePoly, extrude, lathe, mBasis, mRotX, mRotY, mRotZ, mTrans, mmul, sweep, rectSection, tube, circleSection,
  lerp, type P2, type V3
} from './geom';
import {
  FINISH_OPTS, bParam, cParam, defFixture, extrudeYZ, mm, n, nParam, s, b as bv, slabInto, trimMat, type FixtureType
} from './fixture-lib';

import { grille, side_intake } from './grille';
export { grille, side_intake } from './grille';

// ---------------------------------------------------------------------------------------------------------------
// Mirrors

export const mirror = defFixture({
  id: 'mirror',
  label: 'Wing mirror',
  category: 'Details',
  mirrorable: true,
  anchor: { u: 0.36, v: 0.38 },
  conform: 0.02,
  params: [
    cParam('style', 'Style', 'Mirror', 'classic', [['classic', 'Classic stalk'], ['aero', 'Aero blade'], ['door', 'Door-mounted'], ['camera', 'Camera pod (digital mirror)']]),
    mm('width', 'Width', 'Mirror', 0.08, 0.4, 0.2, 0.005),
    mm('height', 'Height', 'Mirror', 0.05, 0.3, 0.12, 0.005),
    mm('stalk', 'Stalk length', 'Mirror', 0.01, 0.2, 0.05, 0.005),
    bParam('doorFrame', 'Upright door-mounted housing', 'Mirror', false),
    cParam('housing', 'Housing', 'Mirror', 'body', [['body', 'Body colour'], ['black', 'Black'], ['carbon', 'Carbon']])
  ],
  make(k, v) {
    const w = n(v, 'width'),
      h = n(v, 'height'),
      st = s(v, 'style') === 'door' ? Math.min(0.03, n(v, 'stalk')) : n(v, 'stalk');
    const hm: MaterialId = s(v, 'housing') === 'black' ? 'trim_black' : s(v, 'housing') === 'carbon' ? 'carbon' : 'paint';
    const depth = w * 0.45;
    const zc = st + (bv(v, 'doorFrame') ? w * 0.5 : h / 2);
    const dir = s(v, 'style') === 'classic';
    if (s(v, 'style') === 'camera') {
      // Slim blade arm carrying a small rearward-facing camera pod with a dark lens.
      const arm = Math.max(0.06, st + 0.05), r = Math.min(0.022, h * 0.2);
      tube(k.m('trim_black'), [[0, 0, -0.01], [0, 0.01, arm * 0.5], [0, 0.02, arm]], 0.007, 8);
      const pod = k.m(hm), lens = k.m('glass_tinted_optical');
      const M = mmul(mTrans(0, -0.02, arm), mBasis([1, 0, 0], [0, 0, -1], [0, 1, 0]));
      pod.at(M, () => lathe(pod, [[0, -0.02], [r, -0.02], [r, w * 0.4], [r * 0.7, w * 0.55], [0, w * 0.6]], { n: 20 }));
      lens.at(M, () => lathe(lens, [[0, w * 0.6], [r * 0.7, w * 0.55], [r * 0.5, w * 0.58], [0, w * 0.61]], { n: 16 }));
      return;
    }
    // stalk
    if (s(v, 'style') === 'door') slabInto(k.m('trim_black'), 0, 0, -0.01, 0.05, 0.05, st + 0.02, 3, 0.012);
    else if (dir) tube(k.m('trim_black'), [[0, 0, -0.01], [0, 0.02, st * 0.5], [0, 0.03, zc]], 0.011, 8);
    else {
      const f = [0, 1].map((i) => ({ p: [0, lerp(0, 0.04, i), lerp(-0.01, zc, i)] as V3, a: [1, 0, 0] as V3, b: [0, 1, 0] as V3 }));
      sweep(k.m('trim_black'), f, rectSection(0.05, 0.012, 0.003));
    }
    k.m('trim_chrome');
    k.at(mmul(mTrans(0, -depth * 0.2, zc), bv(v, 'doorFrame') ? mmul(mRotY(-Math.PI / 2), mRotX(-Math.PI / 2)) : mRotX(-Math.PI / 2)), () => {
      // slab axis +z maps to +y (towards the driver); section hx = width/2, hy = height/2 mapped to z
      const hm_ = k.m(hm);
      slabInto(hm_, 0, 0, -depth / 2, w / 2, h / 2, depth, s(v, 'style') === 'aero' ? 3.2 : 2.4, depth * 0.45, s(v, 'style') === 'aero' ? 0.25 : 0.1);
      slabInto(k.m('trim_chrome'), 0, 0, depth / 2 - 0.004, w / 2 - 0.012, h / 2 - 0.012, 0.007, 2.4, 0.003);
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Handles, wipers

export const door_handle = defFixture({
  id: 'door_handle',
  label: 'Door handle',
  category: 'Details',
  mirrorable: true,
  anchor: { u: 0.43, v: 0.33 },
  conform: 0.02,
  params: [
    cParam('style', 'Style', 'Handle', 'pull', [['pull', 'Pull bar'], ['flush', 'Flush']]),
    mm('length', 'Length', 'Handle', 0.06, 0.3, 0.14, 0.005),
    cParam('finish', 'Finish', 'Handle', 'body', FINISH_OPTS)
  ],
  make(k, v) {
    const L = n(v, 'length') / 2;
    slabInto(k.m('trim_black'), 0, 0, -0.01, 0.022, L + 0.012, 0.012, 3, 0.004);
    if (s(v, 'style') === 'pull') {
      const m = k.m(trimMat(s(v, 'finish')));
      slabInto(m, 0, 0, 0.004, 0.012, L - 0.004, 0.016, 3.5, 0.006);
    } else slabInto(k.m(trimMat(s(v, 'finish'))), 0, 0.0, 0.0, 0.017, L - 0.008, 0.006, 4, 0.002);
  }
});

export const wiper = defFixture({
  id: 'wiper',
  label: 'Windscreen wiper',
  category: 'Details',
  mirrorable: false,
  anchor: { u: 0.2, v: 0.46 },
  conform: 0.02,
  params: [
    mm('length', 'Blade length', 'Wiper', 0.2, 0.9, 0.5, 0.01),
    nParam('angle', 'Rest angle', 'Wiper', -30, 40, 1, 8, { unit: '°' })
  ],
  make(k, v) {
    const L = n(v, 'length');
    const a = (n(v, 'angle') * Math.PI) / 180;
    lathe(k.m('trim_black'), [[0.016, -0.004], [0.016, 0.012], [0.009, 0.02], [0, 0.02]], { n: 14 });
    k.at(mRotZ(a), () => {
      const m = k.m('trim_black');
      // arm: pivot -> elbow -> blade centre, blade lies flat on the glass
      tube(m, [[0, 0, 0.016], [-L * 0.25, 0, 0.026], [-L * 0.5, 0, 0.026]], 0.006, 6);
      boxC(m, [-L * 0.5, 0, 0.013], [L, 0.014, 0.012]);
      boxC(m, [-L * 0.5, 0, 0.022], [0.014, 0.012, 0.014]);
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Exhaust

function tip(mb: MB, r: number, len: number, ex: number): void {
  const t = 0.003;
  mb.at([ex, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], () =>
    lathe(mb, [[r, -0.03], [r, len], [r - t * 0.5, len + 0.003], [r - t, len], [r - t, -0.03]], { n: 28, closedI: true })
  );
}
export const exhaust_tip = defFixture({
  id: 'exhaust_tip',
  label: 'Exhaust tip',
  category: 'Details',
  mirrorable: true,
  anchor: { u: 0.995, v: 0.04 },
  conform: 0,
  params: [
    cParam('style', 'Style', 'Exhaust', 'round', [['round', 'Round'], ['oval', 'Oval'], ['quad', 'Quad'], ['centre', 'Centre single'], ['side', 'Side pipe']]),
    mm('radius', 'Radius', 'Exhaust', 0.015, 0.1, 0.04, 0.005),
    mm('length', 'Length', 'Exhaust', 0.02, 0.4, 0.08, 0.005),
    mm('spacing', 'Quad spacing', 'Exhaust', 0.06, 0.4, 0.12, 0.005)
  ],
  make(k, v) {
    const r = n(v, 'radius'),
      L = n(v, 'length'),
      m = k.m('exhaust');
    switch (s(v, 'style')) {
      case 'oval':
        m.at([1, 0, 0, 0, 0, 0.6, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], () => tip(m, r * 1.35, L, 1.5));
        break;
      case 'quad': {
        const sp = n(v, 'spacing');
        for (const x of [-sp * 1.2, -sp * 0.4, sp * 0.4, sp * 1.2]) m.at(mTrans(x, 0, 0), () => tip(m, r * 0.7, L, 1));
        break;
      }
      case 'centre':
        tip(m, r * 1.7, L, 1);
        break;
      case 'side': {
        // pipe running along the car side (local y), flared at the rear end
        const path: V3[] = [[0, -0.5, 0.0], [0, 0.4, 0.0], [0, 0.55 + L, 0.0]];
        tube(m, path, (t) => r * (t > 0.9 ? 1.25 : 1), 12);
        boxC(k.m('trim_black'), [0, 0.0, 0.0 + r * 0.9], [r * 1.2, 0.9, 0.012]);
        break;
      }
      default:
        tip(m, r, L, 1);
    }
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Plates, badges

export const license_plate = defFixture({
  id: 'license_plate',
  label: 'Licence plate',
  category: 'Details',
  mirrorable: false,
  anchor: { u: 0.995, v: 0.0 },
  conform: 0.015,
  params: [
    cParam('size', 'Size', 'Plate', 'eu', [['eu', 'EU (520 x 110)'], ['us', 'US (305 x 152)'], ['jp', 'JP (330 x 165)']]),
    bParam('holder', 'Frame / holder', 'Plate', true)
  ],
  make(k, v) {
    const [w, h, chars] = s(v, 'size') === 'us' ? [0.305, 0.152, 6] : s(v, 'size') === 'jp' ? [0.33, 0.165, 6] : [0.52, 0.11, 7];
    if (bv(v, 'holder')) slabInto(k.m('trim_black'), 0, 0, -0.012, w / 2 + 0.01, h / 2 + 0.01, 0.014, 6, 0.003);
    slabInto(k.m('plate'), 0, 0, -0.002, w / 2, h / 2, 0.006, 8, 0.001);
    const cw = (w * 0.82) / chars;
    for (let i = 0; i < chars; i++) boxC(k.m('trim_black'), [-w * 0.41 + cw * (i + 0.5) + (s(v, 'size') === 'eu' ? 0.03 : 0), 0, 0.005], [cw * 0.55, h * 0.5, 0.002]);
    if (s(v, 'size') === 'eu') boxC(k.m('light_head'), [-w / 2 + 0.02, 0, 0.0045], [0.04, h - 0.01, 0.002]);
  }
});

const poly = (...p: number[]): P2[] => {
  const o: P2[] = [];
  for (let i = 0; i < p.length; i += 2) o.push([p[i], p[i + 1]]);
  return o;
};
function badgeShapes(shape: string, r: number): { base: P2[][]; inlay: P2[][] } {
  const sc = (pts: P2[], k = r): P2[] => pts.map(([x, y]) => [x * k, y * k]);
  switch (shape) {
    case 'ring':
      return { base: [circlePoly(r, 28)], inlay: [circlePoly(r * 0.72, 28)] };
    case 'shield':
      return { base: [sc(poly(0, -1.1, 0.85, -0.2, 0.85, 0.9, 0, 0.7, -0.85, 0.9, -0.85, -0.2))], inlay: [sc(poly(0, -0.8, 0.6, -0.15, 0.6, 0.55, 0, 0.4, -0.6, 0.55, -0.6, -0.15))] };
    case 'chevron':
      return { base: [sc(poly(-1, -0.8, 0, 0, 1, -0.8, 1, -0.4, 0, 0.6, -1, -0.4))], inlay: [] };
    case 'wing': {
      const wing = (sg: number) => [0, 0.2, 0.4].map((y, i) => sc(sg > 0 ? poly(0.2, y - 0.1, 1 - i * 0.12, y, 1 - i * 0.12, y + 0.14, 0.2, y + 0.06) : poly(-0.2, y + 0.06, -(1 - i * 0.12), y + 0.14, -(1 - i * 0.12), y, -0.2, y - 0.1)));
      return { base: [...wing(1), ...wing(-1)], inlay: [circlePoly(r * 0.22, 16, 0, 0.05)] };
    }
    case 'star': {
      const pts: P2[] = [];
      for (let i = 0; i < 10; i++) {
        const a = Math.PI / 2 + (i / 10) * PI2,
          rr = i % 2 ? 0.45 : 1;
        pts.push([r * rr * Math.cos(a), r * rr * Math.sin(a)]);
      }
      return { base: [pts], inlay: [] };
    }
    case 'diamond':
      return { base: [sc(poly(0, -1.1, 0.8, 0, 0, 1.1, -0.8, 0))], inlay: [sc(poly(0, -0.6, 0.42, 0, 0, 0.6, -0.42, 0))] };
    default:
      return { base: [circlePoly(r, 28)], inlay: [circlePoly(r * 0.6, 24)] };
  }
}
export const badge = defFixture({
  id: 'badge',
  label: 'Badge / emblem',
  category: 'Details',
  mirrorable: false,
  anchor: { u: 0.004, v: 0.3 },
  conform: 0.015,
  params: [
    cParam('shape', 'Emblem', 'Badge', 'ring', [['circle', 'Disc'], ['ring', 'Ring'], ['shield', 'Shield'], ['chevron', 'Chevron'], ['wing', 'Wings'], ['star', 'Star'], ['diamond', 'Diamond']]),
    mm('size', 'Size', 'Badge', 0.02, 0.3, 0.1, 0.005),
    mm('relief', 'Relief', 'Badge', 0.002, 0.02, 0.006, 0.001),
    cParam('finish', 'Finish', 'Badge', 'chrome', FINISH_OPTS)
  ],
  make(k, v) {
    const { base, inlay } = badgeShapes(s(v, 'shape'), n(v, 'size') / 2);
    const rel = n(v, 'relief');
    for (const p of base) extrude(k.m(trimMat(s(v, 'finish'))), p, -0.004, rel);
    for (const p of inlay) extrude(k.m('trim_black'), p, rel - 0.001, rel + 0.0015);
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Vents, scoops

export const hood_scoop = defFixture({
  id: 'hood_scoop',
  label: 'Hood scoop',
  category: 'Intakes',
  mirrorable: false,
  anchor: { u: 0.2, v: 0.5 },
  conform: 0.03,
  params: [
    cParam('style', 'Style', 'Scoop', 'ramp', [['ramp', 'Ram-air ramp'], ['dual', 'Twin scoops'], ['bulge', 'Power bulge']]),
    mm('width', 'Width', 'Scoop', 0.1, 0.9, 0.36, 0.01),
    mm('length', 'Length', 'Scoop', 0.1, 1, 0.5, 0.01),
    mm('height', 'Height', 'Scoop', 0.02, 0.25, 0.07, 0.005)
  ],
  make(k, v) {
    const W = n(v, 'width'),
      L = n(v, 'length'),
      H = n(v, 'height');
    const one = (cx: number, w: number, bulge: boolean) => {
      const rows: V3[][] = [];
      const m = 10,
        ns = 20;
      for (let i = 0; i <= m; i++) {
        const t = i / m;
        const h = bulge ? H * Math.sin(Math.PI * Math.min(1, t * 0.98 + 0.01)) ** 0.6 : H * (1 - Math.pow(t, 2.0));
        const hw = (w / 2) * (bulge ? Math.sin(Math.PI * (0.05 + t * 0.9)) ** 0.5 : 1 - 0.35 * t);
        const row: V3[] = [];
        for (let j = 0; j < ns; j++) {
          const a = (j / ns) * PI2;
          const c = Math.cos(a);
          row.push([cx + hw * Math.sin(a), -L / 2 + t * L, c > 0 ? Math.max(0, h) * Math.pow(c, 0.6) - 0.012 * (1 - c) : -0.012]);
        }
        rows.push(row);
      }
      k.m('paint').grid(rows, { closedJ: true });
      k.m(bulge ? 'paint' : 'trim_black').cap(rows[0], true);
      k.m('paint').cap(rows[m], false);
    };
    if (s(v, 'style') === 'dual') {
      one(-W * 0.26, W * 0.42, false);
      one(W * 0.26, W * 0.42, false);
    } else one(0, W, s(v, 'style') === 'bulge');
  }
});

export const naca_duct = defFixture({
  id: 'naca_duct',
  label: 'NACA duct',
  category: 'Intakes',
  mirrorable: true,
  anchor: { u: 0.25, v: 0.45 },
  conform: 0.03,
  params: [mm('width', 'Width', 'Duct', 0.04, 0.4, 0.14, 0.005), mm('length', 'Length', 'Duct', 0.1, 0.7, 0.3, 0.01)],
  make(k, v) {
    const W = n(v, 'width'),
      L = n(v, 'length');
    const right: P2[] = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      right.push([(W / 2) * Math.pow(t, 0.6), -L / 2 + t * L]);
    }
    const left = right.map(([x, y]): P2 => [-x, y]).reverse();
    const polyP = [...right, ...left.slice(0, -1)];
    extrude(k.m('trim_black'), polyP.slice(1), -0.004, 0.003);
    const rim = k.m('paint');
    for (let i = 1; i < right.length; i++) {
      const a = right[i - 1],
        b = right[i];
      rim.face([[a[0], a[1], 0.004], [b[0], b[1], 0.004], [b[0] + 0.008, b[1], 0.004], [a[0] + 0.008, a[1], 0.004]]);
    }
  }
});

export const fender_vent = defFixture({
  id: 'fender_vent',
  label: 'Fender vent',
  category: 'Intakes',
  mirrorable: true,
  anchor: { u: 0.3, v: 0.33 },
  conform: 0.02,
  params: [
    nParam('slots', 'Slots', 'Vent', 1, 10, 1, 4),
    mm('width', 'Width', 'Vent', 0.05, 0.5, 0.2, 0.005),
    mm('height', 'Height', 'Vent', 0.04, 0.3, 0.1, 0.005),
    nParam('slant', 'Slant', 'Vent', -60, 60, 1, 25, { unit: '°' }),
    cParam('finish', 'Bars', 'Vent', 'chrome', FINISH_OPTS)
  ],
  make(k, v) {
    const W = n(v, 'width'),
      H = n(v, 'height'),
      c = Math.round(n(v, 'slots'));
    slabInto(k.m('trim_black'), 0, 0, -0.01, W / 2, H / 2, 0.012, 5, 0.004);
    const a = (n(v, 'slant') * Math.PI) / 180;
    for (let i = 0; i < c; i++) {
      const x = -W / 2 + ((i + 0.5) / c) * W;
      k.m(trimMat(s(v, 'finish'))).at(mmul(mTrans(x, 0, 0.0), mRotZ(a)), () => boxC(k.m(trimMat(s(v, 'finish'))), [0, 0, 0.004], [Math.max(0.004, (W / c) * 0.3), H * 0.82, 0.006]));
    }
  }
});

export const louvres = defFixture({
  id: 'louvres',
  label: 'Louvres',
  category: 'Intakes',
  mirrorable: false,
  anchor: { u: 0.2, v: 0.5 },
  conform: 0.03,
  params: [
    nParam('count', 'Count', 'Louvres', 2, 14, 1, 6),
    mm('width', 'Width', 'Louvres', 0.1, 1, 0.4, 0.01),
    mm('pitch', 'Pitch', 'Louvres', 0.02, 0.12, 0.05, 0.005),
    mm('height', 'Height', 'Louvres', 0.005, 0.05, 0.02, 0.001)
  ],
  make(k, v) {
    const c = Math.round(n(v, 'count')),
      p = n(v, 'pitch'),
      H = n(v, 'height'),
      W = n(v, 'width');
    for (let i = 0; i < c; i++) {
      const y = (i - (c - 1) / 2) * p;
      slabInto(k.m('trim_black'), 0, y, -0.01, W / 2, p * 0.4, 0.01, 6, 0.002);
      const mb = k.m('paint');
      extrudeYZ(mb, [[y - p * 0.38, 0], [y + p * 0.4, H], [y - p * 0.1, H], ], -W / 2, W / 2);
    }
  }
});

export const DETAIL_TYPES: FixtureType[] = [grille, side_intake, mirror, door_handle, wiper, exhaust_tip, license_plate, badge, hood_scoop, naca_duct, fender_vent, louvres];
export { bar, circleSection, mRotY };
