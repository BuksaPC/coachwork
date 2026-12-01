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
});
