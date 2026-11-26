import { describe, expect, it } from 'vitest';
import { blueprintDefects, inspectSurface, trianglesCross, defectPlane } from '../src/body/blueprint-defects';
import { gridNormals, type SurfaceGrid } from '../src/body/grid';
import { createDefaultDesign } from '../src/core/pipeline';
import { HELP_TEXT } from '../src/ui/help-text';

function cylinder(caps = false): SurfaceGrid {
  const U = 21, V = 32, pos = new Float64Array(U * V * 3);
  for (let i = 0; i < U; i++) for (let j = 0; j < V; j++) {
    const a = j / V * 2 * Math.PI;
    pos.set([(caps && (i === 0 || i === U - 1) ? 0 : 1) * Math.sin(a), i * 0.08, 1 - Math.cos(a)], (i * V + j) * 3);
  }
  return { U, V, pos, nrm: gridNormals(pos, U, V), us: Float64Array.from({ length: U }, (_, i) => i / (U - 1)), vs: Float64Array.from({ length: V }, (_, i) => i / V) };
}
const changed = (g: SurfaceGrid) => ({ ...g, pos: new Float64Array(g.pos), nrm: new Float64Array(g.nrm) });
const normals = (g: SurfaceGrid) => ({ ...g, nrm: gridNormals(g.pos, g.U, g.V) });

describe('non-mutating, located surface fairness diagnostics', () => {
  it('passes a clean smooth surface and a current unmodified body', () => {
    const g = cylinder(), copy = Array.from(g.pos), report = inspectSurface(g, g);
    expect(report.score).toBe(100); expect(report.defects).toEqual([]); expect(Array.from(g.pos)).toEqual(copy);
    const clean = blueprintDefects(createDefaultDesign('sedan'));
    expect(clean.defects).toEqual([]); expect(clean.score).toBe(100);
  });
  it('detects an undrawn dent/crease and reports its area and position', () => {
    const g = cylinder(), bad = changed(g), k = (10 * g.V + 8) * 3;
    bad.pos[k] -= 0.12;
    const report = inspectSurface(normals(bad), g, () => false, { intersections: false });
    expect(report.score).toBeLessThan(100);
    expect(report.defects.some((x) => x.kind === 'dent' || x.kind === 'crease')).toBe(true);
    expect(report.defects.every((x) => x.area.length > 5 && x.position.every(Number.isFinite))).toBe(true);
    expect(inspectSurface(normals(bad), g, () => true, { intersections: false }).defects.filter((d) => d.kind === 'dent' || d.kind === 'crease')).toEqual([]);
  });
  it('detects reversed cells even when a curve is nearby', () => {
    const g = cylinder(), bad = changed(g);
    for (let j = 6; j < 11; j++) bad.pos[(10 * g.V + j) * 3 + 1] -= 0.25;
    expect(inspectSurface(normals(bad), g, () => true).defects.some((d) => d.kind === 'fold')).toBe(true);
  });
  it('detects a tail centre-line slit, clusters many vertices, and does not suppress it with drawings', () => {
    const g = cylinder(true), bad = changed(g);
    for (let j = 1; j < g.V; j++) if (j !== g.V / 2) bad.pos[((g.U - 1) * g.V + j) * 3] = j < g.V / 2 ? 0.04 : -0.04;
    const slits = inspectSurface(normals(bad), g, () => true).defects.filter((d) => d.kind === 'slit');
    expect(slits).toHaveLength(1); expect(slits[0].magnitude).toBeCloseTo(80);
    expect(slits[0].area).toBe('tail centre-line cap'); expect(slits[0].cells).toBeGreaterThan(5);
  });
  it('detects strict triangle crossings, not coplanar contact; projects markers in each view', () => {
    const a: [number, number, number][] = [[0, 0, 0], [1, 0, 0], [0, 1, 0]];
    expect(trianglesCross(a, [[0.2, 0.2, -1], [0.2, 0.2, 1], [0.8, 0.2, 0.2]])).toBe(true);
    expect(trianglesCross(a, a)).toBe(false);
    expect(defectPlane([1, 2, 3], 'side')).toEqual([2, 3]); expect(defectPlane([1, 2, 3], 'rear')).toEqual([-1, 3]);
    expect(defectPlane([1, 2, 3], 'top')).toEqual([1, 2]); expect(HELP_TEXT['blueprint.defects'].what.length).toBeGreaterThan(30);
  });
});
