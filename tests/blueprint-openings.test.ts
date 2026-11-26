import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { normalizeDesign, buildCar } from '../src/core/pipeline';
import { addDrawnLine, deleteCurve } from '../src/ui/state/blueprint-ops';
import { outlineStats, syncOpenings } from '../src/body/blueprint-openings';
import { overlaySegments } from '../src/body/blueprint-overlay';
import { OPENINGS } from '../src/body/blueprint-opening-defs';
import { roleInfo } from '../src/body/blueprint-roles';

const golf = () => { const d = normalizeDesign(JSON.parse(readFileSync('tests/golf-blueprint-fixture.json', 'utf8'))); delete d.references; return d; };
const rect = (x0: number, z0: number, x1: number, z1: number) => [{ h: x0, v: z0 }, { h: x1, v: z0 }, { h: x1, v: z1 }, { h: x0, v: z1 }];
const circle = (cx: number, cz: number, r: number) => Array.from({ length: 10 }, (_, i) => ({ h: cx + r * Math.cos((i / 10) * 2 * Math.PI), v: cz + r * Math.sin((i / 10) * 2 * Math.PI) }));

describe('opening outlines drive fixtures', () => {
  it('registers every opening as a green closed role with a description', () => {
    for (const o of OPENINGS) { const r = roleInfo(o.id)!; expect(r.category).toBe('openings'); expect(r.closed).toBe(true); expect(r.doc.where).toMatch(/closed shape: yes/i); }
  });
  it('measures size and form on the handle polygon', () => {
    const s = outlineStats({ id: 'opHeadF', view: 'front', points: circle(0.5, 0.6, 0.1) });
    expect(s.w).toBeCloseTo(0.2, 1); expect(s.round).toBe(true);
    expect(outlineStats({ id: 'opGrille', view: 'front', points: rect(-0.5, 0.5, 0.5, 0.7) }).oval).toBe(false);
  });
  it('creates, places, links and updates fixtures; deleting an outline unlinks', () => {
    let d = golf();
    d = { ...d, fixtures: [] };
    for (const [id, view, pts] of [['opHeadF', 'front', circle(0.55, 0.65, 0.09)], ['opPlateR', 'rear', rect(-0.26, 0.5, 0.26, 0.61)], ['opFogF', 'front', circle(0.4, 0.3, 0.05)]] as const) {
      const r = addDrawnLine(d, id, pts.map((p) => ({ h: view === 'rear' ? -p.h : p.h, v: p.v })), view);
      expect(r.error).toBeUndefined(); d = r.design;
    }
    expect(d.fixtures.length).toBe(0); // drawing outlines in Blueprint installs nothing
    d = syncOpenings(d).design; // the Fixtures tab places them
    const head = d.fixtures.find((f) => f.link === 'opHeadF')!, plate = d.fixtures.find((f) => f.link === 'opPlateR')!;
    expect(head.type).toBe('headlight'); expect(head.values.style).toBe('round'); expect(head.mirror).toBe(true);
    expect(head.anchor.u).toBeLessThan(0.5); expect(plate.anchor.u).toBeGreaterThan(0.5);
    expect(head.values.width as number).toBeCloseTo(0.18, 2);
    expect(d.fixtures.find((f) => f.link === 'opFogF')!.type).toBe('foglight');
    // the fixture lands where the outline is: the built anchor is at the outline centre
    const car = buildCar(d, { quality: 'preview' });
    const p = car.body.surface.pointAt(head.anchor.u, head.anchor.v).position;
    expect(Math.hypot(Math.abs(p[0]) - 0.55, p[2] - 0.65)).toBeLessThan(0.02);
    // editing the outline moves the fixture; idempotent otherwise
    const again = syncOpenings(d);
    expect(JSON.stringify(again.design.fixtures)).toBe(JSON.stringify(d.fixtures));
    const wider = syncOpenings(addDrawnLine(d, 'opHeadF', circle(0.55, 0.65, 0.12), 'front', true).design).design;
    expect(wider.fixtures.find((f) => f.link === 'opHeadF')!.values.width as number).toBeGreaterThan(0.22);
    expect(wider.fixtures.length).toBe(d.fixtures.length);
    const gone = deleteCurve(d, 'opHeadF');
    expect(gone.fixtures.find((f) => f.id === head.id)!.link).toBeUndefined();
    // linked fixtures show in the overlay as 'fixture' footprints
    expect(overlaySegments(d, 'front').some((s) => s.kind === 'fixture')).toBe(true);
  });
  it('bumper outlines set height, width and wrap', () => {
    let d = golf(); d = { ...d, fixtures: [] };
    d = syncOpenings(addDrawnLine(d, 'opBumpF', rect(-0.7, 0.4, 0.7, 0.54).map((p) => ({ ...p })), 'front').design).design;
    const b = d.fixtures.find((f) => f.link === 'opBumpF')!;
    expect(b.type).toBe('bumper'); expect(b.values.height as number).toBeCloseTo(0.14, 2); expect(b.values.width as number).toBeCloseTo(1.4, 1);
    expect(b.values.wrap as number).toBeGreaterThan(0);
  });
});
