import { describe, expect, it } from 'vitest';
import { inflateSync, deflateSync } from 'node:zlib';
import JSZip from 'jszip';
import { buildCar, createDefaultDesign } from '../src/core/pipeline';
import type { MeshData } from '../src/core/mesh';
import { modFiles, packageMod, renderPreview, setDeflate, usedMaterials, writeCollada, writeMaterials, writeObj, validateFlexbodies } from '../src/export';

const car = buildCar(createDefaultDesign());

/** Tiny well-formedness checker: balanced tags, returns element counts. */
function parseXml(xml: string): Map<string, number> {
  const counts = new Map<string, number>();
  const stack: string[] = [];
  const re = /<(\/?)([A-Za-z_][\w.-]*)([^>]*?)(\/?)>|<\?[\s\S]*?\?>|<!--[\s\S]*?-->/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    if (!m[2]) continue;
    if (m[1]) {
      expect(stack.pop()).toBe(m[2]);
    } else {
      counts.set(m[2], (counts.get(m[2]) ?? 0) + 1);
      if (!m[4]) stack.push(m[2]);
    }
  }
  expect(stack).toEqual([]);
  return counts;
}

function bigMesh(name: string, tris: number): MeshData {
  const nv = tris + 2;
  const positions = new Float32Array(nv * 3);
  for (let i = 0; i < nv; i++) {
    positions[i * 3] = Math.cos(i * 0.01) * 2;
    positions[i * 3 + 1] = Math.sin(i * 0.013) * 4;
    positions[i * 3 + 2] = (i % 1000) * 0.001;
  }
  const indices = new Uint32Array(tris * 3);
  for (let t = 0; t < tris; t++) indices.set([t, t + 1, t + 2], t * 3);
  return { name, material: 'paint', part: 'body', positions, indices };
}

describe('collada', () => {
  it('is well formed and has every mesh with right counts', () => {
    const xml = writeCollada(car.meshes, { materialPrefix: 'cw_untitled' });
    const counts = parseXml(xml);
    expect(counts.get('geometry')).toBe(car.meshes.length);
    expect(counts.get('node')).toBe(car.meshes.length);
    expect(xml).toContain('<up_axis>Z_UP</up_axis>');
    expect(xml).toContain('meter="1"');
    for (const m of car.meshes) {
      expect(xml).toContain(`<node id="${m.name}" name="${m.name}"`);
      expect(xml).toContain(`<float_array id="${m.name}-pos-array" count="${m.positions.length}">`);
      expect(xml).toContain(`<triangles material="cw_untitled_${m.material}" count="${m.indices.length / 3}">`);
    }
  });
  it('rejects duplicate names', () => {
    const m = bigMesh('a', 4);
    expect(() => writeCollada([m, m], { materialPrefix: 'x' })).toThrow(/duplicate/);
  });
  it('is fast for 300k triangles', () => {
    const meshes = [bigMesh('a', 100000), bigMesh('b', 100000), bigMesh('c', 100000)];
    const t0 = performance.now();
    const xml = writeCollada(meshes, { materialPrefix: 'p' });
    const ms = performance.now() - t0;
    console.log(`writeCollada 300k tris: ${ms.toFixed(0)} ms, ${(xml.length / 1e6).toFixed(1)} MB`);
    expect(ms).toBeLessThan(5000);
  });
});

describe('materials', () => {
  it('covers every used material', () => {
    const json = JSON.parse(writeMaterials(car));
    for (const id of usedMaterials(car)) {
      const mat = json[`cw_untitled_${id}`];
      expect(mat).toBeTruthy();
      expect(mat.mapTo).toBe(`cw_untitled_${id}`);
      expect(mat.class).toBe('Material');
      expect(mat.version).toBe(1.5);
      expect(mat.Stages).toHaveLength(4);
      expect(mat.persistentId).toMatch(/^[0-9a-f-]{36}$/);
    }
    expect(json.cw_untitled_paint.Stages[0].instanceDiffuse).toBe(true);
  });
});

describe('preview', () => {
  it('produces a decodable PNG', () => {
    const png = renderPreview(car, 128, 64);
    expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const dv = new DataView(png.buffer, png.byteOffset);
    const types: string[] = [];
    let o = 8;
    let idat: Uint8Array = new Uint8Array();
    while (o < png.length) {
      const len = dv.getUint32(o);
      const type = String.fromCharCode(...png.subarray(o + 4, o + 8));
      types.push(type);
      if (type === 'IHDR') {
        expect(dv.getUint32(o + 8)).toBe(128);
        expect(dv.getUint32(o + 12)).toBe(64);
      }
      if (type === 'IDAT') idat = png.subarray(o + 8, o + 8 + len);
      o += 12 + len;
    }
    expect(types).toEqual(['IHDR', 'IDAT', 'IEND']);
    expect(inflateSync(idat).length).toBe((128 * 3 + 1) * 64);
  });
  it('is fast on 200k triangles and supports a pluggable deflate', () => {
    setDeflate((d) => deflateSync(d));
    const fake = { ...car, meshes: [bigMesh('x', 200000)] };
    const t0 = performance.now();
    const png = renderPreview(fake, 512, 288);
    const ms = performance.now() - t0;
    setDeflate(null);
    console.log(`renderPreview 200k tris 512x288: ${ms.toFixed(0)} ms, ${png.length} bytes`);
    expect(ms).toBeLessThan(2000);
  });
});

describe('obj', () => {
  it('has the right counts', () => {
    const { obj, mtl } = writeObj(car.meshes);
    const lines = obj.split('\n');
    const nv = car.meshes.reduce((s, m) => s + m.positions.length / 3, 0);
    const nf = car.meshes.reduce((s, m) => s + m.indices.length / 3, 0);
    expect(lines.filter((l) => l.startsWith('v ')).length).toBe(nv);
    expect(lines.filter((l) => l.startsWith('f ')).length).toBe(nf);
    expect(lines.filter((l) => l.startsWith('g ')).length).toBe(car.meshes.length);
    for (const m of car.meshes) expect(mtl).toContain(`newmtl ${m.material}`);
  });
});

describe('packaging', () => {
  it('modFiles has the expected paths and validates flexbodies', () => {
    const files = modFiles(car);
    expect(Object.keys(files)).toEqual(expect.arrayContaining(['vehicles/cw_untitled/cw_untitled.dae', 'vehicles/cw_untitled/main.materials.json', 'vehicles/cw_untitled/default.png']));
    const bad = { ...car, vehicle: { ...car.vehicle, flexbodies: { nope_mesh: 'body' } } };
    expect(() => modFiles(bad)).toThrow(/nope_mesh/);
    expect(() => validateFlexbodies(car)).not.toThrow();
  });
  it('zip round-trips deterministically', async () => {
    const a = await packageMod(car);
    const b = await packageMod(car);
    expect(a.length).toBe(b.length);
    expect(a.every((v, i) => v === b[i])).toBe(true);
    const zip = await JSZip.loadAsync(a);
    const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
    expect(names).toEqual([...names].sort());
    expect(names).toContain('vehicles/cw_untitled/cw_untitled.dae');
    const files = modFiles(car);
    expect(await zip.file('vehicles/cw_untitled/main.materials.json')!.async('string')).toBe(files['vehicles/cw_untitled/main.materials.json']);
  });
});
