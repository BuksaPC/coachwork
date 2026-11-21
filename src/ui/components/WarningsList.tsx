import { goToSection, setTab, TABS } from '../state/app';
import { groupWarnings } from '../warnings';

/** All build warnings grouped by area, each group linking to the tab that can fix it. */
export function WarningsList({ warnings, onNavigate }: { warnings: string[]; onNavigate?(): void }) {
  if (warnings.length === 0) return <div class="warn-pop" data-testid="warnings-list"><p class="muted">No warnings.</p></div>;
  const groups = groupWarnings(warnings);
  return (
    <div class="warn-pop" data-testid="warnings-list" role="region" aria-label="Warnings">
      {groups.map((g) => (
        <section class="warn-group" key={g.area} data-testid={`warn-group-${g.tab}`}>
          <header>
            <h4>{g.area} <span class="dim">({g.items.length})</span></h4>
            <button class="btn small" onClick={() => { setTab(g.tab); onNavigate?.(); }}>Open {TABS.find((t) => t.id === g.tab)?.label} tab</button>
          </header>
          <ul>
            {g.items.map((w, i) => (
              <li key={i}>
                {/doesn't fit/.test(w) && g.tab === 'engine'
                  ? <button class="link" onClick={() => { goToSection('engine', 'engine-installation'); onNavigate?.(); }}>{w}</button>
                  : w}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
