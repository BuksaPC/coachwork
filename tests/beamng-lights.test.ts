import { describe, expect, it } from 'vitest';
import type { BuiltCar } from '../src/core/contracts';
import type { FixtureInstance } from '../src/core/design';
import { meshBounds } from '../src/core/mesh';
import { buildVehicle, chassisParamDefs, loadVehicle, lintVehicle } from '../src/beamng';
import { buildFixtures, installFixture } from '../src/parts';
import { baseLightMaterial, LIGHT_MATERIALS, splitLightMesh } from '../src/parts/light-meshes';
import { lampPositions } from '../src/beamng/lights';
import { exportMeshes, validateFlexbodies, writeCollada, writeMaterials } from '../src/export';
import { defaultsOf } from '../src/core/params';
import { box } from '../src/core/shapes';
import { mockInput } from './beamng-fixtures';

function lightingCar(wigwag = false, variants = ['hl_projector_indicator', 'tl_cluster', 'ind_lens', 'fog_round_chrome', 'reverse_light', 'brake_light_high']) {
  const input = mockInput({ chassis: { 'lights.wigwag': wigwag } });
  // Use only installed fixture lights (the legacy hand-made input contains two unsided lamps).
  input.meshes = input.meshes.filter((m) => !m.material.startsWith('light_'));
  input.design.fixtures = [];
  for (const id of variants) input.design.fixtures.push(...installFixture(id, input.body.surface, input.design.fixtures));
  const fixtures = buildFixtures(input.design, input.body.surface);
  input.meshes.push(...fixtures);
  input.trimRideHeight = false;
  const vehicle = buildVehicle(input);
  const built = { design: input.design, meshes: input.meshes, vehicle, engineVariants: input.engineMeshes.map((meshes) => ({ meshes })) } as BuiltCar;
  const parts = Object.assign({}, ...Object.entries(vehicle.files).filter(([p]) => p.endsWith('.jbeam')).map(([, text]) => JSON.parse(text)));
  const props = Object.values(parts).flatMap((p: any) => (p.props ?? []).filter((r: any) => Array.isArray(r) && r[1] === 'SPOTLIGHT')) as any[][];
  return { input, fixtures, vehicle, built, parts, props, main: parts.cw_mock };
}

describe('real installed lights', () => {
  it('writes emitters for every installed lens/bulb at its world position with valid node references', () => {
    const { props, fixtures, vehicle, main } = lightingCar();
    const loaded = loadVehicle(vehicle.files, 'default.pc');
    const nodes = new Set(loaded.nodes.keys());
    expect(props.length).toBeGreaterThan(0);
    for (const mesh of fixtures.filter((m) => LIGHT_MATERIALS.has(m.material))) {
      for (const pos of lampPositions(mesh)) {
        const expected: Record<string, string[]> = {
          light_head: ['lowbeam', 'highbeam', 'parkinglights'], light_tail: ['brakelight', 'parkinglights'],
          light_brake: ['brakelight'], light_indicator: [`signal_${pos[0] >= 0 ? 'L' : 'R'}`], light_reverse: ['reverse'], light_fog: ['fog']
        };
        for (const func of expected[baseLightMaterial(mesh.material)]) expect(props.some((r) => {
          const p = r[12].baseTranslationGlobal;
          return r[0] === func && Math.hypot(p.x - pos[0], p.y - pos[1], p.z - pos[2]) < 1e-4;
        }), `${mesh.name}/${func}`).toBe(true);
      }
    }
    for (const r of props) {
      expect(new Set(r.slice(2, 5)).size).toBe(3);
      for (const ref of r.slice(2, 5)) expect(nodes.has(ref)).toBe(true);
      const p = r[12];
      expect(p.lightRange).toBeGreaterThan(0);
      expect(p.lightBrightness).toBeGreaterThan(0);
      expect(p.lightInnerAngle).toBeLessThanOrEqual(p.lightOuterAngle);
      expect(p.flareName).toMatch(/^vehicle/);
      expect(p.lightColor.a).toBe(255);
      if (r[0] === 'lowbeam') {
        expect(p.baseRotationGlobal.z).toBe(180);
        expect(p.baseRotationGlobal.x).toBeLessThan(0);
      }
      if (r[0] === 'reverse') expect(p.baseRotationGlobal.z).toBe(0);
      if (r[0] === 'signal_L') expect(p.baseTranslationGlobal.x).toBeGreaterThan(0);
      if (r[0] === 'signal_R') expect(p.baseTranslationGlobal.x).toBeLessThan(0);
    }
    for (const f of ['lowbeam', 'highbeam', 'brakelight', 'reverse', 'signal_L', 'signal_R', 'fog', 'parkinglights']) expect(props.some((r) => r[0] === f), f).toBe(true);
    expect(main.electrics.customValues).toContainEqual(['brakelight', 'electrics.brakelights or 0', 0]);
    expect(lintVehicle(vehicle).filter((i) => i.level === 'error')).toEqual([]);
  });

  it('splits integrated and standalone indicators plus head/tail materials in JBeam, JSON and DAE', () => {
    const { main, built, fixtures, props } = lightingCar();
    const mats = JSON.parse(writeMaterials(built));
    const dae = writeCollada(exportMeshes(built), { materialPrefix: 'cw_mock' });
    for (const base of ['light_head', 'light_tail', 'light_indicator']) for (const side of ['L', 'R']) {
      const key = `cw_mock_${base}_${side}`;
      expect(mats[key].mapTo).toBe(key);
      expect(mats[`${key}_on`]).toBeTruthy();
      expect(mats[`${key}_on_intense`]).toBeTruthy();
      expect(dae).toContain(`material="${key}"`);
      expect(main.glowMap[key].off).toBe(key);
      expect(main.glowMap[key].on_intense).toBe(`${key}_on_intense`);
      expect(mats[`${key}_on`].Stages[0].emissiveIntensityNits).toBeLessThan(mats[`${key}_on_intense`].Stages[0].emissiveIntensityNits);
      if (base === 'light_indicator') expect(main.glowMap[key].simpleFunction).toEqual({ [`signal_${side}`]: 1 });
    }
    expect(main.glowMap.cw_mock_light_fog.simpleFunction).toEqual({ fog: 1 });
    expect(main.glowMap.cw_mock_light_brake.simpleFunction).toEqual({ brakelight: 1 });
    for (const mesh of fixtures.filter((m) => /light_(head|tail|indicator)_[LR]$/.test(m.material))) {
      const b = meshBounds([mesh]);
      if (mesh.material.endsWith('_L')) expect(b.min[0]).toBeGreaterThanOrEqual(0);
      else expect(b.max[0]).toBeLessThanOrEqual(0);
    }
    // Native signal_L/R include hazards: both independent sides exist, without a steady hazard switch binding.
    for (const side of ['L', 'R']) expect(props.filter((r) => r[0] === `signal_${side}`).length).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(main.glowMap)).not.toContain('hazard_enabled');
    validateFlexbodies(built);
  });

  it('opts into native side-specific wigwag without an always-on highbeam masking the flash', () => {
    expect(defaultsOf(chassisParamDefs)['lights.wigwag']).toBe(false);
    const { props, main } = lightingCar(true);
    expect(props.some((r) => r[0] === 'highbeam')).toBe(false);
    for (const side of ['L', 'R']) {
      const func = `highbeam_wigwag_${side}`;
      const rows = props.filter((r) => r[0] === func);
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r) => (side === 'L' ? 1 : -1) * r[12].baseTranslationGlobal.x > 0)).toBe(true);
      expect(main.glowMap[`cw_mock_light_head_${side}`].simpleFunction[func]).toBe(1);
      expect(main.glowMap[`cw_mock_light_head_${side}`].simpleFunction.highbeam).toBeUndefined();
    }
  });

  it('removing a fixture category removes its props too', () => {
    const { vehicle, parts } = lightingCar();
    const config = JSON.parse(vehicle.files['default.pc']);
    config.parts.cw_mock_fx_front_lights = '';
    const loaded = loadVehicle({ ...vehicle.files, 'nohead.pc': JSON.stringify(config) }, 'nohead.pc');
    expect(loaded.activeParts.flatMap((id) => parts[id].props ?? []).filter((r: any) => Array.isArray(r) && r[0] === 'lowbeam')).toHaveLength(0);
  });

  it('recovers separate twin/quad bulbs and respects disabled integrated lamps and a cut-away mirror', () => {
    const { input } = lightingCar(false, []);
    const inst: FixtureInstance = { id: 'movable', type: 'headlight', anchor: { u: 0.01, v: 0.3 }, values: { style: 'quad_round', drl: false },
      mirror: true, offset: 0.06, rotation: 12, scale: [1.2, 0.8, 1.1] };
    input.design.fixtures = [inst];
    const fixtures = buildFixtures(input.design, input.body.surface);
    const lenses = fixtures.filter((m) => m.material.startsWith('light_head'));
    expect(lenses).toHaveLength(2);
    for (const m of lenses) expect(lampPositions(m)).toHaveLength(4);
    expect(fixtures.some((m) => m.material.startsWith('light_indicator'))).toBe(false);
    input.design.body.holes = [{ id: 'cut', shape: 'rect', center: { u: 0.01, v: 0.7 }, size: [0.4, 0.4], rotation: 0, corner: 0, mirror: false, rim: 0 }];
    expect(buildFixtures(input.design, input.body.surface).filter((m) => m.material.startsWith('light_head'))).toHaveLength(1);
    input.design.body.holes = [];
    input.design.fixtures = [{ ...inst, type: 'taillight', anchor: { u: 0.99, v: 0.3 }, values: { style: 'vertical', reverse: false, indicator: false } }];
    const tail = buildFixtures(input.design, input.body.surface);
    expect(tail.some((m) => m.material === 'light_reverse' || m.material.startsWith('light_indicator'))).toBe(false);
  });

  it('clips a full-width lens at the centre plane and preserves geometry/UVs', () => {
    const mesh = box('wide', 'body', 'light_indicator', [-1, -2, 0.5], [1, -1.9, 0.6]);
    const split = splitLightMesh(mesh);
    expect(split.map((m) => m.material)).toEqual(['light_indicator_L', 'light_indicator_R']);
    for (const m of split) {
      expect(m.uvs?.length).toBe(m.positions.length / 3 * 2);
      const b = meshBounds([m]);
      expect(m.material.endsWith('_L') ? b.min[0] : -b.max[0]).toBeCloseTo(0, 6);
    }
    expect(mesh.material).toBe('light_indicator');
  });
});

describe('vanilla licence plates', () => {
  it('exports front/rear parts and none options using common UV/material-preserving meshes', () => {
    const { vehicle, parts, main, built } = lightingCar(false, []);
    expect(main.slots).toContainEqual(['licenseplate_design_2_1', '', 'Licence Plate Design']);
    for (const side of ['F', 'R']) {
      const id = `cw_mock_licenseplate_${side}`;
      const p = parts[id];
      expect(p.slotType).toBe(id);
      expect(p.licenseplateFormat).toBe('52-11');
      expect(p.flexbodies[1][0]).toBe('licenseplate-52-11');
      expect(p.flexbodies[1][1]).toEqual([`cw_mock_bumper_${side}`]);
      expect(p.flexbodies[1][3].rot.z).toBe(side === 'R' ? 180 : 0);
      expect(parts[`${id}_none`].information.name).toBe('None');
      const config = JSON.parse(vehicle.files['default.pc']);
      config.parts[id] = `${id}_none`;
      const loaded = loadVehicle({ ...vehicle.files, 'none.pc': JSON.stringify(config) }, 'none.pc');
      expect(loaded.activeParts).not.toContain(id);
    }
    expect(JSON.parse(writeMaterials(built)).licenseplate).toBeUndefined(); // never override BeamNG's text material
    validateFlexbodies(built); // common meshes are not falsely required in our DAE
  });

  it('unloads with a removed bumper and falls back to body attachment when absent from the design', () => {
    const { input, vehicle } = lightingCar(false, []);
    const config = JSON.parse(vehicle.files['default.pc']);
    config.parts.cw_mock_bumper_F = '';
    const loaded = loadVehicle({ ...vehicle.files, 'nobumper.pc': JSON.stringify(config) }, 'nobumper.pc');
    expect(loaded.activeParts).not.toContain('cw_mock_licenseplate_F');
    input.design.body.removedPanels = ['bumper_F'];
    const rebuilt = buildVehicle(input);
    const plate = JSON.parse(rebuilt.files['cw_mock_licenseplates.jbeam']).cw_mock_licenseplate_F;
    expect(plate.flexbodies[1][1]).toEqual(['cw_mock_body']);
    const main = JSON.parse(rebuilt.files['cw_mock.jbeam']).cw_mock;
    expect(main.slots.some((r: any) => r[0] === 'cw_mock_licenseplate_F')).toBe(true);
    expect(lintVehicle(rebuilt).filter((i) => i.level === 'error')).toEqual([]);
  });

  it('uses installed plate positions and sizes, and drops preview-only fake plate characters from export', () => {
    const car = lightingCar(false, []);
    const fixture = (id: string, u: number): FixtureInstance => ({ id, type: 'license_plate', anchor: { u, v: 0.5 }, values: { size: 'us' }, scale: [1, 1, 1], rotation: 0, offset: 0.02, mirror: false });
    car.input.design.fixtures = [fixture('plate_front', 0.01), fixture('plate_rear', 0.99)];
    const meshes = buildFixtures(car.input.design, car.input.body.surface);
    car.input.meshes.push(...meshes);
    const vehicle = buildVehicle(car.input);
    const plates = JSON.parse(vehicle.files['cw_mock_licenseplates.jbeam']);
    for (const side of ['F', 'R']) {
      const fb = plates[`cw_mock_licenseplate_${side}`].flexbodies[1];
      const b = meshBounds(meshes.filter((m) => m.material === 'plate' && m.name.startsWith(`fx_plate_${side === 'F' ? 'front' : 'rear'}_`)));
      expect(fb[0]).toBe('licenseplate');
      expect(fb[3].pos.x).toBeCloseTo((b.min[0] + b.max[0]) / 2, 4);
      expect(fb[3].pos.y).toBeCloseTo(side === 'R' ? b.max[1] + 0.003 : b.min[1] - 0.003, 4);
      expect(fb[3].pos.z).toBeCloseTo((b.min[2] + b.max[2]) / 2, 4);
    }
    const built = { ...car.built, meshes: car.input.meshes, vehicle };
    expect(exportMeshes(built).some((m) => m.name.startsWith('fx_plate_'))).toBe(false);
    expect(Object.keys(vehicle.flexbodies).some((n) => n.startsWith('fx_plate_'))).toBe(false);
    validateFlexbodies(built);
  });
});
