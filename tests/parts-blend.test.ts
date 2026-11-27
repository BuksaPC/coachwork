import { describe, expect, it } from 'vitest';
import { buildBody } from '../src/body';
import { createDefaultDesign } from '../src/core/pipeline';
import type { FixtureInstance } from '../src/core/design';
import { FIXTURE_TYPES, buildFixtures, installFixture, installFixtureAt } from '../src/parts';
import { BLEND_DEFAULTS, blendDefault, resolveBlend } from '../src/parts/fixture-blend';
import { conformGrid, place } from '../src/parts/fixtures';
import { fixtureFrame } from '../src/parts/fixture-transform';

describe('fixture blend defaults', () => {
  it('every fixture type has a default, surface-mounted parts blend fully with a deep wrap', () => {
    for (const t of FIXTURE_TYPES) {
      const d = blendDefault(t.id, t.conform);
      expect(d.blend, t.id).toBeGreaterThanOrEqual(0);
      expect(d.blend, t.id).toBeLessThanOrEqual(1);
      expect(d.conform, t.id).toBeGreaterThan(0);
    }
    for (const id of ['headlight', 'taillight', 'badge', 'license_plate', 'door_handle', 'fender_vent', 'louvres', 'hood_scoop', 'naca_duct', 'fender_flare', 'fuel_filler', 'hood_pin', 'side_skirt', 'wind_deflector']) {
      expect(BLEND_DEFAULTS[id].blend, id).toBe(1);
      expect(BLEND_DEFAULTS[id].conform, id).toBeGreaterThanOrEqual(0.04);
    }
  });
  it('free-standing parts only conform their feet', () => {
    for (const id of ['spoiler', 'roof_rack', 'roof_box', 'rear_ladder', 'exhaust_tip', 'snorkel', 'mirror', 'antenna', 'tow_hitch'])
      expect(BLEND_DEFAULTS[id].conform, id).toBeLessThanOrEqual(0.05);
  });
  it('undefined blend resolves to the type default; explicit values are clamped', () => {
    const f = { type: 'badge' } as FixtureInstance;
    expect(resolveBlend(f)).toBe(blendDefault('badge').blend);
    expect(resolveBlend({ ...f, blend: 0.25 })).toBe(0.25);
    expect(resolveBlend({ ...f, blend: 7 })).toBe(1);
    expect(resolveBlend({ ...f, blend: -1 })).toBe(0);
    expect(resolveBlend({ ...f, blend: NaN })).toBe(1);
  });
  it('grid density scales with the footprint', () => {
    const small = conformGrid(0.1, 0.1), long = conformGrid(1.8, 0.1);
    expect(long[0]).toBeGreaterThan(small[0] * 4);
    expect((long[0] + 1) * (long[1] + 1)).toBeLessThanOrEqual(1500);
    expect(conformGrid(5, 5)[0]).toBeLessThanOrEqual(64);
  });
});

describe('old designs load unchanged', () => {
  const d = createDefaultDesign('coupe'), s = buildBody(d).surface;
  const inst = installFixture('badge_ring', s, [])[0];
  it('a saved fixture without blend survives a JSON round trip with no blend key and builds identically to blend = default', () => {
    expect('blend' in inst).toBe(false);
    const rt = JSON.parse(JSON.stringify({ ...d, fixtures: [inst] }));
    expect('blend' in rt.fixtures[0]).toBe(false);
    const a = buildFixtures(rt, s), b = buildFixtures({ ...rt, fixtures: [{ ...rt.fixtures[0], blend: blendDefault(inst.type).blend }] }, s);
    expect(a.length).toBe(b.length);
    for (let i = 0; i < a.length; i++) expect(Array.from(a[i].positions)).toEqual(Array.from(b[i].positions));
  });
  it('blend 0 is the rigid part and differs from the blended one on a curved panel', () => {
    const rigid = buildFixtures({ ...d, fixtures: [{ ...inst, blend: 0 }] }, s), blended = buildFixtures({ ...d, fixtures: [inst] }, s);
    let diff = 0;
    for (let i = 0; i < rigid.length; i++) for (let k = 0; k < rigid[i].positions.length; k++) diff = Math.max(diff, Math.abs(rigid[i].positions[k] - blended[i].positions[k]));
    expect(diff).toBeGreaterThan(0.002);
  });
});

/** Seat error: how far the base (local z <= 2 mm) vertices are from where they should sit relative to the panel. */
function seatError(s: ReturnType<typeof buildBody>['surface'], variant: string, blend: number): number {
  const inst = installFixture(variant, s, [])[0];
  const type = FIXTURE_TYPES.find((t) => t.id === inst.type)!;
  const values = { ...Object.fromEntries(type.paramDefs.map((p) => [p.id, (p as unknown as { default: never }).default])), ...inst.values };
  const local = type.build(values, [1, 1, 1]);
  const f = fixtureFrame(s, inst.anchor.u, inst.anchor.v);
  const out = place(local, s, f, blendDefault(inst.type, type.conform).conform, (m) => m.name, f, blend);
  let worst = 0;
  out.forEach((m, mi) => {
    for (let i = 0; i < m.positions.length; i += 3) {
      if (local[mi].positions[i + 2] > 0.002) continue;
      const P: [number, number, number] = [m.positions[i], m.positions[i + 1], m.positions[i + 2]];
      const sp = s.project(P);
      const signed = (P[0] - sp.position[0]) * sp.normal[0] + (P[1] - sp.position[1]) * sp.normal[1] + (P[2] - sp.position[2]) * sp.normal[2];
      worst = Math.max(worst, Math.abs(signed - local[mi].positions[i + 2]));
    }
  });
  return worst;
}

describe('gap reduction on curved panels', () => {
  for (const body of ['coupe', 'supercar']) {
    const s = buildBody(createDefaultDesign(body)).surface;
    for (const [variant, rigidMin] of [['hl_rect', 0.004], ['vent_gills', 0.004], ['skirt_wide', 0.01], ['hood_scoop_ramp', 0.008]] as const)
      it(`${body} ${variant}: base vertices sit within 3 mm of the panel when blended (rigid is worse)`, () => {
        const rigid = seatError(s, variant, 0), blended = seatError(s, variant, 1);
        expect(rigid).toBeGreaterThan(rigidMin);
        expect(blended).toBeLessThan(0.003);
        expect(blended).toBeLessThan(rigid / 3);
      });
  }
});

describe('installFixtureAt (drop from the catalogue)', () => {
  const d = createDefaultDesign('coupe'), s = buildBody(d).surface;
  it('places the variant at the chosen anchor, mirrors paired variants, keeps ids unique', () => {
    const a = s.raycast([0.6, 0, 3], [0, 0, -1])!;
    const [first] = installFixtureAt('hl_rect', s, [], { u: a.u, v: a.v });
    expect(first.anchor.u).toBeCloseTo(a.u, 6);
    expect(first.type).toBe('headlight');
    expect(first.mirror).toBe(true);
    expect(first.values._variant).toBe('hl_rect');
    const [second] = installFixtureAt('hl_rect', s, [first], { u: a.u, v: a.v });
    expect(second.id).not.toBe(first.id);
    const c = s.raycast([0, 0, 3], [0, 0, -1])!;
    expect(installFixtureAt('hl_rect', s, [], { u: c.u, v: c.v })[0].mirror).toBe(false);
    expect(buildFixtures({ ...d, fixtures: [first] }, s).length).toBeGreaterThan(0);
  });
  it('an exclusive category replaces its previous fixture id', () => {
    const [g] = installFixture('grille_bars', s, []);
    if (!g) return;
    const [again] = installFixtureAt('grille_bars', s, [g], g.anchor);
    expect(again.id).toBe(g.id);
  });
});
