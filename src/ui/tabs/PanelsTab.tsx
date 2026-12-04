import { isGrilleParam, isPanelParam } from './body-sections';
import { PocketFacePlacement } from '../components/PocketFacePlacement';
import { useState } from 'preact/hooks';
import { bodyParamDefs } from '../../body';
import type { BodyHole, HingeKind } from '../../core/design';
import { ValuesPanel } from '../components/ValuesPanel';
import { buildStore, designStore, ui } from '../state/app';
import { duplicateHole, effectiveCuts, removeHole, setPanelRemoved, withCut, withHole } from '../state/design-ops';
import { useStore } from '../state/store';
import { HINGE_LABELS, humanizeIdentifier, partLabel } from '../components/display-labels';

const HINGES: HingeKind[] = ['front', 'rear', 'top', 'bottom', 'gullwing', 'scissor', 'none'];

function Slider({ id, label, value, min, max, step, unit = '', scale = 1, onChange }: { id: string; label: string; value: number; min: number; max: number; step: number; unit?: string; scale?: number; onChange(v: number): void }) {
  return (
    <div class="param" data-param={id}>
      <div class="param-head"><label class="param-label" for={`h-${id}`}>{label}</label></div>
      <div class="num">
        <input id={`h-${id}`} class="slider" type="range" {...{ min, max, step, value }} onInput={(e) => onChange(+(e.target as HTMLInputElement).value)} onChange={() => designStore.endCoalesce()} />
        <span class="numeric mono ro">{(value * scale).toFixed(step * scale < 1 ? 2 : 0)}</span><span class="unit mono">{unit}</span>
      </div>
    </div>
  );
}

export function PanelsTab() {
  const car = useStore(buildStore, (s) => s.car);
  const design = useStore(designStore.state, (s) => s.design);
  const sel = useStore(ui, (s) => s.selection);
  const placing = useStore(ui, (s) => s.holePlace);
  const [shape, setShape] = useState<Exclude<BodyHole['shape'], 'polygon'>>('circle');
  const cuts = effectiveCuts(design);
  const panels = car?.body.panels ?? [];
  const removed = new Set(design.body.removedPanels);
  const SIDE_WORD: Record<string, string> = { C: 'Centre', L: 'Left side', R: 'Right side' };
  const rows = panels.filter((p) => !removed.has(p.id)).map((p) => ({ id: p.id, label: partLabel(p.id), detail: `${humanizeIdentifier(p.kind)} · ${SIDE_WORD[p.side] ?? humanizeIdentifier(p.side)}`, cut: cuts.find((c) => c.id === p.id || p.id.startsWith(c.id)), info: p }));
  const selectedHole = sel?.kind === 'hole' ? design.body.holes.find((h) => h.id === sel.id) : undefined;
  const allGap = cuts.length ? cuts[0].gap : 0.004;
  const patchHole = (patch: Partial<BodyHole>, key: string) => selectedHole && designStore.update((d) => withHole(d, selectedHole.id, patch), `hole:${selectedHole.id}:${key}`);
  return (
    <div class="stack" data-testid="panels-tab">
      <h3 class="sub">Panels ({rows.length})</h3>
      <p class="muted">Each row shows the part and its side. The Hinge menu sets how the panel opens: front, rear or top edge, gullwing or scissor; none keeps it fixed.</p>
      {rows.length === 0 && <div class="empty">No fitted panels. Restore a removed panel below, or add panel cuts in the body module.</div>}
      <ul class="list" data-testid="panel-list">
        {rows.map((r) => (
          <li key={r.id} class={sel?.kind === 'panel' && sel.id === r.id ? 'sel' : ''}>
            <button class="list-main" title={r.label} onClick={() => ui.patch({ selection: { kind: 'panel', id: r.id }, holePlace: null })}><span class="name">{r.label}</span><span class="muted">{r.detail}</span></button>
            <select aria-label={`Hinge for ${r.label}`} title={r.cut ? 'The edge the panel opens from; Fixed keeps it closed.' : 'This generated panel has no editable cut.'} value={r.cut?.hinge ?? r.info.hinge ?? 'none'} disabled={!r.cut} onChange={(e) => designStore.update((d) => withCut(d, r.cut!.id, { hinge: (e.target as HTMLSelectElement).value as HingeKind }))}>
              {(r.cut ? HINGES : [r.info.hinge ?? 'none'] as HingeKind[]).map((h) => <option key={h} value={h}>{h === 'none' ? 'Fixed' : HINGE_LABELS[h]}</option>)}
            </select>
            <button class="btn small danger" aria-label={`Remove ${r.label}`} onClick={() => { designStore.commit(setPanelRemoved(design, r.id, true)); if (sel?.kind === 'panel' && sel.id === r.id) ui.patch({ selection: null }); }}>Remove</button>
          </li>
        ))}
      </ul>
      {design.body.removedPanels.length > 0 && (
        <div data-testid="removed-panels">
          <h3 class="sub">Removed panels ({design.body.removedPanels.length})</h3>
          <ul class="list">{design.body.removedPanels.map((id) => <li key={id}><span class="list-main"><span class="name">{partLabel(id)}</span><span class="muted">Removed from body</span></span><button class="btn small" aria-label={`Restore ${partLabel(id)}`} onClick={() => designStore.commit(setPanelRemoved(design, id, false))}>Restore</button></li>)}</ul>
        </div>
      )}
      {design.body.cuts.length > 0 && <Slider id="gap-all" label="Panel gap (all panels)" value={allGap} min={0} max={0.03} step={0.0005} unit="mm" scale={1000} onChange={(gap) => designStore.update((d) => ({ ...d, body: { ...d.body, cuts: effectiveCuts(d).map((c) => ({ ...c, gap })) } }), 'gap:all')} />}

      <h3 class="sub">Holes & recesses ({design.body.holes.length})</h3>
      <div class="row-actions wrap">
        <select aria-label="New hole shape" value={shape} onChange={(e) => setShape((e.target as HTMLSelectElement).value as typeof shape)}><option value="circle">Circle</option><option value="rect">Rectangle</option><option value="slot">Slot</option></select>
        <button class={`btn ${placing ? 'primary' : ''}`} data-testid="add-hole" onClick={() => ui.patch({ holePlace: placing ? null : shape, holePlaceRecess: false, selection: null })}>{placing ? `Click body for ${humanizeIdentifier(placing).toLowerCase()} hole` : 'Add hole'}</button>
        <button class="btn" data-testid="add-recess" onClick={() => ui.patch({ holePlace: shape, holePlaceRecess: true, selection: null })}>Add recess</button>
      </div>
      {design.body.holes.length === 0 && <div class="empty">No holes or recesses yet. Choose a shape, select Add hole or Add recess, then click the body in the 3D view.</div>}
      <ul class="list" data-testid="hole-list">
        {design.body.holes.map((h, i) => <li key={h.id} class={sel?.kind === 'hole' && sel.id === h.id ? 'sel' : ''}><button class="list-main" onClick={() => ui.patch({ selection: { kind: 'hole', id: h.id }, holePlace: null })}><span class="name">{h.recess ? 'Recess' : 'Hole'} {i + 1}</span><span class="muted">{humanizeIdentifier(h.shape)}{h.mirror ? ' · mirrored' : ''}</span></button></li>)}
      </ul>
      {design.body.holes.length > 0 && !selectedHole && <div class="empty">Select a hole or recess above to edit its size, shape and placement.</div>}
      {selectedHole && (
        <div class="selected-box" data-testid="hole-editor">
          <label class="field"><span>Shape</span><select aria-label="Hole shape" value={selectedHole.shape} onChange={(e) => patchHole({ shape: (e.target as HTMLSelectElement).value as BodyHole['shape'] }, 'shape')}><option value="polygon">Polygon</option><option value="circle">Circle</option><option value="rect">Rectangle</option><option value="slot">Slot</option></select></label>
          <Slider id="width" label="Width" value={selectedHole.size[0]} min={0.02} max={1.5} step={0.005} unit="mm" scale={1000} onChange={(v) => patchHole({ size: [v, selectedHole.size[1]] }, 'width')} />
          <Slider id="height" label="Height" value={selectedHole.size[1]} min={0.02} max={1.5} step={0.005} unit="mm" scale={1000} onChange={(v) => patchHole({ size: [selectedHole.size[0], v] }, 'height')} />
          <Slider id="rotation" label="Rotation" value={selectedHole.rotation} min={-180} max={180} step={1} unit="°" onChange={(rotation) => patchHole({ rotation }, 'rotation')} />
          <Slider id="corner" label="Corner rounding" value={selectedHole.corner} min={0} max={1} step={0.01} unit="%" scale={100} onChange={(corner) => patchHole({ corner }, 'corner')} />
          <label class="check"><input type="checkbox" checked={!!selectedHole.recess} onChange={(e) => patchHole({ recess: (e.target as HTMLInputElement).checked ? { depth: 0.05, material: 'black', edgeRadius: 0.004, draft: 5 } : undefined }, 'recess')} /> Closed body recess (not a through hole)</label>
          {selectedHole.recess && <>
            <PocketFacePlacement hole={selectedHole} />
            {selectedHole.shape !== 'polygon' && <label class="check"><input type="checkbox" checked={selectedHole.recess.faceLocal === true} onChange={(e) => patchHole({ recess: { ...selectedHole.recess!, faceLocal: e.currentTarget.checked } }, 'face-local')} /> Face-local across / up footprint</label>}
            <Slider id="recess-depth" label="Recess depth" value={selectedHole.recess.depth} min={0.004} max={0.3} step={0.001} unit="mm" scale={1000} onChange={(depth) => patchHole({ recess: { ...selectedHole.recess!, depth } }, 'depth')} />
            <Slider id="back-angle" label="Back-plane angle" value={selectedHole.recess.backAngle ?? 0} min={-60} max={60} step={1} unit="°" onChange={(backAngle) => patchHole({ recess: { ...selectedHole.recess!, backAngle } }, 'back-angle')} />
            <Slider id="edge-radius" label="Edge radius / chamfer" value={selectedHole.recess.edgeRadius ?? 0} min={0} max={0.05} step={0.001} unit="mm" scale={1000} onChange={(edgeRadius) => patchHole({ recess: { ...selectedHole.recess!, edgeRadius } }, 'edge')} />
            <Slider id="draft" label="Wall draft" value={selectedHole.recess.draft ?? 0} min={0} max={45} step={1} unit="°" onChange={(draft) => patchHole({ recess: { ...selectedHole.recess!, draft } }, 'draft')} />
            <label class="field"><span>Inner surface</span><select aria-label="Recess material" value={selectedHole.recess.material ?? 'black'} onChange={(e) => patchHole({ recess: { ...selectedHole.recess!, material: (e.target as HTMLSelectElement).value as 'body' | 'black' | 'chrome' } }, 'material')}><option value="body">Body colour</option><option value="black">Black</option><option value="chrome">Chrome</option></select></label>
            <label class="field"><span>Edge style</span><select value={selectedHole.recess.edgeStyle ?? 'chamfer'} onChange={(e) => patchHole({ recess: { ...selectedHole.recess!, edgeStyle: (e.target as HTMLSelectElement).value as 'round' | 'chamfer' } }, 'edge-style')}><option value="round">Round</option><option value="chamfer">Chamfer</option></select></label>
          </>}
          {selectedHole.shape === 'polygon' && <section aria-label="Polygon outline points">{selectedHole.loop?.map(([u, v], i) => <div class="row-actions" key={i}><span>Point {i + 1}</span>{[u, v].map((value, axis) => <input class="numeric" type="number" aria-label={`Point ${i + 1} ${axis ? 'v' : 'u'}`} min={0} max={1} step={0.001} value={value} onInput={(e) => { const n = (e.target as HTMLInputElement).valueAsNumber; if (Number.isFinite(n)) patchHole({ loop: selectedHole.loop!.map((p, j) => j === i ? p.map((x, k) => k === axis ? Math.max(0, Math.min(1, n)) : x) as [number, number] : p) }, 'point'); }} />)}<button class="btn small" disabled={(selectedHole.loop?.length ?? 0) <= 3} onClick={() => patchHole({ loop: selectedHole.loop!.filter((_, j) => j !== i) }, 'point')}>Remove</button></div>)}<button class="btn" disabled={!selectedHole.loop?.length} title={selectedHole.loop?.length ? 'Add a point between the last and first outline points' : 'Switch away from Polygon and back to create an outline'} onClick={() => { const lp = selectedHole.loop; if(!lp?.length)return; const a = lp.at(-1)!, b = lp[0]; patchHole({ loop: [...lp, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]] }, 'point'); }}>Add point</button></section>}
          {!selectedHole.recess && <Slider id="rim" label="Rolled rim depth" value={selectedHole.rim} min={0} max={0.08} step={0.001} unit="mm" scale={1000} onChange={(rim) => patchHole({ rim }, 'rim')} />}
          <label class="check"><input type="checkbox" checked={selectedHole.mirror} onChange={(e) => patchHole({ mirror: (e.target as HTMLInputElement).checked }, 'mirror')} /> Mirror to the other side</label>
          <div class="row-actions"><button class="btn" onClick={() => { const r = duplicateHole(design, selectedHole.id); designStore.commit(r.design); ui.patch({ selection: { kind: 'hole', id: r.id } }); }}>Duplicate</button><button class="btn danger" onClick={() => { designStore.commit(removeHole(design, selectedHole.id)); ui.patch({ selection: null }); }}>Delete</button></div>
          <span class="muted">Drag the outline in the 3D view to move it on the surface.</span>
        </div>
      )}

      <h3 class="sub">Doors and panel lines</h3>
      <ValuesPanel defs={bodyParamDefs} target={{ kind: 'body' }} id="panel-body-params" searchFrom={Infinity} filter={(d) => isPanelParam(d) && !(d.id === 'details.panelGap' && design.body.cuts.length > 0)} empty="No door or panel options in the body module yet." />
      <h3 class="sub">Grille and intake openings</h3>
      <ValuesPanel defs={bodyParamDefs} target={{ kind: 'body' }} id="panel-grille-params" filter={isGrilleParam} />
      <p class="muted">Select a panel and press Delete to remove it; removed panels remain restorable.</p>
    </div>
  );
}
