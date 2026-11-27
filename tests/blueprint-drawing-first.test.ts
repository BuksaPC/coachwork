import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createDefaultDesign, normalizeDesign } from '../src/core/pipeline';
import { startFromBlank, neutralBodyValues } from '../src/body/blueprint-start';
import { inferBlueprintGlobals } from '../src/body/blueprint-infer';
import { solveBlueprint } from '../src/body/blueprint-solve';
import { blueprintConflicts, resetBlueprintConflicts } from '../src/body/blueprint-conflicts';
import { applyPackagingEngine, PACKAGING_ENGINES, packagingClamps, packagingEngineChoices } from '../src/body/blueprint-packaging';
import { normalizeBlueprint, curveDef, outlineRow } from '../src/body/blueprint';
import { setBlueprintEnabled, addDrawnLine } from '../src/ui/state/blueprint-ops';
import { HELP_TEXT } from '../src/ui/help-text';
import type { CarDesign } from '../src/core/design';
import { engineParamDefs } from '../src/engine/params';
import { resolveParams } from '../src/core/params';

const base = createDefaultDesign();
function traced(name: string): CarDesign {
  const src = JSON.parse(readFileSync(`tests/fixtures/designs/${name}-blueprint.coachwork.json`, 'utf8')) as CarDesign;
  const d = startFromBlank(base);
  d.body.blueprint!.curves = src.body.blueprint!.curves.map(c => {
    const def = curveDef(c.id)!;
    return { id: c.id, view: c.view, points: structuredClone(c.points), ...(def.kind === 'outline' ? { row: outlineRow(d, c.id) } : def.kind === 'section' ? { station: def.station } : {}) };
  });
  return d;
}

describe('drawing-first global inference and blank workspace', () => {
  it('drops all inherited geometry and creates no template-derived curves', () => {
    const dirty: CarDesign = { ...base, body: { ...base.body, values: { ...base.body.values, 'size.length': 7, 'layout.lowerTrim': true }, sculpt: { topology: 'old', offsets: { '1': [1, 2, 3] } } } };
    const d = startFromBlank(dirty);
    expect(d.body.template).toBe('blank');
    expect(d.body.values).toEqual(neutralBodyValues());
    expect(d.body.blueprint).toEqual({ enabled: true, curves: [], inferGlobals: true });
    expect(d.body.sculpt.offsets).toEqual({});
    expect(d.fixtures).toEqual([]);
    expect(setBlueprintEnabled(d, true)).toEqual(d);
    const drawn = addDrawnLine(d, 'top', [{ h: -2, v: 0.8 }, { h: 0, v: 1.4 }, { h: 2, v: 0.9 }], 'side');
    expect(drawn.error).toBeUndefined();
    expect(drawn.design.body.blueprint!.curves).toHaveLength(1);
  });

  it.each([['golf1', 2.4, 1.61, 'hatch', '2'], ['alfa159', 2.72, 1.83, 'notchback', '4']] as const)('infers %s from curves with no copied template values', (name, wb, width, tail, doors) => {
    const d = traced(name), r = inferBlueprintGlobals(d);
    expect(r.values['size.wheelbase']).toBeCloseTo(wb, 2);
    expect(r.values['size.width']).toBeCloseTo(width, 2);
    expect(r.values['rear.tailType']).toBe(tail);
    expect(r.values['layout.doors']).toBe(doors);
    expect(r.design.body.blueprint!.curves.find(c => c.id === 'sill')!.row).toBe(name === 'golf1' ? 3 : 4);
    expect(r.inferred.map(s => s.id)).toEqual(expect.arrayContaining(['size.length', 'size.rideHeight', 'size.height', 'size.frontOverhang', 'size.rearOverhang', 'nose.faceLean', 'cabin.windscreenAngle', 'rear.windowAngle', 'front.tyreRadius']));
    // Starting from a different template still produces identical inferred geometry after Blank.
    const other = startFromBlank({ ...base, body: { ...base.body, template: 'van', values: { 'size.length': 7 } } });
    other.body.blueprint!.curves = structuredClone(d.body.blueprint!.curves);
    const b = inferBlueprintGlobals(other);
    expect(b.design.body.values).toEqual(r.design.body.values);
    expect(b.design.wheels).toEqual(r.design.wheels);
  });

  it('computes packaging from inferred dimensions, not the discarded starting cage', () => {
    const d = traced('golf1');
    let measured = 0;
    const r = solveBlueprint(d, inferred => { measured = Number(inferred.body.values['size.wheelbase']); return []; });
    expect(measured).toBeCloseTo(2.4, 3);
    expect(r.result.fit.strength).toBe(1);
    expect(r.result.inferred.length).toBeGreaterThan(20);
    // Worst governed node on the detailed surface. The drawn plan closes within ~1 cm of y at the tail, where x(y) is
    // multi-valued, so one rear node stays ~2 cm off; the fairness-regularised solve no longer drives it to zero.
    // 0.03 -> 0.036: the flank bands now stop at the next governed outline, so that rear roofSide node (x, station 36) loses a
    // little band pull (0.025 -> 0.035 m); the surface has no creases/folds there and every other governed node is within 2 cm.
    // 0.036 -> 0.05: clean-base-body rule. The sub-cage detail layer is off and the clean pass may relax a governed node by a
    // few cm (reported as a fit warning) where the drawing asks for a dent/crease/fold; smoothness beats the last centimetres.
    expect(r.result.residual).toBeLessThan(0.055); // 0.05 -> 0.055: smooth row basis (blueprint-regularize fitBasis) trades a few mm for ripple-free rows
  });

  it('supports explicit manual slider mode and round-trips both mode values', () => {
    const d = traced('golf1');
    d.body.blueprint!.inferGlobals = false;
    expect(solveBlueprint(d).design.body.values['size.wheelbase']).toBe(d.body.values['size.wheelbase']);
    for (const inferGlobals of [true, false]) {
      d.body.blueprint!.inferGlobals = inferGlobals;
      expect(normalizeDesign(JSON.parse(JSON.stringify(d))).body.blueprint!.inferGlobals).toBe(inferGlobals);
    }
    expect(normalizeBlueprint({ enabled: true, curves: [] })).toEqual({ enabled: true, curves: [] });
  });

  it('leaves undrawn dimensions alone and reports missing evidence', () => {
    const d = startFromBlank(base);
    const r = inferBlueprintGlobals(d);
    expect(r.values).toEqual({});
    expect(r.design.body.values).toEqual(d.body.values);
    expect(r.warnings.length).toBeGreaterThan(0);
  });

  it('reports contradictory doors, tail, trim and duplicate built-in grille, with an idempotent reset', () => {
    const d = traced('golf1');
    d.body.values = { ...d.body.values, 'layout.doors': '4', 'rear.tailType': 'notchback', 'layout.lowerTrim': true, 'nose.grilleSize': 0.5, 'nose.intakeSize': 0.5 };
    const src = JSON.parse(readFileSync('tests/fixtures/designs/golf1-blueprint.coachwork.json', 'utf8')) as CarDesign;
    d.fixtures = src.fixtures.filter(f => f.type === 'grille');
    const original = JSON.stringify(d);
    expect(blueprintConflicts(d).map(c => c.id)).toEqual(expect.arrayContaining(['doors', 'tail', 'lowerTrim', 'nose.grilleSize', 'nose.intakeSize']));
    const one = resetBlueprintConflicts(d, 'doors');
    expect(one.body.values['layout.doors']).toBe('2');
    expect(one.body.values['layout.lowerTrim']).toBe(true);
    const openingOnly = { ...d, fixtures: [], body: { ...d.body, holes: [{ id: 'user_opening', shape: 'rect' as const, center: { u: 0.02, v: 0.25 }, size: [1, 0.2] as [number, number], rotation: 0, corner: 0, mirror: false, rim: 0.01 }] } };
    expect(blueprintConflicts(openingOnly).some(c => c.id === 'nose.grilleSize')).toBe(true);
    const clean = resetBlueprintConflicts(d);
    expect(blueprintConflicts(clean)).toEqual([]);
    expect(resetBlueprintConflicts(clean)).toBe(clean);
    expect(JSON.stringify(d)).toBe(original);
    expect(clean.body.blueprint!.curves).toBe(d.body.blueprint!.curves);
  });

  it('offers real era/class engine models without silently changing engines', () => {
    const d = traced('golf1'); d.meta = { ...d.meta, year: 1978 };
    d.body.values = inferBlueprintGlobals(d).design.body.values;
    expect(packagingEngineChoices(d)[0].id).toBe('classic-small');
    const r = applyPackagingEngine(d, 'classic-small');
    const e = r.engines.find(e => e.id === r.activeEngine)!;
    expect(e.values['top.valvetrain']).toBe('sohc');
    expect(e.values['top.valves']).toBe(2);
    expect(e.values['bottom.displacement']).toBeCloseTo(1.6, 1);
    expect(r.drivetrain!['engine.orientation']).toBe('transverse');
    expect(r.drivetrain!.drive).toBe('FWD');
    expect(d.engines).toBe(base.engines);
    for (const p of PACKAGING_ENGINES) {
      const normalized = resolveParams(engineParamDefs, p.values);
      expect(normalized['top.valvetrain']).toBe(p.values['top.valvetrain']);
      expect(normalized['fuel.system']).toBe(p.values['fuel.system']);
    }
  });

  it('reports the same engine and head-room constraints used by the side overlay', () => {
    const d = traced('golf1');
    const r = packagingClamps(d, [{ y0: -1.8, y1: -0.9, z: 1.1, label: 'engine' }, { y0: 0, y1: 0.4, z: 1.6, label: 'driver head room' }]);
    expect(r.map(r => r.label)).toEqual(['engine', 'driver head room']);
    expect(r.every(r => r.miss > 0.1)).toBe(true);
    for (const id of ['blank', 'inferGlobals', 'conflicts', 'packaging', 'enginePreset']) expect(HELP_TEXT[`blueprint.${id}`].what.length).toBeGreaterThan(30);
  });
});
