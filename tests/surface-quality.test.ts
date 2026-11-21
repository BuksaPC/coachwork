import { describe, expect, it } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { buildShape } from '../src/body/build';
import { buildBody } from '../src/body';
import { gridNormals, type SurfaceGrid } from '../src/body/grid';
import { buildMeshes } from '../src/body/mesher';
import { adaptiveCells } from '../src/body/adaptive';
import { fairField, fairingWeights, fairSurface } from '../src/body/fairing';
import { subdivide } from '../src/body/subdiv';
import { gridSize, TOPOLOGY } from '../src/body/sculpt-topology';
import { createDefaultDesign, normalizeDesign, buildCar } from '../src/core/pipeline';
import { DesignStore } from '../src/ui/state/store';
import { renderPreview } from '../src/export/preview';
import { diagnosticMaterial } from '../src/ui/viewport/surface-diagnostics';

function cylinder(U = 9, V = 16): SurfaceGrid {
  const pos = new Float64Array(U*V*3);
  for (let i=0;i<U;i++) for (let j=0;j<V;j++) pos.set([Math.cos(j/V*Math.PI*2),i/(U-1),Math.sin(j/V*Math.PI*2)], (i*V+j)*3);
  return { U,V,pos,nrm:gridNormals(pos,U,V), us:Float64Array.from({length:U},(_,i)=>i/(U-1)),vs:Float64Array.from({length:V},(_,j)=>j/V) };
}
const triangles = (b: ReturnType<typeof buildBody>) => b.meshes.reduce((s,m)=>s+m.indices.length/3,0);

// Squared discrete curvature variance of a displacement component, away from open boundaries.
function variance(f: Float64Array, U: number, V: number) {
  const values: number[] = [];
  for (let i=1;i<U-1;i++) for(let j=0;j<V;j++) {
    const id=i*V+j;
    values.push(f[id*3]*4-f[(id-V)*3]-f[(id+V)*3]-f[(i*V+(j+1)%V)*3]-f[(i*V+(j+V-1)%V)*3]);
  }
  const mean=values.reduce((s,x)=>s+x,0)/values.length;
  return values.reduce((s,x)=>s+(x-mean)**2,0)/values.length;
}

describe('surface quality', () => {
  it('fairing reduces curvature variance and leaves crease vertices exactly fixed', () => {
    const U=13,V=16,field=new Float64Array(U*V*3), weights=new Float64Array(U*V).fill(1);
    for (let i=0;i<U;i++) for(let j=0;j<V;j++) {
      field[(i*V+j)*3]=((i*17+j*11)%19-9)*0.002;
      if (j===4) weights[i*V+j]=0;
    }
    const smooth=fairField(field,U,V,weights,0.8);
    expect(variance(smooth,U,V)).toBeLessThan(variance(field,U,V)*0.3);
    for(let i=0;i<U;i++) expect(smooth[(i*V+4)*3]).toBe(field[(i*V+4)*3]);
    expect(fairField(field,U,V,weights,0)).toEqual(field);
  });

  it('fairs base sculpt and individual morphs independently with one undo step', () => {
    const d=createDefaultDesign('coupe'), sb=buildShape(d,2), {U,V}=sb.grid;
    const weights=fairingWeights(sb.cage,U,V);
    const free=weights.findIndex((w,id)=>w===1 && id>V*8 && id<(U-8)*V);
    const pinned=weights.findIndex((w,id)=>w===0 && id>V && id<(U-1)*V);
    d.body.sculpt={topology:TOPOLOGY,offsets:{[free]:[0.04,0,0],[pinned]:[0.01234567,0,0]}};
    d.body.morphs=[{id:'dent',name:'Dent',value:0.5,layer:{topology:TOPOLOGY,offsets:{[free]:[0.04,0,0]}}}];
    const original=structuredClone(d);
    const store=new DesignStore(d);
    store.update(x=>fairSurface(x,0.8));
    expect(Math.abs(store.design.body.sculpt.offsets[free]?.[0] ?? 0)).toBeLessThan(0.04);
    expect(store.design.body.sculpt.offsets[pinned]).toEqual(d.body.sculpt.offsets[pinned]);
    expect(store.design.body.morphs).toEqual(d.body.morphs);
    expect(d).toEqual(original);
    store.undo(); expect(store.design).toBe(d);
    store.redo(); expect(store.design).not.toBe(d);
    const morph=fairSurface(d,0.8,'dent');
    expect(morph.body.sculpt).toBe(d.body.sculpt);
    expect(Math.abs(morph.body.morphs![0].layer.offsets[free]?.[0] ?? 0)).toBeLessThan(0.04);
    expect(fairSurface(d,0)).toBe(d);
  });

  it('shares skin normals across a zero-gap panel seam, without angle-based splitting', () => {
    const g=cylinder(9,8); // 45 degree normal change over adjacent faces is not a crease flag.
    const b=buildMeshes(g,[{type:'panel',region:{fn:u=>u-0.5},part:'hood',gap:0,depth:0}],[]);
    const shell=b.meshes.find(m=>m.name==='body_shell')!, panel=b.meshes.find(m=>m.name==='hood_skin')!;
    const seam=new Map<string,number[]>();
    for(let k=0;k<shell.positions.length;k+=3) if(Math.abs(shell.positions[k+1]-0.5)<1e-6) seam.set(Array.from(shell.positions.slice(k,k+3)).join(','),Array.from(shell.normals!.slice(k,k+3)));
    let matches=0;
    for(let k=0;k<panel.positions.length;k+=3) {
      const n=seam.get(Array.from(panel.positions.slice(k,k+3)).join(','));
      if(n) { matches++; expect(Array.from(panel.normals!.slice(k,k+3))).toEqual(n); }
    }
    expect(matches).toBeGreaterThanOrEqual(8);
    const smooth=buildMeshes(g,[],[]).meshes[0];
    expect(smooth.positions.length/3).toBe(g.U*g.V);
    g.sharpV=new Float32Array(g.U*g.V);
    for(let i=0;i<g.U;i++) g.sharpV[i*g.V+2]=4;
    const sharp=buildMeshes(g,[],[]).meshes[0];
    expect(sharp.positions.length).toBeGreaterThan(smooth.positions.length);
    const normals: number[][]=[];
    for(let k=0;k<sharp.positions.length;k+=3) if(Math.abs(sharp.positions[k+1]-0.5)<1e-6 && Math.abs(sharp.positions[k+2]-1)<1e-6) normals.push(Array.from(sharp.normals!.slice(k,k+3)));
    expect(normals.length).toBe(2);
    expect(normals[0]).not.toEqual(normals[1]);
  });

  it('keeps hard creases through L4 and provides the expected uniform grid counts', () => {
    const g=cylinder(3,4),su=new Float32Array(12),sv=new Float32Array(12);
    for (let i=0;i<g.U;i++) sv[i*g.V]=4;
    const l3=subdivide({...g,sharpU:su,sharpV:sv},3), l4=subdivide({...g,sharpU:su,sharpV:sv},4);
    expect((l4.U-1)*l4.V*2).toBe((l3.U-1)*l3.V*2*4);
    expect(l4.sharpV[16*l4.V]).toBe(4);
    for(let c=0;c<3;c++) expect(l4.pos[(16*l4.V)*3+c]).toBeCloseTo(g.pos[4*3+c],10);
    expect(gridSize(4)).toEqual({U:(gridSize(3).U-1)*2+1,V:gridSize(3).V*2});
  });

  it('stitches adaptive transitions and the periodic seam with shared edge midpoints', () => {
    const g=cylinder(9,16);
    const plan=adaptiveCells(g,[Float32Array.from({length:g.U*g.V},(_,id)=>(id%g.V)/g.V-0.02)],3);
    expect(plan.refined).toBe(3);
    expect(plan.cells.filter(c => c.size === 1).every(c => c.j < 2 || c.j >= g.V - 2)).toBe(true);
    expect(plan.cells.some(c=>c.transition)).toBe(true);
    // Count edges in parameter space modulo the periodic seam. No interior edge occurs only once.
    const edges=new Map<string,number>();
    const key=(p:number[])=>`${p[0]},${p[1]%g.V}`;
    for(const cell of plan.cells) for(let k=0;k<cell.boundary.length;k++) {
      const a=key(cell.boundary[k]), b=key(cell.boundary[(k+1)%cell.boundary.length]);
      const edge=[a,b].sort().join(':'); edges.set(edge,(edges.get(edge)??0)+1);
    }
    for(const [edge,count] of edges) {
      const ends=edge.split(':').map(x=>+x.split(',')[0]);
      expect(count).toBe(ends.every(x=>x===0)||ends.every(x=>x===g.U-1)?1:2);
    }
  });

  it('exports adaptive L4 below the budget and below full L4, with defaults for old saves', () => {
    const d=createDefaultDesign('coupe');
    const l3=buildBody(d,{quality:'export'});
    d.exportQuality='high';
    const l4=buildBody(d,{quality:'export'});
    d.body.values['surface.adaptiveExport']=true;
    d.body.values['surface.triangleBudget']=240000;
    const adaptive=buildBody(d,{quality:'export'});
    expect(triangles(l4)).toBeGreaterThan(triangles(l3)*3);
    // The budget caps the adaptive outer skin; panel thickness, rolled edges and inner structure are fixed overhead on top
    // (a plain L3 export with them is already above 240k), so compare skin counts and keep the total below full L4.
    expect(adaptive.skinTriangles!).toBeLessThanOrEqual(240000);
    expect(adaptive.skinTriangles!).toBeGreaterThan(0);
    expect(triangles(adaptive)).toBeLessThan(triangles(l4));
    expect(triangles(adaptive)).toBeGreaterThan(triangles(l3));
    const old=structuredClone(d);
    delete old.body.values['surface.adaptiveExport']; delete old.body.values['surface.triangleBudget']; delete old.body.values['surface.fairStrength'];
    const loaded=normalizeDesign(old);
    expect(loaded.body.values['surface.adaptiveExport']).toBe(false);
    expect(loaded.body.values['surface.triangleBudget']).toBe(240000);
  });

  it('counts clipping and panes in adaptive budget, reports an impossible minimum', () => {
    const g=cylinder(17,32);
    const region={fn:(u:number,v:number)=>Math.hypot(u-0.5,v-0.25)-0.12};
    const ops=[{type:'hole' as const,region,sealDepth:0.02,sealMaterial:'trim_black' as const}];
    const panes=[{name:'glass',part:'glass',region,overlap:0.01,inset:0.02,material:'glass' as const}];
    const b=buildMeshes(g,ops,panes,'body',{triangleBudget:700});
    expect(b.adaptive!.triangles).toBeLessThanOrEqual(700);
    expect(b.adaptive!.triangles).toBe(b.meshes.reduce((n,m)=>n+m.indices.length/3,0));
    const small=buildMeshes(g,ops,panes,'body',{triangleBudget:1});
    expect(small.adaptive!.minimumExceeded).toBe(true);
    expect(small.adaptive!.refined).toBe(0);
  });

  it('has reflection-space zebra and a cheap curvature estimate, without changing saved paint', () => {
    const mat=diagnosticMaterial();
    expect(mat.fragmentShader).toContain('reflect(');
    expect(mat.fragmentShader).toContain('dFdx(n)');
    expect(mat.uniforms.curvatureView.value).toBe(false);
    mat.dispose();
  });

  it('renders surface quality for visual review', () => {
    const d=createDefaultDesign('coupe');
    d.body.values['surface.adaptiveExport']=true;
    const built=buildCar(d);
    mkdirSync('artifacts',{recursive:true});
    writeFileSync('artifacts/surface-after.png',renderPreview(built,800,450,[0.75,-1,0.42]));
  });
});
