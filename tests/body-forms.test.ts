import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import baseline from './body-legacy-cage-baseline.json';
import { BODY_TYPES, bodyParamDefs, bodyPreset, buildBody } from '../src/body';
import { bodyFormParamDefs } from '../src/body/form-params';
import { buildCage, RING, ROW, ST, type Cage } from '../src/body/cage';
import { buildShape } from '../src/body/build';
import { computeLayout2D, Probe } from '../src/body/panels';
import { pushClear } from '../src/body/grid';
import { buildCar, createDefaultDesign, normalizeDesign } from '../src/core/pipeline';
import type { CarDesign, Values } from '../src/core/design';
import { dropTest, settleTest } from '../src/beamng';
import { HELP_TEXT } from '../src/ui/help-text';

const edit = (d: CarDesign, v: Values): CarDesign => ({ ...d, body: { ...d.body, values: { ...d.body.values, ...v } } });
const base = () => createDefaultDesign('sedan');
const cage = (d: CarDesign) => buildCage(d.body.values, d.wheels);
const at = (c: Cage, s: number, k: number, axis = 2) => c.pos[(s * RING + k) * 3 + axis];
const hash = (arrays: (Float32Array | Float64Array)[]) => {
  const h = createHash('sha256');
  for (const a of arrays) h.update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
  return h.digest('hex');
};
const sample = (d: CarDesign, s: number, k: number, axis = 2) => {
  const g = buildShape(d, 2).grid;
  return g.pos[(s * 4 * g.V + k * 4) * 3 + axis];
};

describe('additive body form controls', () => {
  it('registers every control with neutral defaults, help, marks and a group', () => {
    expect(bodyFormParamDefs).toHaveLength(18);
    for (const p of bodyFormParamDefs) {
      expect(bodyParamDefs.find(d => d.id === p.id)).toBe(p);
      expect(p.default).toBe(0);
      expect(p.group.length).toBeGreaterThan(3);
      expect(HELP_TEXT[p.id]?.what.length).toBeGreaterThan(30);
      expect(p.marks!.length).toBeGreaterThanOrEqual(3);
      expect(p.marks!.every(m => m.value >= p.min && m.value <= p.max)).toBe(true);
    }
  });

  it.each(BODY_TYPES.map(b => b.id))('keeps default %s and old saved geometry byte-identical', type => {
    const c = buildCage(bodyPreset(type), {});
    // cabover_truck's baseline was re-recorded on purpose (fit-quality2): its 0.45 m front overhang is shorter than its wheel arch, which
    // folded the nose stations back over the fender (nose normals turning 170 degrees); buildCage now keeps a corner run ahead of the arch.
    // Every other preset is byte-identical to the old baseline.
    expect(hash([c.pos, c.sharpU, c.sharpV])).toBe(baseline[type as keyof typeof baseline]);
    const d = createDefaultDesign(type), old = edit(d, {});
    for (const p of bodyFormParamDefs) delete old.body.values[p.id];
    const g = buildShape(d, 2).grid, loaded = buildShape(normalizeDesign(old), 2).grid;
    expect(hash([loaded.pos, loaded.nrm])).toBe(hash([g.pos, g.nrm]));
  });

  it('rakes the upper and lower face independently about the bumper, with fixed wheel lips', () => {
    const d = edit(base(), { 'nose.bumperProtrusion': 0.04, 'nose.bumperHeight': 0.4 });
    const a = cage(d), upper = cage(edit(d, { 'nose.upperFaceRake': 20 }));
    const lower = cage(edit(d, { 'nose.lowerFaceRake': 25 }));
    expect(at(upper, 1, ROW.belt, 1)).toBeGreaterThan(at(a, 1, ROW.belt, 1) + 0.04);
    expect(at(upper, 1, ROW.sillBottom, 1)).toBe(at(a, 1, ROW.sillBottom, 1));
    expect(at(lower, 1, ROW.belt, 1)).toBe(at(a, 1, ROW.belt, 1));
    expect(at(lower, 1, ROW.sillBottom, 1)).toBeGreaterThan(at(a, 1, ROW.sillBottom, 1));
    expect(sample(edit(d, { 'nose.upperFaceRake': 20 }), 1, ROW.belt, 1)).toBeGreaterThan(sample(d, 1, ROW.belt, 1));
    expect(sample(edit(d, { 'nose.lowerFaceRake': 25 }), 1, ROW.sillBottom, 1)).toBeGreaterThan(sample(d, 1, ROW.sillBottom, 1));
    for (const b of [upper, lower]) {
      for (let s = ST.fArch0; s <= ST.fArch1; s++) for (let k = 2; k <= ROW.lip; k++) for (let axis = 0; axis < 3; axis++) expect(at(b, s, k, axis)).toBe(at(a, s, k, axis));
      expect(at(b, ST.cowl, ROW.roof)).toBe(at(a, ST.cowl, ROW.roof));
    }
  });

  it('rolls the hood edge and raises it separately from the lamp shoulder', () => {
    const d = base(), a = cage(d), rolled = cage(edit(d, { 'nose.hoodEdgeRoundness': 0.1 }));
    const high = cage(edit(d, { 'nose.hoodEdgeHeight': 0.08 }));
    expect(at(rolled, 1, ROW.roof)).toBeLessThan(at(a, 1, ROW.roof));
    expect(rolled.sharpU[ST.hoodFront * RING + ROW.roof]).toBeLessThan(a.sharpU[ST.hoodFront * RING + ROW.roof]);
    expect(at(high, ST.hoodFront, ROW.roof)).toBeGreaterThan(at(a, ST.hoodFront, ROW.roof) + 0.04);
    expect(at(high, ST.hoodFront, ROW.belt)).toBeCloseTo(at(a, ST.hoodFront, ROW.belt), 12);
    expect(at(high, ST.cowl, ROW.roof)).toBe(at(a, ST.cowl, ROW.roof));
    expect(sample(edit(d, { 'nose.hoodEdgeRoundness': 0.1 }), 1, ROW.roof)).toBeLessThan(sample(d, 1, ROW.roof));
    expect(sample(edit(d, { 'nose.hoodEdgeHeight': 0.08 }), 3, ROW.roof)).toBeGreaterThan(sample(d, 3, ROW.roof));
  });

  it.each([['nose.planRoundness', 1, 1], ['rear.planRoundness', 40, -1]] as const)('%s rounds the face over its height without changing taper or wheel width', (id, s, sign) => {
    const d = base(), a = cage(d), changed = edit(d, { [id]: 0.13 }), b = cage(changed);
    for (const k of [ROW.rocker, ROW.char, ROW.belt]) {
      expect(sign * (at(b, s, k, 1) - at(a, s, k, 1))).toBeGreaterThan(0.01);
      expect(at(b, s, k, 0)).toBe(at(a, s, k, 0));
    }
    expect(sign * (sample(changed, s, ROW.char, 1) - sample(d, s, ROW.char, 1))).toBeGreaterThan(0.005);
    expect(at(b, 20, ROW.belt, 0)).toBe(at(a, 20, ROW.belt, 0));
  });

  it('embosses a symmetric, converging, creased bonnet V in the actual subdivided skin', () => {
    const d = base(), changed = edit(d, { 'nose.bonnetVDepth': 0.025 }), a = cage(d), b = cage(changed);
    expect(at(b, 5, ROW.roofSide, 0)).toBeLessThan(at(b, 14, ROW.roofSide, 0));
    expect(at(b, 8, ROW.roofSide)).toBeGreaterThan(at(a, 8, ROW.roofSide));
    expect(b.sharpV[8 * RING + ROW.roofSide]).toBeGreaterThan(3);
    expect(sample(changed, 8, ROW.roofSide)).toBeGreaterThan(sample(d, 8, ROW.roofSide));
    expect(at(b, 20, ROW.roof)).toBe(at(a, 20, ROW.roof));
    for (const s of [3, 8, 14]) expect(at(b, s, RING - ROW.roofSide, 0)).toBe(-at(b, s, ROW.roofSide, 0));
    expect(changed.fixtures).toEqual(d.fixtures); expect(changed.body.lines ?? []).toEqual([]);
  });

  it('rolls the deck and tucks only the lower tail below the bumper line', () => {
    const d = base(), a = cage(d), rollD = edit(d, { 'rear.topRoll': 0.12 }), underD = edit(d, { 'rear.tumbleUnder': 30 });
    const roll = cage(rollD), under = cage(underD);
    expect(at(roll, 40, ROW.roof)).toBeLessThan(at(a, 40, ROW.roof) - 0.04);
    expect(roll.sharpU[ST.tailTop * RING + ROW.roof]).toBeLessThan(a.sharpU[ST.tailTop * RING + ROW.roof]);
    expect(sample(rollD, 40, ROW.roof)).toBeLessThan(sample(d, 40, ROW.roof));
    expect(at(under, 40, ROW.sillBottom, 1)).toBeLessThan(at(a, 40, ROW.sillBottom, 1));
    expect(at(under, 40, ROW.sillBottom, 0)).toBeLessThan(at(a, 40, ROW.sillBottom, 0));
    expect(sample(underD, 40, ROW.sillBottom, 1)).toBeLessThan(sample(d, 40, ROW.sillBottom, 1));
    expect(at(under, 40, ROW.roof)).toBe(at(a, 40, ROW.roof));
    expect(at(under, ST.rArch1, ROW.lip, 1)).toBe(at(a, ST.rArch1, ROW.lip, 1));
  });

  it('makes a convex tail with ordered tip/deck heights and feathers the haunch after the rear axle', () => {
    const d = edit(base(), { 'rear.haunch': 0.15 }), a = cage(d);
    const convexD = edit(d, { 'rear.faceConvexity': 0.1 }), convex = cage(convexD);
    const blendD = edit(d, { 'rear.haunchBlend': 1 }), blend = cage(blendD);
    expect(at(convex, 40, ROW.roof, 1)).toBeLessThan(at(a, 40, ROW.roof, 1));
    expect(sample(convexD, 40, ROW.roof, 1)).toBeLessThan(sample(d, 40, ROW.roof, 1));
    expect(at(blend, 37, ROW.belt)).toBeLessThan(at(a, 37, ROW.belt));
    expect(sample(blendD, 37, ROW.belt)).toBeLessThan(sample(d, 37, ROW.belt));
    expect(at(blend, 8, ROW.belt)).toBe(at(a, 8, ROW.belt));
    for (const height of [0.1, 0.5, 1.6]) {
      const b = cage(edit(convexD, { 'rear.tailHeight': height, 'rear.deckHeight': 0.65 }));
      expect([...b.pos].every(Number.isFinite)).toBe(true);
      for (let s = 39; s < 42; s++) for (let k = 0; k < 14; k++) expect(at(b, s, k, 1)).toBeGreaterThan(at(b, s - 1, k, 1));
    }
  });

  it('adjusts daylight height without moving the beltline or roof centre and can straighten the rail', () => {
    const d = base(), a = cage(d), tallD = edit(d, { 'cabin.glassHeight': 0.05 }), tall = cage(tallD);
    expect(at(tall, 22, ROW.rail) - at(a, 22, ROW.rail)).toBeCloseTo(0.05);
    expect(sample(tallD, 22, ROW.rail)).toBeGreaterThan(sample(d, 22, ROW.rail));
    expect(at(tall, 22, ROW.glassBase)).toBe(at(a, 22, ROW.glassBase));
    expect(at(tall, 22, ROW.roof)).toBe(at(a, 22, ROW.roof));
    const straightD = edit(d, { 'cabin.windowUpperLine': -1 }), straight = cage(straightD);
    const t = (straight.info.yUp[22] - straight.info.pins.header) / (straight.info.pins.roofEnd - straight.info.pins.header);
    expect(at(straight, 22, ROW.rail)).toBeCloseTo(at(straight, 18, ROW.rail) * (1 - t) + at(straight, 26, ROW.rail) * t);
    expect(sample(straightD, 22, ROW.rail)).toBeLessThan(sample(d, 22, ROW.rail));
    expect(at(cage(edit(d, { 'cabin.windowUpperLine': 0.5 })), 22, ROW.rail)).toBeGreaterThan(at(a, 22, ROW.rail));
  });

  it('makes the C-pillar fast/formal while keeping the deck landing fixed', () => {
    const d = base(), fastD = edit(d, { 'cabin.cPillarRake': -0.2 }), formalD = edit(d, { 'cabin.cPillarRake': 0.1 });
    const fast = cage(fastD), formal = cage(formalD);
    expect(fast.info.pins.roofEnd).toBeLessThan(formal.info.pins.roofEnd);
    expect(fast.info.pins.deckStart).toBe(formal.info.pins.deckStart);
    expect(sample(fastD, ST.roofEnd, ROW.rail, 1)).toBeLessThan(sample(formalD, ST.roofEnd, ROW.rail, 1));
  });

  it('grows quarter glass and reduces the adjacent rear door pane, with quarter-off unchanged', () => {
    const panes = (d: CarDesign) => { const b = buildShape(d, 2); return computeLayout2D(new Probe(b.grid, b.cage.info), null).panes; };
    const area = (pane: ReturnType<typeof panes>[number] | undefined) => {
      if (!pane || !('loops' in pane.region)) return 0;
      const p = pane.region.loops[0]; return Math.abs(p.reduce((a, b, i) => { const c = p[(i + 1) % p.length]; return a + b[0] * c[1] - c[0] * b[1]; }, 0)) / 2;
    };
    const d = base(), original = panes(d), grown = panes(edit(d, { 'cabin.quarterGlassSize': 0.2 }));
    expect(area(grown.find(p => p.name === 'glass_quarter_L'))).toBeGreaterThan(area(original.find(p => p.name === 'glass_quarter_L')));
    expect(area(grown.find(p => p.name === 'glass_side_RL'))).toBeLessThan(area(original.find(p => p.name === 'glass_side_RL')));
    const off = edit(d, { 'cabin.quarterWindow': false });
    expect(panes(edit(off, { 'cabin.quarterGlassSize': 0.3 }))).toEqual(panes(off));
    const body = buildBody(edit(d, { 'cabin.quarterGlassSize': 0.2 }));
    expect(body.meshes.some(m => m.name === 'glass_quarter_L')).toBe(true);
  });

  it.each(['coupe', 'sedan'])('keeps %s quarter panes monotonic under growth/shrink and bounded at the stops', type => {
    const d = createDefaultDesign(type);
    const area = (growth: number) => {
      const b = buildShape(edit(d, { 'cabin.quarterGlassSize': growth }), 2);
      const panes = computeLayout2D(new Probe(b.grid, b.cage.info), null).panes;
      const p = panes.find(p => p.name === 'glass_quarter_L');
      if (!p || !('loops' in p.region)) return 0;
      const points = p.region.loops[0];
      return Math.abs(points.reduce((sum, a, i) => { const c = points[(i + 1) % points.length]; return sum + a[0] * c[1] - c[0] * a[1]; }, 0)) / 2;
    };
    expect(area(-0.3)).toBeLessThanOrEqual(area(0) + 1e-8);
    expect(area(0.4)).toBeGreaterThan(area(0));
    expect(area(0.4)).toBeGreaterThanOrEqual(area(0.2));
  });

  it('rounds roof shoulders without moving the centre and raises/crispens only the front fender top', () => {
    const d = base(), a = cage(d), softD = edit(d, { 'cabin.roofSideCurve': 1 }), soft = cage(softD);
    expect(at(soft, 22, ROW.roofSide, 0)).toBeGreaterThan(at(a, 22, ROW.roofSide, 0));
    expect(at(soft, 22, ROW.roofSide)).toBeLessThan(at(a, 22, ROW.roofSide));
    expect(soft.sharpV[22 * RING + ROW.rail]).toBeLessThan(a.sharpV[22 * RING + ROW.rail]);
    expect(sample(softD, 22, ROW.roofSide, 0)).toBeGreaterThan(sample(d, 22, ROW.roofSide, 0));
    expect(at(soft, 22, ROW.roof)).toBe(at(a, 22, ROW.roof));
    const riseD = edit(d, { 'nose.shoulderRise': 0.1 }), rise = cage(riseD);
    expect(at(rise, 8, ROW.belt)).toBeGreaterThan(at(a, 8, ROW.belt));
    expect(sample(riseD, 8, ROW.belt)).toBeGreaterThan(sample(d, 8, ROW.belt));
    expect(at(rise, 8, ROW.roof)).toBe(at(a, 8, ROW.roof));
    expect(at(rise, ST.cowl, ROW.belt)).toBe(at(a, ST.cowl, ROW.belt));
    const crispD = edit(d, { 'nose.fenderSharpness': 4 }), crisp = cage(crispD);
    expect(crisp.sharpV[8 * RING + ROW.glassBase]).toBeGreaterThan(a.sharpV[8 * RING + ROW.glassBase]);
    expect(sample(crispD, 8, ROW.glassBase)).not.toBe(sample(d, 8, ROW.glassBase));
    expect(crisp.sharpV[32 * RING + ROW.belt]).toBe(a.sharpV[32 * RING + ROW.belt]);
  });

  const combined: Values = Object.fromEntries(bodyFormParamDefs.map(p => [p.id, p.marks![1].value]));
  it.each(BODY_TYPES.map(b => b.id))('keeps combined %s forms finite, symmetric and wheel-clear', type => {
    const d = edit(createDefaultDesign(type), { ...combined, 'cabin.cPillarRake': -0.12, 'cabin.glassHeight': -0.04 });
    const b = buildShape(d, 2);
    expect([...b.grid.pos].every(Number.isFinite)).toBe(true);
    expect(pushClear(new Float64Array(b.grid.pos), b.cage.info.arches)).toBe(0);
    for (let s = 0; s < b.grid.U; s += 7) for (let k = 1; k < b.grid.V / 2; k += 9) {
      const i = (s * b.grid.V + k) * 3, j = (s * b.grid.V + b.grid.V - k) * 3;
      expect(b.grid.pos[i]).toBeCloseTo(-b.grid.pos[j], 8);
      expect(b.grid.pos[i + 2]).toBeCloseTo(b.grid.pos[j + 2], 8);
    }
  });

  it.each(BODY_TYPES.map(b => b.id))('limits extreme %s form requests without non-finite or reversed cap strips', type => {
    const d = edit(createDefaultDesign(type), Object.fromEntries(bodyFormParamDefs.map(p => [p.id, p.max])));
    const b = cage(d);
    expect([...b.pos].every(Number.isFinite)).toBe(true);
    for (let k = 0; k < 14; k++) {
      for (let s = 0; s < 3; s++) expect(at(b, s, k, 1)).toBeLessThan(at(b, s + 1, k, 1));
      for (let s = 39; s < 42; s++) expect(at(b, s, k, 1)).toBeGreaterThan(at(b, s - 1, k, 1));
    }
  });

  it('exports combined forms lint-clean and stable through settle/drop, including saved-design round trip', () => {
    const d = edit(base(), { ...combined, 'cabin.cPillarRake': -0.12, 'cabin.quarterGlassSize': 0.15 });
    const loaded = normalizeDesign(JSON.parse(JSON.stringify(d)));
    for (const p of bodyFormParamDefs) expect(loaded.body.values[p.id]).toBe(d.body.values[p.id]);
    const car = buildCar(loaded, { quality: 'export' });
    expect(car.vehicle.issues.filter(i => i.level === 'error')).toEqual([]);
    expect(settleTest(car.vehicle, 2).stable).toBe(true);
    const drop = dropTest(car.vehicle, 0.5);
    expect(drop.ok).toBe(true); expect(drop.brokenBeams).toBe(0); expect(drop.maxSpeed).toBeLessThan(0.6);
    const b = buildShape(loaded, 3);
    expect(pushClear(new Float64Array(b.grid.pos), b.cage.info.arches)).toBe(0);
  });
});
