import { describe, it, expect } from 'vitest';
import { readFileSync, statSync } from 'node:fs';
import { BODY_TYPES, buildBody, movePillar, pillarHandles } from '../src/body';
import { buildCage, ROW, RING, ST } from '../src/body/cage';
import { buildShape, SCULPT_LEVEL } from '../src/body/build';
import { createBodyLine, LINE_PRESETS, lineProfile, normalizeLines } from '../src/body/lines';
import { makeSurface } from '../src/body/surface';
import { pushClear } from '../src/body/grid';
import { buildCar, createDefaultDesign, normalizeDesign } from '../src/core/pipeline';
import type { BodyLine, CarDesign } from '../src/core/design';
import type { CarLayout } from '../src/core/contracts';
import { dropTest, settleTest } from '../src/beamng';
import { changeBodyType } from '../src/ui/state/design-ops';
import { addBodyLine, moveLinePoint, withBodyLine } from '../src/ui/state/line-ops';
import { DesignStore } from '../src/ui/state/store';
import { BODY_GALLERY, BODY_GROUPS } from '../src/ui/components/body-gallery-data';

const base = createDefaultDesign();
const values = (patch: Record<string, number>, d = base): CarDesign => ({ ...d, body: { ...d.body, values: { ...d.body.values, ...patch } } });
const withLines = (lines: BodyLine[], d = base): CarDesign => ({ ...d, body: { ...d.body, lines } });
const surface = (d: CarDesign) => makeSurface(buildShape(d, SCULPT_LEVEL).grid, {} as CarLayout);

describe('body gallery', () => {
  it('covers every body type, all groups, and committed compact 320×180 PNGs', () => {
    expect(Object.keys(BODY_GALLERY).sort()).toEqual(BODY_TYPES.map((b) => b.id).sort());
    expect(new Set(Object.values(BODY_GALLERY).map((b) => b.group))).toEqual(new Set(BODY_GROUPS));
    for (const type of BODY_TYPES) {
      const path = `public/body-types/${type.id}.png`, bytes = readFileSync(path);
      expect(statSync(path).size).toBeLessThan(30_000);
      expect(bytes.readUInt32BE(16)).toBe(320); expect(bytes.readUInt32BE(20)).toBe(180);
      expect(BODY_GALLERY[type.id].description.length).toBeGreaterThan(15);
    }
  });
  it('replaces only the body preset and body-style metadata in one undo step', () => {
    const initial = addBodyLine(base, 0).design;
    const store = new DesignStore(initial);
    store.update((d) => changeBodyType(d, 'formula'));
    const next = store.design;
    for (const key of ['engines', 'wheels', 'chassis', 'paint', 'drivetrain', 'fixtures'] as const) expect(next[key]).toBe(initial[key]);
    expect(next.body.template).toBe('formula'); expect(next.body.lines).toEqual([]);
    expect(next.meta.bodyStyle).toBe('Formula (open wheel)');
    store.undo(); expect(store.design).toBe(initial); expect(store.state.get().canUndo).toBe(false);
    store.redo(); expect(store.design).toBe(next);
    expect(changeBodyType(base, 'not-a-type')).toBe(base);
  });
});

describe('pillars drive the greenhouse', () => {
  it.each([
    ['coupe', 'pillars.a.top', ST.header, ROW.rail, 0.16],
    ['coupe', 'pillars.a.base', ST.cowl, ROW.glassBase, 0.16],
    ['coupe', 'pillars.c.top', ST.roofEnd, ROW.rail, -0.16],
    ['coupe', 'pillars.c.base', ST.deckStart, ROW.glassBase, 0.16],
    ['wagon', 'pillars.d.top', ST.roofEnd, ROW.rail, -0.16],
    ['wagon', 'pillars.d.base', ST.deckStart, ROW.glassBase, -0.16]
  ] as const)('%s %s moves the cage pin and outer skin by roughly the offset', (type, id, station, row, delta) => {
    const d = createDefaultDesign(type), edited = values({ [id]: delta }, d);
    const a = buildCage(d.body.values, d.wheels), b = buildCage(edited.body.values, d.wheels);
    const i = (station * RING + row) * 3 + 1;
    expect((b.pos[i] - a.pos[i]) / delta).toBeGreaterThan(0.65);
    expect((b.pos[i] - a.pos[i]) / delta).toBeLessThan(1.2);
    const sa = buildShape(d, SCULPT_LEVEL), sb = buildShape(edited, SCULPT_LEVEL);
    const j = (station * 4 * sa.grid.V + row * 4) * 3 + 1;
    expect((sb.grid.pos[j] - sa.grid.pos[j]) / delta).toBeGreaterThan(0.6);
    expect((sb.grid.pos[j] - sa.grid.pos[j]) / delta).toBeLessThan(1.2);
  });
  it('reports a resolved offset limit rather than crossing greenhouse pins', () => {
    const d = values({ 'pillars.a.top': 0.8, 'pillars.c.top': -0.8, 'pillars.c.base': -0.8 });
    const cage = buildCage(d.body.values, d.wheels), pins = cage.info.pins;
    expect(pins.cowl).toBeLessThan(pins.header); expect(pins.header).toBeLessThan(pins.roofEnd); expect(pins.roofEnd).toBeLessThan(pins.deckStart);
    expect(cage.info.warnings.some((w) => /Pillar offsets/.test(w))).toBe(true);
  });
  it('one-sided B edits move only that door/window divider', () => {
    const d = createDefaultDesign('sedan'), original = buildBody(d);
    const changed = buildBody(values({ 'pillars.b.baseR': 0.1, 'pillars.b.topR': 0.12, 'pillars.b.thicknessR': 0.05 }, d));
    expect(changed.meshes.find((m) => m.name === 'glass_side_FL')!.positions).toEqual(original.meshes.find((m) => m.name === 'glass_side_FL')!.positions);
    expect(changed.meshes.find((m) => m.name === 'glass_side_FR')!.positions).not.toEqual(original.meshes.find((m) => m.name === 'glass_side_FR')!.positions);
  });
  it('adds pillar offsets above cabin sliders, without moving wheel-pinned lower rows', () => {
    const d = values({ 'cabin.position': 0.1 });
    const a = buildCage(d.body.values, d.wheels), b = buildCage(values({ 'pillars.a.top': 0.1 }, d).body.values, d.wheels);
    expect(b.info.pins.header - a.info.pins.header).toBeCloseTo(0.1);
    for (let station = 0; station < 42; station++) for (let row = 0; row < 6; row++) {
      const i = (station * RING + row) * 3;
      expect(b.pos.slice(i, i + 3)).toEqual(a.pos.slice(i, i + 3));
    }
  });
  it('uses the same values for sculpt handles and avoids applying their offsets twice', () => {
    const body = buildBody(base), edited = { ...base, body: { ...base.body, values: movePillar(base, body, 'A_L_top', [0, 0.12, 0], true) } };
    expect(edited.body.values['pillars.a.top']).toBe(0.12);
    const before = pillarHandles(base, body).find((h) => h.id === 'A_L_top')!;
    const after = pillarHandles(edited, buildBody(edited)).find((h) => h.id === before.id)!;
    expect(after.position[1] - before.position[1]).toBeGreaterThan(0.07);
    expect(after.position[1] - before.position[1]).toBeLessThan(0.15);
    const asymmetric = values({ 'pillars.a.topL': 0.1 });
    const a = buildCage(base.body.values, base.wheels), b = buildCage(asymmetric.body.values, base.wheels);
    expect(b.pos[(ST.header * RING + ROW.rail) * 3 + 1] - a.pos[(ST.header * RING + ROW.rail) * 3 + 1]).toBeCloseTo(0.1);
    expect(b.pos[(ST.header * RING + RING - ROW.rail) * 3 + 1]).toBe(a.pos[(ST.header * RING + RING - ROW.rail) * 3 + 1]);
  });
  it.each(['a', 'b', 'c', 'd'])('%s thickness visibly reduces adjacent glass area', (pillar) => {
    const d = createDefaultDesign(pillar === 'd' ? 'wagon' : 'sedan');
    const area = (design: CarDesign) => buildBody(design).meshes.filter((m) => m.name.startsWith('glass_')).reduce((sum, m) => {
      for (let t = 0; t < m.indices.length; t += 3) {
        const [a, b, c] = [m.indices[t], m.indices[t + 1], m.indices[t + 2]].map((i) => i * 3);
        const p = [0, 1, 2].map((i) => m.positions[b + i] - m.positions[a + i]);
        const q = [0, 1, 2].map((i) => m.positions[c + i] - m.positions[a + i]);
        sum += Math.hypot(p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]) / 2;
      }
      return sum;
    }, 0);
    expect(area(values({ [`pillars.${pillar}.thickness`]: 0.1 }, d))).toBeLessThan(area(d));
  });
});

describe('editable body-line field', () => {
  it.each(LINE_PRESETS.map((_, i) => i))('preset %i produces finite editable surface geometry', (i) => {
    const line = createBodyLine('line1', i), d = withLines([line]);
    const a = buildShape(base, SCULPT_LEVEL), b = buildShape(d, SCULPT_LEVEL);
    expect(b.grid.pos.some((x, k) => Math.abs(x - a.grid.pos[k]) > 1e-5)).toBe(true);
    expect([...b.grid.pos].every(Number.isFinite)).toBe(true);
    expect(d.body.lines![0]).toBe(line); expect(Object.keys(d.body.sculpt.offsets)).toHaveLength(0);
  });
  it.each(['ridge', 'groove', 'step', 'swage'] as const)('%s mirrors both position and signed field, without double depth at the centre', (type) => {
    const line = { ...createBodyLine('line1', 0), type, width: 0.3 };
    const g = buildShape(withLines([line]), SCULPT_LEVEL).grid;
    for (let i = 0; i < g.U; i += 3) for (let j = 0; j < g.V; j++) {
      const a = (i * g.V + j) * 3, b = (i * g.V + (g.V - j) % g.V) * 3;
      expect(g.pos[a]).toBeCloseTo(-g.pos[b], 5); expect(g.pos[a + 1]).toBeCloseTo(g.pos[b + 1], 5); expect(g.pos[a + 2]).toBeCloseTo(g.pos[b + 2], 5);
    }
    const centre = createBodyLine('centre', 1);
    expect(buildShape(withLines([{ ...centre, mirror: false }]), SCULPT_LEVEL).grid.pos).toEqual(buildShape(withLines([centre]), SCULPT_LEVEL).grid.pos);
  });
  it.each(['step', 'swage'] as const)('mirrors a centreline %s without reversing its reflected depth', (type) => {
    const line = { ...createBodyLine('centre', 1), type, width: 0.4 };
    const g = buildShape(withLines([line]), SCULPT_LEVEL).grid;
    for (let i = 10; i < 50; i += 5) for (let j = 30; j < 52; j++) {
      const a = (i * g.V + j) * 3, b = (i * g.V + g.V - j) * 3;
      expect(g.pos[a]).toBeCloseTo(-g.pos[b], 7); expect(g.pos[a + 2]).toBeCloseTo(g.pos[b + 2], 7);
    }
  });
  it('has signed depth, ridge/groove opposition, show/hide and additive independent lines', () => {
    const line: BodyLine = { ...createBodyLine('one', 1), width: 0.25, depth: 0.012 };
    const a = surface(base).pointAt(0.2, 0.5), b = surface(withLines([line])).pointAt(0.2, 0.5);
    const signed = (d: CarDesign) => surface(d).pointAt(0.2, 0.5).position.reduce((sum, x, c) => sum + (x - a.position[c]) * a.normal[c], 0);
    expect(b.position[2] - a.position[2]).toBeGreaterThan(0.008);
    expect(signed(withLines([{ ...line, depth: -line.depth }]))).toBeCloseTo(-signed(withLines([line])), 7);
    expect(signed(withLines([{ ...line, type: 'groove' }]))).toBeCloseTo(-signed(withLines([line])), 7);
    expect(signed(withLines([line, { ...line, id: 'two' }]))).toBeCloseTo(2 * signed(withLines([line])), 7);
    expect(buildShape(withLines([{ ...line, visible: false }]), SCULPT_LEVEL).grid.pos).toEqual(buildShape(base, SCULPT_LEVEL).grid.pos);
    expect(lineProfile(1, 0.1, 'ridge', 1, 1)).toBe(0);
  });
  it('follows wheelbase at the same surface UV, preserving normal depth and stored points', () => {
    const line = { ...createBodyLine('one', 1), width: 0.25 };
    const changed = values({ 'size.wheelbase': 3.2 });
    const point = (d: CarDesign) => surface(d).pointAt(0.2, 0.5);
    const a = point(changed), b = point(withLines([line], changed)), old = point(withLines([line]));
    expect(Math.abs(b.position[1] - old.position[1])).toBeGreaterThan(0.05);
    expect(b.position.reduce((sum, x, c) => sum + (x - a.position[c]) * a.normal[c], 0)).toBeCloseTo(line.depth, 3);
    expect(withLines([line], changed).body.lines![0].points).toEqual(line.points);
  });
  it('round-trips JSON/autosave, old files, malformed data, point operations and undo', () => {
    const d = addBodyLine(base, 0).design;
    expect(normalizeDesign(JSON.parse(JSON.stringify(d)))).toEqual(d);
    expect(normalizeDesign(JSON.parse(JSON.stringify(base)))).toEqual(base);
    const store = new DesignStore(d); store.commit(moveLinePoint(d, 'line1', 1, [0.5, 0.3])); store.undo(); expect(store.design).toBe(d);
    expect(withBodyLine(d, 'line1', { name: 'New name' }).body.lines![0].name).toBe('New name');
    expect(normalizeLines([null, {}, { ...createBodyLine('one'), points: [[NaN, 2], [0.5, 0.3]], depth: Infinity, width: -1 }])).toMatchObject([{ depth: 0.008, width: 0.02, points: [[0.5, 0.3]] }]);
  });
  it('retains wheel clearance after deep fender-line deformation', () => {
    for (const type of ['coupe', 'suv', 'formula']) {
      const d = withLines([{ ...createBodyLine('fender', 4), depth: 0.08, width: 0.3 }], createDefaultDesign(type));
      const shape = buildShape(d, SCULPT_LEVEL), copy = new Float64Array(shape.grid.pos);
      expect(pushClear(copy, shape.cage.info.arches)).toBe(0);
    }
  });
  it('exports lines + reshaped greenhouse lint-clean and passes settle/drop', () => {
    const d = withLines([createBodyLine('one', 0), createBodyLine('two', 1)], values({ 'pillars.a.top': 0.1, 'pillars.c.top': -0.1 }));
    const car = buildCar(d, { quality: 'export' });
    expect(car.vehicle.issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(settleTest(car.vehicle, 2).stable).toBe(true);
    const drop = dropTest(car.vehicle, 0.5);
    expect(drop.ok).toBe(true); expect(drop.brokenBeams).toBe(0); expect(drop.maxSpeed).toBeLessThan(0.6);
  });
});
