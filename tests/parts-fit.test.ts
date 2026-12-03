import { describe, expect, it } from 'vitest';
import { BODY_TYPES, buildBody } from '../src/body';
import { createDefaultDesign } from '../src/core/pipeline';
import { assertValidMesh, meshBounds } from '../src/core/mesh';
import { buildFixtures, buildWheels, defaultFixtures, FIXTURE_TYPES, installFixture, WHEEL_ERA_PRESETS } from '../src/parts';
import { facePlacement, facePlacementAnchor } from '../src/parts/face-placement';
import { endFace } from '../src/parts/fixtures';
import { grille, GRILLE_SHAPES } from '../src/parts/grille';
import { buildVehicle, lintVehicle, settleTest, dropTest } from '../src/beamng';
import { mockInput } from './beamng-fixtures';

for (const { id } of BODY_TYPES) describe(`${id} fixture fit`, () => {
  const d = createDefaultDesign(id), body = buildBody(d), s = body.surface;
  it('defaults use the end faces, body-scale lamps and bumper-height plates', () => {
    const fs = defaultFixtures(id, s);
    for (const [fixtureId, front] of [['headlight', true], ['taillight', false]] as const) {
      const f = fs.find((f) => f.id === fixtureId)!;
      const p = s.pointAt(f.anchor.u, f.anchor.v), face = endFace(s, front)!;
      expect(p.normal[1] * (front ? -1 : 1)).toBeGreaterThan(0.5);
      expect(p.position[2]).toBeGreaterThanOrEqual(face.zLo - 0.01);
      expect(p.position[2]).toBeLessThanOrEqual(face.zLo + (front ? 0.51 : 0.43));
      expect(f.values.width as number).toBeLessThan(s.layout.width * 0.3);
      const plate = fs.find((f) => f.id === (front ? 'plate_front' : 'plate_rear'))!;
      const pp = s.pointAt(plate.anchor.u, plate.anchor.v).position;
      expect(Math.abs(pp[0])).toBeLessThan(0.01);
      expect(pp[2]).toBeLessThanOrEqual(p.position[2] + 0.02);
    }
    const mirror = fs.find((f) => f.type === 'mirror')!;
    const mp = s.pointAt(mirror.anchor.u, mirror.anchor.v);
    expect(mp.position[1]).toBeGreaterThan(s.layout.cabin.min[1] - 0.1);
    expect(Math.abs(mp.normal[0])).toBeGreaterThan(0.5);
  });
  it('face-local end and both side coordinates round-trip to the existing anchor', () => {
    const fs = defaultFixtures(id, s);
    for (const f of fs.filter((f) => ['headlight', 'taillight', 'mirror'].includes(f.id))) {
      for (const v of [f.anchor.v, 1 - f.anchor.v]) {
        const p = s.pointAt(f.anchor.u, v);
        const c = facePlacement(p.position, p.normal, s.layout);
        const anchor = facePlacementAnchor(s, c);
        expect(anchor, `${id}/${f.id}/${v}`).not.toBeNull();
        const q = s.pointAt(anchor!.u, anchor!.v).position;
        expect(q[2]).toBeCloseTo(p.position[2], 2);
        expect(c.face === 'front' || c.face === 'rear' ? q[0] : q[1]).toBeCloseTo(c.face === 'front' || c.face === 'rear' ? p.position[0] : p.position[1], 2);
      }
    }
  });
  it('new lamp/bumper catalogue installs stay on the right face', () => {
    for (const variant of ['hl_triple_round', 'tl_rect_segments', 'tl_round_in_rect', 'tl_wraparound', 'bumper_front_chrome_blade', 'bumper_rear_rubber']) {
      const fixtures = installFixture(variant, s, []);
      expect(fixtures).toHaveLength(1);
      const p = s.pointAt(fixtures[0].anchor.u, fixtures[0].anchor.v);
      expect(p.normal[1] * (variant.startsWith('hl_') || variant.includes('_front_') ? -1 : 1)).toBeGreaterThan(0.35);
      for (const m of buildFixtures({ ...d, fixtures }, s)) assertValidMesh(m);
    }
  });
});

it('createDefaultDesign gives every body template buildable, body-fitted lights', () => {
  for (const { id } of BODY_TYPES) {
    const design = createDefaultDesign(id);
    const body = buildBody(design);
    const lights = design.fixtures.filter((f) => /(?:head|tail)light/.test(f.type));
    expect(lights.map((f) => f.id), id).toEqual(['headlight', 'taillight']);
    expect(design.body.values['nose.grilleSize'], id).toBe(0);
    expect(design.body.values['nose.intakeSize'], id).toBe(0);

    let meshes: ReturnType<typeof buildFixtures> = [];
    expect(() => { meshes = buildFixtures(design, body.surface, body.panels); }, `${id} fixtures build`).not.toThrow();
    expect(meshes.length, id).toBeGreaterThan(0);
    for (const mesh of meshes) assertValidMesh(mesh);

    for (const light of lights) {
      const lightMeshes = buildFixtures({ ...design, fixtures: [{ ...light, mirror: false }] }, body.surface, body.panels);
      let gap = Infinity;
      for (const mesh of lightMeshes) {
        for (let i = 0; i < mesh.positions.length; i += 3) {
          const point: [number, number, number] = [mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]];
          const skin = body.surface.project(point).position;
          gap = Math.min(gap, Math.hypot(point[0] - skin[0], point[1] - skin[1], point[2] - skin[2]));
        }
      }
      expect(gap, `${id}/${light.id} touches the body`).toBeLessThan(0.05);
      const anchor = body.surface.pointAt(light.anchor.u, light.anchor.v);
      expect(Math.abs(anchor.normal[1]), `${id}/${light.id} is on an end face`).toBeGreaterThan(0.5);
    }
  }
}, 120_000);

it('face-local invalid coordinates miss rather than jumping to the roof', () => {
  const s = buildBody(createDefaultDesign()).surface;
  expect(facePlacementAnchor(s, { face: 'front', horizontal: 100, height: 0.6 })).toBeNull();
  expect(facePlacementAnchor(s, { face: 'rear', horizontal: NaN, height: 0.6 })).toBeNull();
});

it('all new styles build valid meshes, with distinct lens/bezel/reflector materials', () => {
  for (const [type, styles] of [['headlight', ['triple_round', 'twin_round']], ['taillight', ['rect_segments', 'round_in_rect', 'wraparound']], ['bumper', ['chrome_blade', 'rubber', 'sculpted']]] as const) {
    for (const style of styles) {
      const meshes = FIXTURE_TYPES.find((t) => t.id === type)!.build({ style, overriders: true }, [1, 1, 1]);
      for (const m of meshes) assertValidMesh(m);
      expect(meshes.length).toBeGreaterThan(0);
      if (type === 'headlight') {
        for (const mat of ['trim_black', 'trim_chrome', 'light_head']) expect(meshes.some((m) => m.material === mat)).toBe(true);
      }
    }
  }
});

it('every non-open grille has a visible back panel and infill in front of the body plane', () => {
  for (const [shape] of GRILLE_SHAPES) for (const style of ['bars', 'slats', 'mesh', 'honeycomb']) {
    const ms = grille.build({ shape, style, material: 'carbon', frameStyle: 'chrome', recess: 0.1 }, [1, 1, 1]);
    const back = ms.filter((m) => m.material === 'trim_black'), infill = ms.filter((m) => m.material === 'carbon');
    expect(back.length).toBe(1);
    expect(meshBounds(back).min[2]).toBeGreaterThan(0);
    expect(meshBounds(infill).min[2]).toBeGreaterThan(meshBounds(back).max[2]);
  }
});

it('1970s 175/70 R13 wheels have correct diameter and a broad visible hubcap', () => {
  const d = createDefaultDesign('hatchback');
  d.wheels = { ...d.wheels, ...WHEEL_ERA_PRESETS[0].values };
  const s = buildBody(d).surface, wheels = buildWheels(d, s.layout);
  expect(wheels.front.radius * 2).toBeCloseTo(13 * 0.0254 + 2 * 0.175 * 0.7, 6);
  const tire = meshBounds(wheels.meshes.filter((m) => m.name === 'tire_FL'));
  expect(tire.max[2] - tire.min[2]).toBeCloseTo(wheels.front.radius * 2, 3);
  const chrome = meshBounds(wheels.meshes.filter((m) => m.name === 'lugs_FL'));
  expect(chrome.max[2] - chrome.min[2]).toBeGreaterThan(wheels.front.rimRadius);
  for (const m of wheels.meshes) assertValidMesh(m);
});

it('front and rear bumpers export lint-clean with separate breakable mount groups', () => {
  const input = mockInput();
  for (const style of ['chrome_blade', 'rubber', 'sculpted']) {
    const fixtures = ['front', 'rear'].flatMap((end) => installFixture(`bumper_${end}_${style}`, input.body.surface, []));
    const design = { ...input.design, fixtures };
    const meshes = buildFixtures(design, input.body.surface, input.body.panels);
    const vehicle = buildVehicle({ ...input, design, meshes: [...input.meshes, ...meshes], trimRideHeight: false });
    expect(lintVehicle(vehicle).filter((i) => i.level === 'error')).toEqual([]);
    const text = vehicle.files['cw_mock_fixtures.jbeam'];
    expect(text).toContain('_mount');
    for (const m of meshes) expect(vehicle.flexbodies[m.name]).toBeTruthy();
    const settle = settleTest(vehicle, 2);
    expect(settle.stable, JSON.stringify(settle)).toBe(true);
    const drop = dropTest(vehicle, 0.5);
    expect(drop.ok, JSON.stringify(drop)).toBe(true);
    expect(drop.brokenBeams).toBe(0);
  }
});

it('legacy mirrors and lamp stand-offs keep their opt-in compatibility defaults', () => {
  for (const [id, flag] of [['mirror', 'doorFrame'], ['headlight', 'overGrille']] as const) {
    const t = FIXTURE_TYPES.find((t) => t.id === id)!;
    expect(t.paramDefs.find((p) => p.id === flag)?.default).toBe(false);
    const legacy = t.build({}, [1, 1, 1]), explicit = t.build({ [flag]: false }, [1, 1, 1]);
    expect(legacy).toEqual(explicit);
  }
  const d = createDefaultDesign(), s = buildBody(d).surface;
  const f = installFixture('mirror_classic', s, [])[0];
  expect(f.values.doorFrame).toBe(true);
  const saved = JSON.stringify(f);
  buildFixtures({ ...d, fixtures: [f] }, s);
  expect(JSON.stringify(f)).toBe(saved);
});
