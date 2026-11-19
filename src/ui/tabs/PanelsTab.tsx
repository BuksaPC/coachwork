import { bodyParamDefs } from '../../body';
import type { HingeKind } from '../../core/design';
import { ValuesPanel } from '../components/ValuesPanel';
import { buildStore, designStore, ui } from '../state/app';
import { effectiveCuts, withCut } from '../state/design-ops';
import { useStore } from '../state/store';

const HINGES: HingeKind[] = ['front', 'rear', 'top', 'bottom', 'gullwing', 'scissor', 'none'];

export function PanelsTab() {
  const car = useStore(buildStore, (s) => s.car);
  const design = useStore(designStore.state, (s) => s.design);
  const sel = useStore(ui, (s) => s.selection);
  const cuts = effectiveCuts(design);
  const panels = car?.body.panels ?? [];
  const rows = cuts.length
    ? cuts.map((c) => ({ id: c.id, label: `${c.kind} ${c.side}`, cut: c, info: panels.find((p) => p.id === c.id) }))
    : panels.map((p) => ({ id: p.id, label: `${p.kind} ${p.side}`, cut: null, info: p }));
  const select = (id: string) => ui.patch({ selection: { kind: 'panel', id } });
  const allGap = cuts.length ? cuts[0].gap : 0.004;
  return (
    <div class="stack" data-testid="panels-tab">
      <h3 class="sub">Panels ({rows.length})</h3>
      {rows.length === 0 && <div class="empty">No separate panels yet. The body module will list doors, hood and trunk here.</div>}
      <ul class="list">
        {rows.map((r) => (
          <li key={r.id} class={sel?.kind === 'panel' && sel.id === r.id ? 'sel' : ''}>
            <button class="list-main" onClick={() => select(r.id)}>
              <span class="name">{r.id}</span>
              <span class="muted">{r.label}</span>
            </button>
            <select
              aria-label={`Hinge for ${r.id}`}
              value={r.cut?.hinge ?? r.info?.hinge ?? 'none'}
              disabled={!r.cut}
              onChange={(e) => designStore.update((d) => withCut(d, r.id, { hinge: (e.target as HTMLSelectElement).value as HingeKind }))}
            >
              {(r.cut ? HINGES : [r.info?.hinge ?? 'none']).map((h) => (
                <option key={h} value={h}>
                  {h}
                </option>
              ))}
            </select>
          </li>
        ))}
      </ul>
      {cuts.length > 0 && (
        <div class="param">
          <div class="param-head"><label class="param-label" for="gap-all">Panel gap</label></div>
          <div class="num">
            <input id="gap-all" class="slider" type="range" min={0} max={0.03} step={0.0005} value={allGap}
              onInput={(e) => {
                const g = +(e.target as HTMLInputElement).value;
                designStore.update((d) => ({ ...d, body: { ...d.body, cuts: effectiveCuts(d).map((c) => ({ ...c, gap: g })) } }), 'gap:all');
              }}
              onChange={() => designStore.endCoalesce()} />
            <span class="numeric mono ro">{(allGap * 1000).toFixed(1)}</span><span class="unit mono">mm</span>
          </div>
        </div>
      )}
      <h3 class="sub">Door count and panel options</h3>
      <ValuesPanel defs={bodyParamDefs} target={{ kind: 'body' }} id="panel-body-params" filter={(d) => /door|panel|gap|hood|trunk|hatch/i.test(`${d.id} ${d.label} ${d.group}`)} empty="No door or panel options in the body module yet." />
      <p class="muted">Dragging cut-line points on the surface is not available yet.</p>
    </div>
  );
}
