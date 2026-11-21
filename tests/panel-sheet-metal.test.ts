import { describe, expect, it } from 'vitest';
import { buildBody } from '../src/body';
import { buildCar, createDefaultDesign, normalizeDesign } from '../src/core/pipeline';
import { assertValidMesh, meshBounds, type MeshData } from '../src/core/mesh';
import { MB, signedVolume } from '../src/parts/geom';
import { thickenSheet } from '../src/parts/sheet-metal';
import { loadVehicle } from '../src/beamng';
import { validateFlexbodies, writeCollada, writeMaterials } from '../src/export';
import { materialLook } from '../src/parts';

/** Weld by position: hard-normal and material splits must not hide free edges. */
function edgeCounts(mesh: MeshData): number[] {
  const p = mesh.positions, ix = mesh.indices, edges = new Map<string, number>();
  const key = (i: number) => [p[i*3], p[i*3+1], p[i*3+2]].map(x => Math.round(x * 1e7)).join(',');
  for (let i = 0; i < ix.length; i += 3) {
    const tri = [key(ix[i]), key(ix[i+1]), key(ix[i+2])];
    if (new Set(tri).size < 3) continue;
    for (let k = 0; k < 3; k++) {
      const a = tri[k], b = tri[(k+1)%3], edge = a < b ? `${a}|${b}` : `${b}|${a}`;
      edges.set(edge, (edges.get(edge) ?? 0) + 1);
    }
  }
  return [...edges.values()];
}

function sheet(n: number) {
  const b = new MB('paint');
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) b.vert([x / n, y / n, 0]);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const a = y*(n+1)+x, c = a+n+1;
    b.tri(a, a+1, c+1); b.tri(a, c+1, c);
  }
  return b.build('test_skin', 'hood')!;
}

describe('closed sheet-metal panels', () => {
  it('has real gauge, inward backing, outward winding and rounded, closed hems', () => {
    const skin = sheet(1), thick = thickenSheet(skin, 0.0012);
    expect(meshBounds([thick]).min[2]).toBeCloseTo(-0.0012, 7);
    expect(meshBounds([thick]).max[2]).toBe(0);
    expect(signedVolume(thick)).toBeGreaterThan(0.0012);
    expect(new Set(edgeCounts(thick))).toEqual(new Set([2]));
    expect(Array.from(thick.positions).slice(0, skin.positions.length)).toEqual(Array.from(skin.positions));
    // The hem has an intermediate, outward-bulged half-gauge ring, not a straight paper edge.
    const bounds = meshBounds([thick]);
    expect(bounds.min[0]).toBeLessThan(0);
    expect(bounds.max[0]).toBeGreaterThan(1);
    assertValidMesh(thick);
  });

  it('simplifies only the hidden backing and preserves every perimeter vertex', () => {
    const original = sheet(12), full = thickenSheet(original, 0.0012), reduced = thickenSheet(original, 0.0012, true);
    expect(reduced.indices.length).toBeLessThan(full.indices.length);
    expect(new Set(edgeCounts(reduced))).toEqual(new Set([2]));
    expect(signedVolume(reduced)).toBeCloseTo(signedVolume(full), 8);
    expect(reduced.positions).toEqual(full.positions);
  });

  it.each(['coupe', 'sedan', 'wagon'])('%s opening skins are closed and inner stampings have the same owner', type => {
    const body = buildBody(createDefaultDesign(type));
    for (const id of ['hood', 'trunk', 'door_FL', 'door_FR']) {
      const skin = body.meshes.find(m => m.name === `${id}_skin`)!;
      expect(skin, id).toBeDefined();
      expect(edgeCounts(skin).filter(n => n === 1), id).toEqual([]);
      expect(body.meshes.find(m => m.name === `${id}_inner_frame`)?.part).toBe(id);
      if (id.startsWith('door')) expect(body.meshes.find(m => m.name === `${id}_inner_skin`)?.part).toBe(id);
    }
    for (const m of body.meshes) assertValidMesh(m);
  });

  it('gaps have sunken floors and depth-bearing walls, not coplanar drawn lines', () => {
    const d = createDefaultDesign('sedan'), body = buildBody(d);
    const floor = body.meshes.find(m => m.name === 'body_gaps')!;
    expect(floor.part).toBe('body'); expect(floor.material).toBe('trim_black');
    // UVs address the untouched outer surface; displacement must be inward by flange depth.
    let checked = 0;
    for (let i = 0; i < floor.positions.length / 3; i += 13) {
      const q = body.surface.pointAt(floor.uvs![i*2], floor.uvs![i*2+1]);
      const distance = Math.hypot(...q.position.map((x, k) => x - floor.positions[i*3+k]));
      if (q.position[2] < body.surface.layout.floorZ + 0.15) continue; // tyre-clearance/cap corrections
      expect(distance).toBeGreaterThan(0.003);
      checked++;
    }
    expect(checked).toBeGreaterThan(10);
  });

  it('assigns rubber gaskets, style-selected surrounds and distinct plastic bumper covers', () => {
    const d = createDefaultDesign('sedan');
    d.body.values['details.bumperFinish'] = 'black'; // painted covers are the default; black exercises the separate plastic material
    const black = buildBody(d);
    d.body.values['details.windowSurround'] = 'chrome';
    const chrome = buildBody(d);
    expect(chrome.panels).toEqual(black.panels); // cosmetic finish leaves physics untouched
    for (const [body, finish] of [[black, 'trim_black'], [chrome, 'trim_chrome']] as const) {
      const surrounds = body.meshes.filter(m => m.name.endsWith('_surround'));
      expect(surrounds.length).toBeGreaterThan(4);
      expect(surrounds.every(m => m.material === finish)).toBe(true);
      const seals = body.meshes.filter(m => m.name.endsWith('_rubber_seal'));
      expect(seals).toHaveLength(surrounds.length);
      expect(seals.every(m => m.material === 'rubber')).toBe(true);
      for (const id of ['bumper_F', 'bumper_R']) {
        const cover = body.meshes.find(m => m.name === `${id}_cover`)!;
        expect(cover.part).toBe(id); expect(cover.material).toBe('trim_black');
        expect(edgeCounts(cover).filter(n => n === 1)).toEqual([]);
      }
    }
    expect(materialLook('trim_black', d.paint)).not.toEqual(materialLook('paint', d.paint));
    delete d.body.values['details.windowSurround'];
    expect(normalizeDesign(d).body.values['details.windowSurround']).toBe('black');
    expect(createDefaultDesign('muscle').body.values['details.windowSurround']).toBe('chrome');
  });

  it('keeps door shuts and engine bay with the body when panels are detached', () => {
    const d = createDefaultDesign('sedan'); d.body.removedPanels = ['hood', 'trunk', 'door_FL'];
    const car = buildCar(d, { quality: 'preview' });
    expect(car.meshes.some(m => d.body.removedPanels.includes(m.part))).toBe(false);
    for (const name of ['door_FL_shut', 'engine_bay_firewall', 'engine_bay_inner_fender_L', 'engine_bay_strut_tower_R']) {
      expect(car.meshes.find(m => m.name === name)?.part).toBe('body');
    }
    expect(car.meshes.find(m => m.name === 'glass_side_FR_rubber_seal')?.part).toBe('door_FR');
    const vehicle = loadVehicle(car.vehicle.files, 'default.pc');
    for (const name of ['door_FR_inner_skin', 'door_FR_inner_frame', 'glass_side_FR_surround']) {
      const flex = vehicle.flexbodies.find(f => f.mesh === name)!;
      expect(flex.part).toBe(`${d.meta.vehicleId}_door_FR`);
      expect(flex.groups).toEqual([`${d.meta.vehicleId}_door_FR`]);
    }
    expect(vehicle.flexbodies.find(f => f.mesh === 'door_FL_shut')?.groups).toEqual([`${d.meta.vehicleId}_body`]);
    expect(() => validateFlexbodies(car)).not.toThrow();
    const xml = writeCollada(car.meshes, { materialPrefix: d.meta.vehicleId });
    expect(xml).toContain('glass_side_FR_rubber_seal');
    const materials = writeMaterials(car);
    expect(JSON.stringify(materials)).toContain('rubber');
  });
});
