import { describe, expect, it } from 'vitest';
import { buildCar, createDefaultDesign, normalizeDesign } from '../src/core/pipeline';
import { assertValidMesh, meshBounds } from '../src/core/mesh';
import { buildMeshLods, decimateMesh, exportMeshes, modFiles, validateFlexbodies, writeCollada } from '../src/export';
import { lintVehicle, loadVehicle } from '../src/beamng';
import { MAX_BODY_STATIONS, RING_SIZE } from '../src/beamng/structure';
import { ENGINE_PRESETS } from '../src/engine';
import { installFixture } from '../src/parts/catalog';
import { SUSPENSION_TYPES } from '../src/beamng/params';
import { buildOpenWheelMeshes } from '../src/beamng/open-wheel';
import { buildBody } from '../src/body';
import { buildWheels } from '../src/parts';

const car = buildCar(createDefaultDesign('coupe'), {quality:'preview'});
const lv = loadVehicle(car.vehicle.files,'default.pc');

describe('in-game underbody details', () => {
  it('exports valid tank, exhaust, shafts, springs and dampers on real node groups', () => {
    const exported = exportMeshes(car);
    validateFlexbodies(car,exported);
    for (const prefix of ['underbody_fuel_tank','underbody_exhaust_','underbody_driveshaft_','spring_','damper_','link_']) {
      const meshes=exported.filter(m=>m.name.startsWith(prefix));
      expect(meshes.length,prefix).toBeGreaterThan(0);
      for (const m of meshes) {
        assertValidMesh(m);
        const flex=lv.flexbodies.find(f=>f.mesh===m.name)!;
        expect(flex,m.name).toBeTruthy();
        const nodes=[...lv.nodes.values()].filter(n=>n.groups.some(g=>flex.groups.includes(g)));
        expect(nodes.length,m.name).toBeGreaterThanOrEqual(4);
        if (m.part === 'fueltank') expect(nodes.every(n=>n.id.startsWith('ft'))).toBe(true);
        if (m.part.startsWith('suspension_')) {
          const [, , a,b]=m.part.split('_');
          expect(nodes.map(n=>n.id)).toEqual(expect.arrayContaining([a,b]));
        }
      }
    }
    expect(lintVehicle(car.vehicle).filter(i=>i.level==='error')).toEqual([]);
  });

  it.each(SUSPENSION_TYPES)('uses %s hardpoints on enclosed bodies too', type => {
    const d=createDefaultDesign('coupe');
    d.chassis['front.suspension']=type; d.chassis['rear.suspension']=type;
    const l=buildBody(d,{quality:'preview'}).surface.layout;
    const meshes=buildOpenWheelMeshes(d,l,buildWheels(d,l));
    expect(meshes.filter(m=>m.name.startsWith('spring_'))).toHaveLength(4);
    expect(meshes.filter(m=>m.name.startsWith('damper_'))).toHaveLength(4);
    for (const m of meshes) assertValidMesh(m);
  });

  it.each(['exh_quad','exh_round'])('routes to every transformed/mirrored %s inlet', variant => {
    const d=createDefaultDesign('coupe');
    d.fixtures=installFixture(variant,buildBody(d,{quality:'preview'}).surface,[]);
    for (const f of d.fixtures) { f.rotation3=[12,8,19]; f.localOffset=[0.01,0.02,0.015]; }
    const b=buildCar(d,{quality:'preview'});
    const pipes=b.meshes.filter(m=>m.part==='exhaust');
    const tips=b.meshes.filter(m=>d.fixtures.some(f=>m.name.startsWith(`fx_${f.id}_`)) && m.material==='exhaust');
    const count=variant==='exh_quad' ? 4 : 1;
    expect(pipes).toHaveLength(tips.length*count);
    let branch=0;
    for (const tip of tips) for (let j=0;j<count;j++,branch++) {
      const inlet=[0,0,0];
      for (let i=0;i<28;i++) for (let k=0;k<3;k++) inlet[k]+=tip.positions[(j*140+i)*3+k]/28;
      const p=pipes[branch].positions;
      // Last pipe ring, before the muffler box vertices.
      const end=[0,0,0];
      for (let i=40;i<50;i++) for (let k=0;k<3;k++) end[k]+=p[i*3+k]/10;
      expect(Math.hypot(...end.map((v,k)=>v-inlet[k]))).toBeLessThan(1e-5);
    }
  });

  it('keeps ICE accessories out of an EV preview and EV config, but exports them for inactive ICE', () => {
    const d=createDefaultDesign('coupe'), ice=d.engines[0];
    const ev=ENGINE_PRESETS.find(p=>p.id==='ev_leaf')!;
    d.engines.push({id:'electric',name:'Electric',values:ev.values}); d.activeEngine='electric';
    const b=buildCar(d,{quality:'preview'});
    expect(b.meshes.some(m=>m.name.startsWith('underbody_'))).toBe(false);
    expect(exportMeshes(b).some(m=>m.part==='fueltank')).toBe(true);
    validateFlexbodies(b);
    const electric=loadVehicle(b.vehicle.files,'default.pc');
    const combustion=loadVehicle(b.vehicle.files,`${ice.id}.pc`);
    expect(electric.flexbodies.some(f=>f.mesh.startsWith('underbody_'))).toBe(false);
    expect(combustion.flexbodies.some(f=>f.mesh==='underbody_fuel_tank')).toBe(true);
    expect(lintVehicle(b.vehicle).filter(i=>i.level==='error')).toEqual([]);
  });

  it('adds cylinder-driven engine detail without detaching it from the engine cage', () => {
    for (const m of car.meshes.filter(m=>/core_plugs|head_bolts/.test(m.name))) {
      assertValidMesh(m);
      expect(car.vehicle.flexbodies[m.name]).toBe(`${car.design.meta.vehicleId}_engine`);
    }
    const plugs=car.meshes.filter(m=>m.name.includes('core_plugs'));
    expect(plugs.length).toBeGreaterThan(0);
    expect(plugs.reduce((n,m)=>n+m.indices.length/3,0)).toBe(car.engine.cylinders*96);
    expect(normalizeDesign(JSON.parse(JSON.stringify(car.design))).engines[0].values).toEqual(car.design.engines[0].values);
  });
});

describe('bounded crash resolution', () => {
  it('densifies crumple zones, sills and pillars, retaining detached-panel ownership', () => {
    const body=[...lv.nodes.values()].filter(n=>n.part===`${car.design.meta.vehicleId}_body`);
    expect(body.length).toBeGreaterThan(19*RING_SIZE);
    expect(body.length).toBeLessThanOrEqual(MAX_BODY_STATIONS*RING_SIZE);
    expect(lv.nodes.size).toBeLessThan(650);
    for (const mesh of car.meshes.filter(m=>/^door_|^hood$|^trunk$/.test(m.part))) {
      const f=lv.flexbodies.find(f=>f.mesh===mesh.name)!;
      expect(f.groups).toEqual([`${car.design.meta.vehicleId}_${mesh.part}`]);
    }
    expect(body.every(n=>n.mass>=1.5)).toBe(true);
    const stations=[...new Set(body.filter(n=>/^f\d+l$/.test(n.id)).map(n=>n.pos[1]))].sort((a,b)=>a-b);
    const gaps=stations.slice(1).map((y,i)=>({y:(y+stations[i])/2,gap:y-stations[i]}));
    const cabin=car.body.surface.layout.cabin;
    for (const zone of [gaps.filter(g=>g.y<cabin.min[1]),gaps.filter(g=>g.y>cabin.max[1])]) {
      expect(Math.min(...zone.map(g=>g.gap))).toBeLessThan(0.2);
    }
    expect(Math.min(...gaps.map(g=>g.gap))).toBeGreaterThan(0.1);
  });
});

describe('decimated Collada LOD assets', () => {
  it('exports two strictly smaller levels with valid topology, UVs, materials and hierarchy', () => {
    const source=exportMeshes(car), lods=buildMeshLods(source);
    expect(lods.some(m=>m.part==='body')).toBe(true);
    for (let i=0;i<lods.length;i+=3) {
      const [high,mid,low]=lods.slice(i,i+3);
      expect(mid.indices.length).toBeLessThan(high.indices.length);
      expect(low.indices.length).toBeLessThan(mid.indices.length);
      expect(low.positions.length).toBeLessThan(mid.positions.length);
      for (const m of [mid,low]) { assertValidMesh(m); expect(m.material).toBe(high.material); }
      if (high.uvs) expect(mid.uvs?.length).toBe(mid.positions.length/3*2);
      else expect(mid.uvs).toBeUndefined();
      const a=meshBounds([high]), b=meshBounds([low]);
      expect(b.min.every((v,k)=>v>=a.min[k]-1e-5)).toBe(true);
      expect(b.max.every((v,k)=>v<=a.max[k]+1e-5)).toBe(true);
    }
    const xml=writeCollada(lods,{materialPrefix:'test',lodHierarchy:true});
    expect(xml).toContain('<node id="base00" name="base00"><node id="start01" name="start01">');
    for (const m of lods) expect(xml).toContain(`name="${m.name}"`);
    expect(lods.every(m=>/_L(300|100|25)$/.test(m.name))).toBe(true);
    expect(lods.every(m=>!car.vehicle.flexbodies[m.name])).toBe(true);
    const files=modFiles(car);
    expect(files[`vehicles/${car.design.meta.vehicleId}/${car.design.meta.vehicleId}_lods.dae`]).toBeTruthy();
  });
  it('pins open boundaries so separately decimated panels keep their seams closed', () => {
    const positions: number[]=[], indices: number[]=[];
    const n=12;
    for (let y=0;y<=n;y++) for (let x=0;x<=n;x++) positions.push(x/n,y/n,0);
    for (let y=0;y<n;y++) for (let x=0;x<n;x++) {
      const a=y*(n+1)+x, b=a+1, c=a+n+1, d=c+1;
      indices.push(a,b,d,a,d,c);
    }
    const m={name:'panel',part:'body',material:'paint' as const,positions:new Float32Array(positions),indices:new Uint32Array(indices)};
    const low=decimateMesh(m,0.3);
    expect(low.indices.length).toBeLessThan(m.indices.length);
    for (let i=0;i<m.positions.length;i+=3) {
      const [x,y]=m.positions.slice(i,i+2);
      if (x!==0 && x!==1 && y!==0 && y!==1) continue;
      let found=false;
      for (let j=0;j<low.positions.length;j+=3) if (low.positions[j]===x && low.positions[j+1]===y) found=true;
      expect(found,`boundary ${x},${y}`).toBe(true);
    }
  });
  it('is deterministic and leaves source arrays untouched', () => {
    const m=car.meshes.find(m=>m.part==='body')!, old=m.positions.slice(), idx=m.indices.slice();
    const a=decimateMesh(m,0.4), b=decimateMesh(m,0.4);
    expect(a.positions).toEqual(b.positions); expect(a.indices).toEqual(b.indices);
    expect(m.positions).toEqual(old); expect(m.indices).toEqual(idx);
    expect(()=>decimateMesh(m,0)).toThrow();
  });
});
