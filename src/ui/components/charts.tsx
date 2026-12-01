import type { DetailedDyno } from '../../engine/cycle';
import { useState } from 'preact/hooks';
import type { EngineSpec } from '../../core/contracts';
import { hybridOutput } from '../../engine/hybrid';
import { failureTorqueScale } from '../../engine/failure';

function niceMax(v: number): number {
  if (!(v > 0)) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}
const path = (pts: [number, number][], sx: (x: number) => number, sy: (y: number) => number) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${sx(x).toFixed(1)},${sy(y).toFixed(1)}`).join(' ');

const W = 440,
  H = 250,
  L = 56,
  R = 56,
  T = 14,
  B = 38;

export function interp(pts: [number, number][], x: number): number {
  if (!pts.length) return 0;
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i][0]) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      return x1 === x0 ? y1 : y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return pts[pts.length - 1][1];
}

export function engineBoostCurve(spec: EngineSpec): [number, number][] | undefined {
  const c = spec.turbo?.boostCurve ?? spec.supercharger?.boostCurve;
  return c && c.length ? c : undefined;
}
/** Combustion + motor torque (and power), with the motor part cut where the failure envelope stops the engine. */
export function hybridCombined(spec: EngineSpec) {
  return hybridOutput(spec, (r) => (spec.failure ? failureTorqueScale(spec.failure, r) : 1));
}
export function hybridCombinedCurve(spec: EngineSpec): [number, number][] | undefined {
  return hybridCombined(spec)?.systemTorque;
}
/** Closed polygon between a lower and an upper curve (the motor's share stacked on the combustion curve). */
const band = (lo: [number, number][], hi: [number, number][], sx: (x: number) => number, sy: (y: number) => number) =>
  `${hi.map(([x, y], i) => `${i ? 'L' : 'M'}${sx(x).toFixed(1)},${sy(y).toFixed(1)}`).join(' ')} ${[...lo].reverse().map(([x, y]) => `L${sx(x).toFixed(1)},${sy(y).toFixed(1)}`).join(' ')} Z`;

export function EngineChart({ spec, unit, showBoost = false, showHybrid = false, detailed }: { detailed?: DetailedDyno; spec: EngineSpec; unit: 'kW' | 'hp'; showBoost?: boolean; showHybrid?: boolean }) {
  const k = unit === 'hp' ? 1.34102 : 1;
  const failureRPM = spec.failure?.status === 'impossible' ? 0 : spec.failure?.firstFailure?.failureRPM;
  const detailedScale = (rpm: number) => spec.failure ? failureTorqueScale(spec.failure, rpm) : 1;
  const boost = engineBoostCurve(spec);
  const hyb = hybridCombined(spec);
  const combined = hyb?.systemTorque;
  const [cursor, setCursor] = useState<number | null>(null);
  const maxRpm = Math.max(spec.maxRPM, ...spec.torqueCurve.map((p) => p[0]));
  const xMax = Math.ceil(maxRpm / 1000) * 1000 || 1000;
  const tMax = niceMax(Math.max(...spec.torqueCurve.map((p) => p[1]), ...(detailed?.torqueCurve.map(p => p[1]) ?? []), ...(showHybrid && combined ? combined.map((p) => p[1]) : []), 1));
  const pMax = niceMax(Math.max(...spec.powerCurve.map((p) => p[1] * k), ...(showHybrid && hyb ? hyb.systemPower.map((p) => p[1] * k) : []), ...(detailed?.powerCurve.map(p => p[1] * k) ?? []), 1));
  const bMax = boost ? niceMax(Math.max(...boost.map((p) => p[1]), 0.1)) : 1;
  const sx = (x: number) => L + (x / xMax) * (W - L - R);
  const syT = (y: number) => T + (1 - y / tMax) * (H - T - B);
  const syP = (y: number) => T + (1 - y / pMax) * (H - T - B);
  const syB = (y: number) => T + (1 - y / bMax) * (H - T - B);
  const power: [number, number][] = spec.powerCurve.map(([r, p]) => [r, p * k]);
  const xt: number[] = [];
  const step = xMax > 8000 ? 2000 : 1000;
  for (let x = 0; x <= xMax; x += step) xt.push(x);
  const yt = [0, 0.25, 0.5, 0.75, 1];
  const rpmAt = (e: { clientX: number; currentTarget: SVGSVGElement }) => {
    const r = e.currentTarget.getBoundingClientRect();
    const vx = ((e.clientX - r.left) / (r.width || 1)) * W;
    return Math.max(0, Math.min(xMax, ((vx - L) / (W - L - R)) * xMax));
  };
  const rd = cursor === null ? null : {
    rpm: Math.round(cursor),
    nm: interp(spec.torqueCurve, cursor),
    kw: interp(spec.powerCurve, cursor),
    boost: boost ? interp(boost, cursor) : null,
    sysNm: showHybrid && combined ? interp(combined, cursor) : null,
    sysKw: showHybrid && hyb ? interp(hyb.systemPower, cursor) : null,
    motorNm: showHybrid && hyb ? interp(hyb.motorTorque, cursor) : null
  };
  const nudge = (d: number) => setCursor((c) => Math.max(0, Math.min(xMax, (c ?? spec.peakTorque.rpm) + d)));
  return (
    <div class="chart-box">
      <svg
        class="chart"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        tabIndex={0}
        aria-label={`Torque and power curves. ${failureRPM === undefined ? '' : `Failure zone from ${failureRPM} rpm. `}Use left and right arrow keys to read values at an engine speed.`}
        data-testid="engine-chart"
        style={{ touchAction: 'pan-y', cursor: 'crosshair' }}
        onPointerMove={(e) => setCursor(rpmAt(e))}
        onPointerDown={(e) => { try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ } setCursor(rpmAt(e)); }}
        onPointerLeave={(e) => { if (!e.buttons) setCursor(null); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') { nudge(-100); e.preventDefault(); }
          else if (e.key === 'ArrowRight') { nudge(100); e.preventDefault(); }
          else if (e.key === 'Escape') setCursor(null);
        }}
      >
        {failureRPM !== undefined && <g data-testid="engine-failure-zone">
          <title>{spec.failure?.firstFailure?.label}: {failureRPM} rpm; curve stops after failure</title>
          <rect x={sx(failureRPM)} y={T} width={Math.max(0, sx(xMax) - sx(failureRPM))} height={H - T - B} fill="#ef5555" fill-opacity="0.16" />
          <line x1={sx(failureRPM)} x2={sx(failureRPM)} y1={T} y2={H - B} stroke="#ff7770" stroke-dasharray="4 3" />
          <text x={sx(failureRPM) + 4} y={T + 25} fill="#ff8c85" font-size="10">✹ failure</text>
        </g>}
        {yt.map((f) => (
          <g key={f}>
            <line class="grid" x1={L} x2={W - R} y1={syT(tMax * f)} y2={syT(tMax * f)} />
            <text class="tick t1" x={L - 6} y={syT(tMax * f) + 3} text-anchor="end">
              {Math.round(tMax * f)}
            </text>
            <text class="tick t2" x={W - R + 6} y={syP(pMax * f) + 3}>
              {Math.round(pMax * f)}
            </text>
          </g>
        ))}
        {xt.map((x) => (
          <text key={x} class="tick" x={sx(x)} y={H - B + 14} text-anchor="middle">
            {x / 1000}k
          </text>
        ))}
        <line class="rl" x1={sx(spec.redlineRPM)} x2={sx(spec.redlineRPM)} y1={T} y2={H - B} />
        <text class="tick rl-t" x={sx(spec.redlineRPM) - 3} y={T + 9} text-anchor="end">
          redline
        </text>
        {showBoost && boost && <path class="curve boost" d={path(boost, sx, syB)} data-testid="boost-path" />}
        {showHybrid && hyb && <>
          <path class="motor-area torque" d={band(spec.torqueCurve, hyb.systemTorque, sx, syT)} data-testid="motor-torque-area" />
          <path class="motor-area power" d={band(power, hyb.systemPower.map(([r, p]) => [r, p * k] as [number, number]), sx, syP)} data-testid="motor-power-area" />
          <path class="curve hybrid" d={path(combined!, sx, syT)} data-testid="hybrid-path" />
          <path class="curve hybrid power" d={path(hyb.systemPower.map(([r, p]) => [r, p * k] as [number, number]), sx, syP)} data-testid="hybrid-power-path" />
        </>}
        <path class="curve torque" d={path(spec.torqueCurve, sx, syT)} data-testid="torque-path" />
        <path class="curve power" d={path(power, sx, syP)} data-testid="power-path" />
        {detailed && <>
          <path class="curve torque detailed" d={path(detailed.torqueCurve.map(([r, t]) => [r, t * detailedScale(r)]), sx, syT)} data-testid="detailed-torque-path" />
          <path class="curve power detailed" d={path(detailed.powerCurve.map(([r, p]) => [r, p * k * detailedScale(r)]), sx, syP)} data-testid="detailed-power-path" />
        </>}
        <circle class="peak torque" cx={sx(spec.peakTorque.rpm)} cy={syT(spec.peakTorque.nm)} r="4" />
        <circle class="peak power" cx={sx(spec.peakPower.rpm)} cy={syP(spec.peakPower.kw * k)} r="4" />
        {rd && (
          <g class="cross" pointer-events="none">
            <line x1={sx(cursor!)} x2={sx(cursor!)} y1={T} y2={H - B} />
            <circle class="peak torque" cx={sx(cursor!)} cy={syT(rd.nm)} r="3.5" />
            <circle class="peak power" cx={sx(cursor!)} cy={syP(rd.kw * k)} r="3.5" />
          </g>
        )}
        <text class="axis-title" x={(L + W - R) / 2} y={H - 6} text-anchor="middle">
          Engine speed (rpm)
        </text>
        <text class="axis-title t1" transform={`translate(12 ${(T + H - B) / 2}) rotate(-90)`} text-anchor="middle">
          Torque (Nm)
        </text>
        <text class="axis-title t2" transform={`translate(${W - 10} ${(T + H - B) / 2}) rotate(90)`} text-anchor="middle">
          Power ({unit})
        </text>
      </svg>
      <div class="readout mono" data-testid="engine-readout" aria-live="polite">
        {rd ? (
          <>
            <span>{rd.rpm} rpm</span>
            <span>{rd.nm.toFixed(0)} Nm</span>
            <span>{(rd.kw * k).toFixed(0)} {unit}</span>
            {failureRPM !== undefined && rd.rpm >= failureRPM && <span>Failure zone: {spec.failure?.firstFailure?.label}</span>}
            {rd.boost !== null && <span>{rd.boost.toFixed(2)} bar</span>}
            {rd.sysNm !== null && <span>system {rd.sysNm.toFixed(0)} Nm / {((rd.sysKw ?? 0) * k).toFixed(0)} {unit} (motor {(rd.motorNm ?? 0).toFixed(0)} Nm)</span>}
            {detailed && <span>Detailed: {(interp(detailed.torqueCurve, cursor!) * detailedScale(cursor!)).toFixed(0)} Nm / {(interp(detailed.powerCurve, cursor!) * k * detailedScale(cursor!)).toFixed(0)} {unit}</span>}
          </>
        ) : (
          <span class="dim">Hover, drag or use arrow keys on the chart to read values</span>
        )}
      </div>
    </div>
  );
}

export function GearChart({ gears, maxRpm, idle, redline, tyreRadius, finalDrive }: { gears: { label: string; ratio: number }[]; maxRpm: number; idle: number; redline: number; tyreRadius: number; finalDrive: number }) {
  const speed = (rpm: number, ratio: number) => ((rpm * 2 * Math.PI * tyreRadius) / 60 / (ratio * finalDrive)) * 3.6;
  const vmax = niceMax(Math.max(...gears.map((g) => speed(maxRpm, g.ratio)), 10));
  const xMax = Math.ceil(maxRpm / 1000) * 1000 || 1000;
  const sx = (x: number) => L + (x / xMax) * (W - L - R);
  const sy = (y: number) => T + (1 - y / vmax) * (H - T - B);
  return (
    <svg class="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Speed per gear" data-testid="gear-chart">
      {[0, 0.25, 0.5, 0.75, 1].map((f) => (
        <g key={f}>
          <line class="grid" x1={L} x2={W - R} y1={sy(vmax * f)} y2={sy(vmax * f)} />
          <text class="tick" x={L - 6} y={sy(vmax * f) + 3} text-anchor="end">
            {Math.round(vmax * f)}
          </text>
        </g>
      ))}
      {Array.from({ length: xMax / 1000 + 1 }, (_, i) => i * 1000).map((x) => (
        <text key={x} class="tick" x={sx(x)} y={H - B + 14} text-anchor="middle">
          {x / 1000}k
        </text>
      ))}
      <rect class="band" x={sx(idle)} y={T} width={Math.max(0, sx(redline) - sx(idle))} height={H - T - B} />
      {gears.map((g, i) => {
        const hue = 30 + (i * 300) / Math.max(1, gears.length);
        return (
          <g key={g.label}>
            <path class="gear" style={{ stroke: `hsl(${hue} 70% 62%)` }} d={path([[0, 0], [maxRpm, speed(maxRpm, g.ratio)]], sx, sy)} />
            <text class="tick" x={sx(maxRpm) + 3} y={sy(speed(maxRpm, g.ratio)) + 3} style={{ fill: `hsl(${hue} 70% 70%)` }}>
              {g.label}
            </text>
          </g>
        );
      })}
      <text class="axis-title" x={(L + W - R) / 2} y={H - 6} text-anchor="middle">
        Engine speed (rpm)
      </text>
      <text class="axis-title" transform={`translate(12 ${(T + H - B) / 2}) rotate(-90)`} text-anchor="middle">
        Road speed (km/h)
      </text>
    </svg>
  );
}
