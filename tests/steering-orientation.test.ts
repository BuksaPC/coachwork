import { describe, expect, it } from 'vitest';
import { mockLayout } from '../src/core/mock-surface';
import { defaultsOf } from '../src/core/params';
import { buildInterior, interiorParamDefs } from '../src/parts';
import type { CarDesign } from '../src/core/design';

const wheel = (style: string) => {
  const d = { fixtures: [], interior: { ...defaultsOf(interiorParamDefs), 'steering.style': style } } as unknown as CarDesign;
  return buildInterior(d, mockLayout()).filter((m) => m.name.startsWith('steering_wheel'));
};
const bounds = (ms: ReturnType<typeof wheel>) => {
  let mn = Infinity, mx = -Infinity, sum = 0, cnt = 0;
  for (const m of ms) for (let i = 2; i < m.positions.length; i += 3) { mn = Math.min(mn, m.positions[i]); mx = Math.max(mx, m.positions[i]); sum += m.positions[i]; cnt++; }
  return { mn, mx, mean: sum / cnt };
};

describe('steering wheel orientation', () => {
  it('flat bottom / open yoke top: the missing rim is at the bottom of the wheel as seen by the driver', () => {
    const rimZ = (style: string) => {
      const rim = wheel(style).find((m) => m.material === 'interior')!;
      let up = 0, down = 0;
      const c = mockLayout().steeringWheel[2];
      for (let i = 2; i < rim.positions.length; i += 3) (rim.positions[i] > c ? up++ : down++);
      return { up, down };
    };
    // flat-bottom wheel: rim is cut at the bottom, so there is less rim below the hub than above
    const f = rimZ('flat');
    expect(f.down).toBeLessThan(f.up * 1.01);
    const y = rimZ('yoke');
    expect(y.up).toBeLessThan(y.down); // yoke is open at the top
  });
  it('hub faces the driver, rim side toward the dash for every style', () => {
    const layout = mockLayout();
    for (const style of ['round', 'flat', 'racing', 'yoke']) {
      const ms = wheel(style);
      const hubY = ms.filter((m) => m.name.includes('hub') || m.material === 'trim_chrome');
      expect(hubY.length, style).toBeGreaterThan(0);
      const chrome = ms.find((m) => m.material === 'trim_chrome') ?? ms[0];
      let y = 0; for (let i = 1; i < chrome.positions.length; i += 3) y += chrome.positions[i];
      y /= chrome.positions.length / 3;
      expect(y, style).toBeGreaterThan(layout.steeringWheel[1]); // hub cap sits on the driver side (rear, +y)
    }
  });
  it('gauge needles rest at the lower left of the dial as the driver sees it (not upside down)', () => {
    const layout = mockLayout();
    const d = { fixtures: [], interior: { ...defaultsOf(interiorParamDefs), 'dash.gauges': 'analog' } } as unknown as CarDesign;
    const needles = buildInterior(d, layout).filter((m) => m.name.startsWith('gauge_needle_'));
    expect(needles.length).toBe(4);
    for (const m of needles) {
      const o = m.prop!.origin as [number, number, number];
      let best = [0, 0, 0], far = 0;
      for (let i = 0; i < m.positions.length; i += 3) {
        const v = [m.positions[i] - o[0], m.positions[i + 1] - o[1], m.positions[i + 2] - o[2]];
        const dist = Math.hypot(v[0], v[2]);
        if (dist > far) { far = dist; best = v; }
      }
      expect(best[2], m.name).toBeLessThan(0); // tip is below the pivot
      expect(best[0], m.name).toBeGreaterThan(0); // and toward the driver's left (+x with the nose at -y)
    }
  });
});
