import { housingParams, makeHousingLamps } from './lamp-housing';
/** Lights: headlights, taillights, indicators, fog / reverse lights, third brake light. */
import { Kit, boxC, extrude, lathe, mRotX, mRotY, mTrans, mmul, type P2 } from './geom';
import { bParam, cParam, defFixture, mm, n, nParam, roundLamp, rectLamp, s, b as bv, slabInto, type FixtureType } from './fixture-lib';
import type { MaterialId } from '../core/mesh';

const bezelMat = (c: string): MaterialId => (c === 'black' ? 'trim_black' : 'trim_chrome');

export const headlight = defFixture({
  id: 'headlight',
  label: 'Headlight',
  category: 'Lights',
  mirrorable: true,
  anchor: { u: 0.012, v: 0.3 },
  conform: 0.02,
  params: [
    ...housingParams(),
    cParam('style', 'Style', 'Headlight', 'rectangular', [['round', 'Round'], ['rectangular', 'Rectangular'], ['projector', 'Projector cluster'], ['led_strip', 'Slim LED strip'], ['popup', 'Pop-up'], ['twin_round', 'Twin round'], ['triple_round', 'Triple round cluster'], ['quad_round', 'Quad round'], ['slot', 'Hidden slot'], ['wedge', 'Angular wedge']]),
    mm('width', 'Width', 'Headlight', 0.06, 0.8, 0.3, 0.005),
    mm('height', 'Height', 'Headlight', 0.02, 0.4, 0.11, 0.005),
    cParam('bezel', 'Bezel', 'Headlight', 'black', [['black', 'Black'], ['chrome', 'Chrome']]),
    nParam('popAngle', 'Pop-up angle', 'Headlight', 0, 90, 1, 70, { unit: '°', visible: (v) => v.style === 'popup' }),
    bParam('overGrille', 'Mount over grille (stand-off)', 'Headlight', false),
    bParam('drl', 'Daytime running strip', 'Headlight', true),
    bParam('indicator', 'Integrated indicator', 'Headlight', false)
  ],
  make(k, v) {
    if (v.housing === true) { makeHousingLamps(k, v, false); return; }
    const w = n(v, 'width'),
      h = n(v, 'height');
    const bz = bezelMat(s(v, 'bezel'));
    switch (s(v, 'style')) {
      case 'round':
        roundLamp(k, Math.min(w, Math.max(h, w * 0.5)) / 2, bz, 'light_head');
        break;
      case 'twin_round': {
        const r = Math.min(w / 4, h / 2) * 0.96;
        for (const sx of [-1, 1]) k.at(mTrans(sx * (w / 2 - r), 0, 0), () => roundLamp(k, r, bz, 'light_head'));
        break;
      }
      case 'triple_round': {
        const poly: P2[] = [[-w / 2, -h * 0.32], [w * 0.4, -h / 2], [w / 2, -h * 0.25], [w * 0.46, h * 0.38], [-w * 0.4, h / 2], [-w / 2, h * 0.25]];
        extrude(k.m(bz), poly, -0.012, 0.012);
        extrude(k.m('glass'), poly.map(([x, y]): P2 => [x * 0.96, y * 0.9]), 0.012, 0.016);
        const r = Math.min(w / 6.5, h * 0.42);
        for (const i of [-1, 0, 1]) k.at(mTrans(i * (w - 2.2 * r) / 2, -i * h * 0.05, 0.018), () => roundLamp(k, r, bz, 'light_head', 0.032));
        break;
      }
      case 'quad_round': {
        const r = Math.min(w / 4, h / 4) * 0.94;
        for (const sx of [-1, 1]) for (const sy of [-1, 1]) k.at(mTrans(sx * (w / 2 - r), sy * (h / 2 - r), 0), () => roundLamp(k, r, bz, 'light_head', 0.026));
        break;
      }
      case 'slot': {
        slabInto(k.m('trim_black'), 0, 0, -0.012, w / 2, h / 2, 0.022, 6, 0.006);
        slabInto(k.m('light_head'), 0, h * 0.12, 0.004, w / 2 - 0.02, Math.min(0.016, h * 0.12), 0.014, 6, 0.005);
        slabInto(k.m('light_head'), 0, -h * 0.18, 0.004, w * 0.3, 0.006, 0.01, 6, 0.003);
        break;
      }
      case 'wedge': {
        const poly: P2[] = [[-w / 2, -h * 0.3], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h * 0.1]];
        extrude(k.m('trim_black'), poly, -0.012, 0.012);
        extrude(k.m('light_head'), poly.map(([x, y]): P2 => [x * 0.9, y * 0.82]), 0.004, 0.02);
        break;
      }
      case 'projector': {
        rectLamp(k, w / 2, h / 2, 'trim_black', 'light_head', 0.03, 6);
        const r = Math.min(h * 0.32, w * 0.22);
        for (const sx of [-0.55, 0.55]) k.m('trim_chrome').at(mTrans(sx * (w / 2 - r * 1.1), 0, 0.018), () => lathe(k.m('trim_chrome'), [[r, 0], [r, 0.008], [r * 0.7, 0.012], [r * 0.7, 0.004]], { n: 24, closedI: true }));
        for (const sx of [-0.55, 0.55]) k.m('light_head').at(mTrans(sx * (w / 2 - r * 1.1), 0, 0.018), () => lathe(k.m('light_head'), [[r * 0.7, 0.008], [r * 0.4, 0.016], [0, 0.019]], { n: 24 }));
        if (bv(v, 'drl')) slabInto(k.m('light_head'), 0, h / 2 - 0.012, 0.02, w / 2 - 0.02, 0.005, 0.014, 4, 0.003);
        break;
      }
      case 'led_strip': {
        const hh = Math.min(h, 0.06) / 2;
        slabInto(k.m('trim_black'), 0, 0, -0.012, w / 2, hh * 1.5, 0.026, 6, 0.005);
        slabInto(k.m('light_head'), 0, 0, 0.006, w / 2 - 0.01, hh * 0.8, 0.016, 6, 0.006);
        break;
      }
      case 'popup': {
        slabInto(k.m('paint'), 0, 0, -0.01, w / 2, h / 2, 0.016, 6, 0.004); // closed cover plate
        const r = Math.min(w, h * 1.4) / 2;
        const a = (n(v, 'popAngle') * Math.PI) / 180;
        k.at(mmul(mTrans(0, r * 0.9, 0.01), mRotX(a)), () => roundLamp(k, r, 'trim_black', 'light_head', 0.045));
        break;
      }
      default: {
        rectLamp(k, w / 2, h / 2, bz, 'light_head', 0.03, 5);
        slabInto(k.m('trim_chrome'), 0, -h * 0.1, 0.014, w * 0.32, h * 0.18, 0.006, 3, 0.002);
        if (bv(v, 'drl')) slabInto(k.m('light_head'), 0, h / 2 - 0.016, 0.026, w / 2 - 0.03, 0.004, 0.006, 3, 0.002);
      }
    }
    if (bv(v, 'indicator')) slabInto(k.m('light_indicator'), 0, -h / 2 + 0.009, 0.032, w / 2 - 0.01, 0.005, 0.008, 4, 0.002);
  }
});

export const taillight = defFixture({
  id: 'taillight',
  label: 'Taillight',
  category: 'Lights',
  mirrorable: true,
  anchor: { u: 0.988, v: 0.3 },
  conform: 0.02,
  params: [
    ...housingParams(),
    cParam('style', 'Style', 'Taillight', 'cluster', [['round', 'Round'], ['twin_round', 'Twin round'], ['strip', 'Strip'], ['bar', 'Full-width bar'], ['cluster', 'Block cluster'], ['rect_segments', '1970s segmented block'], ['round_in_rect', 'Round-in-rectangle'], ['wraparound', 'Wraparound'], ['vertical', 'Vertical stack']]),
    mm('width', 'Width', 'Taillight', 0.04, 1.8, 0.26, 0.005),
    mm('height', 'Height', 'Taillight', 0.02, 0.4, 0.1, 0.005),
    nParam('segments', 'LED segments', 'Taillight', 1, 24, 1, 8, { visible: (v) => v.style === 'bar' || v.style === 'strip' }),
    bParam('reverse', 'Reverse lamp', 'Taillight', true),
    bParam('indicator', 'Indicator lamp', 'Taillight', true)
  ],
  make(k, v) {
    if (v.housing === true) { makeHousingLamps(k, v, true); return; }
    const w = n(v, 'width'),
      h = n(v, 'height');
    switch (s(v, 'style')) {
      case 'round': {
        const r = Math.min(w, h * 2) / 2;
        roundLamp(k, r, 'trim_black', 'light_tail', 0.025);
        if (bv(v, 'reverse')) lathe(k.m('light_reverse'), [[r * 0.3, 0.02], [r * 0.2, 0.027], [0, 0.028]], { n: 16 });
        break;
      }
      case 'twin_round': {
        const r = Math.min(w / 4, h / 2) * 0.96;
        for (const sx of [-1, 1]) k.at(mTrans(sx * (w / 2 - r), 0, 0), () => {
          roundLamp(k, r, 'trim_black', 'light_tail', 0.025);
          lathe(k.m(sx > 0 && bv(v, 'reverse') ? 'light_reverse' : 'light_tail'), [[r * 0.3, 0.02], [r * 0.2, 0.027], [0, 0.028]], { n: 16 });
        });
        break;
      }
      case 'rect_segments':
      case 'wraparound': {
        const mats: MaterialId[] = [bv(v, 'indicator') ? 'light_indicator' : 'light_tail', 'light_tail', bv(v, 'reverse') ? 'light_reverse' : 'light_tail'];
        mats.forEach((mat, i) => {
          const x = (i - 1) * w / 3;
          const wrap = s(v, 'style') === 'wraparound';
          k.at(mmul(mTrans(x, 0, wrap ? -0.045 * (i - 1) ** 2 : 0), mRotY(wrap ? (i - 1) * 0.32 : 0)), () => rectLamp(k, w / 6 - 0.001, h / 2, 'trim_black', mat, 0.032, 6));
        });
        break;
      }
      case 'round_in_rect': {
        rectLamp(k, w / 2, h / 2, 'trim_black', 'glass_tinted', 0.02, 5);
        const r = Math.min(w / 4.6, h * 0.42);
        for (const i of [-1, 1]) k.at(mTrans(i * w * 0.25, 0, 0.02), () => {
          roundLamp(k, r, 'trim_chrome', 'light_tail', 0.028);
          if (i > 0 && bv(v, 'reverse')) lathe(k.m('light_reverse'), [[r * 0.35, 0.028], [0, 0.031]], { n: 20 });
          if (i < 0 && bv(v, 'indicator')) lathe(k.m('light_indicator'), [[r * 0.35, 0.028], [0, 0.031]], { n: 20 });
        });
        break;
      }
      case 'vertical': {
        slabInto(k.m('trim_black'), 0, 0, -0.012, w / 2, h / 2, 0.022, 5, 0.004);
        const parts: MaterialId[] = ['light_tail', 'light_tail', bv(v, 'reverse') ? 'light_reverse' : bv(v, 'indicator') ? 'light_indicator' : 'light_tail'];
        const hs = (h - 0.02) / 3;
        parts.forEach((mat, i) => slabInto(k.m(mat), 0, h / 2 - 0.01 - hs * (i + 0.5), 0.004, w / 2 - 0.006, hs / 2 - 0.003, 0.016, 5, 0.005));
        break;
      }
      case 'strip':
      case 'bar': {
        slabInto(k.m('trim_black'), 0, 0, -0.012, w / 2, h / 2 + 0.006, 0.02, 6, 0.004);
        const seg = Math.round(n(v, 'segments'));
        const gap = 0.006;
        const sw = (w - 0.02 - gap * (seg - 1)) / seg;
        for (let i = 0; i < seg; i++) slabInto(k.m('light_tail'), -w / 2 + 0.01 + sw / 2 + i * (sw + gap), 0, 0.004, sw / 2, h / 2 - 0.004, 0.014, 5, 0.004);
        break;
      }
      default: {
        slabInto(k.m('trim_black'), 0, 0, -0.012, w / 2, h / 2, 0.022, 5, 0.004);
        const rev = bv(v, 'reverse'),
          ind = bv(v, 'indicator');
        const parts = 1 + (ind ? 1 : 0) + (rev ? 1 : 0);
        const hs = h - 0.012;
        const big = parts === 1 ? hs : hs * 0.55;
        const small = parts === 1 ? 0 : (hs - big) / (parts - 1) - 0.004;
        let y = h / 2 - 0.006 - big / 2;
        slabInto(k.m('light_tail'), 0, y, 0.004, w / 2 - 0.006, big / 2, 0.016, 5, 0.005);
        y -= big / 2 + 0.004 + small / 2;
        if (ind) {
          slabInto(k.m('light_indicator'), 0, y, 0.004, w / 2 - 0.006, small / 2, 0.016, 5, 0.004);
          y -= small + 0.004;
        }
        if (rev) slabInto(k.m('light_reverse'), 0, y, 0.004, w / 2 - 0.006, small / 2, 0.016, 5, 0.004);
      }
    }
    // Non-cluster styles still honour their installed indicator/reverse options.
    const style = s(v, 'style');
    if (!['cluster', 'rect_segments', 'wraparound', 'round_in_rect'].includes(style) && (style !== 'vertical' || bv(v, 'reverse')) && bv(v, 'indicator')) slabInto(k.m('light_indicator'), 0, -h * 0.28, 0.028, w * 0.4, Math.min(0.006, h * 0.1), 0.006, 4, 0.002);
    if ((style === 'strip' || style === 'bar') && bv(v, 'reverse')) slabInto(k.m('light_reverse'), 0, h * 0.28, 0.028, w * 0.15, Math.min(0.006, h * 0.1), 0.006, 4, 0.002);
  }
});

export const indicator = defFixture({
  id: 'indicator',
  label: 'Indicator',
  category: 'Lights',
  mirrorable: true,
  anchor: { u: 0.02, v: 0.22 },
  conform: 0.02,
  params: [
    cParam('style', 'Style', 'Indicator', 'lens', [['lens', 'Lens'], ['bar', 'Slim bar'], ['sidemarker', 'Side marker']]),
    mm('width', 'Width', 'Indicator', 0.02, 0.5, 0.09, 0.005),
    mm('height', 'Height', 'Indicator', 0.01, 0.2, 0.04, 0.005)
  ],
  make(k, v) {
    const w = n(v, 'width'),
      h = s(v, 'style') === 'bar' ? Math.min(0.025, n(v, 'height')) : n(v, 'height');
    const p = s(v, 'style') === 'sidemarker' ? 2.4 : 4;
    slabInto(k.m('trim_black'), 0, 0, -0.01, w / 2 + 0.004, h / 2 + 0.004, 0.012, p, 0.003);
    slabInto(k.m('light_indicator'), 0, 0, 0.0, w / 2, h / 2, 0.012, p, 0.005);
  }
});

export const foglight = defFixture({
  id: 'foglight',
  label: 'Fog light',
  category: 'Lights',
  mirrorable: true,
  anchor: { u: 0.01, v: 0.12 },
  conform: 0.02,
  params: [
    cParam('style', 'Style', 'Fog light', 'round', [['round', 'Round'], ['rect', 'Rectangular']]),
    mm('size', 'Size', 'Fog light', 0.04, 0.3, 0.1, 0.005),
    cParam('bezel', 'Bezel', 'Fog light', 'chrome', [['black', 'Black'], ['chrome', 'Chrome']])
  ],
  make(k, v) {
    const sz = n(v, 'size');
    if (s(v, 'style') === 'rect') rectLamp(k, sz / 2, sz * 0.3, bezelMat(s(v, 'bezel')), 'light_fog', 0.022, 4);
    else roundLamp(k, sz / 2, bezelMat(s(v, 'bezel')), 'light_fog', 0.022);
  }
});

export const reverselight = defFixture({
  id: 'reverselight',
  label: 'Reverse light',
  category: 'Lights',
  mirrorable: true,
  anchor: { u: 0.99, v: 0.12 },
  conform: 0.02,
  params: [mm('width', 'Width', 'Reverse light', 0.02, 0.3, 0.08, 0.005), mm('height', 'Height', 'Reverse light', 0.01, 0.15, 0.04, 0.005)],
  make(k, v) {
    slabInto(k.m('trim_black'), 0, 0, -0.01, n(v, 'width') / 2 + 0.004, n(v, 'height') / 2 + 0.004, 0.012, 4, 0.003);
    slabInto(k.m('light_reverse'), 0, 0, 0, n(v, 'width') / 2, n(v, 'height') / 2, 0.012, 4, 0.005);
  }
});

export const brakelight3 = defFixture({
  id: 'brakelight3',
  label: 'High-mount brake light',
  category: 'Lights',
  mirrorable: false,
  anchor: { u: 0.93, v: 0.5 },
  conform: 0.02,
  params: [mm('width', 'Width', 'Brake light', 0.1, 1, 0.4, 0.01), mm('height', 'Height', 'Brake light', 0.01, 0.1, 0.025, 0.005)],
  make(k, v) {
    const w = n(v, 'width'),
      h = n(v, 'height');
    slabInto(k.m('trim_black'), 0, 0, -0.01, w / 2 + 0.005, h / 2 + 0.004, 0.012, 5, 0.003);
    slabInto(k.m('light_brake'), 0, 0, 0, w / 2, h / 2, 0.012, 5, 0.004);
    boxC(k.m('trim_black'), [0, 0, 0.01], [0.004, h, 0.004]);
  }
});

export const LIGHT_TYPES: FixtureType[] = [headlight, taillight, indicator, foglight, reverselight, brakelight3];
export { Kit };
