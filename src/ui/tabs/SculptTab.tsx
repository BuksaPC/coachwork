import { useState } from 'preact/hooks';
import { fairSurface } from '../../body/fairing';
import { BodyLines } from './BodyLines';
import { SelectMorph } from './SelectMorph';
import { bodyParamDefs, type BrushKind } from '../../body';
import { ValuesPanel } from '../components/ValuesPanel';
import { designStore, ui } from '../state/app';
import { useStore } from '../state/store';
import { setParamFocus } from '../viewport/param-region';

const BRUSHES: { id: BrushKind; label: string; help: string }[] = [
  { id: 'grab', label: 'Grab', help: 'Drag the surface along the pointer' },
  { id: 'smooth', label: 'Smooth', help: 'Relax bumps' },
  { id: 'inflate', label: 'Inflate', help: 'Push out along the normal (Alt: pull in)' },
  { id: 'flatten', label: 'Flatten', help: 'Level toward the average plane' },
  { id: 'crease', label: 'Crease', help: 'Cut a sharp line' },
  { id: 'pinch', label: 'Pinch', help: 'Pull points together' }
];

export function SculptTab() {
  const [fairTarget, setFairTarget] = useState('');
  const morphs = useStore(designStore.state, s => s.design.body.morphs ?? []);
  const b = useStore(ui, (s) => s.brush);
  const mode = useStore(ui, (s) => s.sculptMode);
  const cageSel = useStore(ui, (s) => s.cageSel);
  const axis = useStore(ui, (s) => s.axis);
  const sculptCount = useStore(designStore.state, (s) => Object.keys(s.design.body.sculpt.offsets).length);
  const activeFairTarget = morphs.some((m) => m.id === fairTarget) ? fairTarget : '';
  const set = (p: Partial<typeof b>) => ui.patch({ brush: { ...b, ...p } });
  return (
    <div class="stack sculpt-tools" data-testid="sculpt-tab">
      <div class="mode-seg sculpt-modes" role="radiogroup" aria-label="Sculpt mode" data-testid="sculpt-modes">
        {(['brush', 'cage', 'pillars', 'morph', 'lines'] as const).map((m) => (
          <button key={m} role="radio" aria-checked={mode === m} class={mode === m ? 'on' : ''} onClick={() => ui.patch({ sculptMode: m, axis: null, ...(m === 'lines' ? {} : { lineEdit: { ...ui.get().lineEdit, drawing: false } }) })}>
            {m === 'brush' ? 'Brush' : m === 'cage' ? 'Cage points' : m === 'pillars' ? 'Pillars' : m === 'morph' ? 'Select & Morph' : 'Lines'}
          </button>
        ))}
      </div>
      {mode === 'morph' && <SelectMorph />}
      {mode === 'lines' && <BodyLines />}
      {mode === 'cage' && (
        <div class="selected-box" data-testid="cage-tools">
          <span class="muted">{cageSel.length} point{cageSel.length === 1 ? '' : 's'} selected. Moves are applied as sculpt offsets.</span>
          <div class="row-actions">
            <span class="muted">Lock axis</span>
            <div class="seg small" role="radiogroup" aria-label="Axis lock">
              {(['x', 'y', 'z'] as const).map((a) => (
                <button key={a} role="radio" aria-checked={axis === a} class={axis === a ? 'on' : ''} onClick={() => ui.patch({ axis: axis === a ? null : a })}>
                  {a.toUpperCase()}
                </button>
              ))}
            </div>
            <button class="btn small" disabled={!cageSel.length} onClick={() => ui.patch({ cageSel: [], axis: null })}>Deselect</button>
          </div>
        </div>
      )}
      {mode === 'pillars' && (
        <div class="selected-box" data-testid="pillar-tools">
          <strong>Pillar handles</strong>
          <span class="muted">Drag the A/B/C/D handles in the view plane. X, Y and Z lock movement to an axis. Each drag is one undo step.</span>
          <div class="row-actions">
            <span class="muted">Lock axis</span>
            <div class="seg small" role="radiogroup" aria-label="Pillar axis lock">
              {(['x', 'y', 'z'] as const).map((a) => (
                <button key={a} role="radio" aria-label={`Pillar ${a.toUpperCase()}`} aria-checked={axis === a} class={axis === a ? 'on' : ''} onClick={() => ui.patch({ axis: axis === a ? null : a })}>{a.toUpperCase()}</button>
              ))}
            </div>
          </div>
        </div>
      )}
      {mode === 'brush' && (
        <section class="brush-types" aria-labelledby="brush-types-h" data-testid="brush-types">
          <h3 class="sub" id="brush-types-h">Brush type</h3>
          <div class="brushes" role="radiogroup" aria-label="Brush">
            {BRUSHES.map((x) => (
              <button key={x.id} role="radio" aria-checked={b.kind === x.id} class={b.kind === x.id ? 'on' : ''} title={x.help} onClick={() => set({ kind: x.id })}>
                {x.label}
              </button>
            ))}
          </div>
          <span class="muted">{BRUSHES.find((x) => x.id === b.kind)?.help}</span>
        </section>
      )}
      {(mode === 'brush' || mode === 'cage') && (
        <section class="sculpt-card" aria-label="Brush settings" data-testid="brush-settings">
          <h3 class="sub">{mode === 'brush' ? 'Brush settings' : 'Selection settings'}</h3>
          <div class="param">
            <div class="param-head"><label class="param-label" for="br-r">Radius (cm)</label></div>
            <div class="num">
              <input id="br-r" class="slider" type="range" min={0.04} max={1.2} step={0.01} value={b.radius} onInput={(e) => set({ radius: +(e.target as HTMLInputElement).value })} />
              <span class="numeric mono ro">{(b.radius * 100).toFixed(0)}</span><span class="unit mono">cm</span>
            </div>
          </div>
          {mode === 'brush' && <div class="param">
            <div class="param-head"><label class="param-label" for="br-s">Strength</label></div>
            <div class="num">
              <input id="br-s" class="slider" type="range" min={0.02} max={1} step={0.01} value={b.strength} onInput={(e) => set({ strength: +(e.target as HTMLInputElement).value })} />
              <span class="numeric mono ro">{Math.round(b.strength * 100)}</span><span class="unit mono">%</span>
            </div>
          </div>}
          <label class="check"><input type="checkbox" checked={b.symmetric} onChange={(e) => set({ symmetric: (e.target as HTMLInputElement).checked })} /> Symmetry (mirror left and right)</label>
          {mode === 'brush' && <label class="check"><input type="checkbox" checked={b.invert} onChange={(e) => set({ invert: (e.target as HTMLInputElement).checked })} /> Invert (or hold Alt)</label>}
        </section>
      )}
      {(mode === 'pillars' || mode === 'morph') && <label class="check"><input type="checkbox" checked={b.symmetric} onChange={(e) => set({ symmetric: (e.target as HTMLInputElement).checked })} /> Symmetry (mirror left and right)</label>}
      {mode === 'pillars' && (
        <>
          <h3 class="sub">Pillar parameters</h3>
          <ValuesPanel defs={bodyParamDefs} target={{ kind: 'body' }} id="pillar-params" filter={(d) => /pillar/i.test(`${d.id} ${d.label} ${d.group}`)} empty="No pillar sliders are exposed by this body." />
        </>
      )}
      {(mode === 'brush' || mode === 'cage') && (
        <div class="row-actions sculpt-clear" onPointerEnter={() => setParamFocus('sculpt:clear')} onPointerLeave={() => setParamFocus(null)}>
          <button class="btn" disabled={sculptCount === 0} title={sculptCount === 0 ? "Nothing to clear: sculpt the body first" : "Remove all sculpt offsets"} onClick={() => designStore.update((d) => ({ ...d, body: { ...d.body, sculpt: { topology: d.body.sculpt.topology, offsets: {} } } }))}>
            Clear sculpt
          </button>
          <span class="muted">{sculptCount ? `${sculptCount} edited points` : 'No sculpting yet'}</span>
        </div>
      )}
      <details class="sculpt-advanced" data-testid="sculpt-advanced" onPointerEnter={() => setParamFocus('sculpt:fair')} onPointerLeave={() => setParamFocus(null)}>
        <summary>Advanced: fair surface</summary>
        <section class="stack" aria-label="Fair surface">
          <label class="field"><span>Layer</span><select value={activeFairTarget} onChange={e => setFairTarget(e.currentTarget.value)}>
            <option value="">Base sculpt</option>
            {morphs.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select></label>
          <ValuesPanel defs={bodyParamDefs} target={{ kind: 'body' }} id="surface-fair" highlight={false} filter={d => d.id === 'surface.fairStrength'} />
          <button class="btn" data-testid="fair-surface" onClick={() => designStore.update(d => fairSurface(d, Number(d.body.values['surface.fairStrength'] ?? 0.5), activeFairTarget || undefined))}>Fair surface</button>
          <span class="muted">Remove displacement waviness; hold creases and character lines. One undo step per pass.</span>
        </section>
      </details>
      <p class="muted">Sculpting sits on top of the body sliders, so it follows when you change wheelbase or width.</p>
    </div>
  );
}
