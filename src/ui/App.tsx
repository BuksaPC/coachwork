import { useEffect, useRef, useState } from 'preact/hooks';
import { TrimBar, TrimNotice } from './components/TrimBar';
import { BodyGallery } from './components/BodyGallery';
import { Icon } from './components/icons';
import { EngineFitNotice } from './components/EngineFitNotice';
import { WarningsList } from './components/WarningsList';
import { BodyTab } from './tabs/BodyTab';
import { buildStore, designStore, downloadBlob, notify, requestView, setTab, startApp, TABS, ui, type TabId } from './state/app';
import { newCar, removeFixture, removeHole, setPanelRemoved } from './state/design-ops';
import { useStore } from './state/store';
import { Viewport } from './viewport/Viewport';
import { lazyPanel } from './lazy-panel';
import './styles.css';
import { hiddenInBlank, useBlankBuild } from './state/blueprint-blank';

// Body is the initial route and stays eager. Every other editor is fetched only when its
// tab is first opened, so engine simulation, export and blueprint code do not delay startup.
const SculptTab = lazyPanel(() => import('./tabs/SculptTab').then((m) => ({ default: m.SculptTab })));
const BlueprintTab = lazyPanel(() => import('./tabs/BlueprintTab').then((m) => ({ default: m.BlueprintTab })));
const PanelsTab = lazyPanel(() => import('./tabs/PanelsTab').then((m) => ({ default: m.PanelsTab })));
const FixturesTab = lazyPanel(() => import('./tabs/FixturesTab').then((m) => ({ default: m.FixturesTab })));
const WheelsTab = lazyPanel(() => import('./tabs/simple').then((m) => ({ default: m.WheelsTab })));
const ChassisTab = lazyPanel(() => import('./tabs/simple').then((m) => ({ default: m.ChassisTab })));
const EngineTab = lazyPanel(() => import('./tabs/EngineTab').then((m) => ({ default: m.EngineTab })));
const DrivetrainTab = lazyPanel(() => import('./tabs/DrivetrainTab').then((m) => ({ default: m.DrivetrainTab })));
const InteriorTab = lazyPanel(() => import('./tabs/simple').then((m) => ({ default: m.InteriorTab })));
const PaintTab = lazyPanel(() => import('./tabs/simple').then((m) => ({ default: m.PaintTab })));
const SummaryTab = lazyPanel(() => import('./tabs/SummaryTab').then((m) => ({ default: m.SummaryTab })));
const ExportTab = lazyPanel(() => import('./tabs/ExportTab').then((m) => ({ default: m.ExportTab })));

const TAB_VIEW: Record<TabId, () => preact.JSX.Element> = {
  body: BodyTab,
  sculpt: SculptTab,
  blueprint: BlueprintTab,
  panels: PanelsTab,
  fixtures: FixturesTab,
  wheels: WheelsTab,
  chassis: ChassisTab,
  engine: EngineTab,
  drivetrain: DrivetrainTab,
  interior: InteriorTab,
  paint: PaintTab,
  summary: SummaryTab,
  export: ExportTab
};
const WIDE: TabId[] = ['blueprint', 'engine', 'drivetrain', 'export', 'fixtures', 'chassis', 'summary'];

export function App() {
  useEffect(() => {
    startApp();
    return installShortcuts();
  }, []);
  const tab = useStore(ui, (s) => s.tab);
  const [panelWidth, setPanelWidth] = useState<number | null>(() => readPanelWidth());
  const View = TAB_VIEW[tab];
  const label = TABS.find((t) => t.id === tab)!.label;
  return (
    <div class="app" style={panelWidth === null ? undefined : `--panel-user-width: ${panelWidth}px`}>
      <TopBar />
      <nav class="rail" aria-label="Tools" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} role="tab" id={`tab-${t.id}`} aria-selected={t.id === tab} aria-controls="panel" class={t.id === tab ? 'on' : ''} onClick={() => setTab(t.id)} title={`${t.label} (${t.key})`}>
            <Icon name={t.id} />
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
      <main class="stage">
        <Banner />
        <Viewport />
        <Toast />
      </main>
      <aside class={`panel ${WIDE.includes(tab) ? 'wide' : ''}${tab === 'engine' || tab === 'chassis' ? ' xwide' : ''}`} id="panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
        <PanelResizeHandle width={panelWidth} onChange={setPanelWidth} />
        <h2 class="panel-title">{label}</h2>
        <div class="panel-body" key={tab}>
          <TrimNotice tab={tab} />
          <View />
        </div>
      </aside>
      <StatusBar />
    </div>
  );
}

const PANEL_WIDTH_KEY = 'coachwork.panel-width';

function readPanelWidth(): number | null {
  try {
    const value = Number(localStorage.getItem(PANEL_WIDTH_KEY));
    return Number.isFinite(value) && value >= 320 ? value : null;
  } catch {
    return null;
  }
}

function rememberPanelWidth(width: number) {
  try {
    localStorage.setItem(PANEL_WIDTH_KEY, String(Math.round(width)));
  } catch {
    // Storage can be disabled (for example in a private desktop shell).
  }
}

function clampPanelWidth(width: number) {
  return Math.max(320, Math.min(Math.floor(window.innerWidth * 0.5), width));
}

function PanelResizeHandle({ width, onChange }: { width: number | null; onChange: (width: number) => void }) {
  const active = useRef(false);
  const resize = (clientX: number) => onChange(clampPanelWidth(window.innerWidth - clientX));
  return (
    <div
      class="panel-resizer"
      role="separator"
      aria-label="Resize settings panel"
      aria-orientation="vertical"
      aria-valuemin={320}
      aria-valuemax={typeof window === 'undefined' ? 960 : Math.floor(window.innerWidth * 0.5)}
      aria-valuenow={width ?? undefined}
      tabIndex={0}
      onPointerDown={(e) => {
        if (window.innerWidth < 1200) return;
        active.current = true;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        resize(e.clientX);
      }}
      onPointerMove={(e) => { if (active.current) resize(e.clientX); }}
      onPointerUp={(e) => {
        if (!active.current) return;
        active.current = false;
        const next = clampPanelWidth(window.innerWidth - e.clientX);
        onChange(next);
        rememberPanelWidth(next);
      }}
      onPointerCancel={() => { active.current = false; }}
      onKeyDown={(e) => {
        if (window.innerWidth < 1200 || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
        e.preventDefault();
        const current = width ?? Math.min(470, window.innerWidth * 0.5);
        const next = clampPanelWidth(current + (e.key === 'ArrowLeft' ? 16 : -16));
        onChange(next);
        rememberPanelWidth(next);
      }}
    />
  );
}

function TopBar() {
  const design = useStore(designStore.state, (s) => s.design);
  const { canUndo, canRedo, dirty } = useStore(designStore.state, (s) => ({ canUndo: s.canUndo, canRedo: s.canRedo, dirty: s.dirty }), );
  const [menu, setMenu] = useState(false);
  const actionMenu = useRef<HTMLDetailsElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const save = () => {
    downloadBlob(JSON.stringify(designStore.raw, null, 2), `${designStore.design.meta.vehicleId}.coachwork.json`, 'application/json');
    designStore.markSaved();
    notify('Design saved.');
  };
  const open = async (f: File | undefined) => {
    if (!f) return;
    try {
      designStore.load(JSON.parse(await f.text()));
      ui.patch({ selection: null });
      notify(`Opened ${f.name}`);
    } catch (e) {
      notify(`Could not open the design: ${e instanceof Error ? e.message : e}`, 'error');
    }
  };
  const runMenuAction = (action: () => void) => {
    actionMenu.current?.removeAttribute('open');
    action();
  };
  (window as unknown as { __cwSave?: () => void }).__cwSave = save;
  return (
    <header class="topbar">
      <div class="brand"><span class="brand-mark" aria-hidden="true" />Coachwork</div>
      <input
        class="car-name"
        aria-label="Car name"
        value={design.meta.name}
        onInput={(e) => designStore.update((d) => ({ ...d, meta: { ...d.meta, name: (e.target as HTMLInputElement).value } }), 'meta:name')}
        onBlur={() => designStore.endCoalesce()}
      />
      <TrimBar />
      {dirty && <span class="dirty" title="Unsaved changes" aria-label="Unsaved changes" />}
      <button class="btn topbar-new" aria-haspopup="dialog" onClick={() => setMenu(true)}>New car</button>
      {menu && <BodyGallery title="New car" onClose={() => setMenu(false)} onChoose={(id) => { designStore.reset(newCar(id), true); ui.patch({ selection: null }); setMenu(false); }} />}
      <div class="spacer" />
      <div class="topbar-actions">
        <button class="btn icon" disabled={!canUndo} onClick={() => designStore.undo()} title="Undo (Ctrl+Z)" aria-label="Undo">↶</button>
        <button class="btn icon" disabled={!canRedo} onClick={() => designStore.redo()} title="Redo (Ctrl+Shift+Z)" aria-label="Redo">↷</button>
        <button class="btn" onClick={save} title="Save design (Ctrl+S)">Save design</button>
        <button class="btn" onClick={() => file.current?.click()}>Open design</button>
        <button class="btn primary" onClick={() => setTab('export')}>Export</button>
      </div>
      <details class="topbar-menu" ref={actionMenu}>
        <summary class="btn icon" aria-label="File and edit menu">•••</summary>
        <div class="menu topbar-menu-popover">
          <button onClick={() => runMenuAction(() => setMenu(true))}>New car</button>
          <button disabled={!canUndo} onClick={() => runMenuAction(() => designStore.undo())}>Undo</button>
          <button disabled={!canRedo} onClick={() => runMenuAction(() => designStore.redo())}>Redo</button>
          <button onClick={() => runMenuAction(save)}>Save design</button>
          <button onClick={() => runMenuAction(() => file.current?.click())}>Open design</button>
          <button onClick={() => runMenuAction(() => setTab('export'))}>Export</button>
        </div>
      </details>
      <input ref={file} type="file" accept=".json,application/json" hidden data-testid="open-file" onChange={(e) => { void open((e.target as HTMLInputElement).files?.[0]); (e.target as HTMLInputElement).value = ''; }} />
    </header>
  );
}

function Banner() {
  const error = useStore(buildStore, (s) => s.error);
  if (!error) return null;
  return (
    <div class="banner" role="alert" data-testid="build-error">
      <strong>Build failed.</strong> The last good car is still shown. <span class="mono">{error}</span>
    </div>
  );
}

function Toast() {
  const n = useStore(ui, (s) => s.notice);
  if (!n) return null;
  return <div class={`toast ${n.kind}`} role="status">{n.text}</div>;
}

function StatusBar() {
  const b = useStore(buildStore);
  const dirty = useStore(designStore.state, (s) => s.dirty);
  const [open, setOpen] = useState(false);
  const blank = useBlankBuild() !== 'off';
  const warnings = (b.car?.warnings ?? []).filter((w) => !(blank && hiddenInBlank(w)));
  return (
    <footer class="statusbar" data-build-count={b.count}>
      <button class={`warn-btn ${warnings.length ? 'has' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open} data-testid="warnings-btn">
        {warnings.length} warning{warnings.length === 1 ? '' : 's'}
      </button>
      {open && <WarningsList warnings={warnings} onNavigate={() => setOpen(false)} />}
      {!blank && <EngineFitNotice compact />}
      <span class="mono" data-testid="build-time">{b.building ? 'building…' : b.car ? `built in ${b.ms.toFixed(0)} ms` : 'starting…'}</span>
      <span class="mono dim">{b.car ? `${Math.round(b.car.triangles).toLocaleString()} tris` : ''}</span>
      <span class="spacer" />
      <span class="dim">{b.mode === 'main' ? 'build on main thread' : b.mode === 'worker' ? 'build worker' : ''}</span>
      <span class="dim">{dirty ? 'unsaved' : 'saved'}</span>
    </footer>
  );
}

function installShortcuts(): () => void {
  const onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    const typing = t instanceof HTMLTextAreaElement || (t instanceof HTMLInputElement && !['range', 'checkbox', 'radio', 'color', 'button'].includes(t.type)) || t instanceof HTMLSelectElement;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') {
      if (typing && (t as HTMLInputElement).type !== 'range') return;
      e.preventDefault();
      if (e.shiftKey) designStore.redo();
      else designStore.undo();
    } else if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      designStore.redo();
    } else if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      (window as unknown as { __cwSave?: () => void }).__cwSave?.();
    } else if (!mod && !e.altKey && !typing) {
      const tab = TABS.find((x) => x.key === e.key);
      if (tab) setTab(tab.id);
      else if (e.key.toLowerCase() === 'f') requestView('front34');
      else if (e.key === 'Delete' || e.key === 'Backspace') {
        const s = ui.get().selection;
        if (s?.kind === 'fixture') {
          designStore.update((d) => removeFixture(d, s.id));
          ui.patch({ selection: null });
        } else if (s?.kind === 'panel' && ui.get().tab === 'panels') {
          designStore.update((d) => setPanelRemoved(d, s.id, true));
          ui.patch({ selection: null });
        } else if (s?.kind === 'hole' && ui.get().tab === 'panels') {
          designStore.update((d) => removeHole(d, s.id));
          ui.patch({ selection: null });
        }
      }
    }
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}
