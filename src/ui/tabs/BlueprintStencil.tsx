/** Stencil of the Blueprint tab: a picture to draw over, per view, with opacity, size, position and a two-point calibration. */
import { useRef, useState } from 'preact/hooks';
import type { ReferenceView } from '../../core/design';
import { referenceScales } from '../../core/reference-calibration';
import { designStore, notify } from '../state/app';
import { session, useSession } from '../state/blueprint-session';
import { useStore } from '../state/store';
import { removeReference, updateReference } from '../reference/reference';
import { setupGuides } from '../../body/blueprint-setup';
import { addStencil, calibrateStencil, calibrateStencilToWheels, readStencilFile, stencilOf } from '../reference/stencil';

const NAMES: Record<ReferenceView, string> = { side: 'Side', top: 'Top', front: 'Front', rear: 'Rear' };

export function StencilBar({ view }: { view: ReferenceView }) {
  const refs = useStore(designStore.state, (s) => s.design.references);
  const pts = useSession((s) => s.stencilPts);
  const r = stencilOf(refs, view);
  const file = useRef<HTMLInputElement>(null);
  const [typed, setMetres] = useState('');
  const [open, setOpen] = useState(false);
  const set = (patch: Parameters<typeof updateReference>[2], key?: string) => designStore.update((d) => updateReference(d, r!.id, patch), key ? `stencil:${r!.id}:${key}` : undefined);

  const load = async (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    try {
      const img = await readStencilFile(f);
      const id = `ref_${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
      designStore.update((d) => addStencil(d, view, { name: f.name, ...img }, id));
      setOpen(true);
      notify(`${f.name} loaded as the ${NAMES[view].toLowerCase()} stencil. Calibrate it with two points of known distance, e.g. the wheelbase.`);
    } catch (e) { notify(e instanceof Error ? e.message : String(e), 'error'); }
  };
  const apply = () => {
    if (!r || !pts || pts.length < 2) return;
    // a side picture calibrated on the wheelbase also snaps onto the wheels (the proportions are known)
    const g = r.view === 'side' ? setupGuides(designStore.design) : null;
    const onWheels = !!g && Math.abs(Number(metres) - g.wheelbase) < 0.01;
    const patch = onWheels ? calibrateStencilToWheels(r, pts[0], pts[1], { h: g!.wheelF.h, v: g!.wheelF.r }, { h: g!.wheelR.h, v: g!.wheelR.r }) : calibrateStencil(r, pts[0], pts[1], Number(metres));
    if (!patch) { notify('Click two clearly different points and enter a distance above zero.', 'error'); return; }
    set(patch);
    session.patch({ stencilPts: null });
    notify(onWheels ? 'Stencil scaled and placed on the wheels.' : 'Stencil calibrated. Use Adjust to move it into place.');
  };
  // the wheelbase is the usual known distance: it is filled in for a side picture
  const metres = typed || (r?.view === 'side' ? setupGuides(designStore.design).wheelbase.toFixed(2) : '');
  const widthM = r ? r.width * referenceScales(r).x : 0;
  return (
    <div class="bp-stencil stack" data-testid="bp-stencil">
      <div class="row-actions wrap">
        <button class="btn small" data-testid="stencil-load" onClick={() => file.current?.click()} title="Load a picture (PNG or JPEG) of the car to draw over">{r ? `Replace ${NAMES[view]} stencil` : `Load ${NAMES[view]} stencil`}</button>
        <input ref={file} type="file" accept="image/png,image/jpeg" hidden data-testid="stencil-file" onChange={(e) => { void load((e.target as HTMLInputElement).files); (e.target as HTMLInputElement).value = ''; }} />
        {r && <label class="check" title="Stencil opacity">Opacity <input type="range" min={0.05} max={1} step={0.05} value={r.opacity} data-testid="stencil-opacity" onInput={(e) => set({ opacity: +(e.target as HTMLInputElement).value }, 'opacity')} onChange={() => designStore.endCoalesce()} /></label>}
        {r && <button class={`btn small ${open ? 'on' : ''}`} aria-expanded={open} onClick={() => setOpen(!open)}>Adjust</button>}
      </div>
      {r && open && <div class="stack">
        <div class="ref-grid">
          <label>Width (m) <input class="numeric mono" type="number" min={0.1} step={0.05} data-testid="stencil-width" value={+widthM.toFixed(3)} onChange={(e) => { const w = (e.target as HTMLInputElement).valueAsNumber; if (Number.isFinite(w) && w > 0) { const k = w / r.width; set({ scale: k, scaleX: k, scaleY: k * (referenceScales(r).y / referenceScales(r).x) }); } }} /></label>
          <label>Offset H (cm) <input class="numeric mono" type="number" step={1} data-testid="stencil-off-h" value={Math.round(r.offset[0] * 100)} onChange={(e) => { const n=(e.target as HTMLInputElement).valueAsNumber; if(Number.isFinite(n))set({ offset: [n / 100, r.offset[1]] }); }} /></label>
          <label>Offset V (cm) <input class="numeric mono" type="number" step={1} data-testid="stencil-off-v" value={Math.round(r.offset[1] * 100)} onChange={(e) => { const n=(e.target as HTMLInputElement).valueAsNumber; if(Number.isFinite(n))set({ offset: [r.offset[0], n / 100] }); }} /></label>
        </div>
        <div class="row-actions wrap">
          <button class={`btn small ${pts ? 'on' : ''}`} data-testid="stencil-calibrate" aria-pressed={!!pts} onClick={() => session.patch({ stencilPts: pts ? null : [], draw: null })} title="Click two points on the picture whose real distance you know (e.g. the wheel centres), then enter it">{pts ? 'Cancel calibration' : 'Calibrate: 2 points'}</button>
          {pts && <span class="muted" role="status">{pts.length < 2 ? `Click point ${pts.length + 1} of 2 on the picture.` : 'Real distance between the two points (m); the wheelbase is filled in:'}</span>}
          {pts && pts.length === 2 && <>
            <input class="numeric mono" type="number" min={0.05} step={0.01} placeholder="e.g. 2.60" aria-label="Real distance in metres" data-testid="stencil-distance" value={metres} onInput={(e) => setMetres((e.target as HTMLInputElement).value)} onKeyDown={(e) => { if (e.key === 'Enter') apply(); }} />
            <button class="btn small primary" data-testid="stencil-apply" disabled={!(Number(metres) > 0)} onClick={apply}>Apply</button>
          </>}
          <button class="btn small" onClick={() => { designStore.update((d) => updateReference(d, r.id, { visible: false })); session.patch({ stencilPts: null }); }}>Hide</button>
          <button class="btn small" onClick={() => { designStore.update((d) => removeReference(d, r.id)); session.patch({ stencilPts: null }); }}>Remove</button>
        </div>
      </div>}
    </div>
  );
}
