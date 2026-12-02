/**
 * Handling and performance charts (understeer/oversteer, balance vs speed, yaw gain, tractive force, acceleration,
 * g-g diagram). Same SVG style as charts.tsx; every chart is a pure function of an Analysis, so they update live.
 */
import type { Analysis } from '../../analysis';

const W = 440,
  H = 250,
  L = 52,
  R = 16,
  T = 14,
  B = 38;

function niceStep(range: number): number {
  const raw = range / 5;
  const p = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= raw) return m * p;
  return 10 * p;
}
function ticks(lo: number, hi: number): number[] {
  const st = niceStep(hi - lo);
  const out: number[] = [];
  for (let v = Math.ceil(lo / st) * st; v <= hi + st * 1e-6; v += st) out.push(Math.abs(v) < st * 1e-6 ? 0 : v);
  return out;
}
const fmt = (v: number) => (Math.abs(v) >= 100 || Number.isInteger(v) ? String(Math.round(v)) : v.toFixed(Math.abs(v) < 1 ? 2 : 1));

export interface Series {
  label: string;
  points: { x: number; y: number }[];
  cls?: string;
  dashed?: boolean;
  /** CSS colour, overriding the class. */
  color?: string;
}
export interface Marker {
  x: number;
  y: number;
  label: string;
  /** Which side of the point the label goes; 'end' puts it up and to the left. Default 'start' (up and right). */
  anchor?: 'start' | 'end';
}

export function LineChart({
  series,
  xLabel,
  yLabel,
  testId,
  aria,
  xRange,
  yRange,
  zeroLine,
  markers = [],
  regions,
  closed,
  vline,
  squarePlot
}: {
  series: Series[];
  xLabel: string;
  yLabel: string;
  testId: string;
  aria: string;
  xRange?: [number, number];
  yRange?: [number, number];
  zeroLine?: boolean;
  markers?: Marker[];
  /** Text drawn in the upper / lower part of the plot, e.g. understeer / oversteer. */
  regions?: { top: string; bottom: string };
  closed?: boolean;
  /** A dashed vertical marker at this x (e.g. the travel scrubber). */
  vline?: number;
  /** Keep one x unit the same visual size as one y unit (used by the g-g envelope). */
  squarePlot?: boolean;
}) {
  const pts = series.flatMap((s) => s.points).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  const xs = pts.map((p) => p.x),
    ys = pts.map((p) => p.y);
  const x0 = xRange?.[0] ?? Math.min(0, ...xs, 0),
    x1 = xRange?.[1] ?? Math.max(...xs, x0 + 1);
  let y0 = yRange?.[0] ?? Math.min(0, ...ys),
    y1 = yRange?.[1] ?? Math.max(...ys, y0 + 1);
  if (!yRange) {
    const pad = (y1 - y0) * 0.06 || 0.5;
    if (y1 > 0) y1 += pad;
    if (y0 < 0) y0 -= pad;
  }
  const plotWidth = squarePlot ? H - T - B : W - L - R;
  const plotLeft = squarePlot ? (W - plotWidth) / 2 : L;
  const plotRight = plotLeft + plotWidth;
  const sx = (x: number) => plotLeft + ((x - x0) / (x1 - x0 || 1)) * plotWidth;
  const sy = (y: number) => T + (1 - (y - y0) / (y1 - y0 || 1)) * (H - T - B);
  const d = (p: { x: number; y: number }[]) => p.filter((q) => Number.isFinite(q.x) && Number.isFinite(q.y)).map((q, i) => `${i ? 'L' : 'M'}${sx(q.x).toFixed(1)},${sy(q.y).toFixed(1)}`).join(' ') + (closed ? ' Z' : '');
  const xt = ticks(x0, x1),
    yt = ticks(y0, y1);
  return (
    <div class="chart-box">
      <svg class="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={aria} data-testid={testId}>
        {yt.map((v) => (
          <g key={`y${v}`}>
            <line class="grid" x1={plotLeft} x2={plotRight} y1={sy(v)} y2={sy(v)} />
            <text class="tick" x={plotLeft - 6} y={sy(v) + 3} text-anchor="end">{fmt(v)}</text>
          </g>
        ))}
        {xt.map((v) => (
          <text key={`x${v}`} class="tick" x={sx(v)} y={H - B + 14} text-anchor="middle">{fmt(v)}</text>
        ))}
        {vline !== undefined && vline >= x0 && vline <= x1 && <line class="vline" x1={sx(vline)} x2={sx(vline)} y1={T} y2={H - B} />}
        {zeroLine && y0 < 0 && y1 > 0 && <line class="zero" x1={plotLeft} x2={plotRight} y1={sy(0)} y2={sy(0)} />}
        {regions && (
          <>
            <text class="region" x={plotLeft + 8} y={T + 14}>{regions.top}</text>
            <text class="region" x={plotLeft + 8} y={H - B - 16}>{regions.bottom}</text>
          </>
        )}
        {series.map((s, i) => (
          <path key={s.label} class={`curve hs hs${i % 6} ${s.cls ?? ''} ${s.dashed ? 'dashed' : ''}`} style={s.color ? { stroke: s.color } : undefined} d={d(s.points)} data-series={s.label} />
        ))}
        {markers.map((m) => (
          <g key={m.label}>
            <circle class="peak torque" cx={sx(m.x)} cy={sy(m.y)} r="3.5" />
            <text class="tick marker-label" x={m.anchor === 'end' ? sx(m.x) - 7 : sx(m.x) + 6} y={sy(m.y) - 6} text-anchor={m.anchor === 'end' ? 'end' : 'start'}>{m.label}</text>
          </g>
        ))}
        <text class="axis-title" x={(plotLeft + plotRight) / 2} y={H - 6} text-anchor="middle">{xLabel}</text>
        <text class="axis-title" transform={`translate(12 ${(T + H - B) / 2}) rotate(-90)`} text-anchor="middle">{yLabel}</text>
      </svg>
      {series.length > 1 && (
        <div class="legend" aria-hidden="true">
          {series.map((s, i) => (
            <span key={s.label}><i class={`sw hs${i % 6} ${s.dashed ? 'dashed' : ''}`} style={s.color ? { background: s.color } : undefined} />{s.label}</span>
          ))}
        </div>
      )}
    </div>
  );
}

const hue = (i: number, n: number) => `hsl(${30 + (i * 300) / Math.max(1, n)} 70% 62%)`;

export function UndersteerChart({ a }: { a: Analysis }) {
  const h = a.handling;
  const pts = h.steerCurve;
  return (
    <LineChart
      testId="understeer-chart"
      aria="Steering wheel angle needed versus lateral acceleration, with the neutral steer line"
      xLabel={`Lateral acceleration (g) at ${(h.refSpeed * 3.6).toFixed(0)} km/h`}
      yLabel="Steering wheel angle (deg)"
      series={[
        { label: 'This car', points: pts.map((p) => ({ x: p.ay, y: p.steerWheel })) },
        { label: 'Neutral steer', points: pts.map((p) => ({ x: p.ay, y: p.neutral })), dashed: true }
      ]}
      regions={{ top: 'above neutral: understeer', bottom: 'below neutral: oversteer' }}
      yRange={[0, Math.max(10, ...pts.map((p) => Math.max(p.steerWheel, p.neutral))) * 1.05]}
    />
  );
}

export function BalanceChart({ a }: { a: Analysis }) {
  const b = a.handling.balanceBySpeed;
  return (
    <LineChart
      testId="balance-chart"
      aria="Understeer gradient versus speed"
      xLabel="Speed (km/h)"
      yLabel="Understeer gradient (deg/g)"
      zeroLine
      series={[
        { label: 'Low lateral g', points: b.map((p) => ({ x: p.speed * 3.6, y: p.kLow })) },
        { label: '80 % of limit', points: b.map((p) => ({ x: p.speed * 3.6, y: p.kHigh })), dashed: true }
      ]}
      regions={{ top: 'understeer', bottom: 'oversteer' }}
    />
  );
}

export function YawGainChart({ a }: { a: Analysis }) {
  return (
    <LineChart
      testId="yaw-chart"
      aria="Yaw rate gain versus speed"
      xLabel="Speed (km/h)"
      yLabel="Yaw rate gain (deg/s per deg)"
      series={[{ label: 'Yaw gain', points: a.handling.yawGain }]}
    />
  );
}

export function TractiveChart({ a }: { a: Analysis }) {
  const t = a.performance.tractive;
  const n = t.gears.length;
  return (
    <LineChart
      testId="tractive-chart"
      aria="Tractive force per gear versus speed, with drag and the traction limit"
      xLabel="Speed (km/h)"
      yLabel="Force at the wheels (N)"
      series={[
        ...t.gears.map((g, i) => ({ label: `Gear ${g.label}`, points: g.points, color: hue(i, n) })),
        { label: 'Drag + rolling', points: t.resistance, dashed: true, color: 'var(--bad)' },
        { label: 'Traction limit', points: t.tractionLimit, dashed: true, color: 'var(--ok)' }
      ]}
      yRange={[0, Math.max(...t.gears.flatMap((g) => g.points.map((p) => p.y)), 1000) * 1.05]}
    />
  );
}

export function AccelChart({ a }: { a: Analysis }) {
  const p = a.performance;
  const marks: Marker[] = [];
  if (p.t0to100) marks.push({ x: p.t0to100, y: 100, label: `100 km/h ${p.t0to100.toFixed(1)} s` });
  if (p.t0to200) marks.push({ x: p.t0to200, y: 200, label: `200 km/h ${p.t0to200.toFixed(1)} s` });
  return <LineChart testId="accel-chart" aria="Speed versus time from standstill" xLabel="Time (s)" yLabel="Speed (km/h)" series={[{ label: 'Speed', points: p.accelCurve }]} markers={marks} />;
}

export function GgChart({ a }: { a: Analysis }) {
  const gg = a.handling.gg;
  const m = Math.max(...gg.map((p) => Math.abs(p.x)), ...gg.map((p) => Math.abs(p.y)), 0.5) * 1.05;
  return (
    <LineChart
      testId="gg-chart"
      aria="Estimated g-g diagram"
      xLabel="Lateral acceleration (g)"
      yLabel="Longitudinal (g), up = accelerating"
      series={[{ label: 'Envelope', points: gg }]}
      xRange={[-m, m]}
      yRange={[-m, m]}
      closed
      zeroLine
      squarePlot
    />
  );
}

export function RideTable({ a }: { a: Analysis }) {
  const r = a.handling.ride;
  const row = (name: string, x: Analysis['handling']['ride']['front']) => (
    <tr key={name}>
      <th scope="row">{name}</th>
      <td>{x.freq.toFixed(2)} Hz</td>
      <td class={x.zetaBump < 0.2 || x.zetaBump > 1 ? 'warn' : ''}>{x.zetaBump.toFixed(2)}</td>
      <td class={x.zetaRebound < 0.2 || x.zetaRebound > 1.2 ? 'warn' : ''}>{x.zetaRebound.toFixed(2)}</td>
      <td>{x.hopHz.toFixed(1)} Hz</td>
    </tr>
  );
  return (
    <table class="spec-table" data-testid="ride-table">
      <thead>
        <tr><th></th><th>Ride freq.</th><th>Bump ζ</th><th>Rebound ζ</th><th>Wheel hop</th></tr>
      </thead>
      <tbody>
        {row('Front', r.front)}
        {row('Rear', r.rear)}
      </tbody>
      <caption>Flat-ride ratio (rear / front frequency): {a.handling.flatRideRatio.toFixed(2)}. Aim for 1.1 to 1.3, damping ratios 0.2 to 0.7 in bump.</caption>
    </table>
  );
}

export const gearsOf = (a: Analysis) => a.performance.gearing;
