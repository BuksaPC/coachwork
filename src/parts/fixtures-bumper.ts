/** Bolt-on bumper, local X across the face, Y up, Z outward. */
import { defFixture, cParam, mm, bParam, n, s, b } from './fixture-lib';
import { sweep, rectSection, boxC, type V3 } from './geom';

export const bumper = defFixture({
  id: 'bumper', label: 'Bumper', category: 'Accessories', mirrorable: false,
  anchor: { u: 0.003, v: 0.15 }, conform: 0.3,
  params: [
    cParam('style', 'Style', 'Bumper', 'chrome_blade', [['chrome_blade', '1970s chrome blade'], ['rubber', 'Black plastic / rubber bar'], ['sculpted', 'Body-colour sculpted']]),
    mm('width', 'Width', 'Bumper', 0.2, 3, 1.55, 0.01),
    mm('height', 'Height', 'Bumper', 0.035, 0.6, 0.1),
    mm('thickness', 'Thickness', 'Bumper', 0.015, 0.3, 0.065),
    mm('protrusion', 'Protrusion', 'Bumper', 0, 0.3, 0.025),
    mm('wrap', 'Wrap-around', 'Bumper', 0, 0.6, 0.14),
    bParam('overriders', 'Overriders', 'Bumper', false),
    bParam('plateRecess', 'Number-plate recess', 'Bumper', true)
  ],
  make(k, v) {
    const w = n(v, 'width'), h = n(v, 'height'), t = n(v, 'thickness'), p = n(v, 'protrusion'), wrap = n(v, 'wrap');
    const style = s(v, 'style'), mat = style === 'chrome_blade' ? 'trim_chrome' : style === 'sculpted' ? 'paint' : 'trim_black';
    // Sweep a closed section around the corners. The central face steps inward to form a real plate recess.
    const frames = Array.from({ length: 49 }, (_, i) => {
      const x = w * (i / 48 - 0.5), u = Math.abs(2 * x / w);
      const recess = b(v, 'plateRecess') ? Math.max(0, Math.min(1, (Math.min(0.28, w * 0.22) - Math.abs(x)) / 0.035)) * Math.min(0.025, t * 0.3) : 0;
      return { p: [x, 0, p - wrap * u ** 6 - recess] as V3, a: [0, 1, 0] as V3, b: [0, 0, 1] as V3 };
    });
    sweep(k.m(mat), frames, rectSection(h, t, Math.min(h, t) * 0.18));
    if (style === 'chrome_blade') {
      sweep(k.m('trim_black'), frames.map((f) => ({ ...f, p: [f.p[0], 0, f.p[2] + t / 2] as V3 })), rectSection(h * 0.24, 0.012, 0.003));
      for (const sign of [-1, 1]) boxC(k.m('trim_black'), [sign * (w / 2 - 0.015), 0, p - wrap], [0.035, h * 1.04, t * 1.08]);
    }
    if (style === 'sculpted') sweep(k.m('trim_black'), frames.map((f) => ({ ...f, p: [f.p[0], -h / 2, f.p[2] + t * 0.25] as V3 })), rectSection(Math.min(0.035, h * 0.2), t * 1.2, 0.006));
    if (b(v, 'overriders')) for (const sign of [-1, 1]) {
      boxC(k.m(mat), [sign * w * 0.28, 0, p + t * 0.25], [Math.min(0.065, w * 0.08), h * 1.8, t * 1.1]);
      boxC(k.m('trim_black'), [sign * w * 0.28, 0, p + t * 0.83], [Math.min(0.04, w * 0.05), h * 1.5, 0.012]);
    }
  }
});
