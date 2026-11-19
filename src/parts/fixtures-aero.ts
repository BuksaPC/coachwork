/** Aero and exterior add-ons: wings, splitters, canards, diffuser fins, skirts, racks, antennas, bars, hooks. */
import type { MaterialId } from '../core/mesh';
import { MB, RAD, bar, boxC, extrude, lathe, mBasis, tube, type P2, type V3 } from './geom';
import { FINISH_OPTS, airfoil, bParam, cParam, defFixture, extrudeXZ, extrudeYZ, mm, n, nParam, prismX, s, b as bv, slabInto, trimMat, type FixtureType } from './fixture-lib';

const WING_MAT = [['carbon', 'Carbon fibre'], ['paint', 'Body colour'], ['black', 'Black']] as [string, string][];
const wingMat = (c: string): MaterialId => (c === 'paint' ? 'paint' : c === 'black' ? 'trim_black' : 'carbon');

export const spoiler = defFixture({
  id: 'spoiler',
  label: 'Spoiler / wing',
  category: 'Aero',
  part: 'aero',
  mirrorable: false,
  anchor: { u: 0.93, v: 0.5 },
  conform: 0,
  params: [
    cParam('style', 'Style', 'Wing', 'pedestal', [['lip', 'Lip spoiler'], ['ducktail', 'Ducktail'], ['pedestal', 'Pedestal wing'], ['swan', 'Swan-neck wing'], ['biplane', 'Biplane wing']]),
    mm('span', 'Span', 'Wing', 0.3, 2.2, 1.35, 0.01),
    mm('chord', 'Chord', 'Wing', 0.04, 0.6, 0.26, 0.005),
    nParam('angle', 'Angle of attack', 'Wing', -15, 40, 1, 8, { unit: '°' }),
    mm('thickness', 'Thickness', 'Wing', 0.005, 0.15, 0.04, 0.005),
    mm('height', 'Mount height', 'Wing', 0.0, 0.5, 0.16, 0.01),
    nParam('pylons', 'Pylons', 'Wing', 1, 4, 1, 2, { visible: (v) => v.style === 'pedestal' || v.style === 'swan' || v.style === 'biplane' }),
    bParam('endplates', 'End plates', 'Wing', true),
    mm('endplateHeight', 'End plate height', 'Wing', 0.02, 0.3, 0.1, 0.005),
    bParam('gurney', 'Gurney flap', 'Wing', true),
    cParam('material', 'Material', 'Wing', 'carbon', WING_MAT)
  ],
  make(k, v) {
    const mat = wingMat(s(v, 'material'));
    const mb = k.m(mat);
    const post = k.m(mat === 'paint' ? 'trim_black' : 'trim_black');
    const span = n(v, 'span'),
      chord = n(v, 'chord'),
      th = n(v, 'thickness'),
      H = n(v, 'height');
    const ang = n(v, 'angle');
    const style = s(v, 'style');
    const element = (z: number, ch: number, a: number, camber: number) => {
      const sec = airfoil(ch, Math.min(0.2, th / ch), camber, a);
      prismX(mb, sec, -span / 2, span / 2, z);
      if (bv(v, 'gurney')) {
        const te = sec[0];
        boxC(mb, [0, te[0] - 0.002, z + te[1] + 0.008], [span, 0.004, 0.02]);
      }
    };
    const plate = (z: number, ch: number, h: number) => {
      if (!bv(v, 'endplates')) return;
      const eh = Math.max(n(v, 'endplateHeight'), h);
      const poly: P2[] = [[-ch * 0.6, z - eh * 0.45], [ch * 0.6, z - eh * 0.45], [ch * 0.62, z + eh * 0.55], [-ch * 0.45, z + eh * 0.4]];
      for (const sx of [-1, 1]) extrudeYZ(mb, poly, sx * (span / 2) - 0.003, sx * (span / 2) + 0.003);
    };
    if (style === 'lip') {
      extrudeYZ(mb, [[-chord * 0.5, -0.008], [chord * 0.5, -0.008], [chord * 0.5, th * 0.8 + 0.01], [-chord * 0.15, 0.006]], -span / 2, span / 2);
      return;
    }
    if (style === 'ducktail') {
      const h = Math.max(th, 0.03) + ang * 0.003;
      extrudeYZ(mb, [[-chord * 0.5, -0.012], [chord * 0.5, -0.012], [chord * 0.5, h], [chord * 0.1, h * 0.55], [-chord * 0.5, 0.005]], -span / 2, span / 2);
      return;
    }
    const zW = H;
    element(zW, chord, ang, 0.06);
    plate(zW, chord, th * 2);
    let top = zW;
    if (style === 'biplane') {
      top = zW + 0.14;
      element(top, chord * 0.6, ang + 14, 0.04);
      plate(zW + 0.07, chord, 0.2);
    }
    const np = Math.round(n(v, 'pylons'));
    const xs = Array.from({ length: np }, (_, i) => (np === 1 ? 0 : -span * 0.3 + (i / (np - 1)) * span * 0.6));
    for (const x of xs) {
      if (style === 'swan') {
        tube(post, [[x, chord * 0.1, -0.01], [x, chord * 0.12, zW * 0.5], [x, chord * 0.05, zW + th * 1.1 + 0.02], [x, -chord * 0.1, zW + th * 0.9 + 0.025]], 0.012, 8);
      } else {
        const hh = Math.max(zW - th * 0.4, 0.02);
        extrudeYZ(post, [[-chord * 0.22, -0.015], [chord * 0.22, -0.015], [chord * 0.12, hh], [-chord * 0.12, hh]], x - 0.01, x + 0.01);
      }
    }
  }
});

export const splitter = defFixture({
  id: 'splitter',
  label: 'Front splitter',
  category: 'Aero',
  part: 'aero',
  mirrorable: false,
  anchor: { u: 0.0, v: 0.0 },
  conform: 0,
  params: [
    mm('span', 'Span', 'Splitter', 0.5, 2.2, 1.6, 0.01),
    mm('depth', 'Depth', 'Splitter', 0.03, 0.6, 0.2, 0.01),
    mm('thickness', 'Thickness', 'Splitter', 0.004, 0.04, 0.012, 0.002),
    bParam('endFins', 'End fins', 'Splitter', true),
    nParam('rods', 'Support rods', 'Splitter', 0, 6, 1, 2)
  ],
  make(k, v) {
    const mb = k.m('carbon');
    const W = n(v, 'span'),
      D = n(v, 'depth'),
      T = n(v, 'thickness');
    extrude(mb, [[-W / 2, -D], [W / 2, -D], [W / 2 - 0.05, 0.03], [-W / 2 + 0.05, 0.03]], -T, 0);
    if (bv(v, 'endFins'))
      for (const sx of [-1, 1]) extrudeYZ(mb, [[-D, -T - 0.005], [-D * 0.2, -T - 0.005], [0.02, -T - 0.04], [-D, -T - 0.02]], sx * (W / 2 - 0.02) - 0.003, sx * (W / 2 - 0.02) + 0.003);
    const rods = Math.round(n(v, 'rods'));
    for (let i = 0; i < rods; i++) {
      const x = rods === 1 ? 0 : -W * 0.35 + (i / (rods - 1)) * W * 0.7;
      bar(k.m('metal_bare'), [x, -D * 0.7, -T], [x, -D * 0.7, 0.05], 0.006, 6);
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
    nParam('tilt', 'Dihedral', 'Canard', -30, 60, 1, 15, { unit: '°' }),
    nParam('sweep', 'Sweep', 'Canard', 0, 50, 1, 25, { unit: '°' })
  ],
  make(k, v) {
    const S = n(v, 'span'),
      C = n(v, 'chord');
    const sw = Math.tan((n(v, 'sweep') * Math.PI) / 180) * S;
    const mb = k.m('carbon');
    mb.at(mBasis([1, 0, 0], [0, Math.cos(n(v, 'tilt') * RAD), Math.sin(n(v, 'tilt') * RAD)], [0, -Math.sin(n(v, 'tilt') * RAD), Math.cos(n(v, 'tilt') * RAD)]), () =>
      extrude(mb, [[-0.01, -C * 0.0], [S, sw * 0.6], [S, sw * 0.6 + C * 0.5], [-0.01, C]], -0.003, 0.003)
    );
  }
});

export const diffuser = defFixture({
  id: 'diffuser',
  label: 'Diffuser fins',
  category: 'Aero',
  part: 'aero',
  mirrorable: false,
  anchor: { u: 0.995, v: 0.0 },
  conform: 0,
  params: [
    nParam('fins', 'Fins', 'Diffuser', 2, 12, 1, 6),
    mm('span', 'Span', 'Diffuser', 0.3, 1.8, 1.0, 0.01),
    mm('length', 'Length', 'Diffuser', 0.1, 0.8, 0.4, 0.01),
    mm('height', 'Fin height', 'Diffuser', 0.02, 0.3, 0.1, 0.005)
  ],
  make(k, v) {
    const c = Math.round(n(v, 'fins')),
      W = n(v, 'span'),
      L = n(v, 'length'),
      H = n(v, 'height');
    const mb = k.m('carbon');
    extrude(mb, [[-W / 2, -L / 2], [W / 2, -L / 2], [W / 2, L / 2], [-W / 2, L / 2]], -0.004, 0.0);
    for (let i = 0; i < c; i++) {
      const x = -W / 2 + (i / (c - 1)) * W;
      extrudeYZ(mb, [[-L / 2, 0], [L / 2, 0], [L / 2, H]], x - 0.003, x + 0.003);
    }
  }
});

export const side_skirt = defFixture({
  id: 'side_skirt',
  label: 'Side skirt',
  category: 'Aero',
  part: 'aero',
  mirrorable: true,
  anchor: { u: 0.5, v: 0.08 },
  conform: 0.04,
  params: [
    mm('length', 'Length', 'Skirt', 0.4, 3, 1.8, 0.05),
    mm('height', 'Height', 'Skirt', 0.03, 0.2, 0.09, 0.005),
    mm('depth', 'Protrusion', 'Skirt', 0.01, 0.15, 0.05, 0.005),
    cParam('material', 'Material', 'Skirt', 'paint', WING_MAT)
  ],
  make(k, v) {
    const L = n(v, 'length'),
      H = n(v, 'height'),
      D = n(v, 'depth');
    const mb = k.m(wingMat(s(v, 'material')));
    // profile in (x,z): local x runs down on the car's flank
    extrudeXZ(mb, [[-H * 0.5, -0.02], [H * 0.5, -0.02], [H * 0.5, D], [H * 0.2, D], [-H * 0.5, D * 0.3]], -L / 2, L / 2);
  }
});

export const roof_rack = defFixture({
  id: 'roof_rack',
  label: 'Roof rack',
  category: 'Accessories',
  mirrorable: false,
  anchor: { u: 0.5, v: 0.5 },
  conform: 0,
  params: [
    mm('length', 'Length', 'Rack', 0.4, 2.2, 1.1, 0.05),
    mm('width', 'Width', 'Rack', 0.4, 1.6, 1.0, 0.05),
    nParam('bars', 'Cross bars', 'Rack', 0, 6, 1, 3),
    mm('clearance', 'Clearance', 'Rack', 0.02, 0.15, 0.05, 0.005)
  ],
  make(k, v) {
    const L = n(v, 'length'),
      W = n(v, 'width'),
      c = n(v, 'clearance');
    const m = k.m('trim_black');
    for (const sx of [-1, 1]) {
      tube(m, [[sx * W / 2, -L / 2, c], [sx * W / 2, L / 2, c]], 0.013, 8);
      for (const y of [-L / 2 + 0.05, L / 2 - 0.05]) bar(m, [sx * W / 2, y, -0.01], [sx * W / 2, y, c], 0.012, 6);
    }
    const cb = Math.round(n(v, 'bars'));
    for (let i = 0; i < cb; i++) bar(m, [-W / 2, -L / 2 + 0.1 + (i / Math.max(1, cb - 1)) * (L - 0.2), c + 0.012], [W / 2, -L / 2 + 0.1 + (i / Math.max(1, cb - 1)) * (L - 0.2), c + 0.012], 0.011, 8);
  }
});

export const antenna = defFixture({
  id: 'antenna',
  label: 'Antenna',
  category: 'Accessories',
  mirrorable: false,
  anchor: { u: 0.8, v: 0.5 },
  conform: 0.02,
  params: [
    cParam('style', 'Style', 'Antenna', 'whip', [['whip', 'Whip'], ['shark', 'Shark fin']]),
    mm('length', 'Length', 'Antenna', 0.05, 1.2, 0.45, 0.01)
  ],
  make(k, v) {
    if (s(v, 'style') === 'shark') {
      extrudeYZ(k.m('trim_black'), [[-0.07, -0.01], [0.07, -0.01], [0.04, 0.035], [-0.03, 0.05]], -0.012, 0.012);
      return;
    }
    lathe(k.m('trim_black'), [[0.02, -0.01], [0.02, 0.015], [0.008, 0.03], [0, 0.03]], { n: 14 });
    tube(k.m('trim_black'), [[0, 0, 0.03], [0, 0.01, 0.03 + n(v, 'length') * 0.5], [0, 0.03, 0.03 + n(v, 'length')]], 0.0035, 6);
  }
});

export const light_bar = defFixture({
  id: 'light_bar',
  label: 'LED light bar',
  category: 'Accessories',
  mirrorable: false,
  anchor: { u: 0.3, v: 0.5 },
  conform: 0.02,
  params: [
    mm('length', 'Length', 'Light bar', 0.2, 1.6, 0.9, 0.05),
    mm('height', 'Height', 'Light bar', 0.02, 0.12, 0.05, 0.005),
    nParam('segments', 'Segments', 'Light bar', 2, 20, 1, 10)
  ],
  make(k, v) {
    const L = n(v, 'length'),
      H = n(v, 'height'),
      c = Math.round(n(v, 'segments'));
    slabInto(k.m('trim_black'), 0, 0, 0.0, L / 2, 0.025, H, 5, 0.006);
    // housing axis is +z; the lens faces forward (-y), so build lens boxes on the -y side
    const seg = (L - 0.04) / c;
    for (let i = 0; i < c; i++) boxC(k.m('light_head'), [-L / 2 + 0.02 + seg * (i + 0.5), -0.026, H * 0.5], [seg * 0.8, 0.006, H * 0.55]);
    for (const sx of [-1, 1]) bar(k.m('trim_black'), [sx * L * 0.4, 0, -0.02], [sx * L * 0.4, 0, 0.005], 0.01, 6);
  }
});

export const bull_bar = defFixture({
  id: 'bull_bar',
  label: 'Bull bar',
  category: 'Accessories',
  mirrorable: false,
  anchor: { u: 0.0, v: 0.1 },
  conform: 0,
  params: [
    mm('width', 'Width', 'Bull bar', 0.4, 1.6, 0.9, 0.05),
    mm('height', 'Height', 'Bull bar', 0.15, 0.9, 0.5, 0.05),
    mm('reach', 'Reach', 'Bull bar', 0.05, 0.4, 0.15, 0.01),
    mm('tube', 'Tube radius', 'Bull bar', 0.01, 0.05, 0.025, 0.001),
    cParam('finish', 'Finish', 'Bull bar', 'chrome', FINISH_OPTS)
  ],
  make(k, v) {
    const W = n(v, 'width'),
      H = n(v, 'height'),
      R = n(v, 'reach'),
      r = n(v, 'tube');
    const m = k.m(trimMat(s(v, 'finish')));
    const hw = W / 2;
    const y0 = -H * 0.25,
      y1 = H * 0.75;
    tube(m, [[-hw, y0, R * 0.6], [-hw, y0 + H * 0.15, R], [-hw, y1 - 0.12, R], [-hw * 0.9, y1 - 0.03, R], [-hw * 0.75, y1, R], [hw * 0.75, y1, R], [hw * 0.9, y1 - 0.03, R], [hw, y1 - 0.12, R], [hw, y0 + H * 0.15, R], [hw, y0, R * 0.6]], r, 10);
    bar(m, [-hw, (y0 + y1) / 2, R], [hw, (y0 + y1) / 2, R], r * 0.9, 10);
    for (const sx of [-0.7, 0.7]) bar(m, [sx * hw, y1 - 0.02, R], [sx * hw, y1 - 0.02, 0.0], r * 0.8, 8);
    slabInto(k.m('metal_bare'), 0, y0 + 0.04, R * 0.3, hw * 0.8, 0.05, 0.015, 5, 0.004);
    for (const sx of [-1, 1]) bar(m, [sx * hw, y0, R * 0.6], [sx * hw, y0, -0.01], r * 0.8, 8);
  }
});

export const tow_hook = defFixture({
  id: 'tow_hook',
  label: 'Tow hook',
  category: 'Accessories',
  mirrorable: false,
  anchor: { u: 0.0, v: 0.04 },
  conform: 0.02,
  params: [mm('size', 'Loop size', 'Tow hook', 0.03, 0.15, 0.06, 0.005), cParam('finish', 'Finish', 'Tow hook', 'black', FINISH_OPTS)],
  make(k, v) {
    const R = n(v, 'size') / 2;
    const m = k.m(trimMat(s(v, 'finish')));
    const path: V3[] = Array.from({ length: 20 }, (_, i): V3 => [R * Math.cos((i / 20) * Math.PI * 2), R * 1.6 + R * Math.sin((i / 20) * Math.PI * 2), 0.03]);
    tube(m, path, R * 0.28, 8, { closed: true });
    bar(m, [0, R * 0.6, 0.03], [0, 0, 0.0], R * 0.3, 8);
    slabInto(m, 0, 0, -0.008, R * 1.1, R * 0.8, 0.014, 3, 0.004);
  }
});

export const AERO_TYPES: FixtureType[] = [spoiler, splitter, canard, diffuser, side_skirt, roof_rack, antenna, light_bar, bull_bar, tow_hook];
export type { MB };
