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

/** Button of the Blueprint tab that places / sizes the fixtures of the drawn opening outlines (headlamps, grille, plates ...). */
export function OpeningsBar() {
  const n = useStore(designStore.state, (s) => drawnOpenings(s.design).length);
  const [msg, setMsg] = useState<string[]>([]);
  if (!n) return null;
  return (
    <div class="stack" data-testid="openings-bar">
      <span class="field-label">Opening outlines<Hint id="blueprint.openings" /></span>
      <div class="row-actions wrap">
        <button class="btn primary" data-testid="update-openings" title="Create, place and size the fixtures that follow the opening outlines"
          onClick={() => { let res: OpeningResult[] = []; designStore.update((d) => { const o = syncOpenings(d); res = o.results; return o.design; }); setMsg(res.map(line)); }}>Update fixtures<Hint id="blueprint.updateOpenings" /></button>
      </div>
      {msg.length > 0 && <ul class="muted" role="status" data-testid="openings-info">{msg.map((m) => <li key={m}>{m}</li>)}</ul>}
    </div>
  );
};
