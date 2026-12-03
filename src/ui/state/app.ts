/** App-wide singletons: design store, UI state, build state and the build controller. */
import type { CreaseMode, FalloffCurve, MorphTransform, SelectionTool } from '../../body/select-morph';
import type { SculptLayer } from '../../core/design';
import type { CarDesign } from '../../core/design';
import type { BrushKind } from '../../body';
import { normalizeDesign } from '../../core/pipeline';
import { BuildService } from '../build/service';
import type { BuiltLite, ProjectedPoint } from '../build/types';
import { stripReferences } from '../reference/reference';
import { newCar } from './design-ops';
import { DesignStore, Store } from './store';

export const TABS = [
  { id: 'body', label: 'Body', key: '1' },
  { id: 'sculpt', label: 'Sculpt', key: '2' },
  { id: 'blueprint', label: 'Blueprint', key: 'b' },
  { id: 'panels', label: 'Panels', key: '3' },
  { id: 'fixtures', label: 'Fixtures', key: '4' },
  { id: 'wheels', label: 'Wheels', key: '5' },
  { id: 'chassis', label: 'Chassis', key: '6' },
  { id: 'engine', label: 'Engine', key: '7' },
  { id: 'drivetrain', label: 'Drivetrain', key: '8' },
  { id: 'interior', label: 'Interior', key: '9' },
  { id: 'paint', label: 'Paint', key: '0' },
  { id: 'summary', label: 'Summary', key: '=' },
  { id: 'export', label: 'Export', key: '-' }
] as const;
export type TabId = (typeof TABS)[number]['id'];

export type Selection = { kind: 'panel'; id: string } | { kind: 'fixture'; id: string } | { kind: 'hole'; id: string } | null;

export interface UiState {
  tab: TabId;
  selection: Selection;
  wireframe: boolean;
  surfaceView: 'paint' | 'zebra' | 'curvature';
  cage: boolean;
  xray: boolean;
  wheels: boolean;
  grid: boolean;
  engineView: boolean;
  brush: { kind: BrushKind; radius: number; strength: number; symmetric: boolean; invert: boolean };
  placeMode: boolean;
  fixtureTransform: 'translate' | 'rotate' | 'scale';
  hoverFixture: string | null;
  fixtureCategory: string | null;
  sculptMode: 'brush' | 'cage' | 'pillars' | 'morph' | 'lines';
  lineEdit: { id: string | null; drawing: boolean };
  morph: { ids: number[]; coarse: boolean; tool: SelectionTool; radius: number; falloff: number; curve: FalloffCurve; transform: MorphTransform['kind']; creases?: CreaseMode; clamp?: boolean };
  lastMorph: { before: SculptLayer; after: SculptLayer } | null;
  cageSel: number[];
  axis: 'x' | 'y' | 'z' | null;
  holePlace: 'circle' | 'rect' | 'slot' | null;
  holePlaceRecess?: boolean;
  engineEditId: string | null;
  notice: { text: string; kind: 'info' | 'error' } | null;
  viewRequest: { preset: string; n: number } | null;
  /** Reference-image panel (src/ui/reference). */
  referenceOpen: boolean;
  /** Near-orthographic camera so side/front/top blueprints line up when tracing. */
  ortho: boolean;
  /** Show images only when the camera looks straight at their view (otherwise always, as planes in 3D). */
  referenceMatchOnly: boolean;
  /** Dragging in the viewport moves this reference image instead of orbiting. */
  referenceAdjust: string | null;
  /** One-shot request to scroll a section into view after a tab switch. */
  focusSection: { id: string; n: number } | null;
}

export const ui = new Store<UiState>({
  tab: 'body',
  selection: null,
  wireframe: false,
  surfaceView: 'paint',
  cage: false,
  xray: false,
  wheels: true,
  grid: true,
  engineView: true,
  brush: { kind: 'grab', radius: 0.35, strength: 0.5, symmetric: true, invert: false },
  placeMode: false,
  fixtureTransform: 'translate',
  hoverFixture: null,
  fixtureCategory: null,
  sculptMode: 'brush',
  lineEdit: { id: null, drawing: false },
  cageSel: [],
  morph: { ids: [], coarse: false, tool: 'paint', radius: 32, falloff: 0.25, curve: 'smooth', transform: 'translate', creases: 'stop', clamp: true },
  lastMorph: null,
  axis: null,
  holePlace: null,
  engineEditId: null,
  notice: null,
  viewRequest: null,
  referenceOpen: false,
  ortho: false,
  referenceMatchOnly: true,
  referenceAdjust: null,
  focusSection: null
});

export interface BuildState {
  car: BuiltLite | null;
  building: boolean;
  error: string | null;
  ms: number;
  count: number;
  mode: 'worker' | 'main' | null;
  rev: number;
}
export const buildStore = new Store<BuildState>({ car: null, building: false, error: null, ms: 0, count: 0, mode: null, rev: -1 });

const AUTOSAVE_KEY = 'coachwork.autosave.v1';
const AUTOSAVE_RECOVERY_KEY = 'coachwork.autosave.rejected';
let restoreNotice: string | null = null;

function loadInitial(): CarDesign {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (raw) {
      try {
        return normalizeDesign(JSON.parse(raw));
      } catch (e) {
        // Keep the rejected payload for manual recovery, but remove it from the startup
        // path so the same corrupt/newer autosave cannot fail every subsequent launch.
        try { localStorage.setItem(AUTOSAVE_RECOVERY_KEY, raw); } catch { /* quota/private mode */ }
        try { localStorage.removeItem(AUTOSAVE_KEY); } catch { /* read-only storage */ }
        restoreNotice = `Autosave could not be restored (${e instanceof Error ? e.message : String(e)}). A new coupe was opened; the rejected data was kept under ${AUTOSAVE_RECOVERY_KEY}.`;
      }
    }
  } catch (e) {
    restoreNotice = `Autosave storage is unavailable (${e instanceof Error ? e.message : String(e)}). A new coupe was opened.`;
  }
  return newCar('coupe');
}

export const designStore = new DesignStore(loadInitial());
export const service = new BuildService((message) => notify(message, 'error'));

let noticeTimer: ReturnType<typeof setTimeout> | undefined;
export function notify(text: string, kind: 'info' | 'error' = 'info'): void {
  ui.patch({ notice: { text, kind } });
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => ui.patch({ notice: null }), kind === 'error' ? 8000 : 3500);
}

export function setTab(tab: TabId): void {
  const s = ui.get();
  ui.patch({ tab, placeMode: false, holePlace: null, hoverFixture: null, axis: null, referenceAdjust: null, lineEdit: { ...s.lineEdit, drawing: false } });
}
/** Opens a tab and asks it to scroll a named section (e.g. the Engine tab's 'engine-installation') into view. */
export function goToSection(tab: TabId, id: string): void {
  const s = ui.get();
  ui.patch({ tab, placeMode: false, holePlace: null, hoverFixture: null, axis: null, referenceAdjust: null, lineEdit: { ...s.lineEdit, drawing: false }, focusSection: { id, n: (s.focusSection?.n ?? 0) + 1 } });
}
export function requestView(preset: string): void {
  ui.patch({ viewRequest: { preset, n: (ui.get().viewRequest?.n ?? 0) + 1 } });
}

/** Debounced, latest-wins rebuild of the car. */
class BuildController {
  private inFlight = false;
  private pending: { design: CarDesign; rev: number } | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  busy(): boolean {
    return this.inFlight || this.pending !== null;
  }

  schedule(design: CarDesign, rev: number, delay = 40): void {
    this.pending = { design, rev };
    clearTimeout(this.timer);
    buildStore.patch({ building: true });
    this.timer = setTimeout(() => this.pump(), delay);
  }

  private pump(): void {
    if (this.inFlight || !this.pending) return;
    const job = this.pending;
    this.pending = null;
    this.inFlight = true;
    service
      .build(job.design, job.rev)
      .then(({ car, ms }) => {
        buildStore.set((s) => ({ ...s, car, ms, error: null, count: s.count + 1, mode: service.mode, rev: job.rev }));
      })
      .catch((e: unknown) => {
        const msg = e instanceof Error ? e.message : String(e);
        buildStore.set((s) => ({ ...s, error: msg, count: s.count + 1, mode: service.mode }));
      })
      .finally(() => {
        this.inFlight = false;
        if (this.pending) this.pump();
        else buildStore.patch({ building: false });
      });
  }
}
export const builder = new BuildController();

let started = false;
export function startApp(): void {
  if (started) return;
  started = true;
  if (restoreNotice) {
    notify(restoreNotice, 'error');
    restoreNotice = null;
  }
  const s = designStore.state;
  builder.schedule(s.get().design, s.get().rev, 0);
  s.subscribe(() => builder.schedule(s.get().design, s.get().rev));
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  s.subscribe(() => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(designStore.raw));
      } catch {
        try {
          // large reference images can exceed the storage quota: keep the car, drop the tracing images
          localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(stripReferences(designStore.raw)));
        } catch {
          /* storage unavailable */
        }
      }
    }, 500);
  });
  window.addEventListener('beforeunload', (e) => {
    if (designStore.state.get().dirty) e.preventDefault();
  });
  const w = window as unknown as { __coachwork?: Record<string, unknown> };
  w.__coachwork = { ...w.__coachwork, designStore, ui, buildStore, service };
}

export async function projectPoint(p: [number, number, number]): Promise<ProjectedPoint | null> {
  return service.project(p);
}

export function downloadBlob(data: BlobPart, filename: string, type: string): void {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
