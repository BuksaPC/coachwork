import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { normalizeDesign, buildCar } from '../src/core/pipeline';
import { buildCage, KH, RING, ROW, ST } from '../src/body/cage';
import { applyBlueprint } from '../src/body/blueprint';
import { solveBlueprint } from '../src/body/blueprint-solve';
import { rowBelowZ } from '../src/body/blueprint-regularize';
import { blueprintFidelity, builtFeatures } from '../src/body/blueprint-fidelity';
import { fitDesign } from '../src/ui/state/blueprint-ops';

const golf = () => {
  const d = normalizeDesign(JSON.parse(readFileSync('tests/golf-blueprint-fixture.json', 'utf8')));
  delete d.references;
  return fitDesign(d).design;
};

describe('compact hatch blueprint regressions', () => {
  it.each(['length', 'end'])('escapes rear pin/deck plateaus with roof anchor %s', (anchor) => {
    const d = golf();
    Object.assign(d.body.values, {
      'cabin.roofAnchor': anchor, 'cabin.roofEnd': 2.39,
      'rear.windowAngle': 22, 'rear.deckLength': 0.5, 'details.cornerRear': 0.18
    });
    const { design, result } = solveBlueprint(d);
    const c = buildCage(design.body.values, design.wheels);
    expect(c.info.pins.roofEnd).toBeCloseTo(1.19, 3);
    expect(c.info.pins.deckStart).toBeCloseTo(1.72, 3);
    expect(c.info.pins.tailTop).toBeCloseTo(1.77, 3);
    expect(c.info.warnings.filter((w) => /pins limited/.test(w))).toEqual([]);
    expect(result.fit.strength).toBe(1);
    const rows = blueprintFidelity(design);
    for (const id of ['rwRear', 'rwSide', 'doorF']) expect(rows.find((r) => r.id === id)!.rms, id).toBeLessThan(10);
    // A lip correction must not raise the rocker through the character/shoulder rows.
    applyBlueprint(c, design.body.blueprint, []);
    for (const [a, b] of [[ST.fArch0, ST.fArch1], [ST.rArch0, ST.rArch1]]) {
      for (let s = a; s <= b; s++) for (let k = ROW.rocker; k <= ROW.belt; k++) {
        // rows are slanted in y: clearance is measured above the row below at the same y
        expect(c.pos[(s * RING + k) * 3 + 2] - rowBelowZ(c.pos, s, k)).toBeGreaterThan(0.0119);
      }
    }
    expect(result.fit.offsets.length).toBe(42 * KH * 3);
  });

  it('projects an asymmetric rear outline past deck start using world X, not screen R', () => {
    const d = golf();
    const rw = d.body.blueprint!.curves.find((c) => c.id === 'rwRear')!;
    for (const p of rw.points) p.h = p.h * 0.8 + 0.06;
    const row = blueprintFidelity(d).find((r) => r.id === 'rwRear')!;
    expect(row.rms).toBeLessThan(2);
    const glass = builtFeatures(d).features.holes.glass_rear;
    const x0 = Math.min(...glass.map((p) => p[0])), x1 = Math.max(...glass.map((p) => p[0]));
    expect((x0 + x1) / 2).toBeCloseTo(0.06, 2);
    expect(Math.min(...glass.map((p) => p[2]))).toBeLessThan(0.93);
  });

  it('keeps the Golf bonnet on the trace with a transverse 1.6 and retains its full-width grille', () => {
    const { design } = fitDesign(golf());
    const rows = blueprintFidelity(design);
    for (const id of ['top', 'rwRear', 'rwSide']) expect(rows.find((r) => r.id === id)!.rms, id).toBeLessThan(10);
    const b = buildCar(design, { quality: 'preview' });
    expect(b.warnings.filter((w) => /engine|fold|pins limited/i.test(w))).toEqual([]);
    const grille = design.fixtures.find((f) => f.type === 'grille')!;
    expect(grille.values.curvature).toBe(0);
    expect(grille.values.width).toBe(1.3);
    // Sample the backing between bars: it must be forward of the body at both sides.
    const backing = b.meshes.filter((m) => m.name.startsWith(`fx_${grille.id}_`) && m.material === 'trim_black');
    expect(backing.length).toBeGreaterThan(0);
    for (const x of [-0.45, 0, 0.45]) {
      const hit = b.body.surface.raycast([x, -3, 0.64], [0, 1, 0])!;
      const points = backing.flatMap((m) => Array.from({ length: m.positions.length / 3 }, (_, i) => Array.from(m.positions.slice(i * 3, i * 3 + 3))))
        .filter((p) => Math.abs(p[0] - x) < 0.04 && Math.abs(p[2] - 0.64) < 0.04);
      expect(points.length).toBeGreaterThan(0);
      expect(Math.max(...points.map((p) => p[1]))).toBeLessThan(hit.position[1]);
    }
  });
});
