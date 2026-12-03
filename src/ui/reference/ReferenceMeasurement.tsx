import { useState } from 'preact/hooks';
import type { ReferenceImage } from '../../core/design';
import { calibrateAxis, calibrationConsistency, dimensionAxis, referenceScales, viewDimensions, type DimensionKind, type PixelRect } from '../../core/reference-calibration';
import { designStore, notify } from '../state/app';
import { updateReference } from './reference';
import { helpFor } from '../help-text';
import { humanizeIdentifier } from '../components/display-labels';

export function MeasurementHint({ id }: { id: string }) {
  return <span class="muted" title={helpFor({ id } as never)?.what}> (i)</span>;
}
export function CalibrationWarnings({ refs }: { refs: ReferenceImage[] }) {
  const warnings = calibrationConsistency(refs);
  return <div data-testid="reference-consistency" role="status">
    {warnings.map((w) => <p class="warn-text" key={w.references.join(':') + w.kind}>{w.message}</p>)}
    {refs.length > 1 && <p class="muted">Cross-view checks compare recorded height, width, length and wheel-centre pairs; missing pairs are unchecked.<MeasurementHint id="reference.consistency" /></p>}
  </div>;
}

/** Independent axis calibration and additional check-only landmarks (not tied to the template body). */
export function AxisCalibration({ r }: { r: ReferenceImage }) {
  const [kind, setKind] = useState<DimensionKind>(viewDimensions(r.view)[0]);
  const [value, setValue] = useState('');
  const [pts, setPts] = useState<{ x: number; y: number }[]>([]);
  const kinds = viewDimensions(r.view);
  const activeKind = kinds.includes(kind) ? kind : kinds[0];
  const axis = dimensionAxis(r.view, activeKind);
  const apply = (scale: boolean) => {
    const obs = { kind: activeKind, axis, a: pts[0], b: pts[1], metres: +value };
    const patch = pts.length === 2 ? calibrateAxis(r, obs) : null;
    if (!patch) { notify('Set two different points and a positive printed dimension.', 'error'); return; }
    designStore.update((d) => updateReference(d, r.id, scale ? patch : { dimensions: patch.dimensions }));
    notify(scale ? `Calibrated ${axis === 'x' ? 'horizontal' : 'vertical'} axis only.` : 'Recorded cross-view check; scales unchanged.');
    setPts([]);
  };
  return <div class="ref-calib" data-testid="reference-axis-calibrate">
    <label>Printed dimension<MeasurementHint id="reference.axisCalibration" /> <select aria-label="Printed dimension" value={activeKind} onChange={(e) => { setKind(e.currentTarget.value as DimensionKind); setPts([]); }}>
      {kinds.map((k) => <option key={k} value={k}>{humanizeIdentifier(k)}</option>)}
    </select></label>
    <p class="muted">Click two endpoints of the {activeKind} dimension in the image ({activeKind === 'wheelbase' || activeKind === 'length' ? 'front then rear' : activeKind === 'height' ? 'ground then roof' : 'left then right'}). {pts.length}/2 points.
      Only the {axis === 'x' ? 'horizontal' : 'vertical'} scale and alignment change. Other axis stays fixed.</p>
    <div class="ref-thumb">
      <img src={r.dataUrl} alt={`${r.name}: two dimension endpoints`} draggable={false} onClick={(e) => {
        const box = e.currentTarget.getBoundingClientRect();
        const p = { x: (e.clientX - box.left) / box.width * r.width, y: (e.clientY - box.top) / box.height * r.height };
        setPts(pts.length >= 2 ? [p] : [...pts, p]);
      }} />
      {pts.map((p, i) => <span class="ref-pin" key={i} style={{ left: `${p.x / r.width * 100}%`, top: `${p.y / r.height * 100}%` }}>{i ? 'B' : 'A'}</span>)}
    </div>
    <label>Printed value (mm) <input aria-label="Printed value (mm)" type="number" min="1" value={value === '' ? '' : +value * 1000} onInput={(e) => setValue(String(+e.currentTarget.value / 1000))} /></label>
    <div class="row-actions wrap">
      <button class="btn small primary" disabled={pts.length !== 2 || !(+value > 0)} onClick={() => apply(true)}>Calibrate {axis === 'x' ? 'horizontal' : 'vertical'}</button>
      <button class="btn small" disabled={pts.length !== 2 || !(+value > 0)} onClick={() => apply(false)}>Record check only<MeasurementHint id="reference.checkOnly" /></button>
    </div>
    <p class="muted">Length/width are centred; height anchors the ground at zero. Wheelbase centres the axles. Use offsets to align an asymmetric overhang. Check-only records landmarks using the existing scale.</p>
  </div>;
}

const formatRect = (r: PixelRect | undefined) => r?.join(', ') ?? '';
function parseRects(s: string): PixelRect[] | null {
  if (!s.trim()) return [];
  const rects = s.split(';').map((x) => x.split(',').map((n) => n.trim() === '' ? NaN : Number(n)));
  return rects.every((r) => r.length === 4 && r.every(Number.isFinite) && r[2] > 0 && r[3] > 0) ? rects as PixelRect[] : null;
}
export function ReferenceMask({ r }: { r: ReferenceImage }) {
  const [error, setError] = useState('');
  const save = (crop: string, exclude: string) => {
    const c = parseRects(crop), e = parseRects(exclude);
    if (!c || c.length > 1 || !e) { setError('Use x, y, width, height in natural pixels; separate exclusion rectangles with semicolons.'); return; }
    designStore.update((d) => updateReference(d, r.id, { measurementMask: { crop: c[0], exclude: e } }));
    setError('');
  };
  return <details data-testid="reference-mask"><summary>Image measurement mask<MeasurementHint id="reference.measurementMask" /></summary>
    <p class="muted">Natural image pixels. Crop includes car only; exclude text, watermarks and dimension arrows. Empty crop uses the built envelope + 250 mm; inspect the mask PNG from the overlay CLI.</p>
    <form key={JSON.stringify(r.measurementMask)} onSubmit={(e) => {
      e.preventDefault(); const form = e.currentTarget;
      save((form.elements.namedItem('crop') as HTMLInputElement).value, (form.elements.namedItem('exclude') as HTMLInputElement).value);
    }}>
      <label>Crop x,y,w,h <input name="crop" defaultValue={formatRect(r.measurementMask?.crop)} /></label>
      <label>Exclude x,y,w,h; … <input name="exclude" defaultValue={(r.measurementMask?.exclude ?? []).map(formatRect).join('; ')} /></label>
      <button class="btn small" type="submit">Apply measurement mask</button>
    </form>
    {error && <p role="alert">{error}</p>}
  </details>;
}

export function AxisSizes({ r }: { r: ReferenceImage }) {
  const s = referenceScales(r);
  return <label>Height (m)<MeasurementHint id="reference.axisScales" /> <input class="numeric mono" type="number" min="0.001" step="0.01" value={+(r.height * s.y).toFixed(3)}
    onChange={(e) => { const h = +e.currentTarget.value; if (h > 0) designStore.update((d) => updateReference(d, r.id, { scaleY: h / r.height })); }} /></label>;
}
