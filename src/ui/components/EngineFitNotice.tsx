import { buildStore, designStore, goToSection } from '../state/app';
import { useStore } from '../state/store';
import { engineFitNotice } from '../warnings';

/** Clickable notice shown when the active engine does not fit; opens the Engine tab's installation fixes. */
export function EngineFitNotice({ compact = false }: { compact?: boolean }) {
  const warnings = useStore(buildStore, (s) => s.car?.warnings);
  const name = useStore(designStore.state, (s) => { const d = s.design; return (d.engines.find((e) => e.id === d.activeEngine) ?? d.engines[0])?.name; });
  const n = engineFitNotice(warnings ?? [], name);
  if (!n) return null;
  return (
    <button class={`fit-notice ${compact ? 'compact' : ''}`} role="alert" title={n.full} data-testid={compact ? 'engine-fit-status' : 'engine-fit-notice'} onClick={() => goToSection('engine', 'engine-installation')}>
      <span class="badge warn">!</span>
      <span>{n.short}</span>
    </button>
  );
}
