import { useState } from 'preact/hooks';
import { designStore } from '../state/app';
import { applyPanelLines, resetPanels } from '../state/blueprint-ops';
import { useStore } from '../state/store';
import { helpFor } from '../help-text';

const Hint = ({ id }: { id: string }) => {
  const t = helpFor({ id } as never);
  return t ? <span class="muted" title={`${t.what}${t.typical ? ` Typical: ${t.typical}` : ''}${t.effect ? ` ${t.effect}` : ''}`}> (i)</span> : null;
};

/** Apply / reset buttons for the panel-line curves of the Blueprint tab. */
export function PanelLinesBar() {
  const lines = useStore(designStore.state, (s) => s.design.body.blueprint?.panelLines);
  const hasCuts = useStore(designStore.state, (s) => s.design.body.cuts.length > 0);
  const [msg, setMsg] = useState<{ text: string; warn: boolean } | null>(null);
  if (!lines?.length) return null;
  return (
    <div class="stack" data-testid="panel-lines-bar">
      <span class="field-label">Panel lines<Hint id="blueprint.panelLines" /></span>
      <div class="row-actions wrap">
        <button class="btn primary" data-testid="apply-panel-lines" title="Project the panel lines onto the body and store them as the panel cuts"
          onClick={() => { let out: ReturnType<typeof applyPanelLines> | null = null; designStore.update((d) => { out = applyPanelLines(d); return out.design; }); const o = out as ReturnType<typeof applyPanelLines> | null; if (o) setMsg({ text: `${o.applied.length ? `Applied: ${o.applied.join(', ')}.` : 'Nothing applied.'}${o.warnings.length ? ' ' + o.warnings.join(' ') : ''}`, warn: o.warnings.length > 0 || !o.applied.length }); }}>Apply panel lines<Hint id="blueprint.applyPanelLines" /></button>
        <button class="btn" disabled={!hasCuts} onClick={() => { designStore.update((d) => resetPanels(d)); setMsg({ text: 'Template panels restored.', warn: false }); }}>Use template panels<Hint id="blueprint.templatePanels" /></button>
      </div>
      {msg && <p class={msg.warn ? 'warn-text' : 'muted'} role="status" data-testid="panel-lines-info">{msg.text}</p>}
    </div>
  );
};
