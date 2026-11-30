/**
 * Modern exterior parts: LED light strips and DRL signatures (front and rear), illuminated badges, lidar / sensor
 * pods and panoramic glass roof panels. Lamps use the shared light_* materials, so they glow in the viewport and
 * export to BeamNG exactly like the existing headlights and taillights.
 *
 * Frames: end-face parts (strip, badge): +Z out of the car, +Y up, +X across. Roof parts: +Z up, +X right, +Y rearwards.
 */
import type { MaterialId } from '../core/mesh';
import { boxC, extrude, lathe, sweep, type P2, type V3 } from './geom';
import { bParam, cParam, defFixture, mm, n, nParam, s, b as bv, slabInto, type FixtureType } from './fixture-lib';

const TONES: [string, string][] = [['white', 'White'], ['red', 'Red'], ['amber', 'Amber']];
const toneMat = (t: string): MaterialId => (t === 'red' ? 'light_tail' : t === 'amber' ? 'light_indicator' : 'light_head');

export const light_strip = defFixture({
  id: 'light_strip',
  label: 'LED light strip',
  category: 'Lights',
  mirrorable: true,
  anchor: { u: 0.003, v: 0.1 },
  conform: 0.08,
  params: [
    cParam('style', 'Style', 'Light strip', 'bar', [['bar', 'Segmented bar'], ['blade', 'Tapered DRL blade'], ['signature', 'DRL signature (hooked)'], ['wrap', 'Slim wrap tail light']]),
    mm('length', 'Length', 'Light strip', 0.06, 1.8, 0.7, 0.01),
    mm('height', 'Height', 'Light strip', 0.008, 0.08, 0.018, 0.001),
    nParam('segments', 'Segments', 'Light strip', 1, 30, 1, 14, { visible: (v) => v.style === 'bar' }),
    mm('hook', 'Hook drop', 'Light strip', 0.01, 0.12, 0.04, 0.005),
    cParam('tone', 'Colour', 'Light strip', 'white', TONES)
  ],
  make(k, v) {
    const L = n(v, 'length'), H = n(v, 'height'), lens = toneMat(s(v, 'tone')), style = s(v, 'style');
    const hs = k.m('trim_black'), ls = k.m(lens);
    if (style === 'bar') {
      slabInto(hs, 0, 0, -0.008, L / 2 + 0.006, H / 2 + 0.006, 0.016, 5, H * 0.3);
      const c = Math.max(1, Math.round(n(v, 'segments'))), seg = L / c;
      for (let i = 0; i < c; i++) slabInto(ls, -L / 2 + seg * (i + 0.5), 0, 0.004, Math.max(0.002, seg * (c > 1 ? 0.42 : 0.5)), H / 2, 0.008, 4, H * 0.25);
      return;
    }
    if (style === 'blade' || style === 'wrap') {
      const poly = (g: number): P2[] => style === 'blade'
        ? [[-L / 2 - g, -H / 2 - g], [L / 2 + g, -H * 0.05 - g], [L / 2 + g, H / 2 + g], [-L / 2 - g, H * 0.15 + g]]
        : [[-L / 2 - g, -H * 0.2 - g], [-L * 0.35, -H / 2 - g], [L * 0.35, -H / 2 - g], [L / 2 + g, -H * 0.1 - g], [L / 2 + g, H / 2 + g], [-L / 2 - g, H * 0.2 + g]];
      extrude(hs, poly(0.005), -0.008, 0.006);
      extrude(ls, poly(0), 0.004, 0.012);
      return;
    }
    // signature: horizontal strip with a downward hook at the outboard (+x) end
    const hook = n(v, 'hook'), t = H;
    slabInto(hs, 0, 0, -0.008, L / 2 + 0.006, H / 2 + 0.006, 0.016, 5, H * 0.3);
    slabInto(hs, L / 2 - t / 2, -hook / 2, -0.008, t / 2 + 0.006, hook / 2 + H / 2 + 0.006, 0.016, 5, t * 0.3);
    slabInto(ls, 0, 0, 0.004, L / 2, H / 2, 0.008, 4, H * 0.25);
    slabInto(ls, L / 2 - t / 2, -hook / 2, 0.004, t / 2, hook / 2 + H / 2, 0.008, 4, t * 0.25);
  }
});

export const illum_badge = defFixture({
  id: 'illum_badge',
  label: 'Illuminated badge',
  category: 'Details',
  mirrorable: false,
  anchor: { u: 0.003, v: 0.1 },
  conform: 0.04,
  params: [
    cParam('shape', 'Shape', 'Badge', 'ring', [['ring', 'Ring'], ['disc', 'Disc'], ['bar', 'Bar']]),
    mm('size', 'Size', 'Badge', 0.04, 0.3, 0.09, 0.005),
    cParam('tone', 'Colour', 'Badge', 'white', TONES)
  ],
  make(k, v) {
    const R = n(v, 'size') / 2, lens = toneMat(s(v, 'tone')), shape = s(v, 'shape');
    const ch = k.m('trim_chrome'), ls = k.m(lens);
    if (shape === 'bar') {
      slabInto(k.m('trim_black'), 0, 0, -0.006, R * 2 + 0.01, R * 0.16 + 0.005, 0.014, 5, R * 0.05);
      slabInto(ls, 0, 0, 0.004, R * 2, R * 0.16, 0.007, 4, R * 0.04);
      return;
    }
    lathe(ch, [[R, -0.006], [R, 0.012], [R * 0.86, 0.014], [R * 0.84, 0.004], [R * 0.84, -0.006]], { n: 36, closedI: true });
    if (shape === 'ring') lathe(ls, [[R * 0.84, 0.004], [R * 0.84, 0.009], [R * 0.58, 0.009], [R * 0.58, 0.004]], { n: 36, closedI: true });
    else lathe(ls, [[0, 0.004], [R * 0.84, 0.004], [R * 0.84, 0.009], [0, 0.011]], { n: 36 });
    if (shape === 'ring') lathe(k.m('trim_black'), [[0, 0.002], [R * 0.58, 0.002], [R * 0.58, 0.007], [0, 0.007]], { n: 36 });
  }
});

export const sensor_pod = defFixture({
  id: 'sensor_pod',
  label: 'Lidar / sensor pod',
  category: 'Accessories',
  mirrorable: false,
  anchor: { u: 0.3, v: 0.5 },
  conform: 0.02,
  params: [
    mm('radius', 'Radius', 'Sensor pod', 0.03, 0.16, 0.07, 0.005),
    mm('height', 'Height', 'Sensor pod', 0.04, 0.3, 0.1, 0.005),
    cParam('style', 'Style', 'Sensor pod', 'lidar', [['lidar', 'Spinning lidar'], ['dome', 'Low sensor dome']]),
    bParam('glow', 'Status light', 'Sensor pod', true)
  ],
  make(k, v) {
    const R = n(v, 'radius'), H = n(v, 'height'), lidar = s(v, 'style') === 'lidar';
    const bm = k.m('trim_black');
    lathe(bm, [[R * 1.25, -0.01], [R * 1.25, 0.012], [R * 0.95, 0.022], [R * 0.95, H * 0.3], [0, H * 0.3]], { n: 32 });
    if (lidar) {
      lathe(k.m('glass_tinted_optical'), [[0, H * 0.3], [R, H * 0.3], [R, H * 0.78], [0, H * 0.78]], { n: 32 });
      lathe(bm, [[R * 1.04, H * 0.78], [R * 1.04, H * 0.86], [R * 0.82, H], [0, H]], { n: 32 });
    } else lathe(k.m('glass_tinted_optical'), [[R * 0.95, H * 0.3], [R * 0.8, H * 0.7], [R * 0.4, H * 0.95], [0, H]], { n: 32 });
    if (bv(v, 'glow')) boxC(k.m('light_indicator'), [R * 1.05, 0, H * 0.18], [0.008, 0.02, 0.008]);
  }
});

export const glass_roof = defFixture({
  id: 'glass_roof',
  label: 'Panoramic glass roof',
  category: 'Accessories',
  mirrorable: false,
  anchor: { u: 0.5, v: 0.5 },
  conform: 0.06,
  params: [
    mm('width', 'Width', 'Glass roof', 0.3, 1.6, 0.9, 0.01),
    mm('length', 'Length', 'Glass roof', 0.3, 2.6, 1.0, 0.01),
    mm('thickness', 'Thickness', 'Glass roof', 0.006, 0.04, 0.014, 0.001),
    bParam('frame', 'Black surround', 'Glass roof', true)
  ],
  make(k, v) {
    const W = n(v, 'width'), L = n(v, 'length'), T = n(v, 'thickness');
    // Densely subdivided so the panel can bend to the roof camber.
    const strip = (w: number, t: number, z: number, mat: MaterialId, l: number): void => {
      const m = k.m(mat), nx = Math.max(6, Math.ceil(w / 0.05)), ny = Math.max(6, Math.ceil(l / 0.06));
      const top: P2[] = [], bot: P2[] = [];
      for (let i = 0; i <= nx; i++) { const x = w / 2 - (w * i) / nx; top.push([x, t / 2]); bot.push([-x, -t / 2]); }
      const ring: P2[] = [...top, ...bot.slice(0, -1).concat([[w / 2, -t / 2]])];
      // CCW ring in (a,b): right edge up, top right-to-left, left edge down, bottom left-to-right
      const frames = Array.from({ length: ny + 1 }, (_, j) => ({ p: [0, -l / 2 + (l * j) / ny, z] as V3, a: [-1, 0, 0] as V3, b: [0, 0, 1] as V3 }));
      sweep(m, frames, ring);
    };
    if (bv(v, 'frame')) strip(W + 0.05, T * 0.9, 0, 'trim_black', L + 0.05);
    strip(W, T, T * 0.55, 'glass_tinted_optical', L);
  }
});

export const MODERN_TYPES: FixtureType[] = [light_strip, illum_badge, sensor_pod, glass_roof];
