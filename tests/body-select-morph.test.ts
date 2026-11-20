import { describe, expect, it } from 'vitest';
import { Euler, PerspectiveCamera, Vector3 } from 'three';
import { BODY_TYPES, applyBrush, buildBody, moveCagePoints } from '../src/body';
import { buildShape, gridSize, SCULPT_LEVEL, TOPOLOGY } from '../src/body/build';
import { ROW, ST } from '../src/body/cage';
import { gridNormals, pushClear, type SurfaceGrid } from '../src/body/grid';
import { FEATURES, editSelection, falloffWeight, insidePolygon, mirrorIndex, neighbours, selectionCentroid, selectionDomain, selectionRing, smartSelect, softWeights, transformSelection, visibleVertex, type MorphTransform } from '../src/body/select-morph';
import { combineSculpt, normalizeMorphs, normalizeSelections, saveMorph } from '../src/body/sculpt-layers';
import { makeSurface } from '../src/body/surface';
import { buildCar, createDefaultDesign, normalizeDesign } from '../src/core/pipeline';
import type { CarDesign, SculptLayer } from '../src/core/design';
import type { CarLayout } from '../src/core/contracts';
import type { Vec3 } from '../src/core/mesh';
import { DesignStore } from '../src/ui/state/store';
import { dropTest, settleTest } from '../src/beamng';
import { writeCollada } from '../src/export';

const design = createDefaultDesign();
const shape = buildShape(design, SCULPT_LEVEL);
const withLayer = (layer: SculptLayer, d = design): CarDesign => ({ ...d, body: { ...d.body, sculpt: layer } });
const xyz = (g: SurfaceGrid, i: number): Vec3 => [g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2]];
const closeVec = (a: Vec3, b: Vec3, eps = 2e-6) => expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeLessThan(eps);
const translate = (delta: Vec3, symmetric = false): MorphTransform => ({ kind: 'translate', delta, symmetric });

/** Closed periodic skin of a tube viewed from +X. No browser or WebGL required. */
function tube(radius = 1, U = 5, V = 16): SurfaceGrid {
  const pos = new Float64Array(U * V * 3);
  for (let u = 0; u < U; u++) for (let v = 0; v < V; v++) pos.set([radius * Math.sin(v / V * 2 * Math.PI), u - (U - 1) / 2, -radius * Math.cos(v / V * 2 * Math.PI)], (u * V + v) * 3);
  return { U, V, pos, nrm: gridNormals(pos, U, V), us: Float64Array.from({ length: U }, (_, i) => i / (U - 1)), vs: Float64Array.from({ length: V }, (_, i) => i / V) };
}

describe('visible-only surface selection', () => {
  it('occlusion helper rejects a hidden vertex even if its normal faces a synthetic camera', () => {
    const g = tube(), surface = makeSurface(g, {} as CarLayout);
    const camera = new PerspectiveCamera(40, 1, 0.1, 20);
    camera.up.set(0, 0, 1); camera.position.set(4, 0, 0); camera.lookAt(0, 0, 0); camera.updateMatrixWorld();
    const near = xyz(g, 2 * g.V + 4), far = xyz(g, 2 * g.V + 12), eye: Vec3 = [4, 0, 0];
    const a = new Vector3(...near).project(camera), b = new Vector3(...far).project(camera);
    expect(a.x).toBeCloseTo(b.x); expect(a.y).toBeCloseTo(b.y);
    expect(visibleVertex(near, [1, 0, 0], eye, surface.raycast)).toBe(true);
    expect(visibleVertex(far, [-1, 0, 0], eye, surface.raycast)).toBe(false); // back-facing
    expect(visibleVertex(far, [1, 0, 0], eye, surface.raycast)).toBe(false); // occluded, not just back-facing
    expect(visibleVertex(near, [1, 0, 0], eye, () => null)).toBe(false);
    expect(visibleVertex(eye, [1, 0, 0], eye, surface.raycast)).toBe(false);
  });

  it('supports box/lasso winding, replace/add/subtract, periodic grow/shrink and coarse sampling', () => {
    expect(insidePolygon(5, 5, [[0, 0], [10, 0], [10, 10], [0, 10]])).toBe(true);
    expect(insidePolygon(11, 5, [[0, 10], [10, 10], [10, 0], [0, 0]])).toBe(false);
    expect(insidePolygon(5, 6, [[0, 0], [10, 0], [10, 10], [5, 3], [0, 10]])).toBe(false); // concave lasso
    expect(insidePolygon(0, 0, [])).toBe(false);
    expect(editSelection([1, 2], [2, 3], 'replace')).toEqual([2, 3]);
    expect(editSelection([1, 2], [2, 3], 'add')).toEqual([1, 2, 3]);
    expect(editSelection([1, 2], [2, 3], 'subtract')).toEqual([1]);
    const g = shape.grid, id = 80 * g.V;
    expect(neighbours(id, g.U, g.V)).toContain(id + g.V - 1);
    const grown = selectionRing(g, [id]);
    expect(grown).toHaveLength(5);
    expect(selectionRing(g, grown, true)).toEqual([id]);
    const coarse = selectionDomain(g, true);
    expect(coarse).toHaveLength(42 * 26);
    expect(coarse.every((i) => Math.floor(i / g.V) % 4 === 0 && i % g.V % 4 === 0)).toBe(true);
    expect(selectionRing(g, [id], false, true)).toContain(id + 4 * g.V);
    const inverted = selectionDomain(g).filter((i) => !new Set(grown).has(i));
    expect(inverted.length + grown.length).toBe(g.U * g.V);
  });
});

describe('role-derived smart selections', () => {
  for (const type of BODY_TYPES) it(`${type.id}: all features nonempty and symmetric at both resolutions`, () => {
    const d = createDefaultDesign(type.id), g = buildShape(d, SCULPT_LEVEL).grid;
    for (const coarse of [false, true]) for (const feature of FEATURES) {
      const left = smartSelect(g, feature, 'L', coarse, Number(d.body.values['cabin.bPillar']));
      const right = smartSelect(g, feature, 'R', coarse, Number(d.body.values['cabin.bPillar']));
      expect(left.length, `${feature}, coarse=${coarse}`).toBeGreaterThan(0);
      expect(new Set(right)).toEqual(new Set(left.map((i) => mirrorIndex(i, g.V))));
      const both = smartSelect(g, feature, 'C', coarse);
      expect(new Set(both)).toEqual(new Set([...smartSelect(g, feature, 'L', coarse), ...smartSelect(g, feature, 'R', coarse)]));
    }
    const lip = smartSelect(g, 'front arch lip', 'L');
    expect(lip.every((i) => Math.abs(i % g.V / 4 - ROW.lip) <= 0.5 && Math.floor(i / g.V) / 4 >= ST.fArch0)).toBe(true);
  });
});

describe('soft surface falloff', () => {
  for (const curve of ['smooth', 'linear', 'sharp', 'constant'] as const) it(`${curve}: monotonic bounded weights, zero-radius hard selection`, () => {
    const samples = [0, 0.1, 0.4, 0.7, 1, 1.1].map((d) => falloffWeight(d, 1, curve));
    expect(samples[0]).toBe(1); expect(samples.at(-1)).toBe(0);
    for (let i = 1; i < samples.length; i++) expect(samples[i]).toBeLessThanOrEqual(samples[i - 1]);
    const g = tube(), id = 2 * g.V + 4, weights = softWeights(g, [id], 2.1, curve);
    expect(weights[id]).toBe(1);
    expect(weights[id + g.V]).toBeLessThanOrEqual(weights[id]);
    expect(weights[id + 2 * g.V]).toBeLessThanOrEqual(weights[id + g.V]);
    const hard = softWeights(g, [id], 0, curve);
    expect([...hard].filter(Boolean)).toEqual([1]);
    expect([...softWeights(g, [], 1, curve)].every((x) => x === 0)).toBe(true);
  });
  it('uses surface distance, not a shortcut through thin panels, and connects the periodic seam', () => {
    const g = tube(0.02), id = 2 * g.V;
    const weights = softWeights(g, [id, id, -1, NaN, 99999], 0.05, 'linear');
    expect(weights[id + 8]).toBe(0); // only 4 cm away in space, >6 cm around the skin
    expect(weights[id + g.V - 1]).toBeCloseTo(weights[id + 1]);
  });
});

describe('morph transforms and history', () => {
  const ids = smartSelect(shape.grid, 'roof panel', 'L');
  it('translates numerically with an axis lock; repeated previews from drag start do not accumulate', () => {
    const op = { ...translate([0.02, 0.01, 0.03]), axis: 'z' as const };
    const layer = transformSelection(design, shape, ids, 0, 'smooth', op);
    const moved = buildShape(withLayer(layer), SCULPT_LEVEL);
    closeVec(xyz(moved.grid, ids[0]), xyz(shape.grid, ids[0]).map((x, c) => x + (c === 2 ? 0.03 : 0)) as Vec3);
    expect(transformSelection(design, shape, ids, 0, 'smooth', op)).toEqual(layer);
    const restored = transformSelection(withLayer(layer), moved, ids, 0, 'smooth', translate([0, 0, -0.03]));
    expect(Object.keys(restored.offsets)).toHaveLength(0);
    const store = new DesignStore(design);
    // Preview computation leaves the design alone. Release is the only commit.
    for (let n = 1; n < 10; n++) transformSelection(design, shape, ids, 0.1, 'smooth', translate([0, 0, n / 1000]));
    expect(store.state.get().canUndo).toBe(false);
    store.commit(withLayer(layer));
    store.undo(); expect(store.design).toBe(design); expect(store.state.get().canUndo).toBe(false);
    store.redo(); expect(store.design.body.sculpt).toEqual(layer);
  });

  it('rotates/scales about the selection centroid and inflates along each local normal', () => {
    const center = selectionCentroid(shape.grid, ids), id = ids[Math.floor(ids.length / 2)], p = xyz(shape.grid, id);
    for (const kind of ['rotate', 'scale'] as const) {
      const delta: Vec3 = kind === 'rotate' ? [8, -4, 6] : [1.01, 1.02, 1.03];
      const layer = transformSelection(design, shape, ids, 0, 'linear', { kind, delta, symmetric: false });
      const result = buildShape(withLayer(layer), SCULPT_LEVEL);
      const v = new Vector3(...p).sub(new Vector3(...center));
      if (kind === 'rotate') v.applyEuler(new Euler(...delta.map((d) => d * Math.PI / 180) as Vec3));
      else v.multiply(new Vector3(...delta));
      v.add(new Vector3(...center));
      closeVec(xyz(result.grid, id), [v.x, v.y, v.z]);
    }
    const layer = transformSelection(design, shape, ids, 0, 'linear', { kind: 'normal', delta: [0.01, 0, 0], symmetric: false });
    const result = buildShape(withLayer(layer), SCULPT_LEVEL);
    closeVec(xyz(result.grid, id), p.map((x, c) => x + shape.grid.nrm[id * 3 + c] * 0.01) as Vec3);
  });

  it('mirrors either selected side without double-applying; centreline remains welded', () => {
    const g = shape.grid, id = 82 * g.V + 44, mirror = mirrorIndex(id, g.V);
    for (const seeds of [[id], [mirror], [id, mirror]]) {
      const layer = transformSelection(design, shape, seeds, 0.15, 'smooth', translate([0.01, 0.02, 0.03], true));
      const result = buildShape(withLayer(layer), SCULPT_LEVEL).grid;
      const left = xyz(result, id), right = xyz(result, mirror);
      closeVec(right, [-left[0], left[1], left[2]]);
      expect(left[2] - g.pos[id * 3 + 2]).toBeCloseTo(0.03, 5);
    }
    const center = 82 * g.V + g.V / 2;
    const layer = transformSelection(design, shape, [center], 0, 'constant', translate([0.05, 0, 0], true));
    expect(Object.keys(layer.offsets)).toHaveLength(0);
  });

  it('clamps a morph out of the wheel and reports the maximum clearance correction; warns on severe folds', () => {
    const arch = smartSelect(shape.grid, 'front arch lip', 'L');
    const layer = transformSelection(design, shape, arch, 0.1, 'smooth', translate([0, 0, -0.25], true));
    const sb = buildShape(withLayer(layer), SCULPT_LEVEL);
    expect(sb.warnings.some((w) => /clearance.*mm/.test(w))).toBe(true);
    const p = sb.grid.pos.slice();
    pushClear(p, sb.cage.info.arches);
    const drift = Math.max(...p.map((x, i) => Math.abs(x - sb.grid.pos[i])));
    expect(drift).toBeLessThan(0.002); // clearance is stable under a second pass
    const bad = transformSelection(design, shape, ids, 0, 'constant', translate([0, -4, -3]));
    expect(buildShape(withLayer(bad), SCULPT_LEVEL).warnings.some((w) => /self-intersection/.test(w))).toBe(true);
  });
});

describe('saved selections and custom morph layers', () => {
  const ids = smartSelect(shape.grid, 'hood panel', 'C');
  const before = transformSelection(design, shape, ids, 0.15, 'smooth', translate([0, 0, 0.005]));
  const base = withLayer(before), sb = buildShape(base, SCULPT_LEVEL);
  const after = transformSelection(base, sb, ids, 0.15, 'smooth', translate([0, 0, 0.025]));
  const morphed = withLayer(after);
  const slider = saveMorph(morphed, before, 'Raised hood', 'hood');
  const at = (value: number): CarDesign => ({ ...slider, body: { ...slider.body, morphs: slider.body.morphs!.map((m) => ({ ...m, value })) } });

  it('captures only the last delta: zero is base, one is the morph, negative extrapolates; independent sliders add', () => {
    expect(slider.body.sculpt).toBe(before);
    expect(slider.body.morphs![0].value).toBe(1);
    expect(buildShape(at(0), SCULPT_LEVEL).grid.pos).toEqual(sb.grid.pos);
    const full = buildShape(at(1), SCULPT_LEVEL), direct = buildShape(morphed, SCULPT_LEVEL);
    for (let i = 0; i < full.grid.pos.length; i++) expect(full.grid.pos[i]).toBeCloseTo(direct.grid.pos[i], 8);
    const combo = combineSculpt(at(-1).body, TOPOLOGY);
    for (const [k, v] of Object.entries(before.offsets)) closeVec(combo.offsets[k], v.map((x, c) => 2 * x - (after.offsets[k]?.[c] ?? 0)) as Vec3, 1e-8);
    const two = { ...slider.body, morphs: [{ ...slider.body.morphs![0], value: 0.5 }, { ...slider.body.morphs![0], id: 'copy', value: 0.5 }] };
    const a = combineSculpt(two, TOPOLOGY), b = combineSculpt(slider.body, TOPOLOGY);
    expect(Object.keys(a.offsets)).toEqual(Object.keys(b.offsets));
    for (const key of Object.keys(a.offsets)) closeVec(a.offsets[key], b.offsets[key], 1e-12);
  });

  it('follows wheelbase changes at the same topology-bound vertices and local frame offsets', () => {
    const change = (d: CarDesign) => ({ ...d, body: { ...d.body, values: { ...d.body.values, 'size.wheelbase': 3.2 } } });
    const withMorph = buildShape(change(slider), SCULPT_LEVEL), without = buildShape(change(base), SCULPT_LEVEL);
    const i = ids[Math.floor(ids.length / 2)], delta = slider.body.morphs![0].layer.offsets[i];
    expect(delta).toBeTruthy();
    const f = withMorph.frames, q = i * 9;
    const world = [0, 1, 2].map((c) => f[q + c] * delta[0] + f[q + 3 + c] * delta[1] + f[q + 6 + c] * delta[2]) as Vec3;
    closeVec(xyz(withMorph.grid, i), xyz(without.grid, i).map((x, c) => x + world[c]) as Vec3);
    expect(Math.abs(withMorph.grid.pos[i * 3 + 1] - buildShape(slider, SCULPT_LEVEL).grid.pos[i * 3 + 1])).toBeGreaterThan(0.05);
    const fine = buildShape(slider, SCULPT_LEVEL + 1).grid;
    expect(fine.U).toBe(gridSize(3).U);
    expect([...fine.pos].every(Number.isFinite)).toBe(true);
  });

  it('round-trips JSON, saved selections, history and legacy designs; ignores malformed data and stale topology', () => {
    const saved: CarDesign = { ...slider, body: { ...slider.body, selections: [{ id: 'hood', name: 'Hood', topology: TOPOLOGY, indices: ids }] } };
    expect(normalizeDesign(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
    expect(normalizeDesign(JSON.parse(JSON.stringify(design)))).toEqual(design);
    const store = new DesignStore(morphed); store.commit(saved); store.undo(); expect(store.design).toBe(morphed); store.redo(); expect(store.design).toBe(saved);
    store.load(JSON.parse(JSON.stringify(saved))); expect(store.design.body.morphs).toEqual(saved.body.morphs);
    expect(normalizeSelections([{}, null, { id: 'x', name: 'X', topology: TOPOLOGY, indices: [2, 2, -1, 1.2, '3', Infinity, 17160] }])[0].indices).toEqual([2]);
    expect(normalizeMorphs([{ id: 'x', name: 'X', value: 99, layer: { topology: TOPOLOGY, offsets: { 1: [1, 2, 3], 2: [1], 3: [0, NaN, 0], '-1': [0, 1, 0] } } }])[0]).toMatchObject({ value: 1, layer: { offsets: { 1: [1, 2, 3] } } });
    const stale: CarDesign = { ...design, body: { ...design.body, morphs: [{ id: 'old', name: 'Old', value: 1, layer: { topology: 'old-grid', offsets: { 100: [1, 0, 0] } } }] } };
    const ignored = buildShape(stale, SCULPT_LEVEL);
    expect(ignored.grid.pos).toEqual(shape.grid.pos); expect(ignored.warnings.some((w) => /topology.*ignored/.test(w))).toBe(true);
  });

  it('keeps brush/cage edits additive above active sliders, and exports a lint-clean, stable car', () => {
    const body = buildBody(slider);
    const cageLayer = moveCagePoints(slider, body, [20 * 26 + 13], [0, 0, 0.005], true);
    expect(cageLayer.offsets).not.toEqual(before.offsets);
    const point = body.surface.pointAt(0.25, 0.5);
    const brushLayer = applyBrush(slider, body, { kind: 'grab', point: point.position, normal: point.normal, radius: 0.2, strength: 1, delta: [0, 0, 0.005], symmetric: true, invert: false });
    expect(brushLayer.offsets).not.toEqual(before.offsets);
    expect(slider.body.morphs![0].value).toBe(1);
    const car = buildCar(slider, { quality: 'export' });
    expect(car.design.body.morphs).toEqual(slider.body.morphs);
    expect(car.vehicle.issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(writeCollada(car.meshes, { materialPrefix: slider.meta.vehicleId })).toContain('hood_skin');
    expect(settleTest(car.vehicle, 2).stable).toBe(true);
    const drop = dropTest(car.vehicle, 0.5);
    expect(drop.ok).toBe(true); expect(drop.brokenBeams).toBe(0); expect(drop.maxSpeed).toBeLessThan(0.6);
  });
});
