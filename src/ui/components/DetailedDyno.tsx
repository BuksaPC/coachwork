import { useMemo, useState } from 'preact/hooks';
import type { EngineVariant } from '../../core/design';
import type { EngineSpec } from '../../core/contracts';
import { cycleInputKey } from '../../engine/cycle';
import { currentDyno } from '../../engine/cycle/stored';
import { designStore, service } from '../state/app';

/** Plain SVG plots retain the order of samples, including the closed p-V loop. */
function Trace({ points, xLabel, yLabel, label }: { points: [number, number][]; xLabel: string; yLabel: string; label: string }) {
  const xMax = Math.max(1e-6, ...points.map(p => p[0])) * 1.05;
  const yMax = Math.max(1, ...points.map(p => p[1])) * 1.05;
  const sx = (x: number) => 55 + x / xMax * 330, sy = (y: number) => 175 - y / yMax * 155;
  const path = points.map(([x, y], i) => `${i ? 'L' : 'M'}${sx(x).toFixed(2)},${sy(y).toFixed(2)}`).join(' ');
  const num = (v: number) => v < 2 ? v.toFixed(2) : Math.round(v).toString();
  return <svg class="chart" viewBox="0 0 440 225" role="img" aria-label={label}>
    {[0, 0.5, 1].map(f => <g key={f}>
      <line class="grid" x1="55" x2="385" y1={sy(f * yMax)} y2={sy(f * yMax)} />
      <text class="tick" x="49" y={sy(f * yMax) + 4} text-anchor="end">{num(f * yMax)}</text>
      <text class="tick" x={sx(f * xMax)} y="191" text-anchor="middle">{num(f * xMax)}</text>
    </g>)}
    <path class="curve torque" d={path} />
    <text class="axis-title" x="220" y="215" text-anchor="middle">{xLabel}</text>
    <text class="axis-title" transform="translate(12 100) rotate(-90)" text-anchor="middle">{yLabel}</text>
  </svg>;
}
export function DetailedDynoPanel({ variant, spec }: { variant: EngineVariant; spec: EngineSpec }) {
  const [running, setRunning] = useState(false), [error, setError] = useState(''), [rpm, setRpm] = useState(0);
  const detailed = useMemo(() => currentDyno(variant), [variant]);
  const unsupported = !!spec.electric || variant.values['layout.type'] === 'rotary';
  const point = detailed?.points.find(p => p.rpm === rpm) ?? detailed?.points.find(p => p.rpm === detailed.peakPower.rpm) ?? detailed?.points[0];
  const run = async () => {
    setRunning(true); setError('');
    const sourceValues = variant.values;
    const id = variant.id, values = { ...sourceValues }, key = cycleInputKey(values);
    try {
      const result = await service.detailedDyno(values);
      // Ignore late replies if hardware changed, the variant was deleted, or the user switched designs.
      designStore.update(d => {
        const match = d.engines.find(e => e.id === id && e.values === sourceValues && cycleInputKey(e.values) === key);
        return match ? { ...d, engines: d.engines.map(e => e === match ? { ...e, detailedDyno: result } : e) } : d;
      });
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setRunning(false); }
  };
  const delta = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}`;
  return <section class="selected-box stack" data-testid="detailed-dyno" aria-busy={running}>
    <h3 class="sub">Detailed dyno</h3>
    <button class="btn" disabled={running || unsupported} onClick={run}>{running ? 'Running detailed dyno…' : 'Run detailed dyno'}</button>
    {unsupported && <p>Detailed piston cycles do not apply to this engine; the fast curve is used.</p>}
    {error && <p role="alert">{error}</p>}
    {!detailed && variant.detailedDyno && !unsupported && <p role="status">Saved dyno is stale. Run again to update the overlay and export curve.</p>}
    {detailed && <>
      <p class="mono" role="status">Detailed: {detailed.peakPower.kw.toFixed(1)} kW / {detailed.peakTorque.nm.toFixed(1)} Nm.<br />
        Peak difference from fast: {delta(detailed.peakPower.kw - spec.peakPower.kw)} kW / {delta(detailed.peakTorque.nm - spec.peakTorque.nm)} Nm.</p>
      <p>Dashed curves: detailed torque and power. Solid curves: fast model.</p>
      <label class="field"><span><input type="checkbox" checked={variant.useDetailedCurve === true} onChange={e => {
        const useDetailedCurve = e.currentTarget.checked;
        designStore.update(d => ({ ...d, engines: d.engines.map(v => v.id === variant.id ? { ...v, useDetailedCurve } : v) }));
      }} /> Use detailed curve for export</span></label>
      <Trace points={detailed.veCurve.map(([r, ve]) => [r, ve * 100])} xLabel="Engine speed (rpm)" yLabel="VE (%)" label="Detailed volumetric efficiency versus rpm, referenced to manifold density" />
      <label class="field"><span>Pressure trace speed</span><select aria-label="Pressure trace rpm" value={point?.rpm} onChange={e => setRpm(+e.currentTarget.value)}>
        {detailed.points.map(p => <option key={p.rpm} value={p.rpm}>{p.rpm} rpm</option>)}
      </select></label>
      {point && <>
        <p class="mono">{point.cycles} cycles · {point.converged ? 'converged' : 'cycle limit reached'} · error {(point.convergenceError * 100).toFixed(2)}%</p>
        <Trace points={point.samples.map(s => [s.volumeM3 * 1e6, s.pressurePa / 1e5])} xLabel="Cylinder volume (cm³)" yLabel="Pressure (bar absolute)" label={`Cylinder p-V loop at ${point.rpm} rpm`} />
        <Trace points={point.samples.map(s => [s.angleDeg, s.pressurePa / 1e5])} xLabel="Crank angle (°, firing TDC = 0 / 720)" yLabel="Pressure (bar absolute)" label={`Cylinder pressure versus crank angle at ${point.rpm} rpm`} />
      </>}
      {detailed.warnings.map(w => <p key={w} class="warnings">{w}</p>)}
    </>}
  </section>;
}
