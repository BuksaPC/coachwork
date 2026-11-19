import type { BrushKind } from '../../body';
import { designStore, ui } from '../state/app';
import { useStore } from '../state/store';

const BRUSHES: { id: BrushKind; label: string; help: string }[] = [
  { id: 'grab', label: 'Grab', help: 'Drag the surface along the pointer' },
  { id: 'smooth', label: 'Smooth', help: 'Relax bumps' },
  { id: 'inflate', label: 'Inflate', help: 'Push out along the normal (Alt: pull in)' },
  { id: 'flatten', label: 'Flatten', help: 'Level toward the average plane' },
  { id: 'crease', label: 'Crease', help: 'Cut a sharp line' },
  { id: 'pinch', label: 'Pinch', help: 'Pull points together' }
];

export function SculptTab() {
  const b = useStore(ui, (s) => s.brush);
  const mode = useStore(ui, (s) => s.sculptMode);
  const cageSel = useStore(ui, (s) => s.cageSel);
  const axis = useStore(ui, (s) => s.axis);
  const sculptCount = useStore(designStore.state, (s) => Object.keys(s.design.body.sculpt.offsets).length);
  const set = (p: Partial<typeof b>) => ui.patch({ brush: { ...b, ...p } });
  return (
    <div class="stack" data-testid="sculpt-tab">
      <div class="seg" role="radiogroup" aria-label="Sculpt mode">
        {(['brush', 'cage'] as const).map((m) => (
          <button key={m} role="radio" aria-checked={mode === m} class={mode === m ? 'on' : ''} onClick={() => ui.patch({ sculptMode: m, axis: null })}>
            {m === 'brush' ? 'Brush' : 'Cage points'}
          </button>
        ))}
      </div>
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
      <div class="brushes" role="radiogroup" aria-label="Brush" hidden={mode === 'cage'}>
        {BRUSHES.map((x) => (
          <button key={x.id} role="radio" aria-checked={b.kind === x.id} class={b.kind === x.id ? 'on' : ''} title={x.help} onClick={() => set({ kind: x.id })}>
            {x.label}
          </button>
        ))}
      </div>
      <div class="param">
        <div class="param-head"><label class="param-label" for="br-r">Radius</label></div>
        <div class="num">
          <input id="br-r" class="slider" type="range" min={0.04} max={1.2} step={0.01} value={b.radius} onInput={(e) => set({ radius: +(e.target as HTMLInputElement).value })} />
          <span class="numeric mono ro">{(b.radius * 100).toFixed(0)}</span><span class="unit mono">cm</span>
        </div>
      </div>
      <div class="param">
        <div class="param-head"><label class="param-label" for="br-s">Strength</label></div>
        <div class="num">
          <input id="br-s" class="slider" type="range" min={0.02} max={1} step={0.01} value={b.strength} onInput={(e) => set({ strength: +(e.target as HTMLInputElement).value })} />
          <span class="numeric mono ro">{Math.round(b.strength * 100)}</span><span class="unit mono">%</span>
        </div>
      </div>
      <label class="check"><input type="checkbox" checked={b.symmetric} onChange={(e) => set({ symmetric: (e.target as HTMLInputElement).checked })} /> Symmetry (mirror left and right)</label>
      <label class="check"><input type="checkbox" checked={b.invert} onChange={(e) => set({ invert: (e.target as HTMLInputElement).checked })} /> Invert (or hold Alt)</label>
      <div class="row-actions">
        <button class="btn" disabled={sculptCount === 0} onClick={() => designStore.update((d) => ({ ...d, body: { ...d.body, sculpt: { topology: d.body.sculpt.topology, offsets: {} } } }))}>
          Clear sculpt
        </button>
        <span class="muted">{sculptCount ? `${sculptCount} edited points` : 'No sculpting yet'}</span>
      </div>
      <p class="muted">Sculpting sits on top of the body sliders, so it follows when you change wheelbase or width.</p>
    </div>
  );
}
