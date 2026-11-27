import { describe, expect, it } from 'vitest';
import type { CarDesign, FixtureInstance } from '../src/core/design';
import { assertValidMesh, meshBounds, type MaterialId, type MeshData } from '../src/core/mesh';
import { mockLayout, mockSurface } from '../src/core/mock-surface';
import { defaultsOf, type ParamDef } from '../src/core/params';
import { tireDims } from '../src/core/wheels';
import {
  FIXTURE_CATEGORIES, FIXTURE_TYPES, FIXTURE_VARIANTS, fixtureCategoryOf, installFixture, variantPreviewMeshes, buildFixtures, buildInterior, buildWheels, defaultFixtures, interiorParamDefs, materialLook, paintParamDefs, wheelParamDefs
} from '../src/parts';
import { signedVolume } from '../src/parts/geom';
import { BODY_TYPES, buildBody } from '../src/body';
import { createDefaultDesign } from '../src/core/pipeline';
import { WHEEL_SIZE_IDS } from '../src/core/wheels';

const ALL_MATERIALS: MaterialId[] = ['paint', 'paint2', 'trim_chrome', 'trim_black', 'carbon', 'glass', 'glass_tinted', 'light_head', 'light_tail', 'light_indicator', 'light_reverse', 'rubber', 'rim', 'brake_disc', 'brake_caliper', 'engine_block', 'engine_head', 'engine_cover', 'metal_bare', 'exhaust', 'interior', 'interior_seat', 'plate', 'grille_mesh'];

const design = (over: Partial<CarDesign> = {}): CarDesign =>
  ({ fixtures: [], wheels: defaultsOf(wheelParamDefs), interior: defaultsOf(interiorParamDefs), paint: defaultsOf(paintParamDefs), body: { template: 'coupe' }, ...over }) as unknown as CarDesign;

const tris = (ms: MeshData[]) => ms.reduce((s, m) => s + m.indices.length / 3, 0);
const inst = (type: string, o: Partial<FixtureInstance> = {}): FixtureInstance => ({ id: `t_${type}`, type, values: {}, anchor: { u: 0.5, v: 0.3 }, offset: 0, rotation: 0, scale: [1, 1, 1], mirror: false, ...o });

function variants(defs: ParamDef[]): Record<string, unknown>[] {
  const lo: Record<string, unknown> = {},
    hi: Record<string, unknown> = {};
  const out = [lo, hi];
  for (const d of defs) {
    if (d.kind === 'number') {
      lo[d.id] = d.min;
      hi[d.id] = d.max;
    } else if (d.kind === 'boolean') {
      lo[d.id] = false;
      hi[d.id] = true;
    } else if (d.kind === 'choice') {
      lo[d.id] = d.options[0].value;
      hi[d.id] = d.options[d.options.length - 1].value;
      for (const o of d.options) out.push({ [d.id]: o.value });
    }
  }
  return out;
}

describe('fixtures', () => {
  it('has the required variety of types', () => {
    expect(FIXTURE_TYPES.length).toBeGreaterThanOrEqual(25);
    expect(new Set(FIXTURE_TYPES.map((t) => t.id)).size).toBe(FIXTURE_TYPES.length);
  });

  for (const type of FIXTURE_TYPES)
    it(`${type.id} builds valid meshes at default, extreme and every choice`, () => {
      for (const vals of [{}, ...variants(type.paramDefs)]) {
        const meshes = type.build(vals as never, [1, 1, 1]);
        expect(meshes.length).toBeGreaterThan(0);
        for (const m of meshes) assertValidMesh(m);
        const scaled = type.build(vals as never, [2, 0.5, 1.5]);
        for (const m of scaled) assertValidMesh(m);
      }
    });

  it('mesh names contain the instance id and are unique, mirrored copies get _m', () => {
    const surface = mockSurface();
    const d = design({ fixtures: [inst('headlight', { id: 'hl1', mirror: true }), inst('taillight', { id: 'tl1', mirror: true, anchor: { u: 0.988, v: 0.3 } })] });
    const meshes = buildFixtures(d, surface);
    const names = meshes.map((m) => m.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names.some((n) => n.startsWith('fx_hl1_m_'))).toBe(true);
    expect(names.some((n) => n.startsWith('fx_hl1_') && !n.startsWith('fx_hl1_m_'))).toBe(true);
    for (const m of meshes) {
      assertValidMesh(m);
      expect(m.name).toMatch(/^fx_(hl1|tl1)_/);
    }
  });

  it('mirrored fixtures land on the other side with correct winding', () => {
    const surface = mockSurface();
    for (const type of ['badge', 'exhaust_tip', 'spoiler', 'indicator']) {
      const d = design({ fixtures: [inst(type, { id: 'a', mirror: true, anchor: { u: 0.4, v: 0.3 } })] });
      const all = buildFixtures(d, surface);
      const orig = all.filter((m) => !m.name.startsWith('fx_a_m_'));
      const mir = all.filter((m) => m.name.startsWith('fx_a_m_'));
      expect(mir.length).toBe(orig.length);
      const bo = meshBounds(orig),
        bm = meshBounds(mir);
      expect((bo.min[0] + bo.max[0]) / 2).toBeGreaterThan(0.1);
      expect((bm.min[0] + bm.max[0]) / 2).toBeLessThan(-0.1);
      expect((bo.min[1] + bo.max[1]) / 2).toBeCloseTo((bm.min[1] + bm.max[1]) / 2, 1);
      // normals agree with triangle winding (no inside-out copies)
      for (const m of mir) {
        let agree = 0,
          total = 0;
        const p = m.positions,
          n = m.normals!;
        for (let i = 0; i < m.indices.length; i += 3) {
          const [a, b, c] = [m.indices[i] * 3, m.indices[i + 1] * 3, m.indices[i + 2] * 3];
          const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
          const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
          const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
          if (Math.hypot(fx, fy, fz) < 1e-12) continue;
          total++;
          if (fx * n[a] + fy * n[a + 1] + fz * n[a + 2] >= 0) agree++;
        }
        expect(agree / Math.max(1, total)).toBeGreaterThan(0.9);
      }
    }
    // closed solids keep positive volume after mirroring
    const d = design({ fixtures: [inst('badge', { id: 'b', mirror: true, values: { shape: 'star' } })] });
    for (const m of buildFixtures(d, surface)) expect(signedVolume(m)).toBeGreaterThan(0);
  });

  it('defaults for every template build', () => {
    for (const t of ['coupe', 'sedan', 'hatchback', 'pickup', 'suv', 'wagon', 'roadster', 'van']) {
      const list = defaultFixtures(t);
      expect(list.length).toBeGreaterThanOrEqual(8);
      const meshes = buildFixtures(design({ fixtures: list }), mockSurface());
      for (const m of meshes) assertValidMesh(m);
      expect(new Set(list.map((f) => f.id)).size).toBe(list.length);
    }
  });
});

describe('wheels', () => {
  const layout = mockLayout();
  it('defines the shared size ids', () => {
    const ids = wheelParamDefs.map((d) => d.id);
    for (const id of [WHEEL_SIZE_IDS.rearSameAsFront, ...(['front', 'rear'] as const).flatMap((a) => [WHEEL_SIZE_IDS.rimDiameterIn(a), WHEEL_SIZE_IDS.tireWidthMm(a), WHEEL_SIZE_IDS.aspect(a), WHEEL_SIZE_IDS.rimWidthIn(a)])]) expect(ids).toContain(id);
  });

  it('puts wheels at the hub positions with the tireDims radius and the rim face outward', () => {
    const d = design();
    const w = buildWheels(d, layout);
    for (const m of w.meshes) assertValidMesh(m);
    const dims = tireDims(d.wheels, 'front');
    expect(w.front.radius).toBeCloseTo(dims.radius, 6);
    for (const corner of ['FL', 'FR', 'RL', 'RR']) {
      const tire = w.meshes.find((m) => m.name === `tire_${corner}`)!;
      expect(tire.part).toBe(`wheel_${corner}`);
      const b = meshBounds([tire]);
      const sign = corner[1] === 'L' ? 1 : -1;
      const front = corner[0] === 'F';
      expect((b.min[0] + b.max[0]) / 2).toBeCloseTo(sign * ((front ? layout.trackFront : layout.trackRear) / 2), 3);
      expect((b.min[1] + b.max[1]) / 2).toBeCloseTo(front ? layout.frontAxleY : layout.rearAxleY, 3);
      expect(b.max[2] - b.min[2]).toBeCloseTo(2 * dims.radius, 2);
      expect(b.min[2] + dims.radius).toBeCloseTo(front ? layout.hubZFront : layout.hubZRear, 3);
      expect(b.max[0] - b.min[0]).toBeCloseTo(dims.width, 2);
      expect(signedVolume(tire)).toBeGreaterThan(0);
      const lugs = meshBounds([w.meshes.find((m) => m.name === `lugs_${corner}`)!]);
      const lugX = (lugs.min[0] + lugs.max[0]) / 2;
      const hubX = sign * ((front ? layout.trackFront : layout.trackRear) / 2);
      expect((lugX - hubX) * sign).toBeGreaterThan(0.01); // face outward
      expect(w.meshes.find((m) => m.name === `caliper_${corner}`)!.part).toBe(`hub_${corner}`);
      expect(w.meshes.find((m) => m.name === `rim_${corner}`)).toBeTruthy();
    }
  });

  it('honours rearSameAsFront and separate rear sizes', () => {
    const d = design({ wheels: { ...defaultsOf(wheelParamDefs), rearSameAsFront: false, 'rear.rimDiameterIn': 19, 'rear.tireWidthMm': 285, 'rear.aspect': 35 } });
    const w = buildWheels(d, layout);
    expect(w.rear.radius).toBeCloseTo(tireDims(d.wheels, 'rear').radius, 6);
    expect(w.rear.radius).not.toBeCloseTo(w.front.radius, 3);
    const same = buildWheels(design({ wheels: { ...d.wheels, rearSameAsFront: true } }), layout);
    expect(same.rear.radius).toBeCloseTo(same.front.radius, 6);
  });

  it('builds every tyre type, rim style, disc style and finish; compound drives grip', () => {
    const grips: number[] = [];
    for (const vals of variants(wheelParamDefs)) {
      const d = design({ wheels: { ...defaultsOf(wheelParamDefs), ...vals } as never });
      const w = buildWheels(d, layout);
      for (const m of w.meshes) assertValidMesh(m);
      expect(w.front.brakeDiscRadius).toBeLessThan(w.front.rimRadius);
      expect(w.front.brakeDiscRadius).toBeGreaterThan(0);
    }
    for (const c of ['eco', 'standard', 'sport', 'semislick', 'slick']) grips.push(buildWheels(design({ wheels: { ...defaultsOf(wheelParamDefs), 'tire.compound': c } }), layout).front.grip);
    expect([...grips].sort((a, b) => a - b)).toEqual(grips);
  });
});

describe('interior', () => {
  it('builds valid meshes for all options, steering wheel is part steer', () => {
    const layout = mockLayout();
    layout.seats.push([0.37, 1.0, 0.45], [-0.37, 1.0, 0.45]);
    for (const vals of [{}, ...variants(interiorParamDefs)]) {
      const meshes = buildInterior(design({ interior: { ...defaultsOf(interiorParamDefs), ...vals } as never }), layout);
      expect(meshes.length).toBeGreaterThan(3);
      for (const m of meshes) assertValidMesh(m);
      const names = meshes.map((m) => m.name);
      expect(new Set(names).size).toBe(names.length);
      const sw = meshes.find((m) => m.name === 'steering_wheel')!;
      expect(sw.part).toBe('steer');
      for (const m of meshes) if (m.name !== sw.name && !m.name.startsWith('steering') && !m.name.startsWith('gauge_needle')) expect(m.part).toBe('interior');
    }
  });
  it('steering wheel sits at layout.steeringWheel', () => {
    const layout = mockLayout();
    const sw = buildInterior(design(), layout).find((m) => m.name === 'steering_wheel')!;
    const b = meshBounds([sw]);
    for (let k = 0; k < 3; k++) expect((b.min[k] + b.max[k]) / 2).toBeCloseTo(layout.steeringWheel[k], 1);
  });
});

describe('paint', () => {
  it('materialLook covers every material with sane PBR values', () => {
    const paint = defaultsOf(paintParamDefs);
    for (const id of ALL_MATERIALS)
      for (const p of [paint, { ...paint, 'paint.finish': 'chrome', 'paint.trim': 'black', 'paint.glassTint': 'dark', 'paint.tailLens': 'smoked' }, {}]) {
        const l = materialLook(id, p);
        expect(l.color).toHaveLength(3);
        for (const c of l.color) expect(c >= 0 && c <= 1).toBe(true);
        expect(l.metalness >= 0 && l.metalness <= 1).toBe(true);
        expect(l.roughness >= 0 && l.roughness <= 1).toBe(true);
        expect(l.opacity > 0 && l.opacity <= 1).toBe(true);
      }
    expect(materialLook('light_tail', paint).emissive).toBeTruthy();
    expect(materialLook('paint', { ...paint, 'paint.color': '#ff0000' }).color[0]).toBeGreaterThan(0.9);
  });
});

describe('budget', () => {
  it('whole default car parts stay under 150k triangles', () => {
    const layout = mockLayout();
    layout.seats.push([0.37, 1.0, 0.45], [-0.37, 1.0, 0.45]);
    const d = design({ fixtures: defaultFixtures("coupe", mockSurface()) });
    const wheels = buildWheels(d, layout).meshes;
    const fx = buildFixtures(d, mockSurface());
    const interior = buildInterior(d, layout);
    const total = tris(wheels) + tris(fx) + tris(interior);
    console.log(`triangles: wheels ${tris(wheels)}, fixtures ${tris(fx)}, interior ${tris(interior)}, total ${total}`);
    expect(total).toBeLessThan(150000);
  });
});

describe('real body', () => {
  for (const { id } of BODY_TYPES)
    it(`default fixtures sit on the ${id} body, face outward, and seats stay in the cabin`, () => {
      const d = createDefaultDesign(id);
      const body = buildBody(d);
      const surf = body.surface;
      d.fixtures = defaultFixtures(id, surf);
      const ids = d.fixtures.map((f) => f.id);
      for (const need of ['headlight', 'taillight', 'plate_front', 'plate_rear', 'grille', 'mirror', 'door_handle', 'exhaust']) expect(ids).toContain(need);
      for (const f of d.fixtures) {
        const meshes = buildFixtures({ ...d, fixtures: [{ ...f, mirror: false }] }, surf);
        expect(meshes.length).toBeGreaterThan(0);
        const p = surf.pointAt(f.anchor.u, f.anchor.v);
        let minD = Infinity,
          maxOut = -Infinity,
          sumOut = 0,
          cnt = 0;
        for (const m of meshes)
          for (let i = 0; i < m.positions.length; i += 3) {
            const v: [number, number, number] = [m.positions[i], m.positions[i + 1], m.positions[i + 2]];
            const q = surf.project(v);
            minD = Math.min(minD, Math.hypot(v[0] - q.position[0], v[1] - q.position[1], v[2] - q.position[2]));
            const out = (v[0] - p.position[0]) * p.normal[0] + (v[1] - p.position[1]) * p.normal[1] + (v[2] - p.position[2]) * p.normal[2];
            maxOut = Math.max(maxOut, out);
            sumOut += out;
            cnt++;
          }
        expect(minD, `${id}/${f.id} touches the surface`).toBeLessThan(0.05);
        expect(maxOut, `${id}/${f.id} sticks out`).toBeGreaterThan(0.002);
        expect(sumOut / cnt, `${id}/${f.id} mostly outside`).toBeGreaterThan(-0.03);
        if (/plate|headlight|taillight|grille/.test(f.id)) expect(Math.abs(p.normal[1]), `${id}/${f.id} lies on an end face`).toBeGreaterThan(0.5);
        if (/^(mirror|door_handle)$/.test(f.id)) expect(Math.abs(p.normal[0])).toBeGreaterThan(0.5);
      }
      const cab = surf.layout.cabin;
      const tol = 0.04;
      for (const m of buildInterior(d, surf.layout).filter((m) => m.material === 'interior_seat')) {
        const b = meshBounds([m]);
        for (let k = 0; k < 3; k++) {
          expect(b.min[k], `${id} seat min ${k}`).toBeGreaterThan(cab.min[k] - tol);
          expect(b.max[k], `${id} seat max ${k}`).toBeLessThan(cab.max[k] + tol);
        }
      }
    });
});

describe('catalogue', () => {
  const surfaces = new Map(BODY_TYPES.map(({ id }) => [id, buildBody(createDefaultDesign(id)).surface]));
  it('has categories, 100+ variants with unique ids, labels and valid types', () => {
    expect(FIXTURE_VARIANTS.length).toBeGreaterThanOrEqual(100);
    expect(new Set(FIXTURE_VARIANTS.map((v) => v.id)).size).toBe(FIXTURE_VARIANTS.length);
    const cats = new Set(FIXTURE_CATEGORIES.map((c) => c.id));
    expect(FIXTURE_CATEGORIES.length).toBe(18);
    for (const c of FIXTURE_CATEGORIES) expect(FIXTURE_VARIANTS.filter((v) => v.category === c.id).length, c.id).toBeGreaterThanOrEqual(c.id === 'intakes' ? 1 : 4);
    for (const v of FIXTURE_VARIANTS) {
      expect(cats.has(v.category)).toBe(true);
      expect(FIXTURE_TYPES.some((t) => t.id === v.type), v.id).toBe(true);
      expect(v.label.length).toBeGreaterThan(2);
      expect(v.description?.length ?? 0).toBeGreaterThan(5);
    }
    for (const x of ['grilles', 'front_lips', 'spoilers', 'diffusers', 'side_skirts', 'mirrors', 'exhausts']) expect(FIXTURE_CATEGORIES.find((c) => c.id === x)!.exclusive).toBe(true);
  });
  it('preview meshes are valid for every variant', () => {
    for (const v of FIXTURE_VARIANTS) {
      const ms = variantPreviewMeshes(v.id);
      expect(ms.length, v.id).toBeGreaterThan(0);
      for (const m of ms) assertValidMesh(m);
    }
  });
  for (const { id: body } of BODY_TYPES)
    it(`every variant installs on the ${body} body, builds, sits on the surface`, () => {
      const surf = surfaces.get(body)!;
      const installed: FixtureInstance[] = [];
      const problems: string[] = [];
      for (const v of FIXTURE_VARIANTS) {
        // This is the catalogue smoke test, not an attempt to install the entire catalogue on one car. Multi-install
        // packing is exercised separately below with realistic sets of lamps.
        const insts = installFixture(v.id, surf, []);
        // wind deflectors need a real front side window; open-wheel bodies place nothing rather than sit on the tub
        if (insts.length === 0 && v.id.startsWith('deflector_') && !surf.frontSideWindow) continue;
        if (insts.length === 0) problems.push(`${v.id}: does not install`);
        for (const i of insts) {
          if (fixtureCategoryOf(i) !== v.category) problems.push(`${i.id}: wrong category`);
          if (installed.some((e) => e.id === i.id)) problems.push(`${i.id}: duplicate id`);
          installed.push(i);
        }
      }
      for (const inst of installed) {
        const meshes = buildFixtures(design({ fixtures: [inst] }), surf);
        if (meshes.length === 0) problems.push(`${inst.id}: no meshes`);
        let minD = Infinity;
        for (const m of meshes) {
          assertValidMesh(m);
          if (!m.name.includes(inst.id)) problems.push(`${inst.id}: mesh name ${m.name}`);
          for (let i = 0; i < m.positions.length; i += 3) {
            const q = surf.project([m.positions[i], m.positions[i + 1], m.positions[i + 2]]);
            minD = Math.min(minD, Math.hypot(m.positions[i] - q.position[0], m.positions[i + 1] - q.position[1], m.positions[i + 2] - q.position[2]));
          }
        }
        const loose = ['front_lips', 'spoilers', 'roof', 'diffusers'].includes(fixtureCategoryOf(inst) ?? '');
        if (minD > (loose ? 0.17 : 0.06)) problems.push(`${inst.id}: ${minD.toFixed(3)} m from the surface`);
      }
      expect(problems).toEqual([]);
    });
  const UTILITY_IDS = ['snorkel_round', 'snorkel_square', 'spare_exposed', 'spare_cover_body', 'spare_cover_black', 'hitch_ball', 'hitch_receiver', 'rear_ladder'];
  const ROOF_IDS = ['roof_box_slim_black', 'roof_box_slim_body', 'roof_box_large_black', 'roof_box_large_body', 'roof_rails_black', 'roof_rails_silver'];
  const MORE_IDS = ['intake_brake_duct', 'intake_side_rear', 'intake_lower_wide', 'intake_triple', 'fuel_filler_round', 'fuel_filler_square', 'wiper_rear', 'deflector_smoked', 'deflector_chrome', 'hood_pins_chrome', 'hood_pins_flip', 'aux_pod_chrome', 'aux_pod_black', 'ditch_round', 'ditch_square'];
  it('has the off-road & utility category after bumpers and the new variants', () => {
    const ids = FIXTURE_CATEGORIES.map((c) => c.id);
    expect(ids.indexOf('utility')).toBe(ids.indexOf('bumpers') + 1);
    expect(FIXTURE_CATEGORIES.find((c) => c.id === 'utility')).toMatchObject({ label: 'Off-road & utility', exclusive: false });
    for (const id of UTILITY_IDS) expect(FIXTURE_VARIANTS.find((v) => v.id === id)?.category, id).toBe('utility');
    for (const id of ROOF_IDS) expect(FIXTURE_VARIANTS.find((v) => v.id === id)?.category, id).toBe('roof');
    for (const id of MORE_IDS) expect(FIXTURE_VARIANTS.some((v) => v.id === id), id).toBe(true);
    expect(FIXTURE_VARIANTS.filter((v) => v.category === 'intakes').length).toBeGreaterThanOrEqual(5);
  });
  it('new utility / roof / detail / light variants build finite, modest meshes on several bodies', () => {
    for (const body of ['hatchback', 'pickup', 'van', 'sedan', 'supercar']) {
      const surf = surfaces.get(body)!;
      for (const id of [...UTILITY_IDS, ...ROOF_IDS, ...MORE_IDS]) {
        const insts = installFixture(id, surf, []);
        expect(insts.length, `${body} ${id}`).toBeGreaterThan(0);
        let tris = 0;
        for (const inst of insts) {
          const meshes = buildFixtures(design({ fixtures: [inst] }), surf);
          expect(meshes.length, `${body} ${inst.id}`).toBeGreaterThan(0);
          for (const m of meshes) {
            assertValidMesh(m);
            expect(m.positions.every(Number.isFinite), `${body} ${inst.id} finite`).toBe(true);
            tris += m.indices.length / 3;
          }
        }
        expect(tris, `${body} ${id} triangles`).toBeLessThan(26000);
      }
    }
    expect(installFixture('intake_triple', surfaces.get('coupe')!, []).length).toBe(2);
  });
  it('wind deflectors follow the real front side window and place nothing on open-wheel bodies', () => {
    for (const body of ['hatchback', 'pickup', 'van', 'sedan']) {
      const surf = surfaces.get(body)!;
      expect(surf.frontSideWindow, body).toBeDefined();
      const [i] = installFixture('deflector_smoked', surf, []);
      expect(i.mirror).toBe(true);
      const w = surf.frontSideWindow!;
      const p = surf.pointAt(i.anchor.u, i.anchor.v).position;
      expect(p[0]).toBeGreaterThan(0);
      expect(p[1]).toBeGreaterThan(w.yFront);
      expect(p[1]).toBeLessThan(w.yRear);
      expect(p[2]).toBeGreaterThan(w.zFront - 0.05);
      expect(Number(i.values.length)).toBeGreaterThan(0.4);
    }
    expect(installFixture('deflector_smoked', buildBody(createDefaultDesign('formula')).surface, [])).toEqual([]);
  });
  it('one-sided fixtures are not mirrored, pairs are', () => {
    for (const id of ['snorkel_round', 'spare_exposed', 'hitch_ball', 'rear_ladder', 'fuel_filler_round', 'roof_box_slim_black']) expect(FIXTURE_VARIANTS.find((v) => v.id === id)!.mirror, id).toBe(false);
    for (const id of ['roof_rails_black', 'deflector_smoked', 'hood_pins_flip', 'aux_pod_black', 'ditch_round']) expect(FIXTURE_VARIANTS.find((v) => v.id === id)!.mirror, id).toBe(true);
  });
  it('exclusive installs replace the same category and keep ids unique', () => {
    const surf = surfaces.get('coupe')!;
    const a = installFixture('mirror_classic', surf, []);
    const b = installFixture('mirror_aero', surf, a);
    expect(b.every((i) => fixtureCategoryOf(i) === 'mirrors')).toBe(true);
    const c = installFixture('mirror_classic', surf, a); // same id allowed because the old one is replaced
    expect(c[0].id).toBe(a[0].id);
    const d1 = installFixture('flaps_rear', surf, a);
    const d2 = installFixture('flaps_rear', surf, [...a, ...d1]);
    expect(d2[0].id).not.toBe(d1[0].id);
    expect(fixtureCategoryOf({ ...a[0], values: {} })).toBe('mirrors');
  });
});

describe('multiple lights and cut-away', () => {
  it('front and rear light categories are non-exclusive; other exclusive categories stay unchanged', () => {
    expect(FIXTURE_CATEGORIES.find((c) => c.id === 'front_lights')!.exclusive).toBe(false);
    expect(FIXTURE_CATEGORIES.find((c) => c.id === 'rear_lights')!.exclusive).toBe(false);
    expect(FIXTURE_CATEGORIES.find((c) => c.id === 'indicators_fog')!.exclusive).toBe(false);
    expect(FIXTURE_CATEGORIES.find((c) => c.id === 'grilles')!.exclusive).toBe(true);
  });
  it('several headlights, taillights, indicators and fog lights get non-overlapping mirrored spots', () => {
    for (const body of ['coupe', 'pickup', 'kei']) {
      const surf = buildBody(createDefaultDesign(body)).surface;
      for (const set of [['hl_round', 'hl_projector', 'hl_slim_led'], ['tl_cluster', 'tl_round_twin', 'tl_strip'], ['ind_lens', 'fog_round_black', 'fog_rect']]) {
        let all: FixtureInstance[] = [];
        for (const v of set) all = [...all, ...installFixture(v, surf, all)];
        expect(all.length).toBe(set.length);
        expect(all.every((f) => f.mirror)).toBe(true);
        const bounds = all.map((f) => meshBounds(buildFixtures(design({ fixtures: [{ ...f, mirror: false }] }), surf)));
        for (let i = 0; i < all.length; i++)
          for (let j = i + 1; j < all.length; j++) {
            const a = surf.pointAt(all[i].anchor.u, all[i].anchor.v).position,
              b = surf.pointAt(all[j].anchor.u, all[j].anchor.v).position;
            expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), `${body} ${all[i].id}/${all[j].id}`).toBeGreaterThan(0.08);
            const overlapX = Math.min(bounds[i].max[0], bounds[j].max[0]) - Math.max(bounds[i].min[0], bounds[j].min[0]);
            const overlapZ = Math.min(bounds[i].max[2], bounds[j].max[2]) - Math.max(bounds[i].min[2], bounds[j].min[2]);
            expect(Math.min(overlapX, overlapZ), `${body} ${all[i].id}/${all[j].id} mesh overlap`).toBeLessThanOrEqual(0.002);
          }
      }
    }
  });
  it('skips fixtures in circular, rotated rectangular and polygon holes on several bodies', () => {
    for (const template of ['coupe', 'pickup', 'suv']) {
      const d = createDefaultDesign(template);
      const body = buildBody(d);
      const surf = body.surface;
      const hl = installFixture('hl_rect', surf, []);
      const withFx = { ...d, fixtures: hl };
      expect(buildFixtures(withFx, surf, body.panels).length).toBeGreaterThan(0);
      const { u, v } = hl[0].anchor;
      for (const hole of [
        { id: 'circle', shape: 'circle' as const, center: { u, v }, size: [0.3, 0.2] as [number, number], rotation: 0, corner: 0, mirror: false, rim: 0.02 },
        { id: 'rect', shape: 'rect' as const, center: { u, v }, size: [0.24, 0.1] as [number, number], rotation: 37, corner: 0.7, mirror: false, rim: 0.02 },
        { id: 'slot', shape: 'slot' as const, center: { u, v }, size: [0.3, 0.08] as [number, number], rotation: -25, corner: 1, mirror: false, rim: 0.02 },
        { id: 'mirrored', shape: 'rect' as const, center: { u, v: 1 - v }, size: [0.24, 0.12] as [number, number], rotation: 31, corner: 0.4, mirror: true, rim: 0.02 },
        { id: 'poly', shape: 'polygon' as const, center: { u, v }, size: [0, 0] as [number, number], rotation: 0, corner: 0, mirror: false, rim: 0.02, loop: [[u - 0.03, v - 0.03], [u + 0.03, v - 0.03], [u + 0.03, v + 0.03], [u - 0.03, v + 0.03]] as [number, number][] }
      ]) {
        const holed = { ...withFx, body: { ...d.body, holes: [hole] } };
        expect(buildFixtures(holed, surf, body.panels), `${template}/${hole.id}`).toHaveLength(0);
      }
    }
  });
  it('skips fixtures on removed panels on several bodies', () => {
    for (const template of ['coupe', 'pickup', 'suv']) {
      const d = createDefaultDesign(template);
      const body = buildBody(d);
      const surf = body.surface;
      const onHood = installFixture('hood_scoop_ramp', surf, []);
      expect(onHood).toHaveLength(1);
      expect(buildFixtures({ ...d, fixtures: onHood }, surf, body.panels).length).toBeGreaterThan(0);
      const gone = { ...d, fixtures: onHood, body: { ...d.body, removedPanels: ['hood'] } };
      expect(buildFixtures(gone, surf, body.panels), template).toHaveLength(0);
    }
  });
});
