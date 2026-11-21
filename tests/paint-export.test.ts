import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { inflateSync } from 'node:zlib';
import { createDefaultDesign, buildCar, normalizeDesign } from '../src/core/pipeline';
import { buildBody } from '../src/body';
import { applyPaintMaterials, prepareBodyPaint } from '../src/parts/paint-meshes';
import { FINISHES, normalizeArtwork, normalizePartPaint, setPartPaint, similarPaintTargets, type PaintLayer } from '../src/parts/paint-design';
import { paintCharts, rasterPaint } from '../src/parts/paint-texture';
import { materialLook } from '../src/parts/paint';
import { encodePng, packageMod, writeCollada, writeMaterials } from '../src/export';
import { dropTest, settleTest, lintVehicle } from '../src/beamng';
import { DesignStore } from '../src/ui/state/store';
import type { MeshData } from '../src/core/mesh';
const design = createDefaultDesign();
const car = buildCar(design, { quality: 'preview' });
const layer = (patch: Partial<PaintLayer> = {}): PaintLayer => ({ id: 'ink', target: 'hood', kind: 'brush', color: '#ffffff', opacity: 1, size: .2, hardness: 1, points: [[.2, .5], [.8, .5]], rotation: 0, scale: [.4, .2], mirror: false, ...patch });
const sample = (t: ReturnType<typeof rasterPaint>, target: string, uv: [
  number,
  number
], meshes = car.meshes) => {
  const r = paintCharts(meshes).get(target)!.rect;
  const x = Math.floor((r[0] + uv[0] * r[2]) * t.size), y = Math.floor((r[1] + uv[1] * r[3]) * t.size), k = y * t.size + x;
  return { rgb: [...t.rgb.slice(k * 3, k * 3 + 3)], palette: [...t.palette.slice(k * 4, k * 4 + 4)] };
};
describe('part paint persistence', () => {
  it('keeps old designs unchanged and round trips additive paint/artwork/quality', () => {
    const old = normalizeDesign(design);
    expect(old.partPaint).toBeUndefined();
    expect(old.artwork).toBeUndefined();
    const changed = { ...setPartPaint(design, ['hood'], { color: '#00ff00', finish: 'satin' }), artwork: { layers: [layer()] }, exportQuality: 'high' as const };
    const loaded = normalizeDesign(JSON.parse(JSON.stringify(changed)));
    expect(loaded.partPaint).toEqual(changed.partPaint);
    expect(loaded.artwork).toEqual(changed.artwork);
    expect(loaded.exportQuality).toBe('high');
    const store = new DesignStore(design);
    store.commit(changed);
    store.undo();
    expect(store.design).toBe(design);
    store.redo();
    expect(store.design).toBe(changed);
  });
  it('validates malformed additions and does not accept prototype keys', () => {
    expect(normalizePartPaint(JSON.parse('{"__proto__":{"color":"#123456","finish":"gloss"}}'))).toEqual({});
    expect(normalizePartPaint({ hood: { color: 'bad', finish: 'bad' } }).hood).toEqual({ color: '#ffffff', finish: 'metallic' });
    expect(normalizeArtwork({ layers: [{ kind: 'image', target: 'hood', image: {} }, null] })).toEqual({ layers: [] });
    expect(normalizeArtwork({ layers: [layer({ opacity: 100, size: -2, rotation: NaN })] }).layers[0]).toMatchObject({ opacity: 1, size: .001, rotation: 0 });
  });
  it('groups all corners by semantic part and leaves other parts inherited', () => {
    expect(similarPaintTargets('rim_FL', ['rim_FL', 'rim_FR', 'rim_RL', 'caliper_FL'])).toEqual(['rim_FL', 'rim_FR', 'rim_RL']);
    const d = setPartPaint(design, ['hood', 'rim_FL', 'caliper_FR'], { color: '#123456', finish: 'matte' });
    const meshes = applyPaintMaterials(car.meshes, d);
    expect(meshes.find(m => m.paintTarget === 'hood')?.material).toBe('paintpart_hood');
    expect(meshes.find(m => m.paintTarget === 'rim_FL')?.material).toBe('paintpart_rim_FL');
    expect(meshes.find(m => m.paintTarget === 'caliper_FR')?.material).toBe('paintpart_caliper_FR');
    expect(meshes.find(m => m.paintTarget === 'rim_FR')?.material).toBe('rim');
    expect(setPartPaint(d, ['hood']).partPaint?.hood).toBeUndefined();
  });
  it('paints generated mirror sides independently',()=>{
    const d={...design,fixtures:[{id:'mirror1',type:'mirror',values:{},anchor:{u:.3,v:.25},offset:0,rotation:0,scale:[1,1,1] as [number,number,number],mirror:true}],partPaint:{fixture_mirror1_L:{color:'#0000ff',finish:'gloss' as const}}};
    const skin=car.meshes.find(m=>m.paintTarget==='hood')!;
    const pair=applyPaintMaterials(['fx_mirror1_base','fx_mirror1_m_base'].map(name=>({...skin,name,material:'paint' as const,paintTarget:undefined,paintChart:undefined})),d);
    expect(pair[0]).toMatchObject({paintTarget:'fixture_mirror1_L',material:'paintpart_fixture_mirror1_L'});
    expect(pair[1]).toMatchObject({paintTarget:'fixture_mirror1_R',material:'paint'});
  });
  it('resolves all finishes to finite physically bounded PBR values', () => {
    for (const finish of FINISHES) {
      const l = materialLook('paintpart_hood', design.paint, { hood: { color: '#123456', finish } });
      expect(l.roughness).toBeGreaterThanOrEqual(0);
      expect(l.roughness).toBeLessThanOrEqual(1);
      expect(l.color.every(Number.isFinite)).toBe(true);
    }
  });
});
describe('panel atlas and editable rasterization', () => {
  it('has non-overlapping charts, in-range UVs and preserved physical groups/normals', () => {
    const charts = paintCharts(car.meshes);
    expect(charts.has('hood')).toBe(true);
    expect(charts.has('roof')).toBe(true);
    expect(charts.has('door_FL')).toBe(true);
    const rects = [...charts.values()].map(c => c.rect);
    for (let i = 0; i < rects.length; i++)
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        expect(a[0] + a[2] <= b[0] || b[0] + b[2] <= a[0] || a[1] + a[3] <= b[1] || b[1] + b[3] <= a[1]).toBe(true);
      }
    for (const m of car.meshes.filter(m => m.paintChart)) {
      expect(m.normals?.length).toBe(m.positions.length);
      expect(m.uvs?.length).toBe(m.positions.length / 3 * 2);
      expect([...m.uvs!].every(v => Number.isFinite(v) && v >= 0 && v <= 1)).toBe(true);
      expect(m.part).not.toMatch(/^pillar_|^sill_/);
    }
    const source = buildBody(design);
    const mapped = prepareBodyPaint(source.meshes, source.surface.layout);
    expect(mapped.reduce((n, m) => n + m.indices.length, 0)).toBe(source.meshes.reduce((n, m) => n + m.indices.length, 0));
  });
  it('draws continuous brush/line strokes, isolates panels and erases to inherited paint', () => {
    const d = { ...design, artwork: { layers: [layer()] } };
    const t = rasterPaint(d, car.meshes, 512);
    expect(sample(t, 'hood', [.5, .5]).rgb).toEqual([255, 255, 255]);
    expect(sample(t, 'door_FL', [.5, .5]).rgb).not.toEqual([255, 255, 255]);
    expect(sample(t, 'hood', [.5, .5]).palette[3]).toBe(0);
    expect(sample(t, 'hood', [.5, .9]).palette[3]).toBe(255);
    const erased = rasterPaint({ ...d, artwork: { layers: [layer(), layer({ kind: 'eraser', points: [[.5, .5]], size: .3 })] } }, car.meshes, 512);
    expect(sample(erased, 'hood', [.5, .5]).rgb).toEqual([155, 28, 31]);
    expect(sample(erased, 'hood', [.5, .5]).palette[3]).toBe(255);
    const line = rasterPaint({ ...d, artwork: { layers: [layer({ kind: 'line' })] } }, car.meshes, 512);
    expect(sample(line, 'hood', [.5, .5]).rgb).toEqual([255, 255, 255]);
  });
  it('supports fills, mirrored layers, rotated images and text at either resolution', () => {
    const im = { source: 'data:image/png;base64,AA==', width: 1, height: 1, rgba: [0, 255, 0, 255] };
    for (const size of [512, 1024]) {
      const layers = [layer({ kind: 'fill', target: 'door_FL', mirror: true, color: '#0000ff' }), layer({ kind: 'image', image: im, points: [[.5, .5]], rotation: 90 })];
      const t = rasterPaint({ ...design, artwork: { layers } }, car.meshes, size);
      expect(sample(t, 'door_FL', [.5, .5]).rgb).toEqual([0, 0, 255]);
      expect(sample(t, 'door_FR', [.5, .5]).rgb).toEqual([0, 0, 255]);
      expect(sample(t, 'hood', [.5, .5]).rgb).toEqual([0, 255, 0]);
    }
    const a = rasterPaint({ ...design, artwork: { layers: [layer({ kind: 'text', text: '42 GT', points: [[.5, .5]], scale: [.8, .7] })] } }, car.meshes, 512);
    const blank = rasterPaint(design, car.meshes, 512);
    expect(a.rgb).not.toEqual(blank.rgb);
  });
  it('encodes the RGBA palette PNG alpha channel', () => {
    const png = encodePng(1, 1, new Uint8Array([255, 0, 0, 123]), undefined, 4), v = new DataView(png.buffer);
    expect(png[25]).toBe(6);
    const len = v.getUint32(33);
    expect([...inflateSync(png.slice(41, 41 + len))]).toEqual([0, 255, 0, 0, 123]);
  });
});
it('converts UV-bottom-up paint rows to PNG-top-down rows without flipping preview images',()=>{
  const pixels=new Uint8Array([255,0,0,0,0,255]);
  const png=encodePng(1,2,pixels,undefined,3,true),v=new DataView(png.buffer),len=v.getUint32(33);
  expect([...inflateSync(png.slice(41,41+len))]).toEqual([0,0,0,255,0,255,0,0]);
});

describe('quality export', () => {
  it('writes per-part PBR, mapped material names and picker palette without changing light/glass semantics', () => {
    const d = { ...setPartPaint(design, ['hood'], { color: '#00ff00', finish: 'satin' }), artwork: { layers: [layer()] } };
    const built = { ...car, design: d, meshes: applyPaintMaterials(car.meshes, d) };
    const materials = JSON.parse(writeMaterials(built)), hood = materials.cw_untitled_paintpart_hood;
    expect(hood.Stages[0]).toMatchObject({ baseColorMap: 'vehicles/cw_untitled/paint.color.png', colorPaletteMapUseUV: 0, roughnessFactor: .5, instanceDiffuse: false });
    expect(materials.cw_untitled_paintpart_roof.Stages[0].instanceDiffuse).toBe(true);
    expect(materials.cw_untitled_glass.translucentBlendOp).toBe('PreMulAlpha');
    expect(writeCollada(built.meshes, { materialPrefix: 'cw_untitled', paint: d.paint, partPaint: d.partPaint })).toContain('cw_untitled_paintpart_hood');
    const pc = JSON.parse(car.vehicle.files['default.pc']);
    expect(pc.paints).toHaveLength(3);
    expect(pc.paints[0].baseColor).toEqual([.608, .11, .122, 1]);
    expect(hood.Stages[0].clearCoatRoughnessFactor).toBe(.22);
    expect(materials.cw_untitled_paintpart_roof.Stages[0].paletteRoughness).toBe(false);
    expect(lintVehicle(car.vehicle).filter(i => i.level === 'error')).toEqual([]);
  });
  it('packages colour and RGBA palette textures and larger preview inside the zip', async () => {
    const d = { ...design, artwork: { layers: [layer({ kind: 'fill' })] } };
    const built = { ...car, design: d, meshes: applyPaintMaterials(car.meshes, d) };
    const zip = await JSZip.loadAsync(await packageMod(built));
    for (const file of ['paint.color.png', 'paint_palette.color.png'])
      expect(zip.file(`vehicles/cw_untitled/${file}`)).not.toBeNull();
    const preview = await zip.file('vehicles/cw_untitled/default.png')!.async('uint8array');
    expect(new DataView(preview.buffer, preview.byteOffset).getUint32(16)).toBe(500);
    expect(new DataView(preview.buffer, preview.byteOffset).getUint32(20)).toBe(281);
  });
  it('uses L3/L4 with a bounded approximately fourfold body triangle budget and identical L2 previews', () => {
    const standard = buildBody(design, { quality: 'export' }), high = buildBody({ ...design, exportQuality: 'high' }, { quality: 'export' });
    const count = (meshes: MeshData[]) => meshes.reduce((n, m) => n + m.indices.length / 3, 0), a = count(standard.meshes), b = count(high.meshes);
    expect(a).toBeLessThan(250000);
    expect(b).toBeGreaterThan(a * 3);
    expect(b).toBeLessThan(a * 4.5);
    expect(b).toBeLessThan(900000);
    expect(count(buildBody({ ...design, exportQuality: 'high' }, { quality: 'preview' }).meshes)).toBe(count(buildBody(design).meshes));
  }, 60000);
  it('keeps a High painted export lint-clean, settled, drop-stable and clear of steered/bumped tyres',()=>{
    const high=buildCar({...setPartPaint(design,['hood','rim_FL'],{color:'#12ab34',finish:'gloss'}),exportQuality:'high',artwork:{layers:[layer()]}});
    expect(lintVehicle(high.vehicle).filter(i=>i.level==='error')).toEqual([]);
    expect(settleTest(high.vehicle,2).stable).toBe(true);
    expect(dropTest(high.vehicle,.5).brokenBeams).toBe(0);
    const l=high.body.surface.layout;
    let worst=Infinity;
    for(const m of high.body.meshes)for(let i=0;i<m.positions.length;i+=3){
      const x=Math.abs(m.positions[i]),y=m.positions[i+1],z=m.positions[i+2];
      for(const front of [true,false])for(const [steer,bump]of [[0,0],[0,.02],[22,0],[-22,0]]){
        if(!front&&steer)continue;
        const dx=x-(front?l.trackFront:l.trackRear)/2,dy=y-(front?l.frontAxleY:l.rearAxleY),a=steer*Math.PI/180;
        const lx=dx*Math.cos(a)+dy*Math.sin(a),ly=-dx*Math.sin(a)+dy*Math.cos(a),lz=z-(front?l.hubZFront:l.hubZRear)-bump;
        if(Math.abs(lx)<=(front?l.wheelWidthFront:l.wheelWidthRear)/2)worst=Math.min(worst,Math.hypot(ly,lz)-(front?l.wheelRadiusFront:l.wheelRadiusRear));
      }
    }
    expect(worst).toBeGreaterThan(0);
  },60000);

});
