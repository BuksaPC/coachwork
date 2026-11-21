import { describe, expect, it } from 'vitest';
import { inflateSync } from 'node:zlib';
import { buildCar, createDefaultDesign, normalizeDesign } from '../src/core/pipeline';
import type { MeshData, MaterialId } from '../src/core/mesh';
import { modFiles, exportMeshes, writeMaterials } from '../src/export';
import { aoSettings, bakeAmbientOcclusion } from '../src/export/ambient-occlusion';
import { bakeMaterialTextures, detailFor, glassTexture, lampGlow, proceduralNormal, type DetailPattern } from '../src/export/material-textures';
import { materialLook, paintLook } from '../src/parts/paint';
import { applyPaintMaterials } from '../src/parts/paint-meshes';
import { setPartPaint } from '../src/parts/paint-design';
import { installFixture } from '../src/parts/catalog';
import { loadVehicle } from '../src/beamng';

const car = buildCar(createDefaultDesign());
function plane(z: number, material: MaterialId = 'paint', chart = false): MeshData {
  return { name: `plane_${z}`, part: 'hood', material,
    positions: new Float32Array([-1,-1,z, 1,-1,z, 1,1,z, -1,1,z]),
    normals: new Float32Array([0,0,1, 0,0,1, 0,0,1, 0,0,1]),
    uvs: new Float32Array([0,0, 1,0, 1,1, 0,1]), indices: new Uint32Array([0,1,2, 0,2,3]),
    ...(chart ? { paintChart: [0,0,1,1] as [number,number,number,number] } : {}) };
}
function decode(png: Uint8Array) {
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength), chunks: Uint8Array[] = [];
  for (let i = 8; i < png.length;) {
    const length = dv.getUint32(i), type = String.fromCharCode(...png.subarray(i + 4, i + 8));
    if (type === 'IDAT') chunks.push(png.subarray(i + 8, i + 8 + length));
    i += length + 12;
  }
  const size = dv.getUint32(16), channels = png[25] === 6 ? 4 : 3;
  const data = inflateSync(Buffer.concat(chunks));
  expect(data.length).toBe((size * channels + 1) * dv.getUint32(20));
  return { size, channels, data };
}

describe('material texture bakes', () => {
  it('bakes actual hemisphere visibility, ignores transparent/inactive occluders, and preserves UVs', () => {
    const surface = plane(0, 'paint', true), roof = plane(.04, 'trim_black');
    roof.positions = Float32Array.from(roof.positions, (v, i) => i % 3 === 2 ? v : v * 2);
    const fixture = { ...car, meshes: [surface], engineVariants: [{ ...car.engineVariants[0], meshes: [roof] }] };
    const uvBefore = surface.uvs!.slice();
    const open = bakeAmbientOcclusion(fixture, { size: 32, samples: 8 })!;
    const shaded = bakeAmbientOcclusion({ ...fixture, meshes: [surface, roof] }, { size: 32, samples: 8 })!;
    const transparent = bakeAmbientOcclusion({ ...fixture, meshes: [surface, { ...roof, material: 'glass' }] }, { size: 32, samples: 8 })!;
    expect(Math.min(...open.pixels)).toBe(255);
    expect(Math.min(...shaded.pixels)).toBeLessThan(150);
    expect(transparent.pixels).toEqual(open.pixels);
    expect(surface.uvs).toEqual(uvBefore);
    expect(bakeAmbientOcclusion(fixture, null)).toBeNull();
  });
  it('has deterministic, nonflat, unit tangent normals for every requested microdetail', () => {
    for (const pattern of ['tyre', 'tyre_slick', 'grille', 'reflector', 'carbon', 'stitch', 'flake', 'pearl', 'plastic'] satisfies DetailPattern[]) {
      const a = proceduralNormal(pattern, 128), b = proceduralNormal(pattern, 128);
      expect(a.pixels).toEqual(b.pixels);
      expect(a.pixels.length).toBe(128 * 128 * 3);
      expect(new Set(a.pixels).size).toBeGreaterThan(4);
      for (let i = 0; i < a.pixels.length; i += 21) {
        const n = Array.from(a.pixels.subarray(i, i + 3), v => v / 127.5 - 1);
        expect(Math.hypot(...n)).toBeCloseTo(1, 1);
        expect(n[2]).toBeGreaterThan(0);
      }
    }
  });
  it('makes opaque ceramic borders, dotted transition, tinted transparent interiors and nonuniform glow', () => {
    const glass = glassTexture({ ...car, meshes: [plane(0, 'glass')] }, 'glass', 512);
    const border = 0, center = (256 * 512 + 256) * 4;
    expect(glass.pixels[border + 3]).toBe(255);
    expect(glass.pixels[center + 3]).toBeLessThan(255);
    expect(glass.pixels[center]).toBeGreaterThan(glass.pixels[border]);
    expect(new Set(lampGlow().pixels).size).toBeGreaterThan(30);
  });
  it('defaults/migrates AO and grime, preserves old finishes, and supports solid and per-part finishes', () => {
    const legacy = createDefaultDesign();
    delete legacy.paint['paint.aoQuality']; delete legacy.paint['paint.grime'];
    const d = normalizeDesign(legacy);
    expect(d.paint['paint.aoQuality']).toBe('standard'); expect(d.paint['paint.grime']).toBe(0);
    d.paint['paint.finish'] = 'solid';
    expect(normalizeDesign(d).paint['paint.finish']).toBe('solid');
    expect(paintLook([.5,.2,.1], 'solid')).toEqual(paintLook([.5,.2,.1], 'gloss'));
    expect(detailFor({ ...car, design: d }, 'paint')).toBeNull();
    d.paint['paint.finish'] = 'metallic';
    expect(detailFor({ ...car, design: d }, 'paint')?.pattern).toBe('flake');
    for (const finish of ['solid', 'metallic', 'pearl', 'matte']) {
      const look = paintLook([.5,.2,.1], finish);
      expect(look.clearcoat).toBe(finish === 'matte' ? 0 : 1);
      if (finish !== 'matte') expect(look.clearcoatRoughness).toBeGreaterThan(0);
    }
    d.paint['paint.aoQuality'] = 'off'; expect(aoSettings({ ...car, design: d })).toBeNull();
    d.paint['paint.aoQuality'] = 'high'; expect(aoSettings({ ...car, design: d })).toEqual({ size: 2048, samples: 24 });
  });
  it('keeps tyre seam UVs continuous and tread separate from rubber seals, with no source mutation', () => {
    const before = car.meshes.find(m => m.name === 'tire_FL')!;
    const after = exportMeshes(car).find(m => m.name === 'tire_FL')!;
    expect(after.material).toBe('rubber_tire');
    expect(after.uvs).not.toBe(before.uvs);
    expect(after.indices.length).toBe(before.indices.length);
    for (let i = 0; i < after.indices.length; i += 3) {
      const u = Array.from(after.indices.subarray(i, i + 3), j => after.uvs![j * 2]);
      expect(Math.max(...u) - Math.min(...u)).toBeLessThan(.5);
    }
    expect(detailFor(car, 'rubber')?.pattern).toBe('plastic');
    expect(detailFor({ ...car, design: { ...car.design, wheels: { ...car.design.wheels, 'tire.type': 'slick' } } }, 'rubber_tire')?.pattern).toBe('tyre_slick');
    expect(materialLook('rubber_tire', car.design.paint).metalness).toBe(0);
  });
  it('exports every referenced PNG at valid sizes and wires AO, PBR, glow, dirt and damage', () => {
    const d = createDefaultDesign();
    d.paint['paint.grime'] = .45;
    d.fixtures.push(...installFixture('hl_round', car.body.surface, d.fixtures));
    // Exercise all requested normal map families even if the bare-car preset has no grille or carbon.
    const built = buildCar(d);
    built.meshes.push({ ...plane(.01, 'carbon'), name: 'test_carbon' }, { ...plane(.02, 'grille_mesh'), name: 'test_grille' });
    const start = performance.now();
    const baked = bakeMaterialTextures(built);
    console.log(`Default material bake: ${(performance.now() - start).toFixed(0)} ms`);
    expect(performance.now() - start).toBeLessThan(10000);
    expect(decode(baked.files['body_ao.data.png']).size).toBe(1024);
    for (const name of ['tyre.normal.png', 'grille.normal.png', 'reflector.normal.png', 'carbon.normal.png', 'stitch.normal.png', 'flake.normal.png', 'lamp_glow.color.png', 'glass.color.png', 'body_dirt.data.png', 'body_scratches.data.png']) {
      expect(baked.files[name], name).toBeInstanceOf(Uint8Array);
      expect(decode(baked.files[name]).size).toBeGreaterThanOrEqual(256);
    }
    const files = modFiles(built), materials = JSON.parse(String(files[`vehicles/${d.meta.vehicleId}/main.materials.json`]));
    for (const material of Object.values(materials) as { Stages: Record<string, unknown>[] }[]) {
      expect(material.Stages).toHaveLength(4);
      for (const stage of material.Stages) for (const [key, value] of Object.entries(stage)) if (key.endsWith('Map') && typeof value === 'string') {
        expect(files[value], `${key}: ${value}`).toBeInstanceOf(Uint8Array);
        decode(files[value] as Uint8Array);
      }
    }
    const paint = materials[`${d.meta.vehicleId}_paint`];
    expect(paint.Stages[0].ambientOcclusionMap).toContain('body_ao.data.png');
    expect(paint.Stages[0].detailNormalMap).toContain('flake.normal.png');
    expect(paint.activeLayers).toBe(2);
    expect(materials[`${d.meta.vehicleId}_paint_damaged`].activeLayers).toBe(3);
    const loaded = loadVehicle(built.vehicle.files, 'default.pc');
    expect(loaded.flexbodies.some(f => f.mesh.startsWith('hood'))).toBe(true);
    expect(Object.values(built.vehicle.files).join('\n')).toContain(`${d.meta.vehicleId}_paint_damaged`);
    const lit = Object.entries(materials).find(([name]) => name.includes('light_') && name.endsWith('_on'))!;
    expect((lit[1] as typeof paint).Stages[0].emissiveMap).toContain('lamp_glow.color.png');
    expect((lit[1] as typeof paint).Stages[0].emissiveIntensityNits).toBe(2500);
  });
  it('encodes High AO at 2048px and omits the file/reference when switched off', () => {
    const fixture = { ...car, meshes: [plane(0, 'paint', true)], engineVariants: [], design: { ...car.design, exportQuality: 'high' as const } };
    const high = bakeMaterialTextures(fixture);
    expect(decode(high.files['body_ao.data.png']).size).toBe(2048);
    const off = bakeMaterialTextures({ ...fixture, design: { ...fixture.design, paint: { ...fixture.design.paint, 'paint.aoQuality': 'off' } } });
    expect(off.files['body_ao.data.png']).toBeUndefined();
  });
  it('isolates atlas maps from fixtures and seals while keeping inherited paint editable', () => {
    const meshes = applyPaintMaterials([
      { ...plane(0, 'paint', true), paintTarget: 'body' },
      { ...plane(.1, 'paint'), paintTarget: 'fixture_test' },
      { ...plane(.2, 'trim_black', true), paintTarget: 'hood' },
      { ...plane(.3, 'trim_black'), name: 'seal' },
      { ...plane(.4, 'glass'), name: 'fx_lamp_cover' },
      { ...plane(.5, 'glass_tinted'), name: 'screen', part: 'interior' }
    ], car.design);
    const b = { ...car, meshes }, materials = JSON.parse(writeMaterials(b));
    expect(meshes[1].material).toBe('paintpart_fixture_test');
    expect(meshes[2].material).toBe('paintpart_trim_hood');
    expect(meshes[4].material).toBe('glass_optical');
    expect(meshes[5].material).toBe('glass_tinted_optical');
    expect(materials.cw_untitled_glass_optical.Stages[0].baseColorMap).toBeUndefined();
    expect(materials.cw_untitled_glass_tinted_optical.Stages[0].baseColorMap).toBeUndefined();
    expect(materials.cw_untitled_paintpart_fixture_test.Stages[0].instanceDiffuse).toBe(true);
    expect(materials.cw_untitled_paintpart_fixture_test.Stages[0].ambientOcclusionMap).toBeUndefined();
    expect(materials.cw_untitled_trim_black.Stages[0].ambientOcclusionMap).toBeUndefined();
    expect(materials.cw_untitled_paintpart_trim_hood.Stages[0].ambientOcclusionMap).toContain('body_ao.data.png');
  });
  it('honours carbon/matte overrides and never adds AO references when disabled', () => {
    const d = createDefaultDesign(); d.paint['paint.aoQuality'] = 'off';
    Object.assign(d, setPartPaint(d, ['hood'], { color: '#101010', finish: 'carbon' }));
    const b = buildCar(d), materials = JSON.parse(writeMaterials(b));
    expect(materials.cw_untitled_paintpart_hood.Stages[0].detailNormalMap).toContain('carbon.normal.png');
    expect(materials.cw_untitled_paintpart_hood.Stages[0].detailScale).toEqual([256, 256]);
    for (const mat of Object.values(materials) as { Stages: Record<string, unknown>[] }[]) expect(mat.Stages[0].ambientOcclusionMap).toBeUndefined();
  });
});
