import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildShape } from '../src/body/build';
import { defaultCuts } from '../src/body';
import { normalizeBlueprint } from '../src/body/blueprint';
import { Projector, extractPanelLines, linesToCuts, loopArea, measureLines, selfIntersects } from '../src/body/panel-lines';
import { PANEL_LINE_DEFS } from '../src/body/panel-line-defs';
import { buildCar, createDefaultDesign, normalizeDesign } from '../src/core/pipeline';
import { lintVehicle } from '../src/beamng';
import type { BlueprintCurve, CarDesign } from '../src/core/design';
import { applyPanelLines, resetPanels, startFromBody } from '../src/ui/state/blueprint-ops';
import { HELP_TEXT } from '../src/ui/help-text';

const SCULPT = 2;
const withLines = (d: CarDesign, panelLines: BlueprintCurve[], enabled = false, curves: BlueprintCurve[] = []): CarDesign => ({ ...d, body: { ...d.body, blueprint: { enabled, curves, panelLines } } });
/** 3D polyline of a cut loop, one sample about every 12 mm of surface. */
const dense = (pr: Projector, loop: [number, number][]) => {
  const out: number[][] = [];
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i], b = loop[(i + 1) % loop.length], pa = pr.pointAt(a[0], a[1]), pb = pr.pointAt(b[0], b[1]);
    const n = Math.max(1, Math.ceil(Math.hypot(pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]) / 0.012));
    for (let k = 0; k < n; k++) out.push(pr.pointAt(a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n));
  }
  return out;
};
const near = (a: number[], poly: number[][]) => {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) best = Math.min(best, Math.hypot(a[0] - poly[i][0], a[1] - poly[i][1], a[2] - poly[i][2]));
  return best;
};
const hausdorff = (A: number[][], B: number[][]) => Math.max(...A.map((p) => near(p, B)), ...B.map((p) => near(p, A)));
const hashOf = (d: CarDesign) => {
  const h = createHash('sha256');
  for (const m of buildCar(d, { quality: 'preview' }).body.meshes) h.update(m.part).update(Buffer.from(new Float32Array(m.positions).buffer));
  return h.digest('hex');
};

describe('blueprint panel lines', () => {
  const sedan = createDefaultDesign('sedan');
  const lines = extractPanelLines(sedan);
  const byId = (id: string) => lines.find((l) => l.id === id)!;

  it('extracts editable lines for the template panels (few handles each)', () => {
    for (const id of ['pl.hood', 'pl.trunkTop', 'pl.trunkRear']) expect(byId(id), id).toBeTruthy();
    for (const l of lines) { expect(PANEL_LINE_DEFS.some((d) => d.id === l.id && d.view === l.view)).toBe(true); expect(l.points.length).toBeLessThanOrEqual(30); }
    // doors are the blueprint door feature curves only: never a second set of door lines
    expect(lines.some((l) => l.id.startsWith('pl.door'))).toBe(false);
    expect(PANEL_LINE_DEFS.some((d) => d.panel.startsWith('door'))).toBe(false);
  });

  const doorCurves = startFromBody(sedan).body.blueprint!.curves.filter((c) => c.id === 'doorF' || c.id === 'doorR');

  it('extraction round trip: lines -> cuts reproduce the template doors (from the door curves) and bonnet', () => {
    expect(doorCurves.length).toBe(2);
    const r = linesToCuts(withLines(sedan, lines, false, doorCurves));
    expect(r.applied).toEqual(expect.arrayContaining(['hood', 'trunk']));
    const pr = new Projector(buildShape(sedan, SCULPT).grid), base = defaultCuts(sedan);
    for (const id of ['door_FL', 'door_RL', 'hood']) {
      const a = r.cuts.find((c) => c.id === id)!, b = base.find((c) => c.id === id)!;
      expect(hausdorff(dense(pr, a.loop), dense(pr, b.loop)) * 1000, id).toBeLessThan(id === 'hood' ? 15 : id === 'door_RL' ? 60 : 20); // door_RL: the rear edge is kept clear of the rear arch lip
    }
    // the stored doors are exactly the doors the build projects from the door curves
    const built = defaultCuts(withLines(sedan, [], true, doorCurves));
    for (const id of ['door_FL', 'door_FR', 'door_RL', 'door_RR']) expect(r.cuts.find((c) => c.id === id)!.loop, id).toEqual(built.find((c) => c.id === id)!.loop);
    for (const c of r.cuts) { expect(c.loop.length).toBeGreaterThanOrEqual(3); expect(selfIntersects(c.loop), c.id).toBe(false); expect(Math.abs(loopArea(c.loop))).toBeGreaterThan(1e-4); }
  });

  it('projected cuts land within 10 mm of the edited lines', () => {
    // move the front door's rear edge and the bonnet's front edge by hand-edited handles
    const edited = lines.map((l) => (l.id === 'pl.hood' ? { ...l, points: l.points.map((p) => ({ ...p, v: p.v < -1.5 ? p.v + 0.04 : p.v })) } : l));
    const doors = doorCurves.map((c) => (c.id === 'doorF' ? { ...c, points: c.points.map((p) => ({ ...p, h: p.h > 0 ? p.h + 0.05 : p.h })) } : c));
    const d = withLines(sedan, edited, false, doors), r = linesToCuts(d);
    expect(r.warnings.filter((w) => /door_F|hood/.test(w))).toEqual([]);
    const fits = measureLines(d, r);
    expect(fits.length).toBeGreaterThanOrEqual(3);
    for (const f of fits) expect(f.max * 1000, `${f.id} worst miss at ${f.at}`).toBeLessThan(10);
    const pr = new Projector(buildShape(d, SCULPT).grid);
    const door = dense(pr, r.cuts.find((c) => c.id === 'door_FL')!.loop), orig = dense(pr, defaultCuts(sedan).find((c) => c.id === 'door_FL')!.loop);
    const ymax = (p: number[][]) => Math.max(...p.map((q) => q[1]));
    expect(ymax(door) - ymax(orig)).toBeGreaterThan(0.03);
  });

  it('hand-drawn bumper split lines (side + front / rear) become bumper panels within 10 mm', () => {
    const P = (id: string, view: BlueprintCurve['view'], pts: [number, number][]): BlueprintCurve => ({ id, view, points: pts.map(([h, v]) => ({ h, v })) });
    const drawn = [
      P('pl.bumpFSide', 'side', [[-2.0, 0.34], [-2.04, 0.45], [-2.08, 0.52], [-2.04, 0.6], [-2.0, 0.7]]),
      P('pl.bumpFFront', 'front', [[0.8, 0.72], [0.45, 0.7], [0.2, 0.69], [0, 0.69]]),
      P('pl.bumpRSide', 'side', [[1.95, 0.3], [1.97, 0.4], [2.02, 0.5], [2.1, 0.56], [2.2, 0.6]]),
      P('pl.bumpRRear', 'rear', [[0.8, 0.6], [0.5, 0.6], [0, 0.6]])
    ];
    const d = withLines(sedan, drawn), r = linesToCuts(d);
    expect(r.warnings).toEqual([]);
    expect(r.applied).toEqual(expect.arrayContaining(['bumper_F', 'bumper_R']));
    for (const f of measureLines(d, r)) expect(f.max * 1000, `${f.id} at ${f.at}`).toBeLessThan(10);
    const car = buildCar({ ...d, body: { ...d.body, cuts: r.cuts } }, { quality: 'preview' });
    expect(car.vehicle.issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(car.body.panels.map((p) => p.id)).toEqual(expect.arrayContaining(['bumper_F', 'bumper_R']));
  });

  it('applied cuts keep the doors valid BeamNG panels (lint clean, doors and hood present)', () => {
    const { design, applied, warnings } = applyPanelLines(withLines(sedan, lines, true, doorCurves));
    expect(applied.length).toBeGreaterThan(1);
    expect(warnings).toEqual([]);
    const car = buildCar(design, { quality: 'preview' });
    expect(car.vehicle.issues.filter((i) => i.level === 'error'), 'vehicle issues').toEqual([]);
    expect(lintVehicle(car.vehicle).filter((i) => i.level === 'error')).toEqual([]);
    const ids = car.body.panels.map((p) => p.id);
    for (const id of ['door_FL', 'door_FR', 'door_RL', 'door_RR', 'hood']) expect(ids, id).toContain(id);
  });

  it('an invalid line keeps the template panel and warns', () => {
    const bad = lines.map((l) => (l.id === 'pl.hood' ? { ...l, points: [{ h: 0, v: -2.0 }, { h: 0.5, v: -1.0 }, { h: 0.5, v: -2.0 }, { h: 0, v: -1.0 }] } : l));
    const r = linesToCuts(withLines(sedan, bad));
    expect(r.warnings.some((w) => /hood/.test(w) && /kept/.test(w))).toBe(true);
    expect(r.cuts.find((c) => c.id === 'hood')!.loop).toEqual(defaultCuts(sedan).find((c) => c.id === 'hood')!.loop);
  });

  it('old saves with panel-line door outlines migrate to the door feature curves (one door mechanism)', () => {
    const doorF = doorCurves.find((c) => c.id === 'doorF')!;
    const n = normalizeBlueprint({ enabled: true, curves: [], panelLines: [{ ...doorF, id: 'pl.doorF' }, byId('pl.hood')] })!;
    expect(n.curves.map((c) => c.id)).toEqual(['doorF']);
    expect(n.curves[0].points).toEqual(doorF.points);
    expect(n.panelLines!.map((c) => c.id)).toEqual(['pl.hood']);
    // an existing door curve wins over the legacy line
    const m = normalizeBlueprint({ enabled: true, curves: [doorF], panelLines: [{ ...doorF, id: 'pl.doorF', points: doorF.points.map((p) => ({ ...p, h: p.h + 0.1 })) }] })!;
    expect(m.curves).toHaveLength(1);
    expect(m.curves[0].points[0].h).toBe(doorF.points[0].h);
    expect(m.panelLines).toBeUndefined();
  });

  it('designs without applied panel lines build byte-identically', () => {
    const plain = hashOf(sedan);
    expect(hashOf(withLines(sedan, lines, false))).toBe(plain);
    expect(JSON.stringify(normalizeDesign(JSON.parse(JSON.stringify(sedan)))).includes('panelLines')).toBe(false);
    // applying and resetting returns to the template panels
    const applied = applyPanelLines(withLines(sedan, lines, true)).design;
    expect(applied.body.cuts.length).toBeGreaterThan(0);
    expect(hashOf({ ...resetPanels(applied), body: { ...resetPanels(applied).body, blueprint: undefined } })).toBe(plain);
  });

  it('start from current body also extracts the panel lines; old saves and bad data load', () => {
    const d = startFromBody(sedan);
    expect(d.body.blueprint!.panelLines!.length).toBeGreaterThanOrEqual(3);
    const n = normalizeBlueprint(JSON.parse(JSON.stringify(d.body.blueprint)));
    expect(n!.panelLines!.length).toBe(d.body.blueprint!.panelLines!.length);
    expect(normalizeBlueprint({ enabled: false, curves: [], panelLines: [{ id: 'pl.nope', points: [] }, { id: 'pl.hood', view: 'top', points: [{ h: 0, v: NaN }, { h: 1, v: 1 }] }] })!.panelLines).toBeUndefined();
    expect(normalizeBlueprint({ enabled: false, curves: [] })!.panelLines).toBeUndefined();
  });

  it('has help text for the panel-line controls', () => {
    for (const k of ['blueprint.panelLines', 'blueprint.applyPanelLines', 'blueprint.templatePanels']) expect(HELP_TEXT[k]?.what.length, k).toBeGreaterThan(30);
  });

  it('every body template extracts and applies its own panel lines without warnings about doors or the bonnet', () => {
    for (const t of ['hatchback', 'coupe', 'wagon', 'suv', 'pickup', 'van']) {
      const d = createDefaultDesign(t), ls = extractPanelLines(d), r = linesToCuts(withLines(d, ls));
      expect(ls.length, t).toBeGreaterThan(1);
      expect(r.warnings, t).toEqual([]);
    }
  });
});
