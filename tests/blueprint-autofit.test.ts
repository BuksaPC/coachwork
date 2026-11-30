import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createDefaultDesign } from '../src/core/pipeline';
import { buildShape } from '../src/body/build';
import { startFromBlank } from '../src/body/blueprint-start';
import { curveDef, outlineRow } from '../src/body/blueprint';
import { curveSig, fitDesign, isFitStale, patchBlueprint, patchCurve, refitIfStale } from '../src/ui/state/blueprint-ops';
import { DesignStore } from '../src/ui/state/store';
import type { CarDesign } from '../src/core/design';

const base = createDefaultDesign();
function traced(name: string): CarDesign {
  const src = JSON.parse(readFileSync(`tests/fixtures/designs/${name}-blueprint.coachwork.json`, 'utf8')) as CarDesign;
  const d = startFromBlank(base);
  d.body.blueprint!.curves = src.body.blueprint!.curves.map((c) => {
    const def = curveDef(c.id)!;
    return { id: c.id, view: c.view, points: structuredClone(c.points), ...(def.kind === 'outline' ? { row: outlineRow(d, c.id) } : def.kind === 'section' ? { station: def.station } : {}) };
  });
  return d;
}
const maxZ = (d: CarDesign) => { const p = buildShape(d, 1).grid.pos; let m = -9; for (let i = 2; i < p.length; i += 3) m = Math.max(m, p[i]); return m; };
const raise = (d: CarDesign, id: string, dv: number) => {
  const c = d.body.blueprint!.curves.find((x) => x.id === id)!;
  return patchCurve(d, { ...c, points: c.points.map((p) => ({ ...p, v: p.v + dv })) });
};

describe('blueprint body lines update the model (regression: only glass lines did)', () => {
  it('a body line edit leaves a stale fit that the automatic refit corrects', () => {
    const fitted = fitDesign(traced('golf1')).design;
    expect(isFitStale(fitted)).toBe(false);
    const z0 = maxZ(fitted);
    const edited = raise(fitted, 'top', 0.15);
    // without a refit the built body ignores the edited profile top: this is what the user saw
    expect(maxZ(edited)).toBeCloseTo(z0, 6);
    expect(isFitStale(edited)).toBe(true);
    const r = refitIfStale(edited);
    expect(r.result).not.toBeNull();
    expect(maxZ(r.design)).toBeGreaterThan(z0 + 0.1);
    expect(isFitStale(r.design)).toBe(false);
    expect(refitIfStale(r.design).design).toBe(r.design);
  }, 120000);

  it('opts out with live === false, ignores hidden-only drawings, and treats an unfitted blueprint as stale', () => {
    const d = traced('golf1');
    expect(isFitStale(d)).toBe(true);
    expect(isFitStale(patchBlueprint(d, { live: false }))).toBe(false);
    expect(isFitStale(startFromBlank(base))).toBe(false);
    expect(curveSig(raise(d, 'belt', 0.01).body.blueprint!)).not.toBe(curveSig(d.body.blueprint!));
  });

  it('amend stores derived data without an undo step and keeps redo', () => {
    const s = new DesignStore(base);
    s.update((d) => ({ ...d, meta: { ...d.meta, name: 'a' } }));
    s.update((d) => ({ ...d, meta: { ...d.meta, name: 'b' } }));
    s.undo();
    expect(s.state.get().canRedo).toBe(true);
    s.amend((d) => ({ ...d, meta: { ...d.meta, name: 'a2' } }));
    expect(s.state.get().canRedo).toBe(true);
    s.undo();
    expect(s.design.meta.name).toBe(base.meta.name);
    s.redo();
    expect(s.design.meta.name).toBe('a2');
  });
});
