import { useState } from 'preact/hooks';
import { designStore } from '../state/app';
import { drawnOpenings, syncOpenings, type OpeningResult } from '../../body/blueprint-openings';
import { roleInfo } from '../../body/blueprint-roles';
import { useStore } from '../state/store';
import { helpFor } from '../help-text';

const Hint = ({ id }: { id: string }) => {
  const t = helpFor({ id } as never);
  return t ? <span class="muted" title={`${t.what}${t.typical ? ` Typical: ${t.typical}` : ''}${t.effect ? ` ${t.effect}` : ''}`}> (i)</span> : null;
};

const line = (r: OpeningResult) => `${roleInfo(r.role)?.short ?? r.role}: ${r.anchor ? `${r.created ? 'created' : r.adopted ? 'adopted' : 'updated'} ${r.fixtureId} (${(r.width * 1000).toFixed(0)} x ${(r.height * 1000).toFixed(0)} mm${r.mirror ? ', mirrored' : ''}, ${(r.miss * 1000).toFixed(0)} mm off)` : r.warnings.join(' ')}`;

/** Section of the Fixtures tab that places / sizes the fixtures of the drawn opening outlines (headlamps, grille, plates ...). */
export function OpeningsBar() {
  const n = useStore(designStore.state, (s) => (s.design.body.blueprint?.enabled ? drawnOpenings(s.design).length : 0));
  const [msg, setMsg] = useState<string[]>([]);
  const on = useStore(designStore.state, (s) => !!s.design.body.blueprint?.enabled);
  if (!n) return on ? <p class="muted" data-testid="openings-hint">Place from blueprint outlines: nothing drawn yet. Draw headlamp, grille or plate outlines in the Blueprint tab (line role picker, Details group) and they can be placed here.</p> : null;
  return (
    <div class="stack" data-testid="openings-bar">
      <h3 class="sub">Place from blueprint outlines<Hint id="blueprint.openings" /></h3>
      <div class="row-actions wrap">
        <button class="btn primary" data-testid="update-openings" title="Create, place and size the fixtures that follow the opening outlines"
          onClick={() => { let res: OpeningResult[] = []; designStore.update((d) => { const o = syncOpenings(d); res = o.results; return o.design; }); setMsg(res.map(line)); }}>Place / re-sync fixtures<Hint id="blueprint.updateOpenings" /></button>
      </div>
      {msg.length > 0 && <ul class="muted" role="status" data-testid="openings-info">{msg.map((m) => <li key={m}>{m}</li>)}</ul>}
    </div>
  );
};
