import { describe, expect, it } from 'vitest';
import { buildBody } from '../src/body';
import { blueprintFidelity } from '../src/body/blueprint-fidelity';
import { builtFeatures } from '../src/body/blueprint-fidelity';
import { overlaySegments } from '../src/body/blueprint-overlay';
import { extractBlueprintFull, solveBlueprint } from '../src/body/blueprint-solve';
import { buildCage } from '../src/body/cage';
import { createDefaultDesign, normalizeDesign } from '../src/core/pipeline';
import type { BlueprintCurve, BodyBlueprint, CarDesign } from '../src/core/design';
import { HELP_TEXT } from '../src/ui/help-text';

const withBp = (d: CarDesign, bp: BodyBlueprint | undefined): CarDesign => ({ ...d, body: { ...d.body, blueprint: bp } });
const solved = (d: CarDesign, bp: BodyBlueprint) => solveBlueprint(withBp(d, { ...bp, enabled: true }), []);
const editCurve = (bp: BodyBlueprint, id: string, f: (p: { h: number; v: number }, i: number) => Partial<{ h: number; v: number }>): BodyBlueprint => ({
  ...bp, curves: bp.curves.map((c): BlueprintCurve => (c.id === id ? { ...c, points: c.points.map((p, i) => ({ ...p, ...f(p, i) })) } : c))
});
const fid = (d: CarDesign, id: string) => blueprintFidelity(d).find((f) => f.id === id)!;
const zRange = (pts: [number, number, number][]) => [Math.min(...pts.map((p) => p[2])), Math.max(...pts.map((p) => p[2]))];

describe('blueprint fidelity and feature curves', () => {
  const sedan = createDefaultDesign('sedan');
  const bp = extractBlueprintFull(sedan);
  const base = solved(sedan, bp);

  it('extracts window, windscreen, rear window, door and arch curves with few handles', () => {
    const ids = bp.curves.map((c) => c.id);
    for (const id of ['dloF', 'dloR', 'wsSide', 'rwSide', 'wsFront', 'rwRear', 'archF', 'archR', 'doorF', 'doorR']) expect(ids, id).toContain(id);
    for (const c of bp.curves) expect(c.points.length, c.id).toBeLessThanOrEqual(16);
  });

  it('round trip: curves extracted from a preset are reproduced within 10 mm RMS on the built car', () => {
    expect(base.result.folds).toBeLessThanOrEqual(8);
    expect(base.result.fit.strength).toBe(1);
    const rows = blueprintFidelity(base.design);
    expect(rows.length).toBe(bp.curves.length);
    for (const r of rows) {
      expect(r.rms, `${r.id} rms`).toBeLessThan(10);
      expect(r.grade, r.id).toBe('good');
    }
  });

  it('a DLO edit moves the built side glass onto the drawn outline', () => {
    const before = zRange(builtFeatures(base.design).features.holes.glass_side_FL);
    // raise the front window's upper edge by 3 cm (handles above the mid height)
    const zMid = (before[0] + before[1]) / 2;
    const { design, result } = solved(sedan, editCurve(bp, 'dloF', (p) => ({ v: p.v > zMid ? p.v + 0.03 : p.v })));
    expect(result.folds).toBeLessThanOrEqual(8);
    const after = zRange(builtFeatures(design).features.holes.glass_side_FL);
    expect(after[1] - before[1]).toBeGreaterThan(0.02);
    expect(Math.abs(after[0] - before[0])).toBeLessThan(0.006);
    expect(fid(design, 'dloF').rms).toBeLessThan(5);
  });

  it('windscreen and rear-window edits move the built glass and the cabin pins', () => {
    // narrower windscreen with a lower header in the front view
    const zs = bp.curves.find((c) => c.id === 'wsFront')!.points.map((p) => p.v), zMid = (Math.min(...zs) + Math.max(...zs)) / 2;
    const ws = editCurve(bp, 'wsFront', (p) => ({ h: p.h * 0.93, v: p.v > zMid ? p.v - 0.02 : p.v }));
    const a = solved(sedan, ws);
    expect(fid(a.design, 'wsFront').rms).toBeLessThan(5);
    const xs = builtFeatures(a.design).features.holes.glass_windscreen.map((p) => Math.abs(p[0]));
    const xs0 = builtFeatures(base.design).features.holes.glass_windscreen.map((p) => Math.abs(p[0]));
    expect(Math.max(...xs)).toBeLessThan(Math.max(...xs0) - 0.03);
    // windscreen side line moved back 6 cm: the header pin follows (the cowl stays on the profile's corner handle)
    const pins0 = buildCage(base.design.body.values, base.design.wheels).info.pins;
    const b = solved(sedan, editCurve(bp, 'wsSide', (p) => ({ h: p.h + 0.06 })));
    const pins = buildCage(b.design.body.values, b.design.wheels).info.pins;
    expect(pins.header - pins0.header).toBeGreaterThan(0.05);
    expect(b.result.values['cabin.windscreenAngle']).toBeDefined();
    expect(b.result.folds).toBeLessThanOrEqual(8);
    // rear window outline in the rear view
    const c = solved(sedan, editCurve(bp, 'rwRear', (p) => ({ h: p.h * 0.92 })));
    expect(fid(c.design, 'rwRear').rms).toBeLessThan(5);
  });

  it('an arch-lip edit moves the built arch lip onto the curve', () => {
    const lip0 = builtFeatures(base.design).features.arches.archF;
    const { design, result } = solved(sedan, editCurve(bp, 'archF', (p) => ({ v: p.v + 0.03 })));
    expect(result.folds).toBeLessThanOrEqual(8);
    expect(result.archResidual).toBeLessThan(0.01);
    const lip = builtFeatures(design).features.arches.archF;
    expect(zRange(lip)[1] - zRange(lip0)[1]).toBeGreaterThan(0.02);
    expect(fid(design, 'archF').rms).toBeLessThan(8);
  });

  it('door curves drive the door cuts and the glass stays in its door', () => {
    const { design } = solved(sedan, editCurve(bp, 'doorF', (p) => ({ h: p.h > -0.5 ? p.h : p.h - 0.04 })));
    expect(fid(design, 'doorF').rms).toBeLessThan(5);
    const car = buildBody(design, { quality: 'preview' });
    expect(car.meshes.length).toBeGreaterThan(5);
    expect(car.warnings.filter((w) => /fold/i.test(w))).toEqual([]);
  });

  it('designs whose blueprint is off build byte-identically, feature curves or not', () => {
    const a = buildBody(sedan, { quality: 'preview' });
    const b = buildBody(withBp(sedan, { ...base.design.body.blueprint!, enabled: false }), { quality: 'preview' });
    expect(b.meshes.length).toBe(a.meshes.length);
    for (let i = 0; i < a.meshes.length; i++) expect(Buffer.from(b.meshes[i].positions.buffer).equals(Buffer.from(a.meshes[i].positions.buffer)), a.meshes[i].name).toBe(true);
    expect(blueprintFidelity(sedan)).toEqual([]);
    // old saves (no feature curves) still load and keep their curves
    const old = normalizeDesign(JSON.parse(JSON.stringify(withBp(sedan, { enabled: true, curves: bp.curves.filter((c) => c.id === 'top') }))));
    expect(old.body.blueprint!.curves.map((c) => c.id)).toEqual(['top']);
    // feature curves survive a save / load round trip
    const saved = normalizeDesign(JSON.parse(JSON.stringify(base.design)));
    expect(saved.body.blueprint!.curves.map((c) => c.id)).toEqual(base.design.body.blueprint!.curves.map((c) => c.id));
  });

  it('draws the built car for the overlay check in every view', () => {
    for (const view of ['side', 'front', 'rear', 'top'] as const) {
      const segs = overlaySegments(base.design, view);
      const kinds = new Set(segs.map((s) => s.kind));
      expect(kinds.has('silhouette'), view).toBe(true);
      expect(kinds.has('glass'), view).toBe(true);
      for (const s of segs) expect(Number.isFinite(s.a[0] + s.a[1] + s.b[0] + s.b[1])).toBe(true);
    }
  });

  it('has help text for the new blueprint controls', () => {
    for (const k of ['blueprint.fidelity', 'blueprint.features', 'blueprint.overlay']) expect(HELP_TEXT[k]?.what.length, k).toBeGreaterThan(30);
  });
});
