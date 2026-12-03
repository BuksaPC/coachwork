import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { assertValidMesh, meshBounds } from '../src/core/mesh';
import { lintVehicle, settleTest, dropTest, driveTest, loadVehicle } from '../src/beamng';
import { simulateLoaded } from '../src/beamng/sim';
import { buildCar, createDefaultDesign, normalizeDesign } from '../src/core/pipeline';
import { installFixture } from '../src/parts/catalog';
import { buildBody } from '../src/body';
import { tubHalfWidth } from '../src/body/open-wheel';
import { buildWheels } from '../src/parts';
import { buildOpenWheelMeshes } from '../src/beamng/open-wheel';
import { SUSPENSION_TYPES } from '../src/beamng/params';
import { validateFlexbodies, writeCollada } from '../src/export';

describe('enclosed export compatibility', () => {
  // Re-baselined after the multi-axis ride-height trim (bracketed per-axle preload solve) changed suspension preload.
  // Re-baselined for the aero calibration (per-triangle dragCoef rescaled, e.g. 8 -> 9.33 coupe): a jbeam diff against
  // 31f7c19 shows only body/panel triangle dragCoef values changed; meshes and every other file are byte-identical.
  // Engine audit re-baseline: the only change in the exported files is the engine part: gasoline burnEfficiency uses the
  // fuel's own LHV (43.5, not 43.4: 0.381 -> 0.38) and $powermap defaults to the selected map (1, not the eco entry 0.85).
  // Baselines: physics files + mesh positions/indices. Re-baselined after the intentional engine-damage-field and
  // paint/export (UV/material) changes and the underfloor cap-material fix. Restoring just the old material
  // region reproduces all three previous hashes; cage geometry and physics remain unchanged.
  for (const type of ['coupe', 'sedan', 'prototype']) it(type, () => {
    const car = buildCar(createDefaultDesign(type));
    const hash = createHash('sha256');
    for (const [name, data] of Object.entries(car.vehicle.files)) hash.update(name).update(data);
    for (const mesh of car.meshes) hash.update(mesh.name).update(new Uint8Array(mesh.positions.buffer)).update(new Uint8Array(mesh.indices.buffer));
    expect(hash.digest('hex')).toBe(({ coupe: 'da308f5cd5af516f8a9195eeeed17e12085f8d1afdaae68a8a92d2888f325e78', sedan: '39c179b428d9a5b9a0e5e5f16c18220d8f1b3a6f89b34466ca22d37a704ea14d', prototype: '5ef140f18bb0ce73cd6c7b39786bb7abe0aed46f3c09929d06b0461ab8fbc748' } as Record<string, string>)[type]);
    expect(car.vehicle.issues.filter(i => i.level === 'error')).toEqual([]);
  });
});


describe('open-wheel presets', () => {
  for (const type of ['formula', 'buggy', 'hotrod', 'roadster_cycle']) it(type, () => {
    const car = buildCar(createDefaultDesign(type));
    for (const m of car.meshes) assertValidMesh(m);
    expect(car.vehicle.issues.filter(i => i.level === 'error')).toEqual([]);
    expect(lintVehicle(car.vehicle).filter(i => i.level === 'error')).toEqual([]);
    expect(car.meshes.filter(m => m.part.startsWith('suspension_')).length).toBeGreaterThan(12);
    expect(car.body.panels.some(p => p.kind === 'fender')).toBe(false);
    expect(car.warnings.filter(w => w.includes("doesn't fit"))).toEqual([]);
    expect(() => validateFlexbodies(car)).not.toThrow();
    expect(normalizeDesign(JSON.parse(JSON.stringify(car.design)))).toEqual(car.design);
    const layout = car.body.surface.layout;
    expect(loadVehicle(car.vehicle.files, 'default.pc').activeParts.some(p => p.endsWith('_gauge'))).toBe(false);
    // The entire tub, not just its arch lip, is inboard of each tyre's steering envelope.
    const half = tubHalfWidth(car.design.body.values, car.design.wheels);
    for (const m of car.body.meshes) for (let i = 0; i < m.positions.length; i += 3)
      expect(Math.abs(m.positions[i])).toBeLessThanOrEqual(half + 1e-6);
    if (type === 'formula') { expect(layout.seats).toHaveLength(1); expect(layout.driverEye[0]).toBe(0); }
    const settled = settleTest(car.vehicle, 2);
    expect(settled.stable, JSON.stringify(settled)).toBe(true);
    const drop = dropTest(car.vehicle, 0.5);
    expect(drop.ok, JSON.stringify(drop)).toBe(true);
    expect(drop.brokenBeams, JSON.stringify(drop)).toBe(0);
    expect(drop.upright).toBeGreaterThan(0.97);
    expect(drop.maxSpeed, drop.notes.join('; ')).toBeLessThan(0.6);
    const drive = driveTest(car.vehicle, 2, 250);
    expect(drive.ok, JSON.stringify(drive)).toBe(true);
    expect(drive.upright).toBeGreaterThan(0.97);
  });
});

describe('open-wheel export attachments', () => {
  it.each(SUSPENSION_TYPES)('%s uses actual hardpoints for its visible links', type => {
    const d = createDefaultDesign('roadster_cycle');
    d.chassis['front.suspension'] = type;
    d.chassis['rear.suspension'] = type;
    const b = buildBody(d), l = b.surface.layout;
    const meshes = buildOpenWheelMeshes(d, l, buildWheels(d, l));
    for (const m of meshes) assertValidMesh(m);
    expect(meshes.filter(m => m.part.startsWith('suspension_')).length).toBeGreaterThan(12);
    expect(meshes.filter(m => m.part.startsWith('hub_'))).toHaveLength(4);
  });

  it('cycle sliders change coverage, width, gap and crown; every fender is included in Collada', () => {
    const d = createDefaultDesign('roadster_cycle');
    const b = buildBody(d), l = b.surface.layout, wheels = buildWheels(d, l);
    const fender = () => buildOpenWheelMeshes(d, l, wheels).find(m => m.name === 'cycle_fender_FL')!;
    Object.assign(d.body.values, { 'cycle.coverage': 80, 'cycle.width': 0.02, 'cycle.gap': 0.06, 'cycle.style': 'round' });
    const round = fender(), rb = meshBounds([round]);
    Object.assign(d.body.values, { 'cycle.coverage': 150, 'cycle.width': 0.1, 'cycle.gap': 0.15, 'cycle.style': 'flat' });
    const flat = fender(), fb = meshBounds([flat]);
    expect(fb.max[0] - fb.min[0]).toBeCloseTo(rb.max[0] - rb.min[0] + 0.08);
    expect(fb.max[1] - fb.min[1]).toBeGreaterThan(rb.max[1] - rb.min[1]);
    expect(fb.max[2] - rb.max[2]).toBeCloseTo(0.09);
    for (const m of [round, flat]) assertValidMesh(m);
    // Same radius/gap, different crown: flat top has more than one arc sample at the maximum height.
    d.body.values['cycle.style'] = 'round';
    const highRound = fender();
    expect(flat.positions[10 * 8 * 3 + 2]).toBeGreaterThan(highRound.positions[10 * 8 * 3 + 2]);
    const car = buildCar(d);
    const xml = writeCollada(car.meshes, { materialPrefix: d.meta.vehicleId });
    for (const corner of ['FL', 'FR', 'RL', 'RR']) expect(xml).toContain(`name="cycle_fender_${corner}"`);
    expect(lintVehicle(car.vehicle).filter(i => i.level === 'error')).toEqual([]);
  });

  it('even minimum-width cycle-fender stays clear the tyre at static ride height', () => {
    const d = createDefaultDesign('roadster_cycle');
    Object.assign(d.body.values, { 'cycle.coverage': 190, 'cycle.width': 0.01, 'cycle.gap': 0.025 });
    const body = buildBody(d), l = body.surface.layout;
    for (const m of buildOpenWheelMeshes(d, l, buildWheels(d, l)).filter(m => m.part.startsWith('cycle_fender_'))) {
      const front = m.part.endsWith('FL') || m.part.endsWith('FR');
      const side = m.part.endsWith('L') ? 1 : -1;
      const x = side * (front ? l.trackFront : l.trackRear) / 2;
      const y = front ? l.frontAxleY : l.rearAxleY;
      const z = front ? l.hubZFront : l.hubZRear;
      const r = front ? l.wheelRadiusFront : l.wheelRadiusRear;
      const half = (front ? l.wheelWidthFront : l.wheelWidthRear) / 2;
      for (let i = 0; i < m.positions.length; i += 3) {
        if (Math.abs(m.positions[i] - x) > half) continue;
        expect(Math.hypot(m.positions[i + 1] - y, m.positions[i + 2] - z)).toBeGreaterThan(r);
      }
    }
  });

  it('allows an exposed hot-rod engine only with its cover removed, and still checks the firewall and wheels', () => {
    const d = createDefaultDesign('hotrod');
    const open = buildCar(d, { quality: 'preview' });
    expect(open.body.surface.layout.exposedEngine).toBe(true);
    expect(open.warnings.some(w => w.includes('is exposed'))).toBe(true);
    expect(open.warnings.some(w => w.includes("doesn't fit"))).toBe(false);
    d.body.removedPanels = [];
    const covered = buildCar(d, { quality: 'preview' });
    expect(covered.body.surface.layout.exposedEngine).toBeUndefined();
    expect(covered.warnings.some(w => w.includes("doesn't fit"))).toBe(true);
    d.body.removedPanels = ['hood'];
    d.body.values['engineBay.hoodLength'] = -0.5;
    d.body.values['size.frontOverhang'] = 0.2;
    d.body.values['size.trackFront'] = 0.9;
    const clash = buildCar(d, { quality: 'preview' });
    expect(clash.warnings.some(w => w.includes("doesn't fit"))).toBe(true);
  });

  it('front fender cages follow only the knuckles; rear cages mount to the body; parts are removable', () => {
    const car = buildCar(createDefaultDesign('roadster_cycle'));
    const lv = loadVehicle(car.vehicle.files, 'default.pc');
    for (const corner of ['FL', 'FR', 'RL', 'RR']) {
      const name = `${car.design.meta.vehicleId}_cycle_fender_${corner}`;
      expect(lv.activeParts).toContain(name);
      const nodes = new Set([...lv.nodes.values()].filter(n => n.part === name).map(n => n.id));
      expect(nodes.size).toBe(8);
      const mounts = lv.beams.filter(b => b.part === name && nodes.has(b.a) !== nodes.has(b.b));
      expect(mounts.length).toBeGreaterThan(20);
      for (const b of mounts) {
        const end = lv.nodes.get(nodes.has(b.a) ? b.b : b.a)!;
        expect(end.groups).toContain(`${car.design.meta.vehicleId}_${corner[0] === 'F' ? `hub_${corner}` : 'body'}`);
        expect(b.breakGroups).toContain(`${name}_mount`);
      }
      const flex = lv.flexbodies.find(f => f.mesh === `cycle_fender_${corner}`)!;
      expect(flex.part).toBe(name);
      expect(flex.groups).toEqual([name]);
    }
    const pc = JSON.parse(car.vehicle.files['default.pc']);
    pc.parts[`${car.design.meta.vehicleId}_cycle_fender_FL`] = '';
    const removed = loadVehicle({ ...car.vehicle.files, 'default.pc': JSON.stringify(pc) }, 'default.pc');
    expect(removed.nodes.has('cffl0')).toBe(false);
    expect(removed.flexbodies.some(f => f.mesh === 'cycle_fender_FL')).toBe(false);
    expect(removed.errors).toEqual([]);
  });

  it.each(['formula', 'buggy', 'hotrod', 'roadster_cycle'])('%s links use endpoint groups and front uprights/fenders steer during a stable turn', type => {
    const car = buildCar(createDefaultDesign(type));
    const lv = loadVehicle(car.vehicle.files, 'default.pc');
    for (const m of car.meshes.filter(m => m.part.startsWith('suspension_'))) {
      const [, , a, b] = m.part.split('_');
      const flex = lv.flexbodies.find(f => f.mesh === m.name)!;
      expect(lv.nodes.get(a)!.groups).toContain(flex.groups[0]);
      expect(lv.nodes.get(b)!.groups).toContain(flex.groups[0]);
      expect(flex.part).toMatch(/_suspension_[FR]$/);
    }
    // Apply a modest steering input using the exported hydro factor (the simulator normally holds input zero).
    for (const b of lv.beams) if (b.section === 'hydros') b.precompression *= 1 + (b.factor ?? 0) * 0.3;
    const turn = simulateLoaded(lv, { seconds: 2.5, driveTorque: 200, driveDelay: 0.8 });
    expect(turn.ok, JSON.stringify(turn.notes)).toBe(true);
    expect(turn.brokenBeams).toBe(0);
    expect(turn.upright).toBeGreaterThan(0.97);
    expect(Math.abs(turn.displacement[0])).toBeGreaterThan(0.03);
    const p = turn.finalPositions!;
    const yaw = (a: string, b: string) => Math.atan2(p.get(a)![1] - p.get(b)![1], p.get(a)![0] - p.get(b)![0]);
    const steer = yaw('fw1ll', 'fw1l') - yaw('rw1ll', 'rw1l');
    expect(Math.abs(steer)).toBeGreaterThan(0.03);
    if (p.has('cffl0')) {
      const fender = yaw('cffl1', 'cffl0') - yaw('rw1ll', 'rw1l');
      expect(Math.abs(fender - steer)).toBeLessThan(0.03);
    }
  });

  it('installs both formula wing variants on the narrow nose/deck and exports breakable aero', () => {
    const d = createDefaultDesign('formula');
    const body = buildBody(d);
    for (const id of ['formula_front_wing', 'endplate_rear_wing']) {
      const fixtures = installFixture(id, body.surface, d.fixtures);
      expect(fixtures).toHaveLength(1);
      d.fixtures.push(...fixtures);
    }
    const car = buildCar(d);
    expect(lintVehicle(car.vehicle).filter(i => i.level === 'error')).toEqual([]);
    const lv = loadVehicle(car.vehicle.files, 'default.pc');
    for (const f of d.fixtures.filter((f) => ['formula_front_wing', 'endplate_rear_wing'].includes(f.id))) {
      const meshes = car.meshes.filter(m => m.name.startsWith(`fx_${f.id}_`));
      expect(meshes.length).toBeGreaterThan(0);
      const bounds = meshBounds(meshes);
      expect(bounds.max[0] - bounds.min[0]).toBeGreaterThan(1.4);
      const centreY = (bounds.max[1] + bounds.min[1]) / 2;
      if (f.id === 'formula_front_wing') expect(centreY).toBeLessThan(body.surface.layout.frontAxleY);
      else expect(centreY).toBeGreaterThan(body.surface.layout.rearAxleY - 0.2);
      expect(lv.beams.some(b => b.breakGroups.some(g => g.includes(f.id)))).toBe(true);
    }
  });
});
