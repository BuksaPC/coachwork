import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import legacyCages from './body-legacy-cage-baseline.json';
import { BODY_TYPES, bodyPreset, buildBody } from '../src/body';
import { buildShape, lineParams, stationUV, TOPOLOGY } from '../src/body/build';
import { buildCage, ROW, RING, ST } from '../src/body/cage';
import { createBodyLine, lineProfile, normalizeLines, presetLinePoints } from '../src/body/lines';
import { computeLayout2D, Probe } from '../src/body/panels';
import { pushClear } from '../src/body/grid';
import { buildCar, createDefaultDesign, normalizeDesign } from '../src/core/pipeline';
import { dropTest, settleTest } from '../src/beamng';
import type { CarDesign, Values } from '../src/core/design';
import { addBodyLine } from '../src/ui/state/line-ops';

const edit = (d: CarDesign, patch: Values): CarDesign => ({ ...d, body: { ...d.body, values: { ...d.body.values, ...patch } } });
const cage = (d: CarDesign) => buildCage(d.body.values, d.wheels);
const at = (d: CarDesign, s: number, row: number, c: number) => cage(d).pos[(s * RING + row) * 3 + c];
const shaped = (type = 'hatchback', patch: Values = {}) => edit(createDefaultDesign(type), { 'rear.profile': 'shaped', ...patch });

describe('real-car body-shape regressions', () => {
  it.each(['hatchback', 'sedan'])('keeps blunt %s nose and tail caps painted, with black underfloor retained', (type) => {
    const d = edit(createDefaultDesign(type), { 'nose.bluntness': 0.96, 'nose.chin': 0, 'nose.grilleSize': 0, 'nose.intakeSize': 0, 'rear.bluntness': 0.96 });
    const sb = buildShape(d, 2);
    const ops = computeLayout2D(new Probe(sb.grid, sb.cage.info), null).ops;
    const under = ops.find((o) => o.type === 'material' && o.material === 'trim_black')!;
    expect('fn' in under.region).toBe(true);
    if (!('fn' in under.region)) return;
    const { su, sv } = stationUV();
    for (const v of [sv[ROW.floor], 1 - sv[ROW.floor]]) {
      expect(under.region.fn(su[ST.noseFace], v)).toBeGreaterThan(0);
      expect(under.region.fn(su[ST.tailFace], v)).toBeGreaterThan(0);
      expect(under.region.fn(su[20], v)).toBeLessThan(0);
    }
  });

  it('pins the roof end independently of the cowl and windscreen, retaining old roof-length semantics', () => {
    const d = edit(createDefaultDesign('sedan'), { 'cabin.roofAnchor': 'end', 'cabin.roofEnd': 2.1 });
    const moved = edit(d, { 'cabin.aPillar': 0.3, 'cabin.windscreenAngle': 42 });
    expect(cage(d).info.pins.roofEnd).toBeCloseTo(cage(moved).info.pins.roofEnd);
    expect(cage(d).info.pins.header).not.toBeCloseTo(cage(moved).info.pins.header);
    expect(cage(d).info.warnings.join(' ')).toContain('Roof length has no effect');
    const legacy = edit(d, { 'cabin.roofAnchor': 'length', 'cabin.roofLength': 0.6 });
    expect(cage(legacy).info.pins.roofEnd - cage(legacy).info.pins.header).toBeCloseTo(0.6);
  });

  it('keeps old saved cages and line profiles identical through normalization', () => {
    const d = createDefaultDesign('hatchback');
    const old = JSON.parse(JSON.stringify(d)) as CarDesign;
    for (const id of ['cabin.roofAnchor', 'cabin.roofEnd', 'rear.profile', 'rear.hatchAngle', 'nose.vShape', 'nose.faceHeightCentre', 'nose.bumperProtrusion', 'nose.bumperThickness', 'nose.bumperHeight', 'rear.bumperProtrusion', 'rear.bumperThickness']) delete old.body.values[id];
    expect(cage(normalizeDesign(old)).pos).toEqual(cage(d).pos);
    expect(cage(old).pos).toEqual(cage(d).pos);
    const { profile: _, ...line } = createBodyLine('old', 0);
    expect(normalizeLines([line])).toEqual([line]);
    expect(lineProfile(0.02, 0.12, 'ridge', 1, 1)).toBeCloseTo(4 / 9);
  });

  it.each(BODY_TYPES.map((b) => b.id))('preserves pre-fix %s cage positions and creases byte-for-byte', (type) => {
    // Captured from the committed cage/params before this change, not from the new implementation.
    // Material-only black-mouth repairs must not change the saved geometry or sculpt topology.
    const c = buildCage(bodyPreset(type), {});
    const hash = createHash('sha256');
    for (const data of [c.pos, c.sharpU, c.sharpV]) hash.update(new Uint8Array(data.buffer));
    // cabover_truck's baseline was re-recorded on purpose (fit-quality2): its 0.45 m front overhang is shorter than its wheel arch, which
    // folded the nose stations back over the fender (nose normals turning 170 degrees); buildCage now keeps a corner run ahead of the arch.
    // Every other preset is byte-identical to the old baseline.
    expect(hash.digest('hex')).toBe(legacyCages[type as keyof typeof legacyCages]);
  });

  it.each(['hatch', 'kammback'])('%s angle remains visible when a long roof reaches the tail, without a deck', (tail) => {
    const d = shaped('hatchback', { 'rear.tailType': tail, 'cabin.roofLength': 3, 'rear.deckLength': 0.4, 'rear.windowAngle': 38 });
    const a = cage(d), b = cage(edit(d, { 'rear.windowAngle': 68 }));
    expect(Math.abs(a.info.pins.roofEnd - b.info.pins.roofEnd)).toBeGreaterThan(0.15);
    expect(a.info.pins.tailTop - a.info.pins.deckStart).toBeCloseTo(0.012);
    expect(a.info.warnings.join(' ')).toMatch(/Roof end limited.*Deck length has no effect/);
    expect([...buildShape(d, 2).grid.pos].every(Number.isFinite)).toBe(true);
  });

  it('makes hatch, Kamm cut and wagon silhouettes distinct and reports overridden controls', () => {
    const d = shaped('hatchback', { 'cabin.roofLength': 3, 'rear.windowAngle': 55 });
    const hatch = cage(d), kamm = cage(edit(d, { 'rear.tailType': 'kammback' })), wagon = cage(edit(d, { 'rear.tailType': 'wagon' }));
    const z = (c: ReturnType<typeof cage>) => c.pos[(ST.tailTop * RING + ROW.roof) * 3 + 2];
    expect(z(kamm) - z(hatch)).toBeGreaterThan(0.15);
    expect(wagon.info.pins.roofEnd - kamm.info.pins.roofEnd).toBeGreaterThan(0.15);
    expect(wagon.info.warnings.join(' ')).toContain('vertical wagon gate');
  });

  it('shows wagon rear glass angle inside its vertical outer gate', () => {
    const d = shaped('wagon', { 'rear.windowAngle': 45 });
    const other = edit(d, { 'rear.windowAngle': 80 });
    expect(at(d, ST.roofEnd, ROW.rail, 1)).toBe(at(other, ST.roofEnd, ROW.rail, 1));
    expect(Math.abs(at(d, ST.roofEnd, ROW.roof, 1) - at(other, ST.roofEnd, ROW.roof, 1))).toBeGreaterThan(0.15);
  });

  it('rakes the thick outer C-pillar separately from the centre rear glass', () => {
    const d = shaped('hatchback', { 'rear.hatchAngle': 40, 'cabin.roofLength': 3 });
    const other = edit(d, { 'rear.hatchAngle': 80 });
    expect(Math.abs(at(d, ST.roofEnd, ROW.rail, 1) - at(other, ST.roofEnd, ROW.rail, 1))).toBeGreaterThan(0.2);
    expect(at(d, ST.roofEnd, ROW.roof, 1)).toBe(at(other, ST.roofEnd, ROW.roof, 1));
    expect(cage(edit(d, { 'rear.profile': 'legacy' })).info.warnings.join(' ')).toContain('no effect in Legacy');
  });

  it('auto C-pillar follows the solved glass when an earlier roof pin limits its requested angle', () => {
    const d = shaped('hatchback', { 'cabin.roofAnchor': 'end', 'cabin.roofEnd': 1.8, 'rear.windowAngle': 80, 'rear.hatchAngle': 'auto' });
    const c = cage(d);
    expect(c.info.warnings.join(' ')).toContain('Rear window angle limited by the earlier roof-end pin');
    expect(at(d, ST.roofEnd, ROW.rail, 1)).toBeCloseTo(c.info.pins.roofEnd);
    expect(at(d, ST.roofEnd, ROW.rail, 1)).toBe(at(d, ST.roofEnd, ROW.roof, 1));
    expect(at(edit(d, { 'rear.hatchAngle': 80 }), ST.roofEnd, ROW.rail, 1)).toBeGreaterThan(c.info.pins.roofEnd + 0.1);
  });

  it('projects a plan-view V centre through the face and hood, with optional centre height and a converging line preset', () => {
    const d = createDefaultDesign('sedan'), v = edit(d, { 'nose.vShape': 0.2, 'nose.faceHeightCentre': 0.08 });
    expect(at(v, ST.noseCap, ROW.roof, 1) - at(d, ST.noseCap, ROW.roof, 1)).toBeCloseTo(-0.2);
    expect(at(v, ST.hoodFront, ROW.roof, 1) - at(d, ST.hoodFront, ROW.roof, 1)).toBeCloseTo(-0.2);
    expect(at(v, ST.hoodFront, ROW.roof, 2) - at(d, ST.hoodFront, ROW.roof, 2)).toBeCloseTo(0.08);
    expect(at(v, ST.cowl, ROW.roof, 1)).toBe(at(d, ST.cowl, ROW.roof, 1));
    const line = createBodyLine('v', 6, v);
    expect(line.points[0][1]).toBe(0.5); expect(line.points[2][1]).toBeLessThan(line.points[1][1]);
  });

  it.each([['nose', ST.noseFace, -1], ['rear', ST.tailFace, 1]] as const)('%s bumper protrusion and thickness form a shell bar independently of fixtures', (prefix, s, sign) => {
    const d = createDefaultDesign('hatchback');
    const bar = edit(d, { [`${prefix}.bumperProtrusion`]: 0.15, [`${prefix}.bumperThickness`]: 0.2 });
    expect(sign * (at(bar, s, ROW.lip, 1) - at(d, s, ROW.lip, 1))).toBeCloseTo(0.15);
    expect(at(bar, s, ROW.rocker, 2) - at(bar, s, ROW.sillBottom, 2)).toBeCloseTo(0.2);
    expect(bar.fixtures).toEqual(d.fixtures);
    expect(at(bar, ST.header, ROW.roof, 1)).toBe(at(d, ST.header, ROW.roof, 1));
  });

  it('supports 60 mm crisp lines, preserves legacy fields, and exports them on a finer grid', () => {
    expect(lineProfile(0.000006, 0.12, 'ridge', 1, 1, 'crisp')).toBeLessThan(lineProfile(0.000006, 0.12, 'ridge', 1, 1));
    expect(lineProfile(0.03, 0.12, 'ridge', 1, 1, 'crisp')).toBeGreaterThan(lineProfile(0.03, 0.12, 'ridge', 1, 1));
    const d = createDefaultDesign('sedan');
    const line = { ...createBodyLine('crease', 1, d), depth: 0.06, width: 0.2, sharpness: 1 };
    d.body.lines = [line];
    const g = buildShape(d, 4).grid, base = buildShape({ ...d, body: { ...d.body, lines: [] } }, 4).grid;
    expect(g.pos.reduce((max, v, i) => Math.max(max, Math.abs(v - base.pos[i])), 0)).toBeGreaterThan(0.055);
    expect(normalizeDesign(d).body.lines).toEqual([line]);
    const fine = buildBody(d, { quality: 'export' }), legacy = buildBody({ ...d, body: { ...d.body, lines: [{ ...line, profile: 'legacy' }] } }, { quality: 'export' });
    const vertices = (b: typeof fine) => b.meshes.reduce((s, m) => s + m.positions.length, 0);
    expect(vertices(fine)).toBeGreaterThan(vertices(legacy) * 2);
  });

  it.each(BODY_TYPES.map((b) => b.id))('seeds %s line presets on semantic hood/door/beltline/arch features', (type) => {
    const d = createDefaultDesign(type), { su, sv } = stationUV();
    expect(presetLinePoints(0, d)[0]).toEqual([su[ST.cowl], sv[ROW.char]]);
    expect(presetLinePoints(3, d)[0][1]).toBe(sv[ROW.belt]);
    expect(presetLinePoints(1, d)[0]).toEqual([su[ST.hoodFront], 0.5]);
    expect(addBodyLine(d, 5).design.body.lines![0].points).toEqual(presetLinePoints(5, d));
  });

  it('names the offending line and morph, not a remote hood line, with feature-off mm corrections', () => {
    const d = createDefaultDesign();
    const grid = buildShape(d, 2).grid, { su, sv } = stationUV();
    d.body.lines = [{ ...createBodyLine('arch'), name: 'Fender dig', points: [[su[ST.fArch0], sv[ROW.lip]], [su[ST.fArch1], sv[ROW.lip]]], type: 'groove', depth: 0.1, width: 0.4 }, createBodyLine('hood', 1, d)];
    const offsets: Record<string, [number, number, number]> = {};
    for (let i = ST.fArch0 * 4; i <= ST.fArch1 * 4; i++) for (let j = ROW.lip * 4; j <= ROW.char * 4; j++) offsets[i * grid.V + j] = [-0.15, 0, 0];
    d.body.morphs = [{ id: 'dent', name: 'Arch dent', value: 1, layer: { topology: TOPOLOGY, offsets } }];
    const result = buildShape(d, 2), warnings = result.warnings.join('\n');
    expect(warnings).toMatch(/from line "Fender dig".*mm extra/);
    expect(warnings).toMatch(/from morph "Arch dent".*mm extra/);
    expect(warnings).not.toContain('from line "Hood centre crease"');
    expect(pushClear(new Float64Array(result.grid.pos), result.cage.info.arches)).toBe(0);
  });

  it('exports combined body controls lint-clean, wheel-clear and stable in settle/drop', () => {
    const d = shaped('hatchback', { 'cabin.roofAnchor': 'end', 'cabin.roofEnd': 2.15, 'rear.windowAngle': 52, 'rear.hatchAngle': 48, 'nose.vShape': 0.14, 'nose.bumperProtrusion': 0.1, 'rear.bumperProtrusion': 0.12 });
    d.body.lines = [{ ...createBodyLine('waist', 0, d), depth: 0.06, width: 0.2, sharpness: 0.9 }];
    const car = buildCar(d, { quality: 'export' });
    expect(car.vehicle.issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(settleTest(car.vehicle, 2).stable).toBe(true);
    const drop = dropTest(car.vehicle, 0.5);
    expect(drop.ok).toBe(true); expect(drop.brokenBeams).toBe(0); expect(drop.maxSpeed).toBeLessThan(0.6);
    const sb = buildShape(d, 3);
    expect(pushClear(new Float64Array(sb.grid.pos), sb.cage.info.arches)).toBe(0);
    expect([...lineParams(4).us].every(Number.isFinite)).toBe(true);
  });
});
