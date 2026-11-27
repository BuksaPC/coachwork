import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { CarDesign } from '../src/core/design';
import { normalizeDesign, createDefaultDesign } from '../src/core/pipeline';
import { applyBlueprint, curveTargets, extractBlueprint } from '../src/body/blueprint';
import { buildCage, KH, NS, RING, ROW } from '../src/body/cage';
import { buildShape } from '../src/body/build';
import { fitDesign } from '../src/ui/state/blueprint-ops';
import { blueprintFidelity } from '../src/body/blueprint-fidelity';
import { rowBelowZ, BLUEPRINT_FAIRNESS, MIN_PANEL_RADIUS, blueprintFairness, fairField, projectPanelBend } from '../src/body/blueprint-regularize';
import { subdivide } from '../src/body/subdiv';
import { blueprintCreases, blueprintDetail } from '../src/body/blueprint-resolution';

function invariants(d: CarDesign) {
  const cage = buildCage(d.body.values, d.wheels), ref = new Float64Array(cage.pos);
  applyBlueprint(cage, d.body.blueprint, []);
  for (let s = 0; s < NS; s++) for (let k = 0; k < KH; k++) {
    const a = (s * RING + k) * 3, b = (s * RING + (k === 0 ? 0 : RING - k)) * 3;
    if (k === 0 || k === KH - 1 || Math.abs(ref[a]) < 1e-9) expect(cage.pos[a]).toBe(0);
    else {
      expect(cage.pos[a] + cage.pos[b]).toBeCloseTo(0, 10);
      expect(cage.pos[a + 1]).toBeCloseTo(cage.pos[b + 1], 10);
      expect(cage.pos[a + 2]).toBeCloseTo(cage.pos[b + 2], 10);
    }
    if (k > 0) {
      const sign = Math.sign(ref[a] - ref[a - 3]);
      if (sign) expect(sign * (cage.pos[a] - cage.pos[a - 3])).toBeGreaterThanOrEqual(-1e-7);
      // Caps are front/rear faces, not z-ordered flank rows. Wheel-well liner rows deliberately double back.
      if (s >= 3 && s < NS - 3 && k >= ROW.rocker && k <= ROW.belt)
        expect(cage.pos[a + 2] - rowBelowZ(cage.pos, s, k)).toBeGreaterThanOrEqual(0.0119); // same-y clearance: rows are slanted in y
    }
  }
  const g = buildShape(d, 2).grid;
  for (let i = 0; i < g.U; i++) {
    for (const j of [0, g.V / 2]) expect(g.pos[(i * g.V + j) * 3]).toBeCloseTo(0, 10);
    for (let j = 1; j < g.V / 2; j++) {
      const a = (i * g.V + j) * 3, b = (i * g.V + g.V - j) * 3;
      expect(g.pos[a] + g.pos[b]).toBeCloseTo(0, 9);
      expect(g.pos[a + 2] - g.pos[b + 2]).toBeCloseTo(0, 9);
    }
  }
}

describe.each(['golf1', 'alfa159'])('%s blueprint regression (fresh fit, no cached solution)', (car) => {
  let d: CarDesign;
  beforeAll(() => {
    const input = normalizeDesign(JSON.parse(readFileSync(`tests/fixtures/${car}-blueprint.json`, 'utf8')));
    delete input.references;
    delete input.body.blueprint!.fit;
    const r = fitDesign(input);
    d = r.design;
    expect(r.result!.fit.strength).toBe(1);
    expect(r.result!.folds).toBe(0);
  }, 180000);

  it('meets a fidelity budget for EVERY visible curve, including seams', () => {
    const rows = blueprintFidelity(d);
    expect(rows.length).toBe(car === 'golf1' ? 16 : 24);
    const budget: Record<string, [number, number]> = {
      // the inferred Alfa nose overhang is ~0.1 m longer than the saved sliders (the plan nose is drawn there): max 63 mm
      top: [10, car === 'alfa159' ? 80 : 60], shoulder: [10, 30], belt: [10, 40], rail: [5, 20], sill: [15, 80], // alfa top max 70 -> 80 mm: smooth row basis trades a few mm for ripple-free rows
      plan: [15, 60], secM: [15, 40], wsSide: [25, 55], rwSide: [25, 55],
      archF: [10, 30], archR: [car === 'golf1' ? 12 : 11.5, 30], wsFront: [10, 25],
      // the Alfa's drawn rear-door edge runs along the rear arch lip: it is pulled back (up to ~12 cm at the lower corner, 25 mm RMS) so the
      // door cut never overlaps the arch (no torn lip edge / exposed door frame). The checker flags any door cut closer than 60 mm to a lip.
      doorR: [car === 'alfa159' ? 30 : 2, car === 'alfa159' ? 130 : 10] // archR 9.2 -> 10.8 mm: flank bands stop at the next governed outline; cage hits the lip to <0.1 mm
    };
    for (const r of rows) {
      const [rms, max] = budget[r.id] ?? (r.id.startsWith('pl.') ? [3, 20] : [2, 10]);
      expect(r.rms, `${r.id} RMS mm`).toBeLessThan(rms);
      expect(r.max, `${r.id} max mm`).toBeLessThan(max);
    }
  });

  it('bounds crease-aware panel roughness independently of trace fidelity', () => {
    const cage = buildCage(d.body.values, d.wheels);
    const q = blueprintFairness(cage, d.body.blueprint!.fit!.offsets);
    // Old solver: Golf 55.4/325.8 mm; Alfa 32.1/233.8 mm RMS/max second differences.
    // Golf 0.052 -> 0.060: the clean pass blends the character line into the rear arch (zero surface defects) which moves those rows.
    expect(q.rms).toBeLessThan(car === 'golf1' ? 0.06 : 0.026);
    expect(q.max).toBeLessThan(car === 'golf1' ? 0.3 : 0.16);
  });

  it('preserves symmetry, closed centreline/caps and row order through cage and detail', () => invariants(d));
});

describe('blueprint solver machinery', () => {
  it('carries every outline across a smooth band, and sections along the car', () => {
    const d = createDefaultDesign('coupe'), bp = extractBlueprint(d), cage = buildCage(d.body.values, d.wheels);
    const top = bp.curves.find((c) => c.id === 'top')!;
    const t = curveTargets([{ ...top, points: top.points.map((p) => ({ ...p, v: p.v + 0.1 })) }], cage);
    const roofSide = 21 * KH + ROW.roofSide;
    expect(t.nz[roofSide]).toBeGreaterThan(0);
    expect(t.nz[roofSide]).toBeLessThan(1);
    expect(t.z[roofSide] - cage.pos[(21 * RING + ROW.roofSide) * 3 + 2]).toBeGreaterThan(0.03);
    const sec = bp.curves.find((c) => c.id === 'secM')!;
    const q = curveTargets([sec], cage);
    expect(q.nx[20 * KH + ROW.char]).toBeGreaterThan(0);
    expect(q.nx[21 * KH + ROW.char]).toBe(1);
  });

  it('creates real mirrored semi-sharp creases from visible character curves only', () => {
    const d = createDefaultDesign('coupe'), bp = extractBlueprint(d), cage = buildCage(d.body.values, d.wheels);
    cage.sharpV.fill(0);
    blueprintCreases(cage, bp);
    for (const k of [ROW.shoulder, ROW.belt]) {
      expect(cage.sharpV[21 * RING + k]).toBeGreaterThanOrEqual(1.5);
      expect(cage.sharpV[21 * RING + RING - k]).toBe(cage.sharpV[21 * RING + k]);
    }
  });

  it('reaches sub-station detail without changing topology or saved sculpt', () => {
    const d = createDefaultDesign('coupe'), cage = buildCage(d.body.values, d.wheels);
    const g = subdivide({ ...cage, U: NS, V: RING }, 2), index = ((20 * 4 + 2) * g.V + ROW.belt * 4) * 3;
    const y = g.pos[index + 1], z = g.pos[index + 2], before = new Float64Array(g.pos);
    const bp = { enabled: true, detail: true, fit: { offsets: new Array(NS * KH * 3).fill(0), strength: 1 }, curves: [{
      id: 'belt', view: 'side' as const, row: ROW.belt,
      points: [{ h: y - 0.1, v: z }, { h: y, v: z + 0.012, corner: true }, { h: y + 0.1, v: z }]
    }] };
    blueprintCreases(cage, bp);
    expect(blueprintDetail(g, cage, bp)).toBeGreaterThan(0);
    expect(g.pos.length).toBe(before.length);
    expect(Math.abs(g.pos[index + 2] - z - 0.012)).toBeLessThan(0.002);
    expect(d.body.sculpt.offsets).toEqual({});
  });

  it('bi-Laplacian penalises offset oscillations, not the underlying template', () => {
    const cage = buildCage(createDefaultDesign('coupe').body.values, {});
    cage.sharpU.fill(0); cage.sharpV.fill(0);
    const target = new Float64Array(NS * KH), weights = new Float32Array(NS * KH).fill(1);
    for (let s = 0; s < NS; s++) for (let k = 0; k < KH; k++) target[s * KH + k] = (s + k) % 2 ? 0.05 : -0.05;
    const energy = (a: Float64Array) => { let sum = 0; for (let i = KH; i < a.length - KH; i++) sum += (a[i - KH] - 2 * a[i] + a[i + KH]) ** 2; return sum; };
    expect(energy(fairField(target, weights, cage, BLUEPRINT_FAIRNESS))).toBeLessThan(energy(fairField(target, weights, cage, 0)) / 1.5);
    expect(fairField(new Float64Array(NS * KH), weights, cage).every((v) => v === 0)).toBe(true);
  });

  it('projects a too-tight smooth bend to the minimum physical radius', () => {
    const p = new Float64Array([-0.02, 0, 0, 0, 0, 0.05, 0.02, 0, 0]);
    projectPanelBend(p, 0, 3, 6);
    const a = Math.hypot(p[3] - p[0], p[5] - p[2]), b = Math.hypot(p[6] - p[3], p[8] - p[5]);
    const radius = a * b / (2 * p[5]);
    expect(radius).toBeCloseTo(MIN_PANEL_RADIUS, 8);
  });
});
