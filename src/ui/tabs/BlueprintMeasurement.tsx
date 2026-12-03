/** Editor-only evidence/diagnostics. Never changes the car or its saved fit. */
import { useEffect, useState } from 'preact/hooks';
import { blueprintDefects, defectPlane, type DefectReport } from '../../body/blueprint-defects';
import { imageFidelity, type ImageFidelityReport } from '../../body/blueprint-image-fidelity';
import type { CarDesign, ReferenceView } from '../../core/design';
import { measurementMaskPreview, referenceRaster } from '../reference/reference-raster';
import { MeasurementHint } from '../reference/ReferenceMeasurement';
import { designStore } from '../state/app';
import { useStore } from '../state/store';
import { humanizeIdentifier } from '../components/display-labels';

const cache = new WeakMap<CarDesign, DefectReport>();
const defectsFor = (design: CarDesign) => {
  const old = cache.get(design); if (old) return old;
  const report = blueprintDefects(design); cache.set(design, report); return report;
};
const mm = (n: number) => Number.isFinite(n) ? n.toFixed(1) : '—';
function useDefects() {
  const design = useStore(designStore.state, (s) => s.design);
  const [state, setState] = useState<{ design?: CarDesign; report?: DefectReport; error?: string }>({});
  useEffect(() => {
    if (!design.body.blueprint?.enabled) return;
    const timer = setTimeout(() => {
      try { setState({ design, report: defectsFor(design) }); }
      catch (e) { setState({ design, error: String(e) }); }
    }, 350);
    return () => clearTimeout(timer);
  }, [design]);
  return { active: !!design.body.blueprint?.enabled, ...(state.design === design ? state : {}) };
}

export function BlueprintDefectBadge({ compact = false }: { compact?: boolean }) {
  const { active, report, error } = useDefects();
  if (!active) return null;
  return <div data-testid="blueprint-defect-badge" role="status" class="stack">
    <strong class={report?.defects.length || error ? 'warn-text' : ''}>
      Surface fairness: {error ? 'measurement failed' : report ? `${report.score}/100 · ${report.defects.length} suspect areas` : 'checking…'}
      <MeasurementHint id="blueprint.defects" />
    </strong>
    {error && <span>{error}</span>}
    {!compact && report && <>
      <p class="muted">Conservative skin diagnostic; openings, arch liners, underfloor and singular cap cells excluded (cap slits checked separately). {report.checkedVertices} checked / {report.excludedVertices} excluded vertices. Intersections sampled at {report.intersectionStride} grid steps; not a solid certificate.</p>
      {report.defects.map((d, i) => <div key={i} class="muted">
        {humanizeIdentifier(d.kind)}: {d.area} · {d.position.map((x) => Math.round(x * 1000)).join(', ')} mm
        {d.kind === 'intersection' ? '' : ` · ${mm(d.magnitude)} ${d.kind === 'fold' || d.kind === 'crease' ? '°' : 'mm'}`} · {d.cells} cells
      </div>)}
    </>}
  </div>;
}

export function BlueprintDefectMarkers({ view }: { view: ReferenceView }) {
  const { report } = useDefects();
  return <g data-testid="blueprint-defect-markers" pointer-events="none">
    {report?.defects.map((d, i) => {
      const [h, v] = defectPlane(d.position, view);
      return <g key={i} transform={`translate(${h},${-v})`}>
        <title>{humanizeIdentifier(d.kind)}: {d.area}</title>
        <circle r="0.027" fill="#ff3255" fill-opacity="0.35" stroke="#ff3255" stroke-width="0.005" />
        <path d="M-.04,0H.04M0,-.04V.04" stroke="#ff3255" stroke-width="0.004" />
      </g>;
    })}
  </g>;
}

/** Independent image evidence next to curve fidelity. Errors and stale/incomplete data are never a green zero. */
export function BlueprintImageFidelity() {
  const design = useStore(designStore.state, (s) => s.design);
  const [state, setState] = useState<{ design?: CarDesign; rows: { name: string; report?: ImageFidelityReport; maskUrl?: string; error?: string }[] }>({ rows: [] });
  const [run, setRun] = useState(0);
  useEffect(() => {
    if (!design.body.blueprint?.enabled || !design.references?.length) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const rows: typeof state.rows = [];
      for (const ref of design.references ?? []) {
        try {
          const raster = await referenceRaster(ref);
          if (cancelled) return;
          const report = imageFidelity(design, ref, raster);
          rows.push({ name: ref.name, report, maskUrl: measurementMaskPreview(report.mask, raster.width, raster.height) });
        } catch (e) { rows.push({ name: ref.name, error: String(e) }); }
        if (cancelled) return;
        setState({ design, rows: [...rows] });
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }, 750);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [design, run]);
  if (!design.body.blueprint?.enabled) return null;
  return <div class="stack" data-testid="blueprint-image-fidelity">
    <span class="field-label">Fit to reference pixels (mm)<MeasurementHint id="blueprint.imageFidelity" /></span>
    <div class="row-actions"><button class="btn small" onClick={() => { setState({ rows: [] }); setRun(run + 1); }}>Measure images again</button></div>
    {!design.references?.length ? <p class="muted">No reference images: image fidelity unchecked.</p> : state.design !== design ? <p role="status">Measuring reference pixels…</p> : state.rows.map((r, i) => <details key={i} open>
      <summary>{r.name} · {r.report ? `${humanizeIdentifier(r.report.view)} view` : 'Measurement error'}</summary>
      {r.error && <p role="alert">{r.error}</p>}
      {r.report && <>
        <p class="muted">Built→image / image→built RMS · symmetric RMS / chamfer / max. {r.report.darkPixels} retained dark pixels.</p>
        {r.report.rows.map((f) => <div key={f.feature} class="row-actions" data-grade={f.grade}>
          <span style={{ color: f.grade === 'good' ? '#3aa757' : f.grade === 'fair' ? '#e0a526' : '#d9534f' }}>● {f.feature === 'cut' ? 'Panel seams' : humanizeIdentifier(f.feature)}</span>
          <span class="mono">{mm(f.builtToImage.rms)} / {mm(f.imageToBuilt.rms)} · {mm(f.rms)} / {mm(f.chamfer)} / {mm(f.max)}</span>
          {f.status !== 'measured' && <span class="warn-text">{humanizeIdentifier(f.status)}</span>}
        </div>)}
        <details><summary>Inspect retained reference pixels</summary>
          <p class="muted">Black = measured ink; white = included background; grey = excluded. Adjust crop/exclusions in Reference images.</p>
          <img src={r.maskUrl} alt={`${r.name} measurement mask`} style={{ maxWidth: '100%', maxHeight: '320px', objectFit: 'contain' }} />
        </details>
      </>}
    </details>)}
    {/* the same caveats apply to every image: show each once */}
    {state.design === design && [...new Set(state.rows.flatMap((r) => r.report?.warnings ?? []))].map((w) => <p class="muted" key={w}>{w}</p>)}
    <BlueprintDefectBadge />
  </div>;
}
