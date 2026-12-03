import { referenceScales } from '../../core/reference-calibration';
import { AxisCalibration, AxisSizes, CalibrationWarnings, MeasurementHint, ReferenceMask } from '../reference/ReferenceMeasurement';
import { useRef, useState } from 'preact/hooks';
import type { ReferenceImage, ReferenceView } from '../../core/design';
import { designStore, notify, requestView, ui } from '../state/app';
import { useStore } from '../state/store';
import { addReference, newReference, overBudget, REFERENCE_VIEWS, removeReference, totalBytes, updateReference } from '../reference/reference';

const VIEW_LABEL: Record<ReferenceView, string> = { side: 'Side', front: 'Front', rear: 'Rear', top: 'Top' };

function guessView(name: string): ReferenceView {
  const n = name.toLowerCase();
  if (/rear|back|heck/.test(n)) return 'rear';
  if (/front|face/.test(n)) return 'front';
  if (/top|plan|roof/.test(n)) return 'top';
  return 'side';
}

function readImage(file: File): Promise<{ dataUrl: string; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = () => reject(new Error('Could not read the file'));
    fr.onload = () => {
      const dataUrl = String(fr.result);
      const img = new Image();
      img.onload = () => resolve({ dataUrl, width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => reject(new Error('Not a PNG or JPEG image'));
      img.src = dataUrl;
    };
    fr.readAsDataURL(file);
  });
}

export function ReferencePanel() {
  const refs = useStore(designStore.state, (s) => s.design.references) ?? [];
  const matchOnly = useStore(ui, (s) => s.referenceMatchOnly);
  const ortho = useStore(ui, (s) => s.ortho);
  const adjust = useStore(ui, (s) => s.referenceAdjust);
  const [calib, setCalib] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const bytes = totalBytes(refs);

  const add = async (files: FileList | null) => {
    if (!files) return;
    for (const f of Array.from(files)) {
      if (!/^image\/(png|jpe?g)$/.test(f.type)) { notify(`${f.name}: only PNG or JPEG images are supported.`, 'error'); continue; }
      try {
        const img = await readImage(f);
        const view = guessView(f.name);
        const id = `ref_${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
        designStore.update((d) => addReference(d, newReference({ name: f.name, view, ...img }, id)));
        ui.patch({ ortho: true });
        requestView(view);
      } catch (e) {
        notify(`${f.name}: ${e instanceof Error ? e.message : e}`, 'error');
      }
    }
  };

  return (
    <div class="ref-panel" role="dialog" aria-label="Reference images" data-testid="reference-panel">
      <div class="ref-head">
        <strong>Reference images</strong>
        <button class="btn small" onClick={() => ui.patch({ referenceOpen: false, referenceAdjust: null })} aria-label="Close reference panel">Close</button>
      </div>
      <p class="muted">Load a blueprint or photo for the Side, Front, Rear or Top view. It stays in this design file for tracing and is never exported to BeamNG.</p>
      <div class="row-actions wrap">
        <button class="btn small primary" onClick={() => file.current?.click()}>Add image…</button>
        <input ref={file} type="file" accept="image/png,image/jpeg" multiple hidden data-testid="reference-file" onChange={(e) => { void add((e.target as HTMLInputElement).files); (e.target as HTMLInputElement).value = ''; }} />
        <label class="check"><input type="checkbox" checked={ortho} onChange={(e) => ui.patch({ ortho: (e.target as HTMLInputElement).checked })} /> Orthographic camera</label>
        <label class="check"><input type="checkbox" checked={matchOnly} onChange={(e) => ui.patch({ referenceMatchOnly: (e.target as HTMLInputElement).checked })} /> Only in matching view</label>
      </div>
      {overBudget(refs) && <p class="ref-warn" role="alert" data-testid="reference-size-warning">References total {(bytes / 1048576).toFixed(1)} MB. Above 4 MB the design file and autosave get slow or may not autosave; shrink the images.</p>}
      <CalibrationWarnings refs={refs} />
      {refs.length === 0 && <div class="empty">No reference images. Add a side, front, rear or top blueprint/photo to trace proportions or align the 3D view.</div>}
      {refs.map((r) => (
        <ReferenceRow key={r.id} r={r} adjusting={adjust === r.id} calibrating={calib === r.id} onCalibrate={() => setCalib(calib === r.id ? null : r.id)} />
      ))}
    </div>
  );
}

function ReferenceRow({ r, adjusting, calibrating, onCalibrate }: { r: ReferenceImage; adjusting: boolean; calibrating: boolean; onCalibrate(): void }) {
  const set = (patch: Partial<ReferenceImage>, key?: string) => designStore.update((d) => updateReference(d, r.id, patch), key ? `ref:${r.id}:${key}` : undefined);
  const end = () => designStore.endCoalesce();
  const widthM = r.width * referenceScales(r).x;
  return (
    <div class="ref-row" data-testid="reference-row">
      <div class="ref-row-head">
        <label class="check"><input type="checkbox" checked={r.visible} aria-label={`Show ${r.name}`} onChange={(e) => set({ visible: (e.target as HTMLInputElement).checked })} /> <span class="ref-name" title={r.name}>{r.name}</span></label>
        <select aria-label="View" value={r.view} onChange={(e) => { const view = (e.target as HTMLSelectElement).value as ReferenceView; set({ view }); requestView(view); }}>
          {REFERENCE_VIEWS.map((v) => <option value={v} key={v}>{VIEW_LABEL[v]}</option>)}
        </select>
        <button class="btn small" onClick={() => { designStore.update((d) => removeReference(d, r.id)); if (adjusting) ui.patch({ referenceAdjust: null }); }} aria-label={`Remove ${r.name}`}>Remove</button>
      </div>
      <div class="ref-grid">
        <label>Opacity <input type="range" min={0.05} max={1} step={0.05} value={r.opacity} onInput={(e) => set({ opacity: +(e.target as HTMLInputElement).value }, 'opacity')} onChange={end} /></label>
        <label>Width (m)<MeasurementHint id="reference.axisScales" /> <input class="numeric mono" type="number" min={0.1} step={0.05} value={+widthM.toFixed(3)} onChange={(e) => { const w = (e.target as HTMLInputElement).valueAsNumber; if (Number.isFinite(w) && w > 0) set({ scaleX: w / r.width }); }} /></label>
        <AxisSizes r={r} />
        <label>Offset H (cm) <input class="numeric mono" type="number" step={1} value={Math.round(r.offset[0] * 100)} onChange={(e) => { const n=(e.target as HTMLInputElement).valueAsNumber; if(Number.isFinite(n))set({ offset: [n / 100, r.offset[1]] }); }} /></label>
        <label>Offset V (cm) <input class="numeric mono" type="number" step={1} value={Math.round(r.offset[1] * 100)} onChange={(e) => { const n=(e.target as HTMLInputElement).valueAsNumber; if(Number.isFinite(n))set({ offset: [r.offset[0], n / 100] }); }} /></label>
      </div>
      <div class="row-actions wrap">
        <button class={`btn small ${r.flipX ? 'on' : ''}`} aria-pressed={r.flipX} onClick={() => set({ flipX: !r.flipX })}>Flip left/right</button>
        <button class={`btn small ${r.flipY ? 'on' : ''}`} aria-pressed={r.flipY} onClick={() => set({ flipY: !r.flipY })}>Flip up/down</button>
        <button class={`btn small ${r.front ? 'on' : ''}`} aria-pressed={r.front} title="Draw over the car (off: behind it)" onClick={() => set({ front: !r.front })}>Over car</button>
        <button class={`btn small ${adjusting ? 'on' : ''}`} aria-pressed={adjusting} title="Drag the image in the viewport instead of orbiting" onClick={() => { ui.patch({ referenceAdjust: adjusting ? null : r.id }); if (!adjusting) requestView(r.view); }}>Drag in view</button>
        <button class={`btn small ${calibrating ? 'on' : ''}`} aria-expanded={calibrating} onClick={onCalibrate}>Calibrate…</button>
      </div>
      {calibrating && <AxisCalibration key={r.view} r={r} />}
      <ReferenceMask r={r} />
    </div>
  );
}
