import { useMemo, useState } from 'preact/hooks';
import { BodyGallery } from '../components/BodyGallery';
import { EngineFitNotice } from '../components/EngineFitNotice';
import { RealismBadge } from '../components/RealismBadge';
import { ValuesPanel } from '../components/ValuesPanel';
import { BODY_TYPES, ERA_DEFS, applyEraStyle, bodyParamDefs, eraOf } from '../../body';
import { designStore, ui } from '../state/app';
import { changeBodyType } from '../state/design-ops';
import { useStore } from '../state/store';
import { BODY_SECTIONS, sectionDefs, sectionOf } from './body-sections';

const ERA_LABEL: Record<string, string> = { none: 'As preset', modern: 'Modern', '70s': '1970s', '90s': '1990s' };

export function BodyTab() {
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState('size');
  const [query, setQuery] = useState('');
  const template = useStore(designStore.state, (s) => s.design.body.template);
  const design = useStore(designStore.state, (s) => s.design);
  const era = eraOf(design);
  const q = query.trim().toLowerCase();
  const defs = useMemo(() => (q ? bodyParamDefs.filter((d) => sectionOf(d) !== null && `${d.label} ${d.group} ${d.id}`.toLowerCase().includes(q)) : sectionDefs(bodyParamDefs, section)), [q, section]);
  const current = BODY_SECTIONS.find((s) => s.id === section)!;
  return <div class="stack body-tab" data-testid="body-tab"><EngineFitNotice />
    <div class="row-actions wrap"><button class="btn primary" data-testid="change-body-type" onClick={() => setOpen(true)}>Body type: {BODY_TYPES.find((b) => b.id === template)?.label ?? template}</button><RealismBadge design={design} /></div>
    <div class="row-actions wrap" role="group" aria-label="Era styles" data-testid="era-styles">
      <span class="muted">Era</span>
      {ERA_DEFS.map((e) => <button class={`chip preset${era === e.id ? ' on' : ''}`} key={e.id} title={e.label} aria-pressed={era === e.id} onClick={() => designStore.update((d) => applyEraStyle(d, e.id))}>{ERA_LABEL[e.id]}</button>)}
    </div>
    {open && <BodyGallery title="Change body type" current={template} confirmText="Body sliders, sculpt, lines, holes and panel edits will reset. Engine, wheels, chassis, paint and installed fixtures stay. You can undo this change." onClose={() => setOpen(false)} onChoose={(id) => {
      designStore.update((d) => changeBodyType(d, id)); ui.patch({ selection: null }); setOpen(false);
    }} />}
    <input class="search" type="search" placeholder="Search all body settings" aria-label="Search body settings" value={query} onInput={(e) => setQuery(e.currentTarget.value)} />
    {!q && <div class="section-tabs" role="tablist" aria-label="Body settings sections" data-testid="body-sections">
      {BODY_SECTIONS.map((s) => <button key={s.id} role="tab" aria-selected={section === s.id} class={section === s.id ? 'on' : ''} title={s.hint} onClick={() => setSection(s.id)}>{s.label}</button>)}
    </div>}
    {!q && <p class="muted section-hint">{current.hint}. Hover or drag a setting to see what it changes on the car.</p>}
    <ValuesPanel key={q ? 'search' : section} defs={defs} target={{ kind: 'body' }} id="body-params" searchFrom={Infinity} openFirst={q || section === 'size' ? Infinity : 2} empty="No body settings match." />
  </div>;
}
