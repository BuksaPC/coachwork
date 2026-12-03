/** Drawing-first controls kept separate from the tracing editor. */
import { useMemo } from 'preact/hooks';
import { disagreementsOf } from '../../body/blueprint-disagree';
import type { ReferenceView } from '../../core/design';
import type { DrawState } from './BlueprintTab';
import { blueprintConflicts, resetBlueprintConflicts } from '../../body/blueprint-conflicts';
import { applyPackagingEngine, packagingClamps, packagingEngineChoices } from '../../body/blueprint-packaging';
import { designStore } from '../state/app';
import { bodyStyleOf, fitDesign, lineStyleOf, packageFloors, patchBlueprint, setBodyStyle } from '../state/blueprint-ops';
import { useStore } from '../state/store';
import { Hint } from './BlueprintRoles';
import type { PackageFloor } from '../../body/blueprint';
import { bodyParamDefs } from '../../body';
import { formatParamValue } from '../components/display-labels';

/** Straight line (L), arc (A), tangent grips (T) and conflict markers (K): the same buttons in the panel and full-screen editors. */
export function ToolButtons({ draw, tangents, markers, onTool, setTangents, setMarkers, testPrefix = '' }: { draw: DrawState | null; tangents: boolean; markers: boolean; onTool(t: 'line' | 'arc'): void; setTangents(b: boolean): void; setMarkers(b: boolean): void; testPrefix?: string }) {
  const on = (t: 'line' | 'arc') => draw?.stage === 'place' && draw.tool === t && !draw.free;
  const style = useStore(designStore.state, (s) => lineStyleOf(s.design.body.blueprint));
  const smooth = style === 'smooth';
  const sharp = useStore(designStore.state, (s) => bodyStyleOf(s.design.body.blueprint)) === 'sharp';
  return <>
    <button class={`btn small ${on('line') ? 'on' : ''}`} aria-pressed={on('line')} data-testid={`${testPrefix}tool-line`} title="Straight line (L): click two or more points" onClick={() => onTool('line')}>Straight (L)<Hint id="blueprint.lineTool" /></button>
    <button class={`btn small ${on('arc') ? 'on' : ''}`} aria-pressed={on('arc')} data-testid={`${testPrefix}tool-arc`} title="Arc (A): click start, a point on the arc, end" onClick={() => onTool('arc')}>Arc (A)<Hint id="blueprint.arcTool" /></button>
    <button class={`btn small ${smooth ? 'on' : ''}`} aria-pressed={smooth} data-testid={`${testPrefix}tool-smooth`} title={smooth ? 'New free lines are smoothed through your points. Click for straight segments.' : 'New free lines stay straight between your points. Click to smooth them into curves.'} onClick={() => designStore.update((d) => patchBlueprint(d, { lineStyle: smooth ? 'straight' : 'smooth' }))}>{smooth ? 'Lines: Smooth' : 'Lines: Straight'}</button>
    <button class={`btn small ${sharp ? 'on' : ''}`} aria-pressed={sharp} data-testid={`${testPrefix}tool-body-style`} title={sharp ? 'Sharp body: crisp creases at the corners you drew, flat panels between them (box-like cars). Click for a smooth, rounded body.' : 'Smooth body: corners are rounded and the surface is faired. Click for crisp creases at your corners and flat panels (box-like cars).'} onClick={() => designStore.update((d) => setBodyStyle(d, sharp ? 'smooth' : 'sharp'))}>{sharp ? 'Body: Sharp' : 'Body: Smooth'}</button>
    <button class={`btn small ${tangents ? 'on' : ''}`} aria-pressed={tangents} data-testid={`${testPrefix}tool-tangents`} title="Tangents (T): show tangent grips on the selected handle" onClick={() => setTangents(!tangents)}>Tangents (T)<Hint id="blueprint.tangent" /></button>
    <button class={`btn small ${markers ? 'on' : ''}`} aria-pressed={markers} data-testid={`${testPrefix}tool-conflicts`} title="Conflict markers (K)" onClick={() => setMarkers(!markers)}>Conflicts (K)<Hint id="blueprint.disagree" /></button>
  </>;
}

/** Places where curves of different views disagree by 10 mm or more; click an entry to select the curve. */
export function DisagreePanel({ onPick, compact }: { onPick(id: string, view: ReferenceView): void; compact?: boolean }) {
  const d = useStore(designStore.state, s => s.design);
  const list = disagreementsOf(d);
  if (!list.length) return compact ? null : <p class="muted" data-testid="blueprint-disagree-none">No curve disagrees with another view by 10 mm or more.<Hint id="blueprint.disagree" /></p>;
  return <div class="stack selected-box" data-testid="blueprint-disagree">
    <strong>Views disagree ({list.length})<Hint id="blueprint.disagree" /></strong>
    {list.map(x => <button key={x.id} type="button" class="bp-linklike" data-testid="blueprint-disagree-item" onClick={() => onPick(x.outline, x.marks[0].view)}>{x.message}</button>)}
  </div>;
}

export function BlueprintDrawingTools({ onPick }: { onPick?: (id: string, view: ReferenceView) => void } = {}) {
  const d = useStore(designStore.state, s => s.design);
  const conflicts = blueprintConflicts(d);
  const floors = useMemo(() => packageFloors(d), [d]);
  const clamps = packagingClamps(d, floors);
  return <div class="stack">
    {onPick && <DisagreePanel onPick={onPick} />}
    {conflicts.length > 0 && <div class="stack selected-box" data-testid="blueprint-conflicts">
      <strong>Drawing / inherited settings<Hint id="blueprint.conflicts" /></strong>
      {conflicts.map(c => <div key={c.id}><span>{c.message} </span><button class="btn small" onClick={() => designStore.update(d => resetBlueprintConflicts(d, c.id))}>Reset</button></div>)}
      <button class="btn small" onClick={() => designStore.update(d => resetBlueprintConflicts(d))}>Reset all listed settings</button>
    </div>}
    {clamps.length > 0 && <div class="stack selected-box" data-testid="blueprint-package-clamps">
      <strong>Packaging holds the profile<Hint id="blueprint.packaging" /></strong>
      {clamps.map(c => <span key={c.label}>{c.label}: drawing is up to {(c.miss * 1000).toFixed(0)} mm below the limit.</span>)}
      {clamps.some(c => c.label === 'engine') && <label class="field"><span>Engine by era / class<Hint id="blueprint.enginePreset" /></span>
        <select value="" onChange={e => { const id = e.currentTarget.value; if (id) designStore.update(d => fitDesign(applyPackagingEngine(d, id)).design); }}>
          <option value="">Choose engine and refit…</option>
          {packagingEngineChoices(d).map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
      </label>}
      <p class="muted">Engine changes are explicit and undoable. Head-room stays a hard limit. Side-view shaded bars show the limits.</p>
    </div>}
  </div>;
}

export function PackagingOverlay({ floors }: { floors: PackageFloor[] }) {
  return <g pointer-events="none" data-testid="blueprint-packaging-overlay" aria-label="Engine floor and occupant head-room limits">
    {floors.map((f, i) => <g key={i}>
      <rect x={f.y0} y={-f.z} width={f.y1 - f.y0} height={0.035} fill={f.label === 'engine' ? '#ee9b35' : '#b88aef'} opacity={0.3} />
      <line x1={f.y0} x2={f.y1} y1={-f.z} y2={-f.z} stroke={f.label === 'engine' ? '#ee9b35' : '#b88aef'} stroke-width={0.009} />
      {(i === 0 || f.label !== floors[i - 1].label) && <text x={f.y0} y={-f.z - 0.025} fill={f.label === 'engine' ? '#ee9b35' : '#b88aef'} font-size={0.065}>{f.label}</text>}
    </g>)}
  </g>;
}

/** A cage residual is not a whole-car fidelity score; expose the evidence and assumptions separately. */
export function InferenceReport({ result }: { result: import('../../body/blueprint-solve').BlueprintSolveResult | null }) {
  if (!result?.inferred.length) return null;
  return <details data-testid="blueprint-inference-report">
    <summary>{result.inferred.length} global settings inferred / estimated<Hint id="blueprint.inferGlobals" /></summary>
    <ul>{result.inferred.map((s, i) => { const shown=formatParamValue(bodyParamDefs,s.id,s.value); return <li key={`${s.id}-${i}`}><strong>{shown.label}</strong>: {shown.value}{s.approximate ? ' (estimate)' : ''} — {s.source}</li>; })}</ul>
    <p class="muted">Unobserved settings retain their defaults. Check built-car fidelity and renders: a small cage residual does not rule out dents or conflicting views.</p>
  </details>;
}
