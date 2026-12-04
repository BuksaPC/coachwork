import { useState } from 'preact/hooks';
import type { PaintLayer, PartPaint } from '../../parts/paint-design';
import { FINISHES, setPartPaint, similarPaintTargets } from '../../parts/paint-design';
import { materialLook, paintParamDefs } from '../../parts';
import { ValuesPanel } from '../components/ValuesPanel';
import { buildStore, designStore, notify } from '../state/app';
import { paintTool } from '../state/paint';
import { useStore } from '../state/store';
import { humanizeIdentifier, paintTargetLabel } from '../components/display-labels';

const TOOL_LABEL: Record<ReturnType<typeof paintTool.get>['tool'], string> = {
  select: 'Select part', brush: 'Brush', eraser: 'Eraser', line: 'Stripe', fill: 'Fill panel', text: 'Text decal', image: 'Image decal', move: 'Move layer'
};
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function makePaintLayer(state: ReturnType<typeof paintTool.get>, kind: PaintLayer['kind'], target = state.target, points: PaintLayer['points'] = [[.5, .5]], id = `paint_${Date.now()}_${Math.random().toString(36).slice(2,7)}`): PaintLayer {
  return { id, target, kind, points, color: state.color, size: state.size, hardness: state.hardness, opacity: state.opacity, rotation: state.rotation, scale: [...state.scale], mirror: state.mirror, text: state.text, image: state.image };
}

export async function importPaintImage(file:File):Promise<NonNullable<PaintLayer['image']>> {
  if(file.size>5*1024*1024)throw new Error('Decals must be smaller than 5 MB.');
  if(!['image/png','image/svg+xml'].includes(file.type))throw new Error('Choose a PNG or SVG image.');
  if(file.type==='image/svg+xml'){
    const svg=await file.text();
    if(/<\s*(script|foreignObject|image|use)\b|\bon\w+\s*=|(?:href|url)\s*[=(]|<!DOCTYPE|@import/i.test(svg))throw new Error('Use a self-contained SVG with paths/shapes only (no scripts or external resources).');
  }
  const source=await new Promise<string>((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result));r.onerror=()=>reject(new Error('Image read failed'));r.readAsDataURL(file);});
  const image=await new Promise<HTMLImageElement>((resolve,reject)=>{const im=new Image();im.onload=()=>resolve(im);im.onerror=()=>reject(new Error('Image decode failed'));im.src=source;});
  if(!image.width||!image.height)throw new Error('Image has no dimensions.');
  const factor=Math.min(1,1024/Math.max(image.width,image.height));
  const width=Math.max(1,Math.round(image.width*factor)),height=Math.max(1,Math.round(image.height*factor));
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Image canvas unavailable');
  ctx.drawImage(image,0,0,width,height);
  return {source,width,height,rgba:Array.from(ctx.getImageData(0,0,width,height).data)};
}
export function PaintTab(){
  const d=useStore(designStore.state,s=>s.design),car=useStore(buildStore,s=>s.car),s=useStore(paintTool);
  const [allSimilar,setSimilar]=useState(false);
  const targets=[...new Set(car?.meshes.map(m=>m.paintTarget).filter((v):v is string=>!!v)??[])].sort();
  const chartTarget=car?.meshes.some(m=>m.paintTarget===s.target && m.paintChart);
  const override=d.partPaint?.[s.target];
  const inheritedMesh=car?.meshes.find(m=>m.paintTarget===s.target);
  const inherited=inheritedMesh?materialLook(inheritedMesh.material,d.paint,d.partPaint):null;
  const inheritedColor=inherited?'#'+inherited.color.map(c=>Math.round(c*255).toString(16).padStart(2,'0')).join(''):String(d.paint['paint.color']??'#9b1c1f');
  const value:PartPaint=override??{color:inheritedColor,finish:FINISHES.includes(d.paint['paint.finish'] as PartPaint['finish'])?d.paint['paint.finish'] as PartPaint['finish']:'metallic'};
  const similar=()=>{
    if(!allSimilar)return[s.target];
    if(s.target.startsWith('fixture_')){
      const owns=(target:string,id:string)=>target===`fixture_${id}`||target===`fixture_${id}_L`||target===`fixture_${id}_R`;
      const fixture=d.fixtures.find(f=>owns(s.target,f.id));
      const ids=d.fixtures.filter(f=>f.type===fixture?.type).map(f=>f.id);
      return targets.filter(t=>ids.some(id=>owns(t,id)));
    }
    return similarPaintTargets(s.target,targets);
  };
  const setPaint=(v:Partial<PartPaint>)=>designStore.update(d=>setPartPaint(d,similar(),{...value,...v}),`part-paint:${s.target}`);
  const layer=d.artwork?.layers.find(l=>l.id===s.selectedLayer);
  const change=(patch:Partial<typeof s>)=>{
    paintTool.patch(patch);
    if(layer){
      const {color,opacity,size,hardness,rotation,scale,mirror,text}= {...s,...patch};
      designStore.update(d=>({...d,artwork:{layers:(d.artwork?.layers??[]).map(l=>l.id===layer.id?{...l,color,opacity,size,hardness,rotation,scale,mirror,text}:l)}}),`paint-layer:${layer.id}`);
    }
  };
  const add=(kind:PaintLayer['kind'],target=s.target,points:PaintLayer['points']=[[.5,.5]])=>{
    const l=makePaintLayer(s,kind,target,points);
    designStore.update(d=>({...d,artwork:{layers:[...(d.artwork?.layers??[]),l]}}));paintTool.patch({selectedLayer:l.id});
  };
  const addMany=(layers:PaintLayer[])=>{if(!layers.length)return;designStore.update(d=>({...d,artwork:{layers:[...(d.artwork?.layers??[]),...layers]}}));paintTool.patch({selectedLayer:layers.at(-1)!.id});};
  const number=(label:string,key:'size'|'hardness'|'opacity'|'rotation',min:number,max:number,step:number)=><label class="field"><span>{label}</span><input type="number" min={min} max={max} step={step} value={s[key]} onInput={e=>{const v=e.currentTarget.valueAsNumber;if(Number.isFinite(v))change({[key]:clamp(v,min,max)});}} onBlur={()=>designStore.endCoalesce()}/></label>;
  const activeKind=layer?.kind??(s.tool==='move'||s.tool==='select'?null:s.tool);
  const showInk=activeKind!==null&&activeKind!=='eraser'&&activeKind!=='image';
  const showBrush=activeKind==='brush'||activeKind==='eraser'||activeKind==='line';
  const showHardness=activeKind==='brush'||activeKind==='eraser';
  const showDecal=activeKind==='text'||activeKind==='image';
  const unavailable=!targets.includes(s.target);
  const canRestore=similar().some((target)=>!!d.partPaint?.[target]);
  return <div class="stack paint-editor" data-testid="paint-tab">
    <h3 class="sub">Body paint</h3><ValuesPanel defs={paintParamDefs} target={{kind:'paint'}} id="paint-params" filter={d=>d.group==='Paint'} openFirst={Infinity}/>
    <h3 class="sub">Paint by part</h3>
    <p class="muted">Pick a part here or use Select and click it in 3D. Unpainted parts inherit the original finish.</p>
    <label class="field"><span>Part</span><select value={s.target} onChange={e=>paintTool.patch({target:e.currentTarget.value,selectedLayer:null})}>{[...new Set([s.target,...targets])].sort((a,b)=>paintTargetLabel(a,d.fixtures).localeCompare(paintTargetLabel(b,d.fixtures))).map(t=><option value={t} disabled={!targets.includes(t)}>{paintTargetLabel(t,d.fixtures)}{!targets.includes(t)?' (not on current body)':''}</option>)}</select></label>
    {targets.length===0&&<div class="empty">Paintable parts appear after the current car finishes building.</div>}
    {unavailable&&targets.length>0&&<p class="muted" role="status">This part is not present on the current body. Choose an available part to edit its paint.</p>}
    <div class="two"><label class="field"><span>Part colour</span><input type="color" value={value.color} disabled={unavailable} title={unavailable?'Choose a part fitted to the current body':''} onInput={e=>setPaint({color:e.currentTarget.value})} onBlur={()=>designStore.endCoalesce()}/></label>
    <label class="field"><span>Part finish</span><select value={value.finish} disabled={unavailable} title={unavailable?'Choose a part fitted to the current body':''} onChange={e=>{setPaint({finish:e.currentTarget.value as PartPaint['finish']});designStore.endCoalesce();}}>{FINISHES.map(f=><option value={f}>{humanizeIdentifier(f)}</option>)}</select></label></div>
    <label><input type="checkbox" checked={allSimilar} disabled={unavailable} onChange={e=>setSimilar(e.currentTarget.checked)}/> Apply to all similar parts</label>
    <button class="btn" disabled={unavailable||!canRestore} title={unavailable?'Choose a part fitted to the current body':!canRestore?'The selected parts already use inherited paint':''} onClick={()=>designStore.update(d=>setPartPaint(d,similar()))}>Restore inherited paint</button>
    <h3 class="sub">Draw & decals</h3>
    <div class="row-actions wrap">{(['select','brush','eraser','line','fill','text','image','move'] as const).filter(tool=>tool!=='move'||!!s.selectedLayer).map(tool=><button class={`btn ${s.tool===tool?'primary':''}`} aria-pressed={s.tool===tool} onClick={()=>paintTool.patch({tool,selectedLayer:tool==='move'?s.selectedLayer:null})}>{TOOL_LABEL[tool]}</button>)}</div>
    <span class="muted quick-label">Quick designs</span>
    <div class="row-actions wrap" role="group" aria-label="Quick designs"><button class="btn" disabled={!chartTarget} title={chartTarget?'Fill this panel with the ink colour':'This part has no 2D paint chart'} onClick={()=>add('fill')}>Fill selected panel</button><button class="btn" disabled={!targets.includes('hood')&&!targets.includes('roof')} title={!targets.includes('hood')&&!targets.includes('roof')?'The current body has no paintable hood or roof':''} onClick={()=>addMany(['hood','roof'].filter(t=>targets.includes(t)).flatMap(t=>[makePaintLayer(s,'line',t,[[0,.42],[1,.42]]),makePaintLayer(s,'line',t,[[0,.58],[1,.58]])]))}>Twin racing stripes</button><button class="btn" disabled={!chartTarget} title={chartTarget?'Add a centred stripe to this panel':'This part has no 2D paint chart'} onClick={()=>add('line',s.target,[[0,.5],[1,.5]])}>Centred stripe</button></div>
    <p class="muted">Left-drag to draw or stripe; click to fill/place text or an image. Move drags the selected decal. Right-drag or empty space orbits. Artwork is clipped to its panel.</p>
    {showInk&&<label class="field"><span>Ink colour</span><input type="color" value={s.color} onInput={e=>change({color:e.currentTarget.value})} onBlur={()=>designStore.endCoalesce()}/></label>}
    {activeKind&&<div class="two">{showBrush&&number(activeKind==='line'?'Stripe width (panel fraction)':'Brush width (panel fraction)','size',.001,1,.005)}{showHardness&&number('Edge hardness (0–1)','hardness',0,1,.05)}{number('Opacity (0–1)','opacity',0,1,.05)}{showDecal&&number('Rotation (degrees)','rotation',-360,360,1)}</div>}
    {showDecal&&<div class="two">{[0,1].map(i=><label class="field"><span>Decal {i?'height':'width'} (panel fraction)</span><input type="number" value={s.scale[i]} min="0.001" max="2" step="0.01" onInput={e=>{const n=e.currentTarget.valueAsNumber;if(Number.isFinite(n)){const scale:[number,number]=[...s.scale];scale[i]=clamp(n,.001,2);change({scale});}}} onBlur={()=>designStore.endCoalesce()}/></label>)}</div>}
    {activeKind&&<label><input type="checkbox" checked={s.mirror} onChange={e=>{change({mirror:e.currentTarget.checked});designStore.endCoalesce();}}/> Mirror artwork to the opposite side</label>}
    {activeKind==='text'&&<label class="field"><span>Text (A–Z, 0–9, space, dash, dot)</span><input value={s.text} maxLength={80} onInput={e=>change({text:e.currentTarget.value.replace(/[^A-Z0-9 .-]/gi,'')})} onBlur={()=>designStore.endCoalesce()}/></label>}
    {(activeKind==='image'||s.tool==='image')&&<label class="field"><span>PNG / SVG decal (up to 5 MB)</span><input type="file" accept="image/png,image/svg+xml" onChange={async e=>{const file=e.currentTarget.files?.[0];if(!file)return;try{const image=await importPaintImage(file);paintTool.patch({image,tool:'image',selectedLayer:null});}catch(e){notify(e instanceof Error?e.message:String(e),'error');}}}/></label>}
    {!activeKind&&<p class="muted">Choose a drawing tool to show only the settings that affect it.</p>}
    <h3 class="sub">Editable artwork layers</h3>
    {(d.artwork?.layers??[]).map((l,i)=><div class="row-actions paint-layer-row" key={l.id}><button class={`btn ${l.id===s.selectedLayer?'primary':''}`} onClick={()=>paintTool.patch({selectedLayer:l.id,target:l.target,color:l.color,size:l.size,hardness:l.hardness,opacity:l.opacity,rotation:l.rotation,scale:l.scale,mirror:l.mirror,text:l.text??'',tool:l.kind==='text'||l.kind==='image'?'move':'select'})}>{i+1}. {humanizeIdentifier(l.kind)} — {paintTargetLabel(l.target,d.fixtures)}</button><button class="btn" aria-label={`Delete artwork layer ${i+1}`} onClick={()=>{designStore.update(d=>({...d,artwork:{layers:(d.artwork?.layers??[]).filter(x=>x.id!==l.id)}}));if(s.selectedLayer===l.id)paintTool.patch({selectedLayer:null});}}>×</button></div>)}
    {!d.artwork?.layers.length&&<div class="empty">No artwork layers. Pick Brush, Stripe, Fill, Text or Image, then work on a paintable body panel. Each gesture creates one undo step.</div>}
    <h3 class="sub">Glass &amp; interior</h3><ValuesPanel defs={paintParamDefs} target={{kind:'paint'}} id="paint-params-other" filter={d=>d.group==='Glass & lenses'||d.group==='Interior colour'} openFirst={Infinity}/>
    <h3 class="sub">Weathering</h3><ValuesPanel defs={paintParamDefs} target={{kind:'paint'}} id="paint-params-weathering" filter={d=>d.group==='Weathering'} openFirst={Infinity}/>
  </div>;
}
