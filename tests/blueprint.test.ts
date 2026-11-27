import { mkdirSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildShape } from '../src/body/build';
import { KH, NS, RING, ROW } from '../src/body/cage';
import { BLUEPRINT_CURVES, extractBlueprint, fitBlueprint, insertHandle, moveHandle, normalizeBlueprint, removeHandle, sampleCurve, toggleCorner } from '../src/body/blueprint';
import { buildCar, createDefaultDesign, normalizeDesign } from '../src/core/pipeline';
import type { BodyBlueprint, CarDesign } from '../src/core/design';
import { renderPreview } from '../src/export/preview';
import { BLUEPRINT_TEMPLATES, packageFloors, startFromTemplate } from '../src/ui/state/blueprint-ops';
import { HELP_TEXT } from '../src/ui/help-text';

const withBp = (d: CarDesign, bp: BodyBlueprint | undefined): CarDesign => ({ ...d, body: { ...d.body, blueprint: bp } });
const fitted = (d: CarDesign, bp: BodyBlueprint) => {
  const r = fitBlueprint(withBp(d, bp), packageFloors(d));
  return { r, design: withBp(d, { ...bp, enabled: true, fit: r.fit }) };
};
const edit = (bp: BodyBlueprint, id: string, f: (v: number, i: number) => number): BodyBlueprint => ({
  ...bp, curves: bp.curves.map((c) => (c.id === id ? { ...c, points: c.points.map((p, i) => ({ ...p, v: f(p.v, i) })) } : c))
});
const roofZ = (d: CarDesign) => { const g = buildShape(d, 2).grid; let m = -1; for (let i = 0; i < g.pos.length; i += 3) m = Math.max(m, g.pos[i + 2]); return m; };

describe('blueprint mode', () => {
  const coupe = createDefaultDesign('coupe');
  const bp = extractBlueprint(coupe);

  it('extracts few-handle curves for every character curve', () => {
    expect(bp.curves.map((c) => c.id)).toEqual(BLUEPRINT_CURVES.map((c) => c.id));
    for (const c of bp.curves) { expect(c.points.length).toBeGreaterThanOrEqual(3); expect(c.points.length).toBeLessThanOrEqual(26); }
  });

  it('designs without (or with disabled) blueprint data build identically', () => {
    const a = buildShape(coupe, 2).grid.pos;
    for (const d of [withBp(coupe, undefined), withBp(coupe, { ...bp, enabled: false }), withBp(coupe, { ...bp, enabled: false, fit: fitBlueprint(withBp(coupe, bp)).fit })]) {
      expect(Buffer.from(buildShape(d, 2).grid.pos.buffer).equals(Buffer.from(a.buffer))).toBe(true);
    }
    expect(JSON.stringify(normalizeDesign(JSON.parse(JSON.stringify(coupe)))).includes('blueprint')).toBe(false);
  });

  it('fitting the curves extracted from a body leaves that body unchanged', () => {
    // without packaging floors: the slider bonnet of the coupe sits below its (conservative) engine floor, which the fit
    // would otherwise lift; the floors have their own tests below
    const r = fitBlueprint(withBp(coupe, bp), []), design = withBp(coupe, { ...bp, enabled: true, fit: r.fit });
    expect(r.folds).toBeLessThanOrEqual(8);
    expect(r.residual).toBeLessThan(0.011);
    const a = buildShape(coupe, 2).grid.pos, b = buildShape(design, 2).grid.pos;
    let max = 0;
    for (let i = 0; i < a.length; i++) max = Math.max(max, Math.abs(a[i] - b[i]));
    // the simplified (6-12 handle) curves match the slider body to ~1-2.5 cm instead of ~0.5 cm
    expect(max).toBeLessThan(0.04);
  });

  it('round trip: curves of a sedan fitted onto the coupe cage reproduce the sedan outlines', () => {
    const sedan = createDefaultDesign('sedan');
    const sbp = extractBlueprint(sedan);
    const { r, design } = fitted(coupe, sbp);
    // 0.02 -> 0.025: clean-base-body rule; the sub-cage detail layer that used to close the last ~2 cm is off by default. 0.025 -> 0.045: smooth (B-spline) row basis, smoothness beats fidelity.
    expect(r.residual).toBeLessThan(0.042); // measured 0.039
    const target = buildShape(sedan, 1).grid, got = buildShape(design, 1).grid;
    const V = got.V, idx = (s: number, k: number) => ((2 * s) * V + 2 * k) * 3;
    for (const [row, c] of [[ROW.roof, 2], [ROW.belt, 2]] as const) {
      let worst = 0;
      for (let s = 8; s < NS - 8; s++) {
        // compare at the same y: z of the sedan row at the coupe vertex's y
        const y = got.pos[idx(s, row) + 1];
        let best = Infinity, z = 0;
        for (let t = 0; t < NS; t++) { const d = Math.abs(target.pos[idx(t, row) + 1] - y); if (d < best) { best = d; z = target.pos[idx(t, row) + c]; } }
        if (best < 0.03) worst = Math.max(worst, Math.abs(z - got.pos[idx(s, row) + c]));
      }
      expect(worst).toBeLessThan(0.05);
    }
    expect(r.folds).toBeLessThanOrEqual(8);
  });

  it('editing the profile curve raises and lowers the roof; result stays symmetric', () => {
    const base = roofZ(coupe);
    const higher = fitted(coupe, edit(bp, 'top', (v) => (v > 1.1 ? v + 0.1 : v))).design;
    const lower = fitted(coupe, edit(bp, 'top', (v) => v - 0.08)).design;
    expect(roofZ(higher)).toBeGreaterThan(base + 0.03);
    expect(roofZ(lower)).toBeLessThan(base - 0.03);
    const g = buildShape(higher, 2).grid;
    for (let i = 0; i < g.U; i += 7) for (let j = 1; j < RING / 2; j++) {
      const a = (i * g.V + j * 4) * 3, b = (i * g.V + (RING - j) * 4) * 3;
      expect(Math.abs(g.pos[a] + g.pos[b])).toBeLessThan(1e-9);
      expect(Math.abs(g.pos[a + 1] - g.pos[b + 1])).toBeLessThan(1e-9);
      expect(Math.abs(g.pos[a + 2] - g.pos[b + 2])).toBeLessThan(1e-9);
    }
  });

  it('big edits do not fold the surface; downstream build, export checks and serialization work', () => {
    const edited = edit(edit(bp, 'top', (v) => v - 0.12), 'belt', (v) => v + 0.1);
    const { r, design } = fitted(coupe, edited);
    expect(r.folds).toBeLessThanOrEqual(8);
    const car = buildCar(design, { quality: 'preview' });
    expect(car.meshes.length).toBeGreaterThan(5);
    expect(car.warnings.filter((w) => /eased/i.test(w)).length).toBe(0);
    const round = normalizeDesign(JSON.parse(JSON.stringify(design)));
    expect(round.body.blueprint).toEqual(design.body.blueprint);
    expect(Buffer.from(buildShape(round, 2).grid.pos.buffer).equals(Buffer.from(buildShape(design, 2).grid.pos.buffer))).toBe(true);
    expect(normalizeBlueprint({ enabled: true, curves: [{ id: 'nope', points: [] }], fit: { offsets: [1] } })).toEqual({ enabled: true, curves: [] });
    expect(design.body.blueprint!.fit!.offsets.length).toBe(NS * KH * 3);
  });

  it('enabled without a fit warns and builds like sliders', () => {
    const d = withBp(coupe, { ...bp, enabled: true });
    expect(buildShape(d, 2).warnings.some((w) => /not fitted/.test(w))).toBe(true);
  });

  it('handle editing helpers keep curves valid', () => {
    const top = bp.curves.find((c) => c.id === 'top')!;
    const moved = moveHandle(top, 2, top.points[0].h - 5, 1);
    expect(moved.points[2].h).toBeLessThan(top.points[3].h);
    expect(moved.points[2].h).toBeGreaterThan(top.points[1].h);
    expect(insertHandle(top, top.points[1].h + 0.05, top.points[1].v).points.length).toBe(top.points.length + 1);
    expect(removeHandle(top, 1).points.length).toBe(top.points.length - 1);
    expect(toggleCorner(top, 1).points[1].corner).toBe(true);
    const sec = bp.curves.find((c) => c.id === 'secM')!;
    expect(moveHandle(sec, 0, 0.3, 0.2).points[0].h).toBe(0);
    expect(sampleCurve(top.points).length).toBeGreaterThan(top.points.length);
  });

  it('has help text for the blueprint controls', () => {
    for (const k of ['blueprint.enabled', 'blueprint.fit', 'blueprint.live', 'blueprint.start', 'blueprint.corner', 'blueprint.calibrate', 'blueprint.strength'])
      expect(HELP_TEXT[k]?.what.length, k).toBeGreaterThan(30);
  });

  it('renders a preset before and after a curve edit', () => {
    const edited = edit(edit(bp, 'top', (v) => (v > 1.1 ? v - 0.09 : v)), 'belt', (v) => v + 0.05); // roof portion only: bonnet untouched
    const { design } = fitted(coupe, edited);
    mkdirSync('artifacts', { recursive: true });
    for (const [name, d] of [['blueprint-before', coupe], ['blueprint-after', design]] as const) {
      const png = renderPreview(buildCar(d, { quality: 'preview' }), 800, 450, [0.9, -0.55, 0.22]);
      writeFileSync(`artifacts/${name}.png`, png);
      expect(png.length).toBeGreaterThan(1000);
    }
  });

  it.each(BLUEPRINT_TEMPLATES.map((t) => t.id))('template %s fits without folds and builds a valid car', (id) => {
    const d = startFromTemplate(createDefaultDesign('coupe'), id);
    const b = d.body.blueprint!;
    expect(b.enabled).toBe(true);
    expect(b.fit).toBeTruthy();
    expect(b.fit!.strength).toBe(1);
    expect(fitBlueprint(d).folds).toBeLessThanOrEqual(8);
    const car = buildCar(d, { quality: 'preview' });
    expect(car.meshes.length).toBeGreaterThan(5);
    expect(car.warnings.filter((w) => /eased|not fitted|invalid/i.test(w))).toEqual([]);
    for (const m of car.meshes) for (const v of m.positions.slice(0, 300)) expect(Number.isFinite(v)).toBe(true);
  });

  it('a large profile drop over the bonnet never lets the engine pierce the skin', () => {
    for (const id of ['coupe', 'sedan', 'pickup']) {
      const d0 = createDefaultDesign(id), b0 = extractBlueprint(d0);
      const before = buildCar(d0, { quality: 'preview' });
      const eng = before.engineVariants.find((e) => e.id === d0.activeEngine)!.meshes;
      const { r, design } = fitted(d0, edit(b0, 'top', (v) => v - 0.35));
      expect(r.warnings.some((w) => /engine/.test(w))).toBe(true);
      const car = buildCar(design, { quality: 'preview' });
      // the engine is re-placed under the new bonnet: every engine vertex stays below the skin above it
      const clearance = (c: typeof car, id2: string) => {
        let worst = Infinity, n = 0;
        for (const m of c.engineVariants.find((e) => e.id === id2)!.meshes) for (let i = 0; i < m.positions.length; i += 3 * 7) {
          const x = m.positions[i], y = m.positions[i + 1], z = m.positions[i + 2];
          const hit = c.body.surface.raycast([x, y, 3], [0, 0, -1]);
          if (hit && hit.position[2] > z - 0.3) { worst = Math.min(worst, hit.position[2] - z); n++; }
        }
        return { worst, n };
      };
      const base = clearance(before, d0.activeEngine), { worst, n } = clearance(car, d0.activeEngine);
      expect(n).toBeGreaterThan(10);
      expect(worst).toBeGreaterThan(Math.min(-0.005, base.worst - 0.005));
      expect(eng.length).toBeGreaterThan(0);
    }
  });

  it('every template on a default design builds without an engine-fit warning and renames the default title', () => {
    for (const t of BLUEPRINT_TEMPLATES) {
      const d = startFromTemplate(createDefaultDesign('coupe'), t.id);
      expect(buildCar(d, { quality: 'preview' }).warnings.filter((w) => /fit|taller/i.test(w)), t.id).toEqual([]);
      expect(d.meta.bodyStyle).toBe(d.meta.name.replace('Untitled ', ''));
      for (const c of d.body.blueprint!.curves) expect(c.points.length, `${t.id}/${c.id}`).toBeLessThanOrEqual(16);
      expect(d.body.blueprint!.curves[0].points.length, t.id).toBeLessThanOrEqual(12);
    }
  }, 300000);
});
