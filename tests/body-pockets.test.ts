import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { buildCar, createDefaultDesign, normalizeDesign } from '../src/core/pipeline';
import { buildBody, holeOutline } from '../src/body';
import { buildShape, SCULPT_LEVEL, TOPOLOGY } from '../src/body/build';
import { gridNormals, type SurfaceGrid } from '../src/body/grid';
import { buildMeshes } from '../src/body/mesher';
import { recessProfile } from '../src/body/recesses';
import { assertValidMesh, type MeshData } from '../src/core/mesh';
import type { BodyHole, FixtureInstance } from '../src/core/design';
import { buildFixtures, defaultFixtures, fixtureFrame } from '../src/parts/fixtures';
import { FIXTURE_CATEGORIES, fixtureCategoryOf, installFixture } from '../src/parts/catalog';
import { facePlacementAnchor } from '../src/parts/face-placement';
import { GRILLE_SHAPES } from '../src/parts/grille';
import { headlight, taillight } from '../src/parts/fixtures-lights';
import { HOUSING_LAMPS, HOUSING_SHAPES } from '../src/parts/lamp-housing';
import { fixtureBodyOps, terminateHoodLines } from '../src/parts/body-integration';
import { applyBodyLines, createBodyLine } from '../src/body/lines';
import { addHole, withHole, duplicateHole } from '../src/ui/state/design-ops';
import { dropTest, loadVehicle, settleTest } from '../src/beamng';
import { materialLook } from '../src/parts/paint';

const pocket = (shape: BodyHole['shape'] = 'rect'): BodyHole => ({ id: 'user', center: {u: .5, v: .25}, size: [.4,.22], shape, rotation: 0, corner: .2, mirror: true, rim: .01, recess: {depth: .06, material: 'black', draft: 8, edgeRadius: .008, backAngle: 8, edgeStyle: 'round'}, ...(shape==='polygon'?{loop:[[.46,.22],[.55,.22],[.54,.28],[.48,.27]] as [number,number][]}: {}) });
const fixture = (type: string, values: FixtureInstance['values'], anchor: FixtureInstance['anchor']): FixtureInstance => ({ id: 'test', type, values, anchor, mirror: false, scale: [1,1,1], rotation: 0, offset: 0 });
const digest = (meshes: MeshData[]) => { const h=createHash('sha256');for(const m of meshes){h.update(m.name);h.update(m.material);h.update(new Uint8Array(m.positions.buffer));h.update(new Uint8Array(m.indices.buffer));}return h.digest('hex'); };

// Re-baselined intentionally: sheet-metal skins, trim, inner structure, crease-normal splits, proportions tyres.
// Re-baselined again for fixture blend/conform (fx-drag merge): body-only meshes hash identically before and after;
// only the installed-fixture meshes changed (new height-field conform and per-type blend defaults).
it('retains the sheet-metal body and installed-fixture geometry baselines', () => {
  const hashes = { coupe: '638ce2584d82ea9c0658844c3435ed7d4a5d287075e1857ee50c72dbc16fb4d2', sedan: '0f65b62996c47c5cee43f81f46edf6831479d899fdc0688ef720f0577ce25b7d', wagon: 'ed1c963d6ec06e716724392830b7239b3f0ca31370834b961288c674aedfaeb8' };
  for(const [type, hash] of Object.entries(hashes)) {const d=createDefaultDesign(type), b=buildBody(d);d.fixtures=defaultFixtures(type,b.surface);expect(digest([...b.meshes,...buildFixtures(d,b.surface,b.panels)])).toBe(hash);}
});

describe('body pockets', () => {
  for(const shape of ['circle','rect','slot','polygon'] as const) it(`${shape} is closed, mirrored, slider-bound and persisted`, () => {
    const d=createDefaultDesign('sedan'), base=buildBody(d); d.body.holes=[pocket(shape)];
    const b=buildBody(d), floors=b.meshes.filter(m=>m.name.startsWith('pocket_user')&&m.name.endsWith('_floor'));
    expect(floors.length).toBeGreaterThanOrEqual(2);
    for(const m of b.meshes) assertValidMesh(m);
    expect(b.meshes.some(m=>m.name==='hole_user_inner')).toBe(false);
    expect(b.surface.pointAt(.5,.25).position).toEqual(base.surface.pointAt(.5,.25).position);
    expect(normalizeDesign(JSON.parse(JSON.stringify(d))).body.holes).toEqual(d.body.holes);
    d.body.values['size.wheelbase']=3.2;
    const changed=buildBody(d);expect(digest(changed.meshes.filter(m=>m.name.startsWith('pocket_user')))).not.toBe(digest(b.meshes.filter(m=>m.name.startsWith('pocket_user'))));
  });

  it('welds skin, drafted/rounded walls and angled floor without boundary cracks', () => {
    const U=19,V=48,pos=new Float64Array(U*V*3),us=Float64Array.from({length:U},(_,i)=>i/(U-1)),vs=Float64Array.from({length:V},(_,i)=>i/V);
    for(let i=0;i<U;i++)for(let j=0;j<V;j++)pos.set([Math.sin(vs[j]*Math.PI*2),us[i]*4-2,-Math.cos(vs[j]*Math.PI*2)],(i*V+j)*3);
    const g: SurfaceGrid={U,V,pos,us,vs,nrm:gridNormals(pos,U,V)};
    const profile=recessProfile({origin:[1,0,0],x:[0,1,0],y:[0,0,1],z:[1,0,0]},[1,.7],{depth:.12,draft:10,edgeRadius:.02,backAngle:10,edgeStyle:'round'});
    const meshes=buildMeshes(g,[{type:'recess',name:'cup',region:{fn:(u,v)=>Math.max(Math.abs(u-.5)-.13,Math.abs(v-.25)-.05)},material:'trim_black',...profile}],[]).meshes;
    const edges=new Map<string,{count:number,a:number[],b:number[]}>();
    const key=(p:number[])=>p.map(x=>Math.round(x*1e5)).join(',');
    for(const m of meshes) {assertValidMesh(m);for(let t=0;t<m.indices.length;t+=3)for(let k=0;k<3;k++){
      const a=Array.from(m.positions.subarray(m.indices[t+k]*3,m.indices[t+k]*3+3)),b=Array.from(m.positions.subarray(m.indices[t+(k+1)%3]*3,m.indices[t+(k+1)%3]*3+3));const ka=key(a),kb=key(b);if(ka===kb)continue;const e=ka<kb?ka+'|'+kb:kb+'|'+ka;const hit=edges.get(e);edges.set(e,{count:(hit?.count??0)+1,a,b});
    }}
    const cracks=[...edges.values()].filter(e=>e.count===1&&!(Math.abs(e.a[1])>1.999&&Math.abs(e.b[1])>1.999));
    expect(cracks).toEqual([]);
  });

  it('moves/resizes polygon points and duplicates a pocket through the shared undoable hole operations',()=>{
    const a=addHole(createDefaultDesign(),'rect',{u:.5,v:.25});let d=withHole(a.design,a.id,{shape:'polygon',recess:{depth:.05}});const before=d.body.holes[0].loop!;
    d=withHole(d,a.id,{center:{u:.6,v:.3},size:[.56,.28]});const after=d.body.holes[0].loop!;
    expect(after[0][0]).toBeCloseTo(.6+(before[0][0]-.5)*2);
    const copy=duplicateHole(d,a.id);expect(copy.design.body.holes[1].recess).toEqual({depth:.05});expect(copy.design.body.holes[1].loop![0][0]).toBeCloseTo(after[0][0]+.025);
  });
});

describe('integrated fixture footprints', () => {
  for(const [shape] of HOUSING_SHAPES)for(const [style] of HOUSING_LAMPS)it(`${shape} × ${style} head/tail housings`,()=>{
    for(const type of [headlight,taillight])for(const m of type.build({housing:true,housingShape:shape,housingLamps:style,width:.42,height:.16},[1,1,1]))assertValidMesh(m);
  });
  for(const [shape] of GRILLE_SHAPES)it(`cuts ${shape} into the body`,()=>{
    const d=createDefaultDesign(), surface=buildBody(d).surface, anchor=facePlacementAnchor(surface,{face:'front',horizontal:0,height:.58})!;
    d.fixtures=[fixture('grille',{shape,cutIntoBody:true,width:.5,height:.25,style:'honeycomb'},anchor)];
    const b=buildBody(d);expect(b.meshes.some(m=>m.name.startsWith('pocket_fx_test')&&m.name.endsWith('_floor'))).toBe(true);
    for(const m of [...b.meshes,...buildFixtures(d,b.surface,b.panels)])assertValidMesh(m);
  });

  it('puts lamps below the uncut skin, the cover flush on it, and keeps covers clear with privacy tint',()=>{
    const d=createDefaultDesign('sedan'), surface=buildBody(d).surface, anchor=facePlacementAnchor(surface,{face:'front',horizontal:.55,height:.67})!;
    d.fixtures=[fixture('headlight',{housing:true,width:.42,height:.16,housingDepth:.065,housingLamps:'triple'},anchor)];
    const b=buildBody(d), frame=fixtureFrame(b.surface,anchor.u,anchor.v), lens=b.meshes.find(m=>m.name==='fx_test_flush_lens')!;
    expect(lens.material).toBe('glass_clear');expect(lens.indices.length).toBeGreaterThan(6);
    for(let i=0;i<lens.positions.length;i+=3){const p=Array.from(lens.positions.subarray(i,i+3)) as [number,number,number];expect(Math.sqrt(b.surface.project(p).position.reduce((s,x,k)=>s+(x-p[k])**2,0))).toBeLessThan(.004);}
    const lamps=buildFixtures(d,b.surface).filter(m=>m.material.startsWith('light_head'));expect(lamps.length).toBeGreaterThan(0);
    for(const m of lamps) for(let i=0;i<m.positions.length;i+=3) expect(frame.z.reduce((s,x,k)=>s+x*(m.positions[i+k]-frame.origin[k]),0)).toBeLessThan(-.005);
    expect(materialLook('glass_clear',{'paint.glassTint':'dark'}).opacity).toBe(.1);
  });

  it('honours removed-panel / through-hole hosts but does not suppress a fixture in a closed pocket',()=>{
    const d=createDefaultDesign(), b=buildBody(d);d.body.holes=[pocket()];d.fixtures=[fixture('headlight',{housing:true},pocket().center)];
    expect(fixtureBodyOps(d,b.surface,()=>true).ops).toHaveLength(0);
    expect(buildFixtures(d,b.surface)).not.toHaveLength(0);
  });

  it('binds hood ridge endpoints to an opt-in shield without mutating saved points',()=>{
    const d=createDefaultDesign(), surface=buildBody(d).surface;
    const anchor=facePlacementAnchor(surface,{face:'front',horizontal:0,height:.58})!;
    d.fixtures=[fixture('grille',{cutIntoBody:true,terminateHoodLines:true,width:.4,height:.4},anchor)];
    d.body.lines=[{...createBodyLine('hood',1,d),points:[[.07,.5],[.18,.5],[.3,.5]]}];const saved=JSON.stringify(d.body.lines);
    const moved=terminateHoodLines(d,surface);expect(JSON.stringify(d.body.lines)).toBe(saved);expect(moved![0].points).not.toEqual(d.body.lines[0].points);
  });
});

it('pocket + housing + intake exports remain lint-clean and settle/drop stable',()=>{
  const d=createDefaultDesign('sedan'), surface=buildBody(d).surface;d.body.holes=[pocket()];
  d.fixtures=[fixture('headlight',{housing:true,width:.42,height:.15},facePlacementAnchor(surface,{face:'front',horizontal:.55,height:.65})!),{...fixture('side_intake',{cutIntoBody:true,width:.4,height:.12},facePlacementAnchor(surface,{face:'front',horizontal:.5,height:.32})!),id:'lower'}];
  const built=buildCar(d,{quality:'export'});expect(built.vehicle.issues.filter(i=>i.level==='error')).toEqual([]);expect(settleTest(built.vehicle,2).stable).toBe(true);expect(dropTest(built.vehicle,.5).ok).toBe(true);
});

it('reports baseline slider clearance without falsely attributing it to a remote line',()=>{
  const d=createDefaultDesign('sedan');d.body.lines=[{...createBodyLine('roof'),name:'remote roof',points:[[.45,.5],[.6,.5]],depth:.01}];
  const b=buildShape(d,SCULPT_LEVEL);expect(b.warnings.some(w=>w.includes('no added line/morph/sculpt correction')&&w.includes('baseline slider/cage'))).toBe(true);expect(b.warnings.some(w=>w.startsWith('Wheel clearance from line "remote roof"'))).toBe(false);
});

it('names the causal line, morph and base sculpt, not unrelated features', () => {
  const d = createDefaultDesign('sedan');
  d.body.lines = [{ ...createBodyLine('arch'), name: 'front arch groove', points: [[.1,.22],[.28,.22]], depth: .1, width: .3, type: 'groove' }];
  expect(buildShape(d,SCULPT_LEVEL).warnings.join(' ')).toContain('Causes: line "front arch groove"');
  const line = d.body.lines[0];
  d.body.lines = [];
  const shape = buildShape(d,SCULPT_LEVEL), grid = { ...shape.grid, pos: new Float64Array(shape.base), nrm: gridNormals(shape.base, shape.grid.U, shape.grid.V) };
  const offsets: Record<string,[number,number,number]> = {};
  applyBodyLines(grid, [line], (_, values) => { for (let i=0;i<values.length;i++) if(values[i]) offsets[String(i)] = [values[i],0,0]; });
  d.body.sculpt = {topology:TOPOLOGY, offsets};
  expect(buildShape(d,SCULPT_LEVEL).warnings.join(' ')).toContain('Causes: base sculpt');
  d.body.sculpt = {topology:TOPOLOGY,offsets:{}};
  d.body.morphs = [{id:'arch',name:'Arch shoulder',value:1,layer:{topology:TOPOLOGY,offsets}}];
  expect(buildShape(d,SCULPT_LEVEL).warnings.join(' ')).toContain('Causes: morph "Arch shoulder"');
});

it('cosmetic pockets leave every physical node, beam and panel bound unchanged', () => {
  const d = createDefaultDesign('sedan');
  const before = buildCar(d);
  d.body.holes = [{...pocket(),center:{u:.2,v:.47},mirror:false,size:[.5,.35],recess:{depth:.18,draft:12,material:'body'}}];
  const after = buildCar(d);
  expect(after.body.panels).toEqual(before.body.panels);
  const a = loadVehicle(before.vehicle.files,'default.pc'), b = loadVehicle(after.vehicle.files,'default.pc');
  expect(b.nodes).toEqual(a.nodes);expect(b.beams).toEqual(a.beams);
});

it('installs lower intakes alongside the main grille in a stackable category', () => {
  const surface = buildBody(createDefaultDesign()).surface;
  const grille = installFixture('grille_scudetto', surface, []);
  const intake = installFixture('intake_recessed', surface, grille);
  expect(intake.length).toBe(1); expect(intake[0].mirror).toBe(true);
  expect(fixtureCategoryOf(grille[0])).toBe('grilles'); expect(fixtureCategoryOf(intake[0])).toBe('intakes');
  expect(FIXTURE_CATEGORIES.find(c=>c.id==='intakes')?.exclusive).toBe(false);
  expect(installFixture('intake_recessed', surface, [...grille,...intake])[0].id).not.toBe(intake[0].id);
});

it('face-local user pockets cross the cap centreline rather than becoming half-width UV cuts', () => {
  const d=createDefaultDesign();d.body.values['nose.grilleSize']=0;const surface=buildBody(d).surface;
  const center=facePlacementAnchor(surface,{face:'front',horizontal:0,height:.58})!;
  d.body.holes=[{...pocket(),center,mirror:false,size:[.44,.22],recess:{depth:.06,faceLocal:true}}];
  const body=buildBody(d), floors=body.meshes.filter(m=>m.name.startsWith('pocket_user')&&m.name.endsWith('_floor'));
  const xs=floors.flatMap(m=>Array.from(m.positions).filter((_,i)=>i%3===0));
  expect(Math.min(...xs)).toBeLessThan(-.19);expect(Math.max(...xs)).toBeGreaterThan(.19);
  const outline=holeOutline(d,body,d.body.holes[0]);expect(Math.min(...outline.map(p=>p[0]))).toBeLessThan(-.19);
});
