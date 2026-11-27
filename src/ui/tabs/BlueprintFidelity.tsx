import { BlueprintDefectMarkers, BlueprintImageFidelity } from './BlueprintMeasurement';
/**
 * Blueprint fidelity report (how far the built car is from each drawn curve) and the built-car line overlay for the
 * Blueprint editor. Kept out of BlueprintTab.tsx so the tab only mounts these.
 */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { blueprintFidelity, type CurveFidelity } from '../../body/blueprint-fidelity';
import { overlaySegments } from '../../body/blueprint-overlay';
import type { ReferenceView } from '../../core/design';
import { designStore, notify } from '../state/app';
import { addFeatureCurves } from '../state/blueprint-ops';
import { useStore } from '../state/store';
import { helpFor } from '../help-text';
import { BUILT_STYLE, HALO, roleColor } from '../../body/blueprint-roles';
import { Swatch } from './BlueprintRoles';

const GRADE_COLOR: Record<CurveFidelity['grade'], string> = { good: '#3aa757', fair: '#e0a526', poor: '#d9534f' };
const mm = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : '–');

function Hint({ id }: { id: string }) {
  const t = helpFor({ id } as never);
  return t ? <span class="muted" title={`${t.what}${t.typical ? ` Typical: ${t.typical}` : ''}${t.effect ? ` ${t.effect}` : ''}`}> (i)</span> : null;
}

/** Per-curve RMS / max distance (mm) between the drawn curves and the built car, recomputed shortly after edits. */
export function BlueprintFidelity() {
  const design = useStore(designStore.state, (s) => s.design);
  const bp = design.body.blueprint;
  const [rows, setRows] = useState<CurveFidelity[]>([]);
  useEffect(() => {
    const t = setTimeout(() => { try { setRows(blueprintFidelity(designStore.design)); } catch { setRows([]); } }, 250);
    return () => clearTimeout(t);
  }, [bp, design.body.values, design.wheels, design.body.sculpt, design.body.morphs, design.body.lines]);
  if (!bp?.enabled) return null;
  return (
    <div class="stack" data-testid="blueprint-fidelity">
      <span class="field-label">Fit to the drawing (RMS / max mm)<Hint id="blueprint.fidelity" /></span>
      {!bp.curves.length && <span class="muted">No traced curves: curve fidelity unchecked.</span>}
      <div role="list" aria-label="Curve fidelity">
        {rows.map((r) => (
          <div role="listitem" key={r.id} class="row-actions" data-grade={r.grade} title={`${r.samples} samples`}>
            <span style={{ color: GRADE_COLOR[r.grade] }}>●</span>
            <Swatch id={r.id} /><span>{r.label}</span>
            <span class="muted mono">{mm(r.rms)} / {mm(r.max)}</span>
          </div>
        ))}
      </div>
      <BlueprintImageFidelity />
      <div class="row-actions wrap">
        <button class="btn small" data-testid="blueprint-add-features" title="Add window, windscreen, rear window, door and wheel-arch curves measured on the current body"
          onClick={() => { const n0 = designStore.design.body.blueprint?.curves.length ?? 0; designStore.update((d) => addFeatureCurves(d)); const n = (designStore.design.body.blueprint?.curves.length ?? 0) - n0; notify(n > 0 ? `Added ${n} curve${n === 1 ? '' : 's'} measured from the body; edit them, then Fit.` : 'Nothing to add: those curves are already drawn.'); }}>Add opening curves<Hint id="blueprint.features" /></button>
      </div>
    </div>
  );
}

/** Built-car line drawing (silhouette, glass, panel cuts, arch lips) for an editor view, in SVG plane coordinates. Thin pale lines
 * from the role registry (arch lips take their role colour), over a dark casing. */
export function BuiltOverlay({ view }: { view: ReferenceView }) {
  const design = useStore(designStore.state, (s) => s.design);
  const [groups, setGroups] = useState<{ key: string; color: string; d: string }[]>([]);
  const key = useMemo(() => [design.body, design.wheels], [design.body, design.wheels]);
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        const by = new Map<string, { color: string; d: string }>();
        for (const s of overlaySegments(designStore.design, view)) {
          const k = s.role ?? s.kind, g = by.get(k) ?? { color: s.role ? roleColor(s.role) : BUILT_STYLE[s.kind].color, d: '' };
          g.d += `M${s.a[0].toFixed(4)},${(-s.a[1]).toFixed(4)}L${s.b[0].toFixed(4)},${(-s.b[1]).toFixed(4)}`;
          by.set(k, g);
        }
        setGroups([...by].map(([key, g]) => ({ key, ...g })));
      } catch { setGroups([]); }
    }, 250);
    return () => clearTimeout(t);
  }, [key, view]);
  return (
    <g data-testid="blueprint-built-overlay" class="bp-built" pointer-events="none">
      {groups.map((g) => <path key={`h${g.key}`} d={g.d} stroke={HALO} class="bp-built-halo" />)}
      {groups.map((g) => <path key={g.key} d={g.d} stroke={g.color} class="bp-built-line" />)}
      <BlueprintDefectMarkers view={view} />
    </g>
  );
}
