import type { EngineSpec } from '../../core/contracts';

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

export function EngineChart({ spec, unit }: { spec: EngineSpec; unit: 'kW' | 'hp' }) {
  const k = unit === 'hp' ? 1.34102 : 1;
  const maxRpm = Math.max(spec.maxRPM, ...spec.torqueCurve.map((p) => p[0]));
  const xMax = Math.ceil(maxRpm / 1000) * 1000 || 1000;
  const tMax = niceMax(Math.max(...spec.torqueCurve.map((p) => p[1]), 1));
  const pMax = niceMax(Math.max(...spec.powerCurve.map((p) => p[1] * k), 1));
  const sx = (x: number) => L + (x / xMax) * (W - L - R);
  const syT = (y: number) => T + (1 - y / tMax) * (H - T - B);
  const syP = (y: number) => T + (1 - y / pMax) * (H - T - B);
  const power: [number, number][] = spec.powerCurve.map(([r, p]) => [r, p * k]);
  const xt: number[] = [];
  const step = xMax > 8000 ? 2000 : 1000;
  for (let x = 0; x <= xMax; x += step) xt.push(x);
  const yt = [0, 0.25, 0.5, 0.75, 1];
  return (
    <svg class="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Torque and power curves" data-testid="engine-chart">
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
      <path class="curve torque" d={path(spec.torqueCurve, sx, syT)} data-testid="torque-path" />
      <path class="curve power" d={path(power, sx, syP)} data-testid="power-path" />
      <circle class="peak torque" cx={sx(spec.peakTorque.rpm)} cy={syT(spec.peakTorque.nm)} r="4" />
      <circle class="peak power" cx={sx(spec.peakPower.rpm)} cy={syP(spec.peakPower.kw * k)} r="4" />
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
