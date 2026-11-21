import { useEffect, useId, useRef, useState } from 'preact/hooks';
import type { FixtureInstance } from '../../core/design';
import type { ParamDef, ParamValue } from '../../core/params';
import { DEFAULT_GRILLE_POINTS, GRILLE_PATTERNS, GRILLE_SHAPES, grilleOutline, parseGrillePoints } from '../../parts/grille';
import type { P2 } from '../../parts/geom';
import { designStore } from '../state/app';
import { withValue } from '../state/design-ops';
import { ValuesPanel } from './ValuesPanel';

const DEFAULT_POINTS = parseGrillePoints(DEFAULT_GRILLE_POINTS);
const clamp = (n: number) => Math.max(-1, Math.min(1, n));

/** Same validation and fallback as the geometry, including old/malformed saved designs. */
export const grilleEditorPoints = (value: ParamValue | undefined): P2[] => parseGrillePoints(value);

/** Add a handle on the selected edge, not an arbitrary point that changes the outline. */
export function insertGrillePoint(points: P2[], index: number): P2[] {
  if (points.length >= 32) return points;
  const a = points[index], b = points[(index + 1) % points.length];
  if (!a || !b) return points;
  return [...points.slice(0, index + 1), [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as P2, ...points.slice(index + 1)];
}

const tileStyle = { display: 'grid', gap: '4px', padding: '7px', textAlign: 'center' as const, alignContent: 'start', minWidth: 0, fontSize: '11px', lineHeight: '1.25' };
const gridStyle = { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '6px' };

function outlinePath(shape: string, points: P2[], radius = 0.04): string {
  return grilleOutline(shape, 1, 0.44, radius, points)
    .map((loop) => `${loop.map(([x, y], i) => `${i ? 'L' : 'M'}${60 + x * 100},${34 - y * 100}`).join(' ')}Z`).join(' ');
}

/** Lightweight SVG thumbnails: the actual geometry stays in the worker-side generator. */
function GrillePreview({ shape, pattern, points, radius }: { shape: string; pattern: string; points: P2[]; radius?: number }) {
  const id = `grille-${useId().replace(/[^\w-]/g, '')}`;
  const path = outlinePath(shape, points, radius);
  const horizontal = ['bars', 'horizontal', 'slats-horizontal'].includes(pattern);
  const vertical = ['slats', 'vertical', 'vertical-bars', 'truck'].includes(pattern);
  const square = ['eggcrate', 'square', 'square-mesh'].includes(pattern);
  const diagonal = ['mesh', 'diamond', 'diamond-mesh', 'crosshatch'].includes(pattern);
  const dotted = ['dotted', 'stud', 'studs', 'dots'].includes(pattern);
  const solid = ['solid', 'badge'].includes(pattern);
  return <svg viewBox="0 0 120 68" width="100%" aria-hidden="true" style={{ display: 'block', background: '#111820', borderRadius: '4px' }}>
    <defs><clipPath id={id}><path d={path} /></clipPath></defs>
    <path d={path} fill="#091015" stroke="#94a5b6" stroke-width="2.5" />
    <g clip-path={`url(#${id})`} stroke="#8398a8" stroke-width={pattern === 'truck' || pattern === 'vertical-bars' ? 4 : 1.4} fill="none">
      {(horizontal || square) && Array.from({ length: 7 }, (_, i) => <path key={`h${i}`} d={`M0 ${10 + i * 8} H120`} />)}
      {(vertical || square) && Array.from({ length: 13 }, (_, i) => <path key={`v${i}`} d={`M${i * 10} 0 V68`} />)}
      {diagonal && Array.from({ length: 21 }, (_, i) => <path key={`d${i}`} d={`M${i * 10 - 80} 0 l68 68 M${i * 10 - 80} 68 l68 -68`} />)}
      {pattern === 'honeycomb' && Array.from({ length: 65 }, (_, i) => {
        const row = Math.floor(i / 13), x = (i % 13) * 10 + (row % 2) * 5, y = row * 11 + 8;
        return <path key={i} d={`M${x - 5} ${y} l2.5 -5 h5 l2.5 5 -2.5 5 h-5 Z`} />;
      })}
      {dotted && Array.from({ length: 60 }, (_, i) => <circle key={i} cx={(i % 12) * 10 + 5} cy={Math.floor(i / 12) * 11 + 12} r="1.9" fill="#8398a8" />)}
      {solid && <><path d={path} fill="#35434f" /><rect x="53" y="27" width="14" height="14" rx="3" fill="#a8b5be" /></>}
    </g>
  </svg>;
}

/** Replaces the generic fixture parameter panel for grille and side/bumper intake fixtures. */
export function GrilleDesigner({ fixture, defs }: { fixture: FixtureInstance; defs: ParamDef[] }) {
  const [selectedPoint, selectPoint] = useState(0);
  const [draft, setDraft] = useState<P2[] | null>(null);
  const [pointError, setPointError] = useState<string | null>(null);
  const drag = useRef<{ index: number; pointer: number; points: P2[]; original: FixtureInstance } | null>(null);
  const basePoints = grilleEditorPoints(fixture.values.freeformPoints);
  const points = draft ?? basePoints;
  const value = (id: string, fallback: ParamValue): ParamValue => fixture.values[id] ?? defs.find((d) => d.id === id)?.default ?? fallback;
  const shape = String(value('shape', 'rect'));
  const storedPattern = String(value('style', 'mesh'));
  const pattern = storedPattern === 'mesh' ? 'diamond' : storedPattern === 'eggcrate' ? 'square' : storedPattern;
  const radius = Number(value('radius', 0.04));
  const set = (id: string, next: ParamValue) => {
    designStore.update((d) => {
      const current = d.fixtures.find((f) => f.id === fixture.id);
      return !current || current.values[id] === next ? d : withValue(d, { kind: 'fixture', id: fixture.id }, id, next);
    });
    designStore.endCoalesce();
  };
  const savePoints = (next: P2[]) => {
    const canonical = parseGrillePoints(next);
    const same = (a: P2[], b: P2[]) => JSON.stringify(a) === JSON.stringify(b);
    if (!same(canonical, next) && !same(canonical, [...next].reverse())) {
      setPointError('Keep at least three distinct points and a non-crossing outline with some area.');
      return;
    }
    setPointError(null);
    set('freeformPoints', JSON.stringify(canonical));
  };
  useEffect(() => {
    drag.current = null;
    setDraft(null);
    selectPoint(0);
    setPointError(null);
  }, [fixture.id]);
  const current = Math.min(selectedPoint, points.length - 1);
  const finishDrag = (save: boolean) => {
    const active = drag.current;
    drag.current = null;
    setDraft(null);
    if (save && active && designStore.design.fixtures.find((f) => f.id === fixture.id) === active.original) savePoints(active.points);
  };
  const frameDefs = defs.filter((d) => !['shape', 'style', 'freeformPoints'].includes(d.id));
  return <div class="stack grille-designer" data-testid="grille-designer">
    <h3 class="sub">Grille designer</h3>
    <div role="radiogroup" aria-label="Grille outline">
      <h4 class="sub">Outline shape</h4>
      <div style={gridStyle}>
        {GRILLE_SHAPES.map(([key, label]) => <button type="button" key={key} role="radio" aria-checked={shape === key} class={`vcard ${shape === key ? 'installed' : ''}`} style={tileStyle} data-grille-shape={key} onClick={() => set('shape', key)}>
          <GrillePreview shape={key} pattern="open" points={basePoints} radius={radius} /><span>{label}</span>
        </button>)}
      </div>
    </div>
    {shape === 'bodyOpening' && <p class="muted">Follows the nose grille size and height. Dragging sets a custom anchor; enable Fit position to body opening to reset it.</p>}
    {shape === 'freeform' && <section class="group" aria-label="Freeform grille points">
      <h4 class="sub">Edit polygon</h4>
      <p class="muted">Drag a handle, or select one and enter its coordinates (−1 to 1). Add a point on the selected edge. Keep the outline simple, without crossing edges.</p>
      <svg viewBox="-1.2 -1.2 2.4 2.4" role="group" aria-label="Grille polygon editor" tabIndex={0} style={{ display: 'block', width: '100%', maxHeight: '240px', background: '#111820', borderRadius: '6px', touchAction: 'none' }}
        onPointerMove={(e) => {
          const active = drag.current;
          if (!active || active.pointer !== e.pointerId) return;
          const rect = e.currentTarget.getBoundingClientRect();
          // SVG's default xMidYMid meet letterboxes rectangular containers.
          const side = Math.min(rect.width, rect.height);
          if (side <= 0) return;
          const x = clamp((e.clientX - rect.left - (rect.width - side) / 2) / side * 2.4 - 1.2);
          const y = clamp(-((e.clientY - rect.top - (rect.height - side) / 2) / side * 2.4 - 1.2));
          active.points = active.points.map((p, i) => i === active.index ? [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000] : p);
          setDraft(active.points);
        }}
        onPointerUp={(e) => { if (drag.current?.pointer === e.pointerId) finishDrag(true); }}
        onPointerCancel={() => finishDrag(false)}
        onLostPointerCapture={() => { if (drag.current) finishDrag(false); }}
        onKeyDown={(e) => { if (e.key === 'Escape') { finishDrag(false); e.preventDefault(); } }}>
        <path d="M-1 0H1 M0 -1V1" stroke="#384552" stroke-width="0.012" />
        <rect x="-1" y="-1" width="2" height="2" fill="none" stroke="#384552" stroke-width="0.012" />
        <polygon points={points.map(([x, y]) => `${x},${-y}`).join(' ')} fill="#233743" stroke="#94a5b6" stroke-width="0.025" />
        {points.map(([x, y], i) => <circle key={i} cx={x} cy={-y} r={i === current ? 0.065 : 0.045} fill={i === current ? '#f3c46e' : '#9cc9d6'} stroke="#111820" stroke-width="0.018" role="button" aria-label={`Select polygon point ${i + 1}`} tabIndex={0}
          onClick={() => selectPoint(i)}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { selectPoint(i); e.preventDefault(); } }}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            selectPoint(i);
            drag.current = { index: i, pointer: e.pointerId, points: basePoints.map((p) => [...p]), original: fixture };
            e.currentTarget.ownerSVGElement?.setPointerCapture(e.pointerId);
          }} />)}
      </svg>
      {pointError && <p class="muted" role="alert">{pointError}</p>}
      <label class="field"><span>Selected point</span><select aria-label="Selected polygon point" value={current} onChange={(e) => selectPoint(Number(e.currentTarget.value))}>
        {points.map((_, i) => <option key={i} value={i}>Point {i + 1}</option>)}
      </select></label>
      <div class="row-actions wrap">
        {(['X', 'Y'] as const).map((axis, a) => <label key={axis} class="field"><span>{axis}</span><input class="numeric mono" type="number" min={-1} max={1} step={0.01} aria-label={`Polygon point ${axis}`} value={points[current][a]} onChange={(e) => {
          const n = Number(e.currentTarget.value);
          if (e.currentTarget.value.trim() && Number.isFinite(n)) savePoints(basePoints.map((p, i) => i === current ? p.map((v, k) => k === a ? clamp(n) : v) as P2 : p));
        }} /></label>)}
      </div>
      <div class="row-actions wrap">
        <button type="button" class="btn small" disabled={points.length >= 32} onClick={() => { savePoints(insertGrillePoint(basePoints, current)); selectPoint(current + 1); }}>Add point on edge</button>
        <button type="button" class="btn small" disabled={points.length <= 3} onClick={() => { savePoints(basePoints.filter((_, i) => i !== current)); selectPoint(Math.max(0, current - 1)); }}>Remove point</button>
        <button type="button" class="btn small" onClick={() => { savePoints(DEFAULT_POINTS); selectPoint(0); }}>Reset polygon</button>
      </div>
    </section>}
    <div role="radiogroup" aria-label="Grille infill pattern">
      <h4 class="sub">Infill pattern</h4>
      <div style={gridStyle}>
        {GRILLE_PATTERNS.map(([key, label]) => <button type="button" key={key} role="radio" aria-checked={pattern === key} class={`vcard ${pattern === key ? 'installed' : ''}`} style={tileStyle} data-grille-pattern={key} onClick={() => set('style', key)}>
          <GrillePreview shape={shape} pattern={key} points={basePoints} radius={radius} /><span>{label}</span>
        </button>)}
      </div>
    </div>
    <ValuesPanel defs={frameDefs} target={{ kind: 'fixture', id: fixture.id }} id="grille-params" />
  </div>;
}
