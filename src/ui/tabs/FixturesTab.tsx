import { useState } from 'preact/hooks';
import { FIXTURE_TYPES } from '../../parts';
import { ValuesPanel } from '../components/ValuesPanel';
import { designStore, ui } from '../state/app';
import { addFixture, duplicateFixture, removeFixture, withFixture } from '../state/design-ops';
import { useStore } from '../state/store';

function Slider({ label, value, min, max, step, unit, onChange, scale = 1, id }: { label: string; value: number; min: number; max: number; step: number; unit: string; onChange(v: number): void; scale?: number; id: string }) {
  return (
    <div class="param" data-param={id}>
      <div class="param-head"><label class="param-label" for={`f-${id}`}>{label}</label></div>
      <div class="num">
        <input id={`f-${id}`} class="slider" type="range" {...{ min, max, step, value }} onInput={(e) => onChange(+(e.target as HTMLInputElement).value)} onChange={() => designStore.endCoalesce()} />
        <span class="numeric mono ro">{(value * scale).toFixed(step * scale < 1 ? 2 : 0)}</span>
        <span class="unit mono">{unit}</span>
      </div>
    </div>
  );
}

export function FixturesTab() {
  const design = useStore(designStore.state, (s) => s.design);
  const sel = useStore(ui, (s) => s.selection);
  const place = useStore(ui, (s) => s.placeMode);
  const [q, setQ] = useState('');
  const selected = sel?.kind === 'fixture' ? design.fixtures.find((f) => f.id === sel.id) : undefined;
  const type = selected ? FIXTURE_TYPES.find((t) => t.id === selected.type) : undefined;

  const cats: Record<string, typeof FIXTURE_TYPES> = {};
  for (const t of FIXTURE_TYPES) if (`${t.label} ${t.category}`.toLowerCase().includes(q.toLowerCase())) (cats[t.category] ??= []).push(t);

  const add = (t: (typeof FIXTURE_TYPES)[number]) => {
    const r = addFixture(design, t);
    designStore.commit(r.design);
    ui.patch({ selection: { kind: 'fixture', id: r.id } });
  };
  const patch = (p: Parameters<typeof withFixture>[2], key?: string) => selected && designStore.update((d) => withFixture(d, selected.id, p), key ? `${key}:${selected.id}` : undefined);

  return (
    <div class="stack" data-testid="fixtures-tab">
      <h3 class="sub">Catalogue</h3>
      {FIXTURE_TYPES.length === 0 ? (
        <div class="empty">The parts module has no fixture types yet.</div>
      ) : (
        <>
          <input class="search" type="search" placeholder="Search fixtures" aria-label="Search fixtures" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
          {Object.entries(cats).map(([cat, items]) => (
            <div key={cat} class="cat">
              <div class="cat-name">{cat}</div>
              <div class="chips">
                {items.map((t) => (
                  <button key={t.id} class="chip" data-testid={`add-${t.id}`} onClick={() => add(t)} title={`Add ${t.label}`}>
                    + {t.label}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </>
      )}
      <h3 class="sub">On this car ({design.fixtures.length})</h3>
      {design.fixtures.length === 0 && <div class="empty">Nothing added yet.</div>}
      <ul class="list" data-testid="fixture-list">
        {design.fixtures.map((f) => (
          <li key={f.id} class={selected?.id === f.id ? 'sel' : ''}>
            <button class="list-main" onClick={() => ui.patch({ selection: { kind: 'fixture', id: f.id } })}>
              <span class="name">{FIXTURE_TYPES.find((t) => t.id === f.type)?.label ?? f.type}</span>
              <span class="muted mono">{f.id}</span>
            </button>
          </li>
        ))}
      </ul>
      {selected && (
        <div class="selected-box" data-testid="fixture-editor">
          <div class="row-actions">
            <button class={`btn ${place ? 'primary' : ''}`} aria-pressed={place} onClick={() => ui.patch({ placeMode: !place })}>
              {place ? 'Placing: click the body' : 'Place on body'}
            </button>
            <button class="btn" onClick={() => { const r = duplicateFixture(design, selected.id); designStore.commit(r.design); ui.patch({ selection: { kind: 'fixture', id: r.id } }); }}>Duplicate</button>
            <button class="btn danger" onClick={() => { designStore.commit(removeFixture(design, selected.id)); ui.patch({ selection: null }); }}>Delete</button>
          </div>
          <label class="check"><input type="checkbox" checked={selected.mirror} disabled={type ? !type.mirrorable : false} onChange={(e) => patch({ mirror: (e.target as HTMLInputElement).checked })} /> Mirror to the other side</label>
          <Slider id="u" label="Position along car" value={selected.anchor.u} min={0} max={1} step={0.002} unit="%" scale={100} onChange={(u) => patch({ anchor: { ...selected.anchor, u } }, 'fx-u')} />
          <Slider id="v" label="Position around body" value={selected.anchor.v} min={0} max={1} step={0.002} unit="%" scale={100} onChange={(v) => patch({ anchor: { ...selected.anchor, v } }, 'fx-v')} />
          <Slider id="offset" label="Offset from surface" value={selected.offset} min={-0.1} max={0.3} step={0.002} unit="mm" scale={1000} onChange={(offset) => patch({ offset }, 'fx-o')} />
          <Slider id="rotation" label="Rotation" value={selected.rotation} min={-180} max={180} step={1} unit="°" onChange={(rotation) => patch({ rotation }, 'fx-r')} />
          {(['X', 'Y', 'Z'] as const).map((axis, i) => (
            <Slider key={axis} id={`scale${axis}`} label={`Scale ${axis}`} value={selected.scale[i]} min={0.2} max={3} step={0.01} unit="x"
              onChange={(s) => patch({ scale: selected.scale.map((x, k) => (k === i ? s : x)) as [number, number, number] }, `fx-s${i}`)} />
          ))}
          {type && <ValuesPanel defs={type.paramDefs} target={{ kind: 'fixture', id: selected.id }} id="fixture-params" />}
        </div>
      )}
    </div>
  );
}
