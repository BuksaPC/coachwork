import { describe, expect, it } from 'vitest';
import type { BuiltCar } from '../src/core/contracts';
import { assertValidMesh } from '../src/core/mesh';
import { buildBody } from '../src/body';
import { createDefaultDesign } from '../src/core/pipeline';
import { buildVehicle, lintVehicle } from '../src/beamng';
import { buildFixtures, installFixture, FIXTURE_VARIANTS, FIXTURE_TYPES } from '../src/parts';
import { LIGHT_MATERIALS } from '../src/parts/light-meshes';
import { mockInput } from './beamng-fixtures';

const MODERN = ['hl_slim_projector', 'hl_light_bar_front', 'hl_drl_signature', 'hl_drl_blade', 'tl_light_bar_rear', 'tl_modern_slim', 'grille_bar_lit',
  'badge_lit_ring', 'badge_lit_rear', 'mirror_camera', 'sp_active', 'roof_lidar', 'roof_sensor_dome', 'roof_glass_panel',
  'hl_mod_projector_eyebrow', 'hl_mod_projector_l', 'hl_mod_projector_c', 'hl_mod_split', 'hl_mod_matrix', 'tl_mod_c', 'tl_mod_l', 'tl_mod_blades', 'tl_mod_blades_full', 'tl_mod_smoked'];
const BODIES = ['sedan', 'coupe', 'hatchback', 'suv', 'pickup'];

describe('modern parts', () => {
  it('are in the catalogue', () => { for (const id of MODERN) expect(FIXTURE_VARIANTS.some((v) => v.id === id), id).toBe(true); });
  for (const body of BODIES) it(`install, build valid meshes and sit on the ${body}`, () => {
    const d = createDefaultDesign(body), s = buildBody(d).surface;
    for (const id of MODERN) {
      const fixtures = installFixture(id, s, []);
      expect(fixtures.length, `${body}/${id}`).toBeGreaterThan(0);
      const meshes = buildFixtures({ ...d, fixtures }, s);
      expect(meshes.length).toBeGreaterThan(0);
      for (const m of meshes) assertValidMesh(m);
      // never detached: some vertex is within a few cm of the body skin
      let gap = Infinity;
      for (const m of meshes) for (let i = 0; i < m.positions.length; i += 9) {
        const p: [number, number, number] = [m.positions[i], m.positions[i + 1], m.positions[i + 2]], q = s.project(p).position;
        gap = Math.min(gap, Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]));
      }
      expect(gap, `${body}/${id}`).toBeLessThan(0.05);
    }
  });
  it('lights glow (light materials) and export to BeamNG with a valid vehicle', () => {
    const input = mockInput({});
    input.meshes = input.meshes.filter((m) => !m.material.startsWith('light_'));
    input.design.fixtures = [];
    for (const id of ['hl_light_bar_front', 'hl_drl_signature', 'tl_light_bar_rear', 'tl_modern_slim', 'badge_lit_ring', 'hl_mod_projector_eyebrow', 'tl_mod_blades']) input.design.fixtures.push(...installFixture(id, input.body.surface, input.design.fixtures));
    const fx = buildFixtures(input.design, input.body.surface);
    expect(fx.filter((m) => LIGHT_MATERIALS.has(m.material)).length).toBeGreaterThan(4);
    input.meshes.push(...fx); input.trimRideHeight = false;
    const vehicle = buildVehicle(input);
    const parts = Object.assign({}, ...Object.entries(vehicle.files).filter(([p]) => p.endsWith('.jbeam')).map(([, t]) => JSON.parse(t)));
    const spots = Object.values(parts).flatMap((p: any) => (p.props ?? []).filter((r: any) => Array.isArray(r) && r[1] === 'SPOTLIGHT'));
    expect(spots.length).toBeGreaterThan(0);
    const built = { design: input.design, meshes: input.meshes, vehicle, engineVariants: input.engineMeshes.map((meshes) => ({ meshes })) } as BuiltCar;
    expect(built.vehicle).toBeTruthy();
    expect(lintVehicle(vehicle).filter((i: any) => i.severity === 'error')).toEqual([]);
  });
  it('mud flaps hang down from the arch on every body', () => {
    for (const body of BODIES) {
      const d = createDefaultDesign(body), s = buildBody(d).surface;
      const fixtures = installFixture('flaps_rear', s, []);
      const flap = buildFixtures({ ...d, fixtures }, s).filter((m) => m.name.includes('trim_black') && !m.name.includes('_m_'));
      let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (const m of flap) for (let i = 0; i < m.positions.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], m.positions[i + k]); mx[k] = Math.max(mx[k], m.positions[i + k]); }
      expect(mx[2] - mn[2], body).toBeGreaterThanOrEqual(0.099); // vertical drop
      expect(mx[1] - mn[1], body).toBeLessThan(0.1); // thin along the car
    }
  });
});

describe('modern lamp fixtures', () => {
  const types = ['modern_headlight', 'modern_taillight'];
  it('every style builds valid meshes with emissive light materials and a sunk housing', () => {
    for (const id of types) {
      const t = FIXTURE_TYPES.find((x) => x.id === id)!;
      expect(t.category).toBe('Lights');
      const style = t.paramDefs.find((p) => p.id === 'style') as { options: { value: string }[] };
      for (const o of style.options) {
        const meshes = t.build({ style: o.value }, [1, 1, 1]);
        for (const m of meshes) assertValidMesh(m);
        expect(meshes.some((m) => LIGHT_MATERIALS.has(m.material)), `${id}/${o.value}`).toBe(true);
        const zmin = Math.min(...meshes.map((m) => Math.min(...Array.from({ length: m.positions.length / 3 }, (_, i) => m.positions[i * 3 + 2]))));
        expect(zmin, `${id}/${o.value}`).toBeLessThan(-0.01);
      }
    }
  });
  it('DRL shapes all build', () => {
    const t = FIXTURE_TYPES.find((x) => x.id === 'modern_headlight')!;
    for (const drl of ['eyebrow', 'l', 'c', 'bar']) for (const m of t.build({ style: 'projector', drlShape: drl }, [1, 1, 1])) assertValidMesh(m);
  });
});
