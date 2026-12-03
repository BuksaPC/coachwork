import type { BodyLine } from '../../core/design';
import { LINE_PRESETS } from '../../body/lines';
import { designStore, ui } from '../state/app';
import { addBodyLine, withBodyLine } from '../state/line-ops';
import { useStore } from '../state/store';

export function BodyLines() {
  const lines = useStore(designStore.state, (s) => s.design.body.lines ?? []);
  const active = useStore(ui, (s) => s.lineEdit);
  const line = lines.find((l) => l.id === active.id);
  const add = (preset?: number) => {
    const r = addBodyLine(designStore.design, preset); designStore.commit(r.design);
    ui.patch({ lineEdit: { id: r.id, drawing: preset === undefined } });
  };
  const patch = (p: Partial<BodyLine>, key?: string) => line && designStore.update((d) => withBodyLine(d, line.id, p), key ? `line:${line.id}:${key}` : undefined);
  return <div class="stack" data-testid="body-lines">
    <p class="muted">Click points on the body surface to draw. Finish drawing, then drag the gold points to edit. Right-drag orbits. Lines follow body sliders and remain editable.</p>
    <div class="row-actions"><button class="btn primary" onClick={() => add()}>Draw new line</button>{line && <button class="btn" onClick={() => ui.patch({ lineEdit: { ...active, drawing: !active.drawing } })}>{active.drawing ? 'Finish drawing' : 'Add points'}</button>}</div>
    <label class="stack">Quick preset<select aria-label="Body line preset" value="" onChange={(e) => { const value = e.currentTarget.value; if (value !== '') add(+value); }}><option value="">Choose a line…</option>{LINE_PRESETS.map((p, i) => <option value={i}>{p.name}</option>)}</select></label>
    <div class="stack line-list" role="list" aria-label="Body lines">{lines.map((l) => <div class="row-actions" role="listitem" key={l.id}>
      <input type="checkbox" checked={l.visible} aria-label={`Show ${l.name}`} onChange={(e) => designStore.update((d) => withBodyLine(d, l.id, { visible: e.currentTarget.checked }))} />
      <button class={`btn line-name ${active.id === l.id ? 'primary' : ''}`} onClick={() => ui.patch({ lineEdit: { id: l.id, drawing: false } })}>{l.name} · {l.points.length} pts</button>
      <button class="btn small" aria-label={`Delete ${l.name}`} onClick={() => { designStore.update((d) => ({ ...d, body: { ...d.body, lines: d.body.lines?.filter((x) => x.id !== l.id) } })); if (active.id === l.id) ui.patch({ lineEdit: { id: null, drawing: false } }); }}>×</button>
    </div>)}</div>
    {line && <div class="stack selected-box">
      <label class="stack">Name<input aria-label="Line name" value={line.name} onInput={(e) => patch({ name: e.currentTarget.value }, 'name')} onBlur={() => designStore.endCoalesce()} /></label>
      <label class="stack">Type<select aria-label="Line type" value={line.type} onChange={(e) => patch({ type: e.currentTarget.value as BodyLine['type'] })}><option value="ridge">Crease ridge</option><option value="groove">Groove</option><option value="step">Step</option><option value="swage">Swage double-line</option></select></label>
      {([{ key: 'depth', label: 'Depth', scale: 1000, min: -100, max: 100, step: 1, unit: 'mm' }, { key: 'width', label: 'Width', scale: 1000, min: 20, max: 800, step: 5, unit: 'mm' }, { key: 'sharpness', label: 'Sharpness', scale: 1, min: 0, max: 1, step: 0.05, unit: 'factor' }, { key: 'falloff', label: 'Falloff', scale: 1, min: 0.2, max: 4, step: 0.1, unit: 'factor' }] as const).map((p) => <label class="stack" key={p.key}>{p.label}<div class="num"><input class="slider" aria-label={`Line ${p.label.toLowerCase()}`} type="range" min={p.min} max={p.max} step={p.step} value={line[p.key] * p.scale} onInput={(e) => patch({ [p.key]: e.currentTarget.valueAsNumber / p.scale }, p.key)} onChange={() => designStore.endCoalesce()} /><input class="numeric mono" aria-label={`Line ${p.label.toLowerCase()} value`} type="number" min={p.min} max={p.max} step={p.step} value={+(line[p.key] * p.scale).toFixed(2)} onChange={(e) => { const v = e.currentTarget.valueAsNumber; if (Number.isFinite(v)) patch({ [p.key]: Math.min(p.max, Math.max(p.min, v)) / p.scale }); }} /><span class="unit mono">{p.unit}</span></div></label>)}
      <label class="check"><input type="checkbox" aria-label="Crisp line profile" checked={line.profile === 'crisp'} onChange={(e) => patch({ profile: e.currentTarget.checked ? 'crisp' : 'legacy' })} />Crisp profile (fine export)</label>
      <label class="check"><input type="checkbox" checked={line.mirror} onChange={(e) => patch({ mirror: e.currentTarget.checked })} />Mirror L/R</label>
      <p class="muted">Positive ridge depth raises the skin; groove lowers it. Negative depth reverses the effect. Minimum width is 20 mm; very fine details are limited by the surface grid.</p>
      <div class="stack" aria-label="Line points">{line.points.map((point, i) => <div class="row-actions" key={i}><span class="mono">{i + 1}</span>{([0, 1] as const).map((axis) => <input class="numeric mono" type="number" aria-label={`Point ${i + 1} ${axis === 0 ? 'u' : 'v'}`} min="0" max="1" step="0.005" value={+point[axis].toFixed(4)} onChange={(e) => { const value = e.currentTarget.valueAsNumber; if (!Number.isFinite(value)) return; patch({ points: line.points.map((p, k) => k === i ? p.map((v, a) => a === axis ? Math.min(1, Math.max(0, value)) : v) as [number, number] : p) }); }} />)}<button class="btn small" aria-label={`Delete point ${i + 1}`} onClick={() => patch({ points: line.points.filter((_, k) => k !== i) })}>×</button></div>)}</div>
    </div>}
  </div>;
}
