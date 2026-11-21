import { describe, expect, it } from 'vitest';
import type { VNode } from 'preact';
import { buildCar, createDefaultDesign } from '../src/core/pipeline';
import { analyseCar } from '../src/analysis';
import { specSheetText } from '../src/analysis/spec-sheet';
import { AccelChart, BalanceChart, GgChart, TractiveChart, UndersteerChart, YawGainChart } from '../src/ui/components/handling-charts';

/** The chart components are pure (no hooks), so call them and walk the returned vnode tree. */
function find(node: unknown, pred: (v: VNode) => boolean, out: VNode[] = []): VNode[] {
  if (Array.isArray(node)) node.forEach((n) => find(n, pred, out));
  else if (node && typeof node === 'object' && 'props' in node) {
    const v = node as VNode;
    if (pred(v)) out.push(v);
    if (typeof v.type === 'function') return find((v.type as (p: unknown) => unknown)(v.props), pred, out);
    find((v.props as { children?: unknown }).children, pred, out);
  }
  return out;
}
const car = buildCar(createDefaultDesign('coupe'), { quality: 'preview' });
const a = analyseCar(car);

describe('handling charts', () => {
  it('each chart renders its series as finite SVG paths', () => {
    for (const [name, C] of Object.entries({ UndersteerChart, BalanceChart, YawGainChart, TractiveChart, AccelChart, GgChart })) {
      const tree = (C as (p: { a: typeof a }) => VNode)({ a });
      const paths = find(tree, (v) => v.type === 'path');
      expect(paths.length, name).toBeGreaterThan(0);
      for (const p of paths) expect(String((p.props as unknown as { d: string }).d), name).not.toMatch(/NaN|Infinity/);
    }
  });
  it('the understeer chart has a neutral line and region labels', () => {
    const tree = UndersteerChart({ a });
    const series = find(tree, (v) => v.type === 'path').map((p) => (p.props as Record<string, string>)['data-series']);
    expect(series).toEqual(['This car', 'Neutral steer']);
    const text = find(tree, (v) => v.type === 'text').map((t) => String((t.props as unknown as { children: unknown }).children));
    expect(text.join('|')).toMatch(/understeer/);
    expect(text.join('|')).toMatch(/oversteer/);
  });
  it('the spec sheet lists the headline numbers', () => {
    const e = car.engine;
    const txt = specSheetText({ meta: car.design.meta, body: 'Coupe', layout: car.body.surface.layout, mass: car.vehicle.massKg, frontFraction: 0.55, engine: e, engineName: 'Test', induction: 'turbo', drivetrain: car.design.drivetrain, chassis: car.design.chassis, analysis: a, warnings: ['w1'] });
    expect(txt).toMatch(/0-100 km\/h: \d+\.\d s/);
    expect(txt).toMatch(/understeer gradient -?\d/);
    expect(txt).toContain('- w1');
  });
});
