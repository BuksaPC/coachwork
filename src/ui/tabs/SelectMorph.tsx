import { useState } from 'preact/hooks';
import { buildShape, SCULPT_LEVEL, TOPOLOGY } from '../../body/build';
import { FEATURES, editSelection, selectionDomain, selectionRing, smartSelect, snapToFeature, CREASE_MODES, type CreaseMode, type Feature, type FalloffCurve } from '../../body/select-morph';
import { saveMorph } from '../../body/sculpt-layers';
import { buildStore, designStore, notify, ui } from '../state/app';
import { applyNumericMorph } from '../state/morph-ops';
import { useStore } from '../state/store';
import { HELP_TEXT } from '../help-text';
import { humanizeIdentifier } from '../components/display-labels';

const tip = (id: string) => HELP_TEXT[id]?.what;

export function SelectMorph() {
  const st = useStore(ui), d = useStore(designStore.state, (s) => s.design), m = st.morph;
  const warnings = useStore(buildStore, (s) => s.car?.body.warnings ?? []);
  const [feature, setFeature] = useState<Feature>('front arch lip');
  const [side, setSide] = useState<'L' | 'R' | 'C'>('L');
  const [name, setName] = useState('My selection');
  const [amount, setAmount] = useState('30');
  const patch = (p: Partial<typeof m>) => ui.patch({ morph: { ...ui.get().morph, ...p } });
  const shape = () => buildShape(designStore.design, SCULPT_LEVEL);
  const selectionOp = (op: string) => {
    const g = shape().grid;
    const selected = new Set(m.ids);
    const ids = op === 'Clear' ? [] : op === 'Invert' ? selectionDomain(g, m.coarse).filter((i) => !selected.has(i)) : selectionRing(g, m.ids, op === 'Shrink', m.coarse);
    patch({ ids });
  };
  const value = (e: Event) => +(e.target as HTMLInputElement).value;
  const select = (ids: number[], e: MouseEvent) => patch({ ids: editSelection(ui.get().morph.ids, ids, e.ctrlKey || e.metaKey ? 'subtract' : e.shiftKey ? 'add' : 'replace') });
  return <div class="selected-box morph-tools" data-testid="select-morph-tools">
    <strong>Select &amp; Morph <span class="muted">· {m.ids.length} selected</span></strong>
    <div class="seg small" role="radiogroup" aria-label="Selection tool">
      {(['paint', 'box', 'lasso'] as const).map((tool) => <button class={m.tool === tool ? 'on' : ''} role="radio" aria-checked={m.tool === tool} onClick={() => patch({ tool })}>{tool === 'paint' ? 'Paint selection' : humanizeIdentifier(tool)}</button>)}
    </div>
    <label class="check"><input type="checkbox" checked={m.coarse} onChange={() => patch({ coarse: !m.coarse, ids: [] })} />Cage points (coarse)</label>
    <label class="param-label" for="selection-radius">Paint radius · {m.radius} px</label>
    <input id="selection-radius" class="slider" type="range" min="5" max="120" value={m.radius} onInput={(e) => patch({ radius: value(e) })} />
    <div class="row-actions">{['Grow', 'Shrink', 'Invert', 'Clear'].map((op) => <button class="btn small" onClick={() => selectionOp(op)}>{op}</button>)}</div>
    <div class="morph-row">
      <select aria-label="Feature" value={feature} onChange={(e) => setFeature((e.target as HTMLSelectElement).value as Feature)}>{FEATURES.map((f) => <option value={f}>{humanizeIdentifier(f)}</option>)}</select>
      <select aria-label="Feature side" value={side} onChange={(e) => setSide((e.target as HTMLSelectElement).value as typeof side)}><option value="L">Left</option><option value="R">Right</option><option value="C">Left + right</option></select>
      <button class="btn small" onClick={(e) => select(smartSelect(shape().grid, feature, side, m.coarse, Number(d.body.values['cabin.bPillar'] ?? 0.55)), e)}>Select</button>
    </div>
    <div class="morph-row"><button class="btn small" title={tip('morph.snapFeature')} disabled={!m.ids.length} onClick={() => patch({ ids: snapToFeature(shape().grid, m.ids, side, Number(d.body.values['cabin.bPillar'] ?? 0.55)) })}>Snap to nearest feature</button></div>
    <label class="param-label" for="morph-falloff">Soft falloff · {(m.falloff * 100).toFixed(0)} cm</label>
    <input id="morph-falloff" class="slider" type="range" min="0" max="1.5" step="0.01" value={m.falloff} onInput={(e) => patch({ falloff: value(e) })} />
    <select aria-label="Falloff curve" value={m.curve} onChange={(e) => patch({ curve: (e.target as HTMLSelectElement).value as FalloffCurve })}>{['smooth', 'linear', 'sharp', 'constant'].map((c) => <option value={c}>{humanizeIdentifier(c)}</option>)}</select>
    <select aria-label="Crease handling" title={tip('morph.creases')} value={m.creases ?? 'ignore'} onChange={(e) => patch({ creases: (e.target as HTMLSelectElement).value as CreaseMode })}>{CREASE_MODES.map((c) => <option value={c}>{c === 'stop' ? 'Stop at creases' : c === 'carry' ? 'Carry creases' : 'Ignore creases'}</option>)}</select>
    <label class="check" title={tip('morph.clamp')}><input type="checkbox" checked={m.clamp ?? false} onChange={() => patch({ clamp: !(m.clamp ?? false) })} />Prevent folds (clamp)</label>
    <div class="seg small" role="radiogroup" aria-label="Morph transform">
      {(['translate', 'rotate', 'scale', 'normal'] as const).map((kind) => <button class={m.transform === kind ? 'on' : ''} role="radio" aria-checked={m.transform === kind} onClick={() => patch({ transform: kind })}>{kind === 'normal' ? 'Surface normal' : humanizeIdentifier(kind)}</button>)}
    </div>
    <div class="row-actions"><span class="muted">Axis</span><div class="seg small">{(['x', 'y', 'z'] as const).map((axis) => <button aria-pressed={st.axis === axis} class={st.axis === axis ? 'on' : ''} onClick={() => ui.patch({ axis: st.axis === axis ? null : axis })}>{axis.toUpperCase()}</button>)}</div></div>
    <div class="morph-row">
      <input class="numeric mono" aria-label="Morph amount" type="number" step={1} value={amount} onInput={(e) => setAmount(e.currentTarget.value)} />
      <span class="muted">{m.transform === 'rotate' ? '°' : m.transform === 'scale' ? '%' : 'mm'}</span>
      <button class="btn small" disabled={!m.ids.length || !Number.isFinite(Number(amount)) || amount.trim()===''} onClick={() => {
        const n=Number(amount); if(!Number.isFinite(n))return;
        const axis = st.axis ?? 'z', c = 'xyz'.indexOf(axis);
        const delta: [number, number, number] = m.transform === 'scale' ? [1, 1, 1] : [0, 0, 0];
        delta[c] = m.transform === 'rotate' ? n : m.transform === 'scale' ? 1 + n / 100 : n / 1000;
        if (m.transform === 'normal') delta[0] = n / 1000;
        applyNumericMorph({ kind: m.transform, delta, axis, symmetric: st.brush.symmetric });
      }}>Apply {m.transform === 'normal' ? 'normal' : (st.axis ?? 'z').toUpperCase()}</button>
    </div>
    <div class="morph-row"><input aria-label="Selection or morph name" type="text" maxLength={100} value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
      <button class="btn small" disabled={!m.ids.length || !name.trim()} onClick={() => designStore.update((d) => ({ ...d, body: { ...d.body, selections: [...(d.body.selections ?? []), { id: `sel_${Date.now()}`, name: name.trim(), topology: TOPOLOGY, indices: [...m.ids] }] } }))}>Save selection</button>
    </div>
    {(d.body.selections ?? []).map((sel) => <div class="morph-row"><button class="btn small grow" disabled={sel.topology !== TOPOLOGY} onClick={(e) => { patch({ coarse: false }); select(sel.indices, e); }}>{sel.name} · {sel.indices.length}</button><button class="btn small" aria-label={`Delete selection ${sel.name}`} onClick={() => designStore.update((d) => ({ ...d, body: { ...d.body, selections: d.body.selections?.filter((x) => x.id !== sel.id) } }))}>×</button></div>)}
    <button class="btn small" disabled={!name.trim() || !st.lastMorph || st.lastMorph.after !== d.body.sculpt} onClick={() => {
      if (!st.lastMorph || st.lastMorph.after !== d.body.sculpt) return;
      designStore.commit(saveMorph(d, st.lastMorph.before, name.trim(), `morph_${Date.now()}`));
      ui.patch({ lastMorph: null }); notify('Latest transform saved as a morph slider');
    }}>Save latest transform as slider</button>
    {(d.body.morphs ?? []).map((morph) => <div class="morph-slider">
      <label for={`slider-${morph.id}`}>{morph.name} <span class="mono muted">{morph.value.toFixed(2)}</span></label>
      <div class="morph-row"><input id={`slider-${morph.id}`} class="slider" type="range" min="-1" max="1" step="0.01" value={morph.value} onPointerDown={() => designStore.endCoalesce()} onPointerUp={() => designStore.endCoalesce()} onPointerCancel={() => designStore.endCoalesce()} onBlur={() => designStore.endCoalesce()} onInput={(e) => {
        const v = value(e); designStore.update((d) => ({ ...d, body: { ...d.body, morphs: d.body.morphs?.map((x) => x.id === morph.id ? { ...x, value: v } : x) } }), `morph-value:${morph.id}`);
      }} /><button class="btn small" aria-label={`Delete morph ${morph.name}`} onClick={() => designStore.update((d) => ({ ...d, body: { ...d.body, morphs: d.body.morphs?.filter((x) => x.id !== morph.id) } }))}>×</button></div>
    </div>)}
    {warnings.filter((w) => /sculpt|morph|intersect/i.test(w)).map((w) => <p class="muted" role="status">{w}</p>)}
    <p class="muted">Visible shell only. Shift adds; Ctrl/⌘ subtracts. Drag the gizmo to morph, not a selected point. Numeric moves default to Z. Right-drag orbits.</p>
  </div>;
}
