/**
 * Off-road, utility and add-on fixtures: snorkel, spare-wheel carrier, tow hitch, rear ladder, roof box, roof rails,
 * fuel filler, window wind deflectors, hood pins and auxiliary driving / ditch lights.
 *
 * Local frames follow fixtures.ts. Flanks (snorkel, fuel filler, deflectors): +Z out sideways, local +X DOWN, +Y along
 * the car (towards the tail). Nose / tail (spare wheel, hitch, ladder, driving lights): +Z out of the car, +Y up.
 * Roof and hood (roof box, rails, hood pins, ditch lights): +Z up, +X right, +Y towards the tail.
 */
import type { MaterialId } from '../core/mesh';
import { PI2, RAD, mRotZ, bar, boxC, circleSection, lathe, mBasis, mTrans, rectSection, sweep, tube, framesAlong, type P2, type V3 } from './geom';
import { FINISH_OPTS, bParam, cParam, defFixture, extrudeXZ, mm, n, nParam, rectLamp, roundLamp, s, b as bv, slabInto, trimMat, type FixtureType } from './fixture-lib';

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Basis whose local +Z points along -Y (forwards on a car): lamps and intake mouths face the front. */
const FWD = (o: V3 = [0, 0, 0]) => mBasis([1, 0, 0], [0, 0, 1], [0, -1, 0], o);
/** Basis whose local +Z points along +Y (the lathe axis becomes the up axis of an end-face fixture). */
const UP = (o: V3 = [0, 0, 0]) => mBasis([1, 0, 0], [0, 0, -1], [0, 1, 0], o);
const paintOrBlack = (c: string): MaterialId => (c === 'paint' ? 'paint' : 'trim_black');

// ---------------------------------------------------------------------------------------------------------------
// Snorkel (flank frame)

export const snorkel = defFixture({
  id: 'snorkel',
  label: 'Snorkel',
  category: 'Accessories',
  mirrorable: false,
  anchor: { u: 0.3, v: 0.3 },
  conform: 0.03,
  params: [
    cParam('style', 'Head', 'Snorkel', 'round', [['round', 'Round ram head'], ['square', 'Square forward head']]),
    mm('height', 'Height', 'Snorkel', 0.2, 1.4, 0.75, 0.01),
    nParam('rake', 'Pillar rake', 'Snorkel', 0, 55, 1, 28, { unit: '°' }),
    mm('tuck', 'Tuck-in at the top', 'Snorkel', 0, 0.25, 0.04, 0.005),
    mm('radius', 'Pipe radius', 'Snorkel', 0.015, 0.07, 0.036, 0.001),
    cParam('finish', 'Finish', 'Snorkel', 'black', [['black', 'Black'], ['body', 'Body colour']])
  ],
  make(k, v) {
    const H = n(v, 'height'),
      r = n(v, 'radius'),
      tuck = n(v, 'tuck');
    const dyTop = H * Math.tan(n(v, 'rake') * RAD);
    const sx = r + 0.012; // stand-off of the pipe axis from the skin
    const m = k.m(paintOrBlack(s(v, 'finish')));
    const dark = k.m('trim_black');
    // pipe centreline, local x runs DOWN so "up the pillar" is -x
    const at = (t: number): V3 => [-H * t, dyTop * t, sx - tuck * t * t];
    const up: V3 = [-1, dyTop / H, 0];
    const ul = Math.hypot(up[0], up[1]);
    const u: V3 = [up[0] / ul, up[1] / ul, 0];
    const top = at(1);
    const path: V3[] = [[0.04, 0, 0.0], [0.0, 0, sx * 0.8]];
    for (let i = 1; i <= 8; i++) path.push(at((i / 8) * 0.9));
    // quadratic bend from "up" into "forward" (-y)
    const A = at(0.9),
      C: V3 = [top[0] - u[0] * 0.0, top[1] - 0.11, top[2]];
    for (let i = 1; i <= 5; i++) {
      const t = i / 5;
      path.push([(1 - t) ** 2 * A[0] + 2 * t * (1 - t) * (top[0] - u[0] * 0.02) + t * t * C[0], (1 - t) ** 2 * A[1] + 2 * t * (1 - t) * (top[1] - u[1] * 0.02) + t * t * C[1], (1 - t) ** 2 * A[2] + 2 * t * (1 - t) * top[2] + t * t * C[2]]);
    }
    const square = s(v, 'style') === 'square';
    const sec = square ? rectSection(r * 1.9, r * 1.9, r * 0.35) : circleSection(r, 10);
    sweep(m, framesAlong(path), sec, { caps: false });
    // base: intake flange on the fender
    slabInto(dark, 0, 0.0, -0.008, 0.055, 0.07, 0.02, 3.5, 0.008);
    // head
    k.at(FWD(C), () => {
      const mouth = k.m('carbon');
      if (square) {
        slabInto(m, 0, 0, 0, r * 1.45, r * 1.25, 0.075, 4, 0.01);
        slabInto(mouth, 0, 0, 0.0745, r * 1.15, r * 0.95, 0.004, 4, 0.002);
      } else {
        lathe(m, [[r, 0], [r * 1.05, 0.02], [r * 1.7, 0.075], [r * 1.72, 0.095], [r * 1.55, 0.095]], { n: 20 });
        lathe(mouth, [[r * 1.55, 0.093], [0, 0.093]], { n: 20 });
      }
    });
    // brackets from the pipe back to the body
    for (const t of [0.3, 0.62]) {
      const p = at(t);
      bar(dark, [p[0], p[1], p[2] * 0.9], [p[0], p[1], -0.006], 0.008, 6);
    }
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Spare wheel carrier (tail frame)

export const spare_wheel = defFixture({
  id: 'spare_wheel',
  label: 'Spare wheel carrier',
  category: 'Accessories',
  mirrorable: false,
  anchor: { u: 0.99, v: 0.0 },
  conform: 0.1,
  params: [
    mm('radius', 'Tyre radius', 'Spare wheel', 0.2, 0.5, 0.33, 0.005),
    mm('width', 'Tyre width', 'Spare wheel', 0.1, 0.35, 0.21, 0.005),
    mm('standoff', 'Stand-off from the tail', 'Spare wheel', 0.02, 0.15, 0.06, 0.005),
    cParam('cover', 'Cover', 'Spare wheel', 'none', [['none', 'Exposed tyre'], ['paint', 'Soft cover, body colour'], ['black', 'Soft cover, black']])
  ],
  make(k, v) {
    const R = n(v, 'radius'),
      W = n(v, 'width'),
      z0 = n(v, 'standoff'),
      z1 = z0 + W;
    const Ri = R * 0.6;
    const tyre = k.m('rubber_tire');
    // sidewall -> shoulder -> tread -> shoulder -> sidewall -> bore
    lathe(tyre, [[Ri, z0], [R * 0.9, z0 + 0.004], [R * 0.985, z0 + W * 0.12], [R, z0 + W * 0.3], [R, z1 - W * 0.3], [R * 0.985, z1 - W * 0.12], [R * 0.9, z1 - 0.004], [Ri, z1], [Ri, z0]], { n: 36 });
    if (s(v, 'cover') === 'none') {
      lathe(k.m('rim'), [[Ri * 1.02, z1 - 0.004], [Ri * 0.88, z1 - 0.03], [Ri * 0.3, z1 - 0.034], [0, z1 - 0.034]], { n: 28 });
      lathe(k.m('rim'), [[Ri * 1.04, z1 - 0.004], [Ri * 1.04, z1 - 0.0], [Ri * 1.0, z1 + 0.002], [Ri * 0.97, z1 - 0.004]], { n: 28 });
      const ch = k.m('trim_chrome');
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * PI2;
        ch.at(mTrans(Math.cos(a) * Ri * 0.46, Math.sin(a) * Ri * 0.46, z1 - 0.034), () => lathe(ch, [[0.012, 0], [0.012, 0.012], [0.007, 0.016], [0, 0.016]], { n: 8 }));
      }
      lathe(ch, [[Ri * 0.2, z1 - 0.034], [Ri * 0.2, z1 - 0.02], [Ri * 0.14, z1 - 0.014], [0, z1 - 0.014]], { n: 16 });
    } else {
      const cv = k.m(paintOrBlack(s(v, 'cover')));
      lathe(cv, [[R * 1.012, z0 + W * 0.2], [R * 1.018, z1 - 0.01], [R * 0.99, z1 + 0.012], [R * 0.7, z1 + 0.026], [R * 0.3, z1 + 0.03], [0, z1 + 0.03]], { n: 36 });
      lathe(cv, [[R * 1.012, z0 + W * 0.2], [R * 1.012, z0 + W * 0.02]], { n: 36 });
      // strap seam / hem
      lathe(k.m('trim_black'), [[R * 1.014, z1 - 0.026], [R * 1.026, z1 - 0.022], [R * 1.026, z1 - 0.012], [R * 1.014, z1 - 0.008]], { n: 36 });
    }
    // swing-arm hub and mounting plate on the tail
    const dark = k.m('trim_black');
    slabInto(dark, 0, 0, -0.012, 0.09, 0.09, z0 + 0.012, 3.5, 0.012);
    bar(k.m('metal_bare'), [0, 0, z0 - 0.002], [0, 0, z0 + 0.02], 0.03, 10);
    for (const sx of [-1, 1]) bar(dark, [sx * 0.07, -R * 0.55, -0.006], [sx * 0.07, -R * 0.55, z0 + W * 0.3], 0.011, 6);
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Tow hitch (tail frame, anchor at the underside of the rear bumper)

export const tow_hitch = defFixture({
  id: 'tow_hitch',
  label: 'Tow hitch',
  category: 'Accessories',
  mirrorable: false,
  anchor: { u: 0.995, v: 0.0 },
  conform: 0,
  params: [
    cParam('style', 'Style', 'Hitch', 'ball', [['ball', 'Ball hitch'], ['receiver', 'Square receiver']]),
    mm('reach', 'Reach behind the bumper', 'Hitch', 0.08, 0.4, 0.2, 0.005),
    mm('beam', 'Cross-beam width', 'Hitch', 0.15, 0.8, 0.34, 0.01),
    mm('ball', 'Ball radius', 'Hitch', 0.015, 0.04, 0.025, 0.001)
  ],
  make(k, v) {
    const L = n(v, 'reach'),
      B = n(v, 'beam'),
      rb = n(v, 'ball');
    const dark = k.m('trim_black'),
      steel = k.m('metal_bare');
    const yc = -0.045; // receiver axis, just under the bumper edge
    boxC(dark, [0, yc, -0.02], [B, 0.07, 0.05]);
    for (const sx of [-1, 1]) boxC(dark, [sx * B * 0.5, yc + 0.0, 0.0], [0.012, 0.09, 0.06]);
    boxC(dark, [0, yc, (L - 0.07) / 2 - 0.03], [0.055, 0.055, L + 0.07]);
    if (s(v, 'style') === 'receiver') {
      // open square mouth with a hitch pin and clip
      boxC(k.m('carbon'), [0, yc, L + 0.0005], [0.036, 0.036, 0.002]);
      boxC(dark, [0, yc, L - 0.002], [0.062, 0.062, 0.012]);
      bar(steel, [-0.045, yc, L - 0.04], [0.045, yc, L - 0.04], 0.0065, 8);
      k.m('trim_chrome').at(mTrans(0.052, yc, L - 0.04), () => bar(k.m('trim_chrome'), [0, 0, 0], [0, -0.03, 0.0], 0.0025, 5));
      return;
    }
    // ball mount: shank plate above the receiver, neck and ball
    const bx = L - 0.045;
    boxC(dark, [0, yc + 0.04, bx], [0.075, 0.012, 0.11]);
    k.at(UP([0, yc + 0.046, bx]), () => {
      lathe(steel, [[0.026, 0], [0.026, 0.006], [0.012, 0.008], [0.011, 0.024]], { n: 14 });
      const ch = k.m('trim_chrome');
      const prof: P2[] = [[0.011, 0.024]];
      const ctr = 0.024 + rb * 0.9;
      for (let i = 0; i <= 10; i++) {
        const a = -Math.PI / 2 + 0.35 + (i / 10) * (Math.PI - 0.35);
        prof.push([Math.max(0, rb * Math.cos(a)), ctr + rb * Math.sin(a)]);
      }
      lathe(ch, prof, { n: 18 });
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Rear ladder (tail frame, bottom at the anchor, rails run up the tail)

export const rear_ladder = defFixture({
  id: 'rear_ladder',
  label: 'Rear ladder',
  category: 'Accessories',
  mirrorable: false,
  anchor: { u: 0.99, v: 0.0 },
  conform: 0.12,
  params: [
    mm('height', 'Height', 'Ladder', 0.3, 1.9, 0.9, 0.01),
    mm('width', 'Width', 'Ladder', 0.2, 0.8, 0.38, 0.01),
    nParam('rungs', 'Rungs', 'Ladder', 2, 12, 1, 6),
    cParam('finish', 'Finish', 'Ladder', 'black', FINISH_OPTS.slice(0, 2))
  ],
  make(k, v) {
    const H = n(v, 'height'),
      W = n(v, 'width'),
      c = Math.round(n(v, 'rungs'));
    const m = k.m(trimMat(s(v, 'finish')));
    const sx = 0.05; // rail axis stand-off
    for (const x of [-W / 2, W / 2]) {
      const steps = Math.max(2, Math.round(H / 0.1));
      tube(m, Array.from({ length: steps + 1 }, (_, i): V3 => [x, (H * i) / steps, sx]), 0.014, 8);
    }
    for (let i = 0; i < c; i++) {
      const y = 0.06 + ((H - 0.12) * i) / Math.max(1, c - 1);
      bar(m, [-W / 2, y, sx], [W / 2, y, sx], 0.0105, 7);
    }
    const dark = k.m('trim_black');
    for (const y of [0.0, H * 0.5, H]) for (const x of [-W / 2, W / 2]) bar(dark, [x, y, sx], [x, y, -0.008], 0.009, 6);
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Roof box (roof frame, centred on the anchor)

export const roof_box = defFixture({
  id: 'roof_box',
  label: 'Roof box',
  category: 'Accessories',
  mirrorable: false,
  anchor: { u: 0.5, v: 0.5 },
  conform: 0.1,
  params: [
    mm('length', 'Length', 'Roof box', 0.5, 2.6, 1.5, 0.05),
    mm('width', 'Width', 'Roof box', 0.3, 1.4, 0.7, 0.01),
    mm('height', 'Height', 'Roof box', 0.1, 0.6, 0.28, 0.01),
    mm('clearance', 'Clearance', 'Roof box', 0.02, 0.12, 0.045, 0.005),
    cParam('material', 'Material', 'Roof box', 'black', [['black', 'Black'], ['paint', 'Body colour']])
  ],
  make(k, v) {
    const L = n(v, 'length'),
      W = n(v, 'width') / 2,
      H = n(v, 'height'),
      c = n(v, 'clearance');
    const mat = paintOrBlack(s(v, 'material'));
    const mb = k.m(mat);
    const N = 16,
      M = 28;
    const rows: V3[][] = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const e = Math.abs(2 * t - 1);
      const plan = Math.sqrt(Math.max(0, 1 - Math.pow(e, 2.6)));
      const hw = Math.max(0.05, W * (0.4 + 0.6 * plan) * plan ** 0.4);
      const g = Math.sin(Math.PI * Math.pow(t, 0.78));
      const h = Math.max(0.045, H * (0.2 + 0.8 * Math.pow(g, 0.55)) * (0.35 + 0.65 * plan));
      const y = -L / 2 + t * L;
      const row: V3[] = [];
      for (let j = 0; j < M; j++) {
        const a = (j / M) * PI2;
        const co = Math.cos(a),
          si = Math.sin(a);
        row.push([hw * Math.sign(co) * Math.pow(Math.abs(co), 2 / 3.2), y, c + h / 2 + (h / 2) * Math.sign(si) * Math.pow(Math.abs(si), 2 / 2.6)]);
      }
      rows.push(row);
    }
    mb.grid(rows, { closedJ: true, flip: true });
    mb.cap(rows[0], true);
    mb.cap(rows[N], false);
    const dark = k.m('trim_black');
    // mounting feet and cross bars
    for (const y of [-L * 0.26, L * 0.2]) {
      bar(dark, [-W * 0.62, y, -0.01], [-W * 0.62, y, c + 0.02], 0.014, 6);
      bar(dark, [W * 0.62, y, -0.01], [W * 0.62, y, c + 0.02], 0.014, 6);
      bar(dark, [-W * 0.7, y, c * 0.8], [W * 0.7, y, c * 0.8], 0.012, 6);
    }
    if (mat === 'paint') {
      // lid seam along the widest line
      for (const sx of [-1, 1]) {
        const path: V3[] = [];
        for (let i = 1; i < N; i++) {
          const r = rows[i];
          const p = r[sx > 0 ? 0 : M / 2];
          path.push([p[0] * 1.002, p[1], p[2]]);
        }
        tube(dark, path, 0.0022, 4);
      }
    }
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Roof rails (one rail, mounted as a mirrored pair along the roof edges)

export const roof_rails = defFixture({
  id: 'roof_rails',
  label: 'Roof rails',
  category: 'Accessories',
  mirrorable: true,
  anchor: { u: 0.5, v: 0.4 },
  conform: 0.08,
  params: [
    mm('length', 'Length', 'Roof rails', 0.3, 2.6, 1.2, 0.05),
    mm('clearance', 'Clearance', 'Roof rails', 0.012, 0.08, 0.03, 0.002),
    mm('radius', 'Rail radius', 'Roof rails', 0.008, 0.03, 0.0145, 0.0005),
    cParam('finish', 'Finish', 'Roof rails', 'black', [['black', 'Black'], ['chrome', 'Silver']])
  ],
  make(k, v) {
    const L = n(v, 'length'),
      c = n(v, 'clearance'),
      r = n(v, 'radius');
    const m = k.m(s(v, 'finish') === 'chrome' ? 'trim_chrome' : 'trim_black');
    const steps = Math.max(4, Math.round(L / 0.12));
    const path: V3[] = [[0, -L / 2, -0.004], [0, -L / 2 + 0.012, c * 0.55]];
    for (let i = 0; i <= steps; i++) path.push([0, lerp(-L / 2 + 0.035, L / 2 - 0.035, i / steps), c]);
    path.push([0, L / 2 - 0.012, c * 0.55], [0, L / 2, -0.004]);
    tube(m, path, r, 8, { caps: true });
    const dark = k.m('trim_black');
    for (const t of [0.04, 0.34, 0.66, 0.96]) {
      const y = lerp(-L / 2, L / 2, t);
      slabInto(dark, 0, y, -0.006, 0.014, 0.022, c + 0.006, 3, 0.004);
    }
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Fuel filler flap (flank frame)

export const fuel_filler = defFixture({
  id: 'fuel_filler',
  label: 'Fuel filler cap',
  category: 'Details',
  mirrorable: true,
  anchor: { u: 0.8, v: 0.3 },
  conform: 0.03,
  params: [
    cParam('shape', 'Flap', 'Fuel filler', 'round', [['round', 'Round'], ['square', 'Square']]),
    mm('size', 'Size', 'Fuel filler', 0.05, 0.22, 0.11, 0.005),
    cParam('finish', 'Flap finish', 'Fuel filler', 'body', FINISH_OPTS),
    bParam('cap', 'Show the open cap ring', 'Fuel filler', false)
  ],
  make(k, v) {
    const sz = n(v, 'size') / 2;
    const round = s(v, 'shape') === 'round';
    const p = round ? 2 : 4;
    const fil = round ? sz * 0.5 : sz * 0.22;
    slabInto(k.m('trim_black'), 0, 0, -0.01, sz + 0.007, sz + 0.007, 0.012, p, 0.002);
    slabInto(k.m(trimMat(s(v, 'finish'))), 0, 0, 0.0, sz, sz, 0.007, p, Math.min(fil, 0.006));
    // hinge on the front edge, pull dimple on the rear edge
    boxC(k.m('trim_black'), [0, -sz - 0.003, 0.004], [sz * 0.5, 0.008, 0.008]);
    boxC(k.m('trim_black'), [0, sz * 0.78, 0.0075], [sz * 0.34, 0.012, 0.003]);
    if (bv(v, 'cap')) {
      // fuel cap resting in a recess (flap shown flush; this adds the cap ring around the flap edge)
      k.m('trim_chrome').at(mTrans(0, 0, 0.007), () => lathe(k.m('trim_chrome'), [[sz * 0.42, 0], [sz * 0.45, 0.003], [sz * 0.34, 0.006], [sz * 0.1, 0.006]], { n: 20 }));
    }
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Window wind deflectors / rain guards (flank frame, hang from the anchor down over the glass)

export const wind_deflector = defFixture({
  id: 'wind_deflector',
  label: 'Window wind deflector',
  category: 'Details',
  mirrorable: true,
  anchor: { u: 0.4, v: 0.3 },
  conform: 0.02,
  params: [
    mm('length', 'Length', 'Deflector', 0.2, 1.1, 0.6, 0.01),
    mm('height', 'Height', 'Deflector', 0.03, 0.12, 0.05, 0.005),
    mm('reach', 'Protrusion at the lower edge', 'Deflector', 0.01, 0.07, 0.03, 0.002),
    nParam('pitch', 'Slope along the window top', 'Deflector', -45, 45, 0.5, 0, { unit: '°' }),
    cParam('edge', 'Lower edge trim', 'Deflector', 'none', [['none', 'None'], ['chrome', 'Chrome'], ['black', 'Black']])
  ],
  make(k, v) {
    const L = n(v, 'length'),
      H = n(v, 'height'),
      D = n(v, 'reach');
    const t = 0.005,
      z0 = 0.012,
      rise = 0.012;
    // section in (x down, z out): standing ~12 mm off the glass at the top, kicking out at the lower edge
    const poly: P2[] = [[-rise, z0], [H, z0 + D], [H + 0.002, z0 + D + t], [-rise, z0 + t + 0.004]];
    const smoke = k.m('glass_tinted');
    const dark = k.m('trim_black');
    k.at(mRotZ(n(v, 'pitch') * RAD), () => {
      extrudeXZ(smoke, poly, -L / 2, L / 2);
      // black top rail against the door frame and end tabs
      boxC(dark, [-rise + 0.004, 0, z0 + 0.003], [0.01, L, 0.008]);
      for (const sy of [-1, 1]) boxC(dark, [H * 0.4, sy * (L / 2 - 0.004), z0 + D * 0.4 + 0.003], [H + rise, 0.008, 0.01]);
      const e = s(v, 'edge');
      bar(k.m(e === 'chrome' ? 'trim_chrome' : 'trim_black'), [H + 0.002, -L / 2, z0 + D + t], [H + 0.002, L / 2, z0 + D + t], 0.0035, 5);
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Hood pins (hood frame, one pin; installed as a mirrored pair)

export const hood_pin = defFixture({
  id: 'hood_pin',
  label: 'Hood pin',
  category: 'Details',
  mirrorable: true,
  anchor: { u: 0.1, v: 0.4 },
  conform: 0.02,
  params: [
    cParam('style', 'Style', 'Hood pin', 'pin', [['pin', 'Pin with lanyard clip'], ['flip', 'Flip-over latch']]),
    mm('height', 'Pin height', 'Hood pin', 0.015, 0.08, 0.035, 0.001),
    cParam('finish', 'Finish', 'Hood pin', 'chrome', FINISH_OPTS.slice(0, 2))
  ],
  make(k, v) {
    const h = n(v, 'height');
    const m = k.m(trimMat(s(v, 'finish')));
    lathe(k.m('trim_black'), [[0.026, -0.004], [0.026, 0.003], [0.02, 0.005], [0, 0.005]], { n: 18 });
    lathe(m, [[0.0075, 0.004], [0.0075, h], [0.0105, h], [0.0105, h + 0.008], [0.0, h + 0.008]], { n: 14 });
    if (s(v, 'style') === 'flip') {
      // bar folds over the top of the pin
      boxC(m, [0.02, 0, h + 0.014], [0.07, 0.012, 0.006]);
      bar(m, [-0.015, 0, h + 0.014], [-0.015, 0, 0.01], 0.004, 6);
    } else {
      // R-clip wire and lanyard loop
      const loop: V3[] = Array.from({ length: 14 }, (_, i): V3 => [0.0, 0.016 * Math.cos((i / 14) * PI2), h * 0.62 + 0.016 * Math.sin((i / 14) * PI2)]);
      tube(k.m('metal_bare'), loop, 0.0016, 4, { closed: true });
      tube(k.m('metal_bare'), [[0, 0.015, h * 0.62], [0.025, 0.03, 0.01], [0.04, 0.035, 0.004]], 0.0016, 4);
    }
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Auxiliary lights

export const driving_pod = defFixture({
  id: 'driving_pod',
  label: 'Driving light pod',
  category: 'Lights',
  mirrorable: true,
  anchor: { u: 0.01, v: 0.12 },
  conform: 0.02,
  params: [
    mm('size', 'Diameter', 'Driving light', 0.05, 0.28, 0.12, 0.005),
    mm('depth', 'Depth', 'Driving light', 0.03, 0.14, 0.075, 0.005),
    cParam('bezel', 'Housing', 'Driving light', 'chrome', [['black', 'Black'], ['chrome', 'Chrome']]),
    bParam('bracket', 'Mounting bracket', 'Driving light', true)
  ],
  make(k, v) {
    const r = n(v, 'size') / 2,
      D = n(v, 'depth');
    const bz: MaterialId = s(v, 'bezel') === 'chrome' ? 'trim_chrome' : 'trim_black';
    // cylindrical pod: barrel + bezel/lens, axis +Z out of the car
    lathe(k.m(bz), [[r * 0.96, -0.02], [r * 0.96, D * 0.8], [r * 1.03, D * 0.86], [r * 1.03, D * 0.97], [r * 0.9, D]], { n: 28 });
    lathe(k.m('trim_black'), [[r * 0.9, D], [r * 0.82, D * 0.98]], { n: 28 });
    lathe(k.m('trim_chrome'), [[r * 0.82, D * 0.98], [r * 0.4, D * 0.7], [0, D * 0.66]], { n: 28 });
    lathe(k.m('light_fog'), [[r * 0.8, D * 0.97], [r * 0.7, D * 1.0], [r * 0.4, D * 1.03], [0, D * 1.04]], { n: 28 });
    lathe(k.m('trim_black'), [[r * 0.6, -0.02], [0, -0.02]], { n: 20 });
    if (bv(v, 'bracket')) {
      const dark = k.m('trim_black');
      slabInto(dark, 0, -r * 0.5, -0.016, r * 0.55, 0.012, 0.016, 4, 0.004);
      bar(dark, [0, -r * 0.5, 0.0], [0, -r * 0.92, D * 0.4], 0.008, 6);
    }
  }
});

export const ditch_light = defFixture({
  id: 'ditch_light',
  label: 'Ditch light',
  category: 'Lights',
  mirrorable: true,
  anchor: { u: 0.25, v: 0.3 },
  conform: 0.02,
  params: [
    cParam('style', 'Style', 'Ditch light', 'round', [['round', 'Round'], ['square', 'Square']]),
    mm('size', 'Size', 'Ditch light', 0.03, 0.12, 0.06, 0.005),
    cParam('bezel', 'Housing', 'Ditch light', 'black', [['black', 'Black'], ['chrome', 'Chrome']])
  ],
  make(k, v) {
    const sz = n(v, 'size');
    const bz: MaterialId = s(v, 'bezel') === 'chrome' ? 'trim_chrome' : 'trim_black';
    const dark = k.m('trim_black');
    // bracket at the hood hinge / A-pillar base, lamp aims forwards
    slabInto(dark, 0, 0.0, -0.008, 0.03, 0.026, 0.012, 3.5, 0.005);
    bar(dark, [0, 0.012, 0.0], [0, 0.0, sz * 0.5 + 0.012], 0.006, 6);
    k.at(FWD([0, -0.012, sz * 0.5 + 0.018]), () => {
      if (s(v, 'style') === 'square') rectLamp(k, sz * 0.5, sz * 0.4, bz, 'light_fog', 0.036, 4);
      else roundLamp(k, sz / 2, bz, 'light_fog', 0.036);
    });
  }
});

export const UTILITY_TYPES: FixtureType[] = [snorkel, spare_wheel, tow_hitch, rear_ladder, roof_box, roof_rails, fuel_filler, wind_deflector, hood_pin, driving_pod, ditch_light];
