/**
 * Drag a catalogue card onto the 3D body (pointer events, not HTML5 DnD). While the pointer is over the car a ghost of
 * the part, already blended into the panel under the cursor, follows it (one throttled fixture-only rebuild on the
 * build worker, never the whole car). Releasing over the body installs it there as one undo step; Escape cancels.
 */
import type { FixtureInstance } from '../../core/design';
import type { MeshData, Vec3 } from '../../core/mesh';
import { baseForInstall, withInstalled } from './fixture-install';
import { designStore, notify, service, ui } from './app';
import { Store } from './store';

/** What the viewport offers the drag: hit-testing the body and showing the ghost. */
export interface DropHost {
  overCanvas(x: number, y: number): boolean;
  pickShell(x: number, y: number): { point: Vec3 } | null;
  setGhost(meshes: MeshData[] | null): void;
}

export type DropTarget = 'none' | 'off-canvas' | 'off-body' | 'body';
export interface DragState {
  variantId: string | null;
  label: string;
  x: number;
  y: number;
  target: DropTarget;
  /** Duration of the last ghost rebuild on the build worker (ms), for diagnostics. */
  lastPreviewMs: number;
}
const idle: DragState = { variantId: null, label: '', x: 0, y: 0, target: 'none', lastPreviewMs: 0 };
export const dragStore = new Store<DragState>(idle);

let host: DropHost | null = null;
export function setDropHost(h: DropHost | null): void {
  host = h;
}

const MOVE_THRESHOLD = 6;
export const PREVIEW_INTERVAL_MS = 100;

interface Session {
  variantId: string;
  label: string;
  sx: number;
  sy: number;
  started: boolean;
  seq: number;
  inflight: boolean;
  last: number;
  timer: ReturnType<typeof setTimeout> | null;
  pos: { x: number; y: number };
}
let session: Session | null = null;

function cleanup(): void {
  const s = session;
  session = null;
  if (s?.timer) clearTimeout(s.timer);
  window.removeEventListener('pointermove', onMove);
  window.removeEventListener('pointerup', onUp);
  window.removeEventListener('pointercancel', onCancel);
  window.removeEventListener('keydown', onKey, true);
  host?.setGhost(null);
  dragStore.set(idle);
}

function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.stopPropagation();
    cleanup();
  }
}
function onCancel(): void {
  cleanup();
}

/** Starts watching a pointer press on a catalogue card; becomes a drag once it moves a few pixels. */
export function beginCardDrag(variantId: string, label: string, e: PointerEvent): void {
  if (e.button !== 0 || session) return;
  session = { variantId, label, sx: e.clientX, sy: e.clientY, started: false, seq: 0, inflight: false, last: 0, timer: null, pos: { x: e.clientX, y: e.clientY } };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  window.addEventListener('keydown', onKey, true);
}

function onMove(e: PointerEvent): void {
  const s = session;
  if (!s) return;
  s.pos = { x: e.clientX, y: e.clientY };
  if (!s.started) {
    if (Math.hypot(e.clientX - s.sx, e.clientY - s.sy) < MOVE_THRESHOLD) return;
    s.started = true;
    ui.patch({ placeMode: false });
  }
  const overCanvas = !!host?.overCanvas(e.clientX, e.clientY);
  const hit = overCanvas ? host!.pickShell(e.clientX, e.clientY) : null;
  const target: DropTarget = !overCanvas ? 'off-canvas' : hit ? 'body' : 'off-body';
  dragStore.set((d) => ({ ...d, variantId: s.variantId, label: s.label, x: e.clientX, y: e.clientY, target: d.target === 'body' && target === 'body' ? 'body' : target }));
  if (!hit) {
    s.seq++;
    host?.setGhost(null);
    return;
  }
  schedule(s, hit.point);
}

/** At most one ghost rebuild in flight, and at most one per PREVIEW_INTERVAL_MS. */
function schedule(s: Session, point: Vec3): void {
  if (s.timer) clearTimeout(s.timer);
  const wait = Math.max(0, s.last + PREVIEW_INTERVAL_MS - performance.now());
  s.timer = setTimeout(() => {
    s.timer = null;
    if (session !== s) return;
    if (s.inflight) return schedule(s, point);
    void run(s, point);
  }, wait);
}

async function run(s: Session, point: Vec3): Promise<void> {
  const seq = ++s.seq;
  s.inflight = true;
  s.last = performance.now();
  try {
    const base = baseForInstall(designStore.design, s.variantId);
    const res = await service.dropPreview(s.variantId, base.fixtures, point);
    if (session !== s || seq !== s.seq) return;
    host?.setGhost(res?.meshes.length ? res.meshes : null);
    dragStore.set((d) => ({ ...d, target: res ? 'body' : 'off-body', lastPreviewMs: res?.ms ?? d.lastPreviewMs }));
  } catch {
    if (session === s) host?.setGhost(null);
  } finally {
    s.inflight = false;
  }
}

async function onUp(e: PointerEvent): Promise<void> {
  const s = session;
  if (!s) return;
  const started = s.started;
  const hit = started && host?.overCanvas(e.clientX, e.clientY) ? host.pickShell(e.clientX, e.clientY) : null;
  cleanup();
  if (!started || !hit) {
    if (started) notify('Drop the part onto the car body to install it.', 'info');
    return;
  }
  const design = designStore.design;
  try {
    const res = await service.dropPreview(s.variantId, baseForInstall(design, s.variantId).fixtures, hit.point);
    if (!res?.instances.length) return void notify('That fixture could not be placed there.', 'error');
    if (designStore.design !== design) return void notify('The design changed while dropping; try again.', 'error');
    const created: FixtureInstance[] = res.instances;
    designStore.commit(withInstalled(design, s.variantId, created));
    ui.patch({ selection: { kind: 'fixture', id: created[0].id }, placeMode: false });
  } catch (err) {
    notify(`Install failed: ${err instanceof Error ? err.message : err}`, 'error');
  }
}
