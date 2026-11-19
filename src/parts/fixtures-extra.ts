/**
 * Catalogue-era fixtures: front splitters, diffusers, canards, wheel-arch flares and trims, mud flaps, window louvres,
 * nudge bars, bumper guards and running boards.
 *
 * Local frames follow fixtures.ts. On the nose and tail (end faces) +Z points forwards/backwards out of the car and
 * +Y is "up", so splitters / diffusers / canards are horizontal plates in the local XZ plane. On the flanks +Z points
 * sideways out of the car, local +X runs DOWN and +Y runs along the car.
 */
import type { MaterialId } from '../core/mesh';
import { MB, RAD, bar, boxC, circlePoly, extrude, lathe, mRotX, mRotZ, mTrans, mmul, sweep, tube, type P2, type V3 } from './geom';
import { FINISH_OPTS, bParam, cParam, defFixture, extrudeXZ, extrudeYZ, mm, n, nParam, s, b as bv, slabInto, trimMat, type FixtureType } from './fixture-lib';

const MAT_OPTS: [string, string][] = [['carbon', 'Carbon fibre'], ['paint', 'Body colour'], ['black', 'Black']];
const plateMat = (c: string): MaterialId => (c === 'paint' ? 'paint' : c === 'black' ? 'trim_black' : 'carbon');

export const splitter = defFixture({
  id: 'splitter',
  label: 'Front splitter / lip',
  category: 'Aero',
  part: 'aero',
  mirrorable: false,
  anchor: { u: 0.0, v: 0.0 },
  conform: 0,
  params: [
    mm('span', 'Span', 'Splitter', 0.4, 2.2, 1.5, 0.01),
    mm('depth', 'Reach', 'Splitter', 0.02, 0.6, 0.2, 0.005),
    mm('thickness', 'Thickness', 'Splitter', 0.004, 0.05, 0.012, 0.002),
    bParam('endFins', 'End fins', 'Splitter', true),
    nParam('rods', 'Support rods', 'Splitter', 0, 6, 1, 2),
    bParam('upturn', 'Upturned edge', 'Splitter', false),
    cParam('material', 'Material', 'Splitter', 'carbon', MAT_OPTS)
  ],
  make(k, v) {
    const mb = k.m(plateMat(s(v, 'material')));
    const W = n(v, 'span'),
      D = n(v, 'depth'),
      T = n(v, 'thickness');
    extrudeXZ(mb, [[-W / 2 + 0.05, -0.04], [W / 2 - 0.05, -0.04], [W / 2, D], [-W / 2, D]], -T, 0);
    if (bv(v, 'upturn')) extrudeXZ(mb, [[-W / 2, D - 0.012], [W / 2, D - 0.012], [W / 2, D], [-W / 2, D]], 0, 0.03);
    if (bv(v, 'endFins'))
      for (const sx of [-1, 1]) extrudeYZ(mb, [[-0.07, -0.02], [0.0, -0.02], [0.0, D * 0.85], [-0.07, D * 0.45]], sx * (W / 2 - 0.02) - 0.003, sx * (W / 2 - 0.02) + 0.003);
    const rods = Math.round(n(v, 'rods'));
    for (let i = 0; i < rods; i++) {
      const x = rods === 1 ? 0 : -W * 0.38 + (i / (rods - 1)) * W * 0.76;
      bar(k.m('metal_bare'), [x, -T, D * 0.75], [x, 0.09, 0.0], 0.006, 6);
    }
  }
});

export const canard = defFixture({
  id: 'canard',
  label: 'Canard / dive plane',
  category: 'Aero',
  part: 'aero',
  mirrorable: true,
  anchor: { u: 0.02, v: 0.12 },
  conform: 0,
  params: [
    mm('span', 'Span', 'Canard', 0.04, 0.5, 0.18, 0.005),
    mm('chord', 'Chord', 'Canard', 0.03, 0.3, 0.11, 0.005),
    nParam('tilt', 'Dihedral', 'Canard', -30, 60, 1, 12, { unit: '°' }),
    nParam('sweep', 'Sweep', 'Canard', 0, 50, 1, 25, { unit: '°' }),
    nParam('count', 'Stack', 'Canard', 1, 3, 1, 1)
  ],
  make(k, v) {
    const S = n(v, 'span'),
      C = n(v, 'chord');
    const sw = Math.tan(n(v, 'sweep') * RAD) * S;
    const mb = k.m('carbon');
    for (let i = 0; i < Math.round(n(v, 'count')); i++)
      mb.at(mmul(mTrans(0, i * 0.045, 0), mRotZ(n(v, 'tilt') * RAD)), () => extrudeXZ(mb, [[0, 0], [S, sw], [S, sw + C * 0.5], [0, C]], -0.003, 0.003));
  }
});

export const diffuser = defFixture({
  id: 'diffuser',
  label: 'Rear diffuser',
  category: 'Aero',
  part: 'aero',
  mirrorable: false,
  anchor: { u: 0.995, v: 0.0 },
  conform: 0,
  params: [
    nParam('fins', 'Fins', 'Diffuser', 0, 12, 1, 6),
    mm('span', 'Span', 'Diffuser', 0.3, 1.8, 1.0, 0.01),
    mm('length', 'Length', 'Diffuser', 0.08, 0.8, 0.3, 0.01),
    mm('height', 'Fin height', 'Diffuser', 0.02, 0.3, 0.09, 0.005),
    nParam('angle', 'Ramp angle', 'Diffuser', 0, 30, 1, 12, { unit: '°' }),
    bParam('endplates', 'End plates', 'Diffuser', true)
  ],
  make(k, v) {
    const c = Math.round(n(v, 'fins')),
      W = n(v, 'span'),
      L = n(v, 'length'),
      H = n(v, 'height');
    const mb = k.m('carbon');
    mb.at(mmul(mRotX(-n(v, 'angle') * RAD), mTrans(0, 0, 0.02 - L)), () => {
      extrudeXZ(mb, [[-W / 2, -0.03], [W / 2, -0.03], [W / 2 - 0.03, L], [-W / 2 + 0.03, L]], -0.006, 0);
      for (let i = 0; i < c; i++) {
        const x = c === 1 ? 0 : -W / 2 + 0.05 + (i / (c - 1)) * (W - 0.1);
        extrudeYZ(mb, [[0, 0], [H, L], [0, L]], x - 0.003, x + 0.003);
      }
      if (bv(v, 'endplates')) for (const sx of [-1, 1]) extrudeYZ(mb, [[0, -0.03], [H * 1.3, L], [0, L]], sx * W / 2 - 0.003, sx * W / 2 + 0.003);
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Wheel-arch flares and trims (flank frame: +Z out of the car, +X down, +Y along the car)

export const fender_flare = defFixture({
  id: 'fender_flare',
  label: 'Wheel-arch flare / trim',
  category: 'Fenders',
  mirrorable: true,
  anchor: { u: 0.2, v: 0.3 },
  conform: 0.07,
  params: [
    cParam('style', 'Style', 'Flare', 'boxy', [['boxy', 'Bolt-on riveted box'], ['smooth', 'Smooth wide-body'], ['offroad', 'Off-road'], ['trim', 'Thin arch trim'], ['chrome', 'Chrome arch trim'], ['rugged', 'Rugged trim']]),
    mm('radius', 'Arch radius', 'Flare', 0.15, 0.7, 0.36, 0.005),
    mm('centre', 'Wheel centre below anchor', 'Flare', -0.4, 0.8, 0.25, 0.005),
    mm('flare', 'Protrusion', 'Flare', 0.005, 0.15, 0.04, 0.001),
    mm('band', 'Band width', 'Flare', 0.01, 0.2, 0.05, 0.005),
    nParam('arc', 'Arc half-angle', 'Flare', 40, 120, 1, 92, { unit: '°' }),
    cParam('material', 'Material', 'Flare', 'paint', [['paint', 'Body colour'], ['black', 'Black plastic'], ['chrome', 'Chrome']])
  ],
  make(k, v) {
    const style = s(v, 'style');
    const R = n(v, 'radius') + 0.004,
      cx = n(v, 'centre'),
      h = n(v, 'flare'),
      bw = n(v, 'band');
    const arc = n(v, 'arc') * RAD;
    const mat: MaterialId = style === 'chrome' ? 'trim_chrome' : s(v, 'material') === 'black' || style === 'offroad' || style === 'rugged' || style === 'trim' ? 'trim_black' : s(v, 'material') === 'chrome' ? 'trim_chrome' : 'paint';
    const mb = k.m(mat);
    const N = 28;
    const frames = [];
    for (let i = 0; i <= N; i++) {
      const th = -arc + (2 * arc * i) / N;
      const rm = R + bw / 2;
      frames.push({ p: [cx - rm * Math.cos(th), rm * Math.sin(th), 0] as V3, a: [-Math.cos(th), Math.sin(th), 0] as V3, b: [0, 0, 1] as V3 });
    }
    const w = bw / 2;
    const sec: P2[] =
      style === 'smooth'
        ? [[-w, -0.02], [w, -0.02], [w, h * 0.35], [w * 0.8, h * 0.8], [w * 0.4, h], [-w * 0.4, h], [-w * 0.8, h * 0.8], [-w, h * 0.35]]
        : style === 'trim' || style === 'chrome'
          ? [[-w, -0.01], [w, -0.01], [w, h * 0.6], [w * 0.6, h], [-w * 0.6, h], [-w, h * 0.6]]
          : [[-w, -0.02], [w, -0.02], [w, h], [-w, h]];
    sweep(mb, frames, sec);
    if (style === 'boxy' || style === 'offroad') {
      const rv = k.m('trim_chrome');
      const count = style === 'offroad' ? 12 : 14;
      for (let i = 0; i < count; i++) {
        const th = -arc * 0.92 + (2 * arc * 0.92 * i) / (count - 1);
        const rr = R + bw - 0.011;
        rv.at(mTrans(cx - rr * Math.cos(th), rr * Math.sin(th), h), () => lathe(rv, [[0.006, 0], [0.006, 0.004], [0.004, 0.006], [0, 0.006]], { n: 8 }));
      }
    }
  }
});

export const mud_flap = defFixture({
  id: 'mud_flap',
  label: 'Mud flap',
  category: 'Details',
  mirrorable: true,
  anchor: { u: 0.8, v: 0.1 },
  conform: 0,
  params: [
    mm('width', 'Width', 'Mud flap', 0.08, 0.5, 0.22, 0.005),
    mm('height', 'Drop', 'Mud flap', 0.08, 0.5, 0.26, 0.005),
    cParam('style', 'Style', 'Mud flap', 'plain', [['plain', 'Plain'], ['bevel', 'Bevelled'], ['sport', 'Sport (moulded)']])
  ],
  make(k, v) {
    const W = n(v, 'width'),
      H = n(v, 'height');
    const mb = k.m('trim_black');
    const st = s(v, 'style');
    // plate hangs down (+x local) from the anchor, standing out sideways (z), thin along y
    const poly: P2[] = st === 'bevel' ? [[0, 0.0], [H * 0.85, 0.0], [H, 0.03], [H, W - 0.03], [H * 0.85, W], [0, W]] : [[0, 0], [H, 0], [H, W], [0, W]];
    extrudeXZ(mb, poly, 0, 0.008);
    if (st === 'sport') {
      extrudeXZ(k.m('trim_chrome'), [[H * 0.3, W * 0.2], [H * 0.6, W * 0.2], [H * 0.6, W * 0.8], [H * 0.3, W * 0.8]], 0.008, 0.01);
      extrudeXZ(mb, [[0, 0], [0.02, 0], [0.02, W], [0, W]], -0.02, 0.012);
    }
    bar(k.m('metal_bare'), [-0.01, 0.004, 0.02], [0.02, 0.004, W * 0.5], 0.004, 5);
  }
});

export const window_louvres = defFixture({
  id: 'window_louvres',
  label: 'Window louvres',
  category: 'Details',
  mirrorable: false,
  anchor: { u: 0.95, v: 0.5 },
  conform: 0.03,
  params: [
    mm('width', 'Width', 'Louvres', 0.2, 1.4, 0.8, 0.01),
    mm('height', 'Height', 'Louvres', 0.1, 0.6, 0.28, 0.01),
    nParam('slats', 'Slats', 'Louvres', 2, 10, 1, 5),
    nParam('tilt', 'Slat angle', 'Louvres', 10, 70, 1, 38, { unit: '°' })
  ],
  make(k, v) {
    const W = n(v, 'width'),
      H = n(v, 'height'),
      c = Math.round(n(v, 'slats'));
    const fr = k.m('trim_black');
    for (const sx of [-1, 1]) boxC(fr, [sx * (W / 2 + 0.008), 0, 0.02], [0.016, H + 0.016, 0.04]);
    const pitch = H / c;
    for (let i = 0; i < c; i++) {
      const y = -H / 2 + pitch * (i + 0.5);
      fr.at(mmul(mTrans(0, y, 0.022), mRotX(-n(v, 'tilt') * RAD)), () => boxC(fr, [0, 0, 0], [W, pitch * 0.9, 0.006]));
    }
  }
});

export const nudge_bar = defFixture({
  id: 'nudge_bar',
  label: 'Nudge bar',
  category: 'Accessories',
  mirrorable: false,
  anchor: { u: 0.0, v: 0.1 },
  conform: 0,
  params: [
    mm('width', 'Width', 'Nudge bar', 0.3, 1.6, 0.7, 0.01),
    mm('reach', 'Reach', 'Nudge bar', 0.04, 0.3, 0.12, 0.005),
    mm('tube', 'Tube radius', 'Nudge bar', 0.01, 0.045, 0.022, 0.001),
    nParam('bars', 'Bars', 'Nudge bar', 1, 3, 1, 1),
    cParam('finish', 'Finish', 'Nudge bar', 'chrome', FINISH_OPTS)
  ],
  make(k, v) {
    const W = n(v, 'width') / 2,
      R = n(v, 'reach'),
      r = n(v, 'tube');
    const m = k.m(trimMat(s(v, 'finish')));
    for (let i = 0; i < Math.round(n(v, 'bars')); i++) {
      const y = i * 0.07 - ((Math.round(n(v, 'bars')) - 1) * 0.035);
      tube(m, [[-W, y, 0.0], [-W + 0.03, y, R * 0.8], [-W + 0.09, y, R], [W - 0.09, y, R], [W - 0.03, y, R * 0.8], [W, y, 0.0]], r, 10);
    }
    for (const sx of [-0.9, 0.9]) bar(m, [sx * W, 0, 0.0], [sx * W, 0.07 * (Math.round(n(v, 'bars')) - 1) - 0.03, 0.0], r * 0.8, 8);
  }
});

export const bumper_guard = defFixture({
  id: 'bumper_guard',
  label: 'Bumper guard',
  category: 'Accessories',
  mirrorable: true,
  anchor: { u: 0.0, v: 0.2 },
  conform: 0,
  params: [
    mm('height', 'Height', 'Guard', 0.1, 0.6, 0.28, 0.01),
    mm('reach', 'Reach', 'Guard', 0.03, 0.25, 0.08, 0.005),
    nParam('bars', 'Bars', 'Guard', 1, 5, 1, 3),
    cParam('style', 'Style', 'Guard', 'bars', [['bars', 'Vertical bars'], ['horn', 'Over-rider horn'], ['plate', 'Corner plate']]),
    cParam('finish', 'Finish', 'Guard', 'chrome', FINISH_OPTS)
  ],
  make(k, v) {
    const H = n(v, 'height'),
      R = n(v, 'reach'),
      c = Math.round(n(v, 'bars'));
    const m = k.m(trimMat(s(v, 'finish')));
    const st = s(v, 'style');
    if (st === 'plate') {
      slabInto(m, 0, 0, 0.0, 0.05, H / 2, R, 3, 0.02);
      return;
    }
    if (st === 'horn') {
      tube(m, [[0, -H / 2, 0.0], [0, -H / 4, R], [0, H / 4, R * 1.1], [0, H / 2, R * 0.2]], 0.02, 10);
      return;
    }
    for (let i = 0; i < c; i++) {
      const x = (i - (c - 1) / 2) * 0.05;
      bar(m, [x, -H / 2, R], [x, H / 2, R], 0.012, 8);
    }
    for (const y of [-H / 2, H / 2]) bar(m, [-(c - 1) * 0.025, y, R], [-(c - 1) * 0.025, y, 0.0], 0.012, 8), bar(m, [(c - 1) * 0.025, y, R], [(c - 1) * 0.025, y, 0.0], 0.012, 8);
  }
});

export const running_board = defFixture({
  id: 'running_board',
  label: 'Running board / side step',
  category: 'Aero',
  part: 'body',
  mirrorable: true,
  anchor: { u: 0.5, v: 0.08 },
  conform: 0.03,
  params: [
    mm('length', 'Length', 'Step', 0.4, 3, 1.5, 0.05),
    mm('depth', 'Depth', 'Step', 0.06, 0.3, 0.14, 0.005),
    cParam('style', 'Style', 'Step', 'ribbed', [['ribbed', 'Ribbed plate'], ['tube', 'Tube side bar'], ['flat', 'Flat sill step']]),
    cParam('finish', 'Finish', 'Step', 'black', FINISH_OPTS)
  ],
  make(k, v) {
    const L = n(v, 'length'),
      D = n(v, 'depth');
    const m = k.m(trimMat(s(v, 'finish')));
    const st = s(v, 'style');
    if (st === 'tube') {
      tube(m, [[0.02, -L / 2, D], [0.02, L / 2, D]], 0.035, 12);
      for (const y of [-L * 0.35, L * 0.35]) bar(k.m('metal_bare'), [0.02, y, D], [0.0, y, 0.0], 0.012, 6);
      return;
    }
    extrudeYZ(m, [[-L / 2, 0], [L / 2, 0], [L / 2 - 0.04, D], [-L / 2 + 0.04, D]], 0.0, 0.025);
    if (st === 'ribbed') for (let i = 0; i < 14; i++) extrudeYZ(k.m('trim_black'), [[-L / 2 + 0.1 + ((L - 0.2) * i) / 13 - 0.008, 0.01], [-L / 2 + 0.1 + ((L - 0.2) * i) / 13 + 0.008, 0.01], [-L / 2 + 0.1 + ((L - 0.2) * i) / 13 + 0.008, D - 0.02], [-L / 2 + 0.1 + ((L - 0.2) * i) / 13 - 0.008, D - 0.02]], -0.004, 0.0);
    for (const y of [-L * 0.35, L * 0.35]) bar(k.m('metal_bare'), [0.0, y, 0.02], [-0.04, y, 0.0], 0.01, 6);
  }
});

export const EXTRA_TYPES: FixtureType[] = [splitter, canard, diffuser, fender_flare, mud_flap, window_louvres, nudge_bar, bumper_guard, running_board];
export { MB, circlePoly, extrude };
