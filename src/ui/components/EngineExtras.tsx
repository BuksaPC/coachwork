import { useMemo } from 'preact/hooks';
import type { EngineSpec } from '../../core/contracts';
import { meshBounds } from '../../core/mesh';
import { buildEngineMeshes } from '../../engine';
import { engineSizeReadout } from '../engine-size';
import { setTab } from '../state/app';
import { humanizeIdentifier } from './display-labels';

export const ENGINE_ESSENTIALS = ['layout.type', 'layout.cylinders', 'bottom.sizing', 'bottom.displacement', 'bottom.ratio', 'bottom.bore', 'bottom.stroke', 'bottom.compression', 'ind.aspiration', 'ind.boost', 'misc.redline', 'fuel.type'];

const GEARBOX_NAMES: Record<string, string> = { manual: 'Manual', sequential: 'Sequential', dct: 'Dual-clutch (DCT)', automatic: 'Automatic', cvt: 'CVT' };
export const gearboxName = (t: unknown) => GEARBOX_NAMES[String(t)] ?? humanizeIdentifier(String(t ?? 'manual'));

/** Always-visible one-line summary: layout, cylinders, displacement, power, torque, redline, and the gearbox with a link. */
export function EngineSummary({ spec, layout, gearbox }: { spec: EngineSpec; layout: string; gearbox: string }) {
  const e = spec.electric;
  return (
    <div class="engine-summary" data-testid="engine-summary" role="status">
      {e ? <span class="big">Electric</span> : <span class="big">{layout.toUpperCase()}{spec.cylinders}</span>}
      {!e && <span><b class="mono">{spec.displacementL.toFixed(2)} L</b> ({Math.round(spec.displacementL * 1000)} cc)</span>}
      <span><b class="mono">{spec.peakPower.kw.toFixed(0)} kW</b> at {Math.round(spec.peakPower.rpm)}</span>
      <span><b class="mono">{spec.peakTorque.nm.toFixed(0)} Nm</b> at {Math.round(spec.peakTorque.rpm)}</span>
      {!e && <span>redline <b class="mono">{Math.round(spec.redlineRPM)} rpm</b></span>}
      {!e && <span>gearbox: <b>{gearboxName(gearbox)}</b> <button class="link-btn" onClick={() => setTab('drivetrain')}>change in Drivetrain</button></span>}
    </div>
  );
}

/** Live bore/stroke/displacement readout, shown right under the size inputs. */
export function SizeReadout({ values }: { values: Record<string, string | number | boolean> }) {
  const r = useMemo(() => {
    try { return engineSizeReadout(values); } catch { return null; }
  }, [values]);
  if (!r || r.rotary) return null;
  return (
    <div class="size-readout" data-testid="size-readout" role="status" aria-live="polite">
      <div class="size-stats">
        <span>Displacement<b>{r.litres.toFixed(2)} L</b><small>{Math.round(r.cc)} cc</small></span>
        <span>Per cylinder<b>{r.perCylinderCc.toFixed(0)} cc</b><small>x {r.cylinders} cylinders</small></span>
        <span>Bore x stroke<b>{r.boreMm.toFixed(1)} x {r.strokeMm.toFixed(1)} mm</b><small>{r.ratio.toFixed(2)} {r.ratio < 0.95 ? 'long-stroke' : r.ratio > 1.05 ? 'oversquare' : 'square'}{r.strokeFactor !== 1 ? `, ${r.strokeFactor > 1 ? 'stroker' : 'destroked'} crank` : ''}</small></span>
      </div>
      <p class="size-rule">Displacement = pi/4 x bore² x stroke x {r.cylinders} cylinders. Edit bore, stroke or cylinders and it follows; edit displacement and bore/stroke rescale.</p>
    </div>
  );
}

/** Small live preview of the engine: top and side silhouettes of the real generated meshes, so it follows bore, stroke and cylinders. */
export function EnginePreview({ values }: { values: Record<string, string | number | boolean> }) {
  const boxes = useMemo(() => {
    try {
      return buildEngineMeshes(values).filter((m) => m.positions.length > 0).map((m) => meshBounds([m]));
    } catch { return []; }
  }, [values]);
  if (boxes.length === 0) return <div class="engine-preview engine-preview-empty" data-testid="engine-preview-empty">No engine outline yet. Set the bore, stroke and cylinders to draw the top and side views.</div>;
  const all = meshBounds(buildEngineMeshes(values));
  const dx = all.max[0] - all.min[0], dy = all.max[1] - all.min[1], dz = all.max[2] - all.min[2];
  const W = 400, H = 180, pad = 10;
  // left: top view (x across, y along the crank); right: side view (y along, z up)
  const s = Math.min((W / 2 - 2 * pad) / Math.max(dx, 1e-3), (H - 2 * pad) / Math.max(dy, 1e-3), (W / 2 - 2 * pad) / Math.max(dy, 1e-3), (H - 2 * pad) / Math.max(dz, 1e-3));
  const top = (b: ReturnType<typeof meshBounds>) => ({ x: pad + (b.min[0] - all.min[0]) * s, y: pad + (b.min[1] - all.min[1]) * s, width: (b.max[0] - b.min[0]) * s, height: (b.max[1] - b.min[1]) * s });
  const side = (b: ReturnType<typeof meshBounds>) => ({ x: W / 2 + pad + (b.min[1] - all.min[1]) * s, y: H - pad - (b.max[2] - all.min[2]) * s, width: (b.max[1] - b.min[1]) * s, height: (b.max[2] - b.min[2]) * s });
  return (
    <svg class="engine-preview" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Engine preview: ${(dy * 1000).toFixed(0)} mm long, ${(dx * 1000).toFixed(0)} mm wide, ${(dz * 1000).toFixed(0)} mm tall`} data-testid="engine-preview">
      {boxes.map((b, i) => <rect key={`t${i}`} {...top(b)} fill="currentColor" fill-opacity="0.12" stroke="currentColor" stroke-opacity="0.45" stroke-width="0.6" />)}
      {boxes.map((b, i) => <rect key={`s${i}`} {...side(b)} fill="currentColor" fill-opacity="0.12" stroke="currentColor" stroke-opacity="0.45" stroke-width="0.6" />)}
      <text x={pad} y={H - 4} font-size="13" fill="currentColor" opacity="0.85">Top view</text>
      <text x={W / 2 + pad} y={H - 4} font-size="13" fill="currentColor" opacity="0.85">Side view: {(dy * 1000).toFixed(0)} × {(dz * 1000).toFixed(0)} mm</text>
    </svg>
  );
}
