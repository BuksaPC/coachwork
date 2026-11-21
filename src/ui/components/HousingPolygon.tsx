import type { FixtureInstance } from '../../core/design';
import { parseGrillePoints } from '../../parts/grille';
import { designStore } from '../state/app';
import { withValue } from '../state/design-ops';
import { insertGrillePoint } from './GrilleDesigner';

/** Shares grille validation: normalized, simple CCW outline, persisted as plain JSON. */
export function HousingPolygon({ fixture }: { fixture: FixtureInstance }) {
  if (fixture.values.housing !== true || fixture.values.housingShape !== 'polygon') return null;
  const points = parseGrillePoints(fixture.values.housingPoints);
  const save = (next: [number, number][]) => designStore.update((d) => withValue(d, { kind: 'fixture', id: fixture.id }, 'housingPoints', JSON.stringify(parseGrillePoints(next))));
  return <section aria-label="Housing polygon points"><h4 class="sub">Housing outline points</h4>
    <svg viewBox="-1.1 -1.1 2.2 2.2" width="100%" style={{ maxHeight: '160px', background: '#111820' }}><polygon points={points.map(([x, y]) => `${x},${-y}`).join(' ')} fill="#233743" stroke="#94a5b6" stroke-width="0.025" /></svg>
    {points.map((p, i) => <div class="row-actions" key={i}><span>{i + 1}</span>{p.map((value, axis) => <input class="numeric" aria-label={`Housing point ${i + 1} ${axis ? 'Y' : 'X'}`} type="number" min={-1} max={1} step={0.01} value={value} onChange={(e) => { const n = e.currentTarget.valueAsNumber; if (Number.isFinite(n)) save(points.map((p, j) => j === i ? p.map((x, k) => k === axis ? Math.max(-1, Math.min(1, n)) : x) as [number, number] : p)); }} />)}<button class="btn small" disabled={points.length <= 3} onClick={() => save(points.filter((_, j) => j !== i))}>Remove</button><button class="btn small" disabled={points.length >= 32} onClick={() => save(insertGrillePoint(points, i))}>Split edge</button></div>)}
  </section>;
}
