import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createDefaultDesign, normalizeDesign } from '../src/core/pipeline';
import { extractBlueprintFull, solveBlueprint } from '../src/body/blueprint-solve';
import { buildShape } from '../src/body/build';
import { buildCage, KH, NS, RING } from '../src/body/cage';
import { subdivide } from '../src/body/subdiv';
import { gridNormals } from '../src/body/grid';
import { blueprintDefects } from '../src/body/blueprint-defects';

const saved = (name: string) => normalizeDesign(JSON.parse(readFileSync(`tests/fixtures/designs/${name}-blueprint.coachwork.json`, 'utf8')));

describe('real-car measurement regressions (slow)', () => {
  it('finds the historical Golf tail slit when a936f3c is disabled in memory, never edits sources', () => {
    const source = readFileSync('src/body/blueprint.ts', 'utf8');
    // Reapply exactly the dx values rejected by a936f3c, then run the real subdivision.
    // No child process (works in restricted test runners), no production-source mutations.
    const design = saved('golf1'), sb = buildShape(design, 2), slider = buildCage(design.body.values, design.wheels);
    const fit = design.body.blueprint!.fit!;
    for (let station = 0; station < NS; station++) for (let row = 1; row < KH - 1; row++) {
      const l = (station * RING + row) * 3, r = (station * RING + RING - row) * 3;
      if (Math.abs(slider.pos[l]) > 1e-9) continue;
      const dx = fit.offsets[(station * KH + row) * 3] * fit.strength;
      sb.cage.pos[l] += dx; sb.cage.pos[r] -= dx;
    }
    const sub = subdivide({ U: NS, V: RING, pos: sb.cage.pos, sharpU: sb.cage.sharpU, sharpV: sb.cage.sharpV }, 2);
    const report = blueprintDefects(design, { ...sb, grid: { ...sb.grid, pos: sub.pos, nrm: gridNormals(sub.pos, sub.U, sub.V) } });
    const tail = report.defects.find((d) => d.kind === 'slit' && d.area.startsWith('tail'))!;
    expect(tail.magnitude).toBeGreaterThan(70); expect(tail.cells).toBeGreaterThan(20);
    expect(readFileSync('src/body/blueprint.ts', 'utf8')).toBe(source);
    expect(blueprintDefects(saved('golf1')).defects.some((d) => d.kind === 'slit')).toBe(false);
  });
  it('retains located rear-quarter warnings in the saved Alfa, not a false clean badge', () => {
    const d = saved('alfa159'), before = JSON.stringify(d), report = blueprintDefects(d);
    expect(report.defects.some((f) => /rear quarter/.test(f.area) && ['dent', 'crease', 'fold'].includes(f.kind))).toBe(true);
    expect(report.score).toBeLessThan(100); expect(JSON.stringify(d)).toBe(before);
  });
  it('passes a clean current fitted blueprint round trip, not only un-fitted sliders', () => {
    const d = createDefaultDesign('sedan');
    d.body.blueprint = { ...extractBlueprintFull(d), enabled: true };
    expect(blueprintDefects(solveBlueprint(d, []).design).score).toBe(100);
  });
  it('passes the same current slider surfaces with the legacy fitted offsets switched off', () => {
    for (const name of ['golf1', 'alfa159']) {
      const d = saved(name); delete d.body.blueprint;
      expect(blueprintDefects(d).score).toBe(100);
    }
  });
});
