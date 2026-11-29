import { useState } from 'preact/hooks';
import { activeTrimId, addTrim, BASE_TRIM, deleteTrim, duplicateTrim, overriddenSections, renameTrim, sharedOverrides, resetTrimSection, setActiveTrim, trimList, TRIM_SECTION_LABEL, type TrimSection } from '../../core/trims';
import { designStore, type TabId } from '../state/app';
import { useStore } from '../state/store';

const SUGGESTED = ['Sport', 'Luxury', 'Track', 'Touring', 'Economy', 'Base GT'];

/** Compact trim switcher for the top bar: select + add / duplicate / rename / delete. */
export function TrimBar() {
  const raw = useStore(designStore.state, () => designStore.raw);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const trims = trimList(raw);
  const active = activeTrimId(raw);
  const cur = trims.find((t) => t.id === active)!;
  const raw$ = (fn: (d: typeof raw) => typeof raw) => { designStore.updateRaw(fn); setConfirm(false); };
  const add = () => raw$((d) => addTrim(d, SUGGESTED.find((n) => !trimList(d).some((t) => t.name === n)) ?? `Trim ${trimList(d).length + 1}`));
  const commitRename = (v: string) => { raw$((d) => renameTrim(d, active, v)); setRenaming(null); };
  return (
    <div class="trimbar" role="group" aria-label="Trims" data-testid="trim-bar">
      {renaming !== null ? (
        <input
          class="trim-rename"
          aria-label="Trim name"
          data-testid="trim-rename"
          value={renaming}
          maxLength={40}
          autoFocus
          onInput={(e) => setRenaming((e.target as HTMLInputElement).value)}
          onKeyDown={(e) => { if (e.key === 'Enter') commitRename(renaming); else if (e.key === 'Escape') setRenaming(null); }}
          onBlur={() => commitRename(renaming)}
        />
      ) : (
        <select
          class="trim-select"
          aria-label="Trim"
          data-testid="trim-select"
          title="Trim being edited. Edits to engine, drivetrain, chassis, wheels, interior, quality and fixtures apply to this trim only."
          value={active}
          onChange={(e) => raw$((d) => setActiveTrim(d, (e.target as HTMLSelectElement).value))}
        >
          {trims.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      )}
      <button class="btn icon" onClick={add} title="Add a trim (starts identical to the base)" aria-label="Add trim" data-testid="trim-add">+</button>
      <button class="btn icon" onClick={() => raw$((d) => duplicateTrim(d, active))} title="Duplicate this trim" aria-label="Duplicate trim" data-testid="trim-dup">⧉</button>
      <button class="btn icon" onClick={() => setRenaming(cur.name)} title="Rename this trim" aria-label="Rename trim" data-testid="trim-rename-btn">✎</button>
      {active !== BASE_TRIM && (
        <button
          class={`btn icon ${confirm ? 'danger' : ''}`}
          onClick={() => (confirm ? raw$((d) => deleteTrim(d, active)) : setConfirm(true))}
          onBlur={() => setConfirm(false)}
          title={confirm ? 'Click again to delete this trim and its overrides' : 'Delete this trim'}
          aria-label={confirm ? 'Confirm delete trim' : 'Delete trim'}
          data-testid="trim-del"
        >{confirm ? '?' : '×'}</button>
      )}
    </div>
  );
}

const TAB_SECTION: Partial<Record<TabId, TrimSection>> = { wheels: 'wheels', chassis: 'chassis', engine: 'engine', drivetrain: 'drivetrain', interior: 'interior', fixtures: 'fixtures', summary: 'quality' };

/** Shown above a tab while a non-base trim is active: whether this section is overridden, with a reset-to-base action. */
export function TrimNotice({ tab }: { tab: TabId }) {
  const raw = useStore(designStore.state, () => designStore.raw);
  const active = activeTrimId(raw);
  const section = TAB_SECTION[tab];
  if (active === BASE_TRIM || !section) return null;
  const name = trimList(raw).find((t) => t.id === active)?.name ?? active;
  const over = overriddenSections(raw, active).includes(section);
  const shared = sharedOverrides(raw, active).find((x) => x.section === section);
  return (
    <div class={`trim-notice ${over ? 'over' : ''}`} data-testid="trim-notice">
      {over ? (
        <>
          <span class="trim-dot" aria-hidden="true" />
          <span><strong>Overridden</strong> in {name}: {TRIM_SECTION_LABEL[section].toLowerCase()} differs from the base.</span>
          {shared && <span class="trim-shared" data-testid="trim-shared" title={`No BeamNG tuning variable: ${shared.keys.join(', ')}`}>Affects analysis only; BeamNG uses the base for {shared.keys.length > 1 ? 'some of these' : 'this'}.</span>}
          <button class="btn" data-testid="trim-reset" onClick={() => designStore.updateRaw((d) => resetTrimSection(d, active, section))}>Reset to base</button>
        </>
      ) : (
        <span class="muted">Editing {TRIM_SECTION_LABEL[section].toLowerCase()} here changes only the {name} trim.</span>
      )}
    </div>
  );
}
