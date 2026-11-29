import { useMemo, useState } from 'preact/hooks';
import { TRACKS, trackDescription, lapTimeString, simulateLap, type LapResult, type VehicleInput } from '../../analysis';
import { ChartPicker } from './ChartPicker';
import { LineChart } from './handling-charts';

const kmh = (v: number) => v * 3.6;
const speedColor = (f: number) => `hsl(${Math.round(240 - 240 * Math.min(1, Math.max(0, f)))} 80% 55%)`;

/** Small track map, each stretch coloured by speed (blue slow, red fast). */
export function TrackMap({ r }: { r: LapResult }) {
  const xs = r.samples.map((p) => p.x),
    ys = r.samples.map((p) => p.y);
  const x0 = Math.min(...xs),
    y0 = Math.min(...ys);
  const w = Math.max(...xs) - x0 || 1,
    h = Math.max(...ys) - y0 || 1;
  const size = 170,
    pad = 8;
  const k = (size - 2 * pad) / Math.max(w, h);
  const px = (x: number) => pad + (x - x0) * k + ((size - 2 * pad) - w * k) / 2;
  const py = (y: number) => size - pad - (y - y0) * k - ((size - 2 * pad) - h * k) / 2;
  const lo = Math.min(...r.samples.map((p) => p.v)),
    hi = r.maxSpeed;
  const n = r.samples.length;
  return (
    <figure class="track-map" data-testid="track-map">
      <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`Map of ${r.track.name} coloured by speed`}>
        {r.samples.map((p, i) => {
          const q = r.samples[(i + 1) % n];
          return <line key={i} x1={px(p.x)} y1={py(p.y)} x2={px(q.x)} y2={py(q.y)} stroke={speedColor((p.v - lo) / (hi - lo || 1))} stroke-width="3.2" stroke-linecap="round" />;
        })}
        <circle cx={px(r.samples[0].x)} cy={py(r.samples[0].y)} r="3.4" fill="none" stroke="var(--text)" stroke-width="1.2" />
      </svg>
      <figcaption class="muted">
        <span class="speed-ramp" aria-hidden="true" /> {kmh(lo).toFixed(0)} to {kmh(hi).toFixed(0)} km/h
      </figcaption>
    </figure>
  );
}

/** Lap-time simulation on a built-in track: lap time, speed trace, corner speeds, limit shares and a speed-coloured map. */
export function TestTrackPanel({ input }: { input: VehicleInput }) {
  const [id, setId] = useState(TRACKS[0].id);
  const track = TRACKS.find((t) => t.id === id) ?? TRACKS[0];
  const r = useMemo(() => {
    try {
      return simulateLap(input, track);
    } catch {
      return null;
    }
  }, [input, track]);
  if (!r) return <div class="empty">Lap simulation unavailable for this build.</div>;
  const pct = (x: number) => `${Math.round(x * 100)} %`;
  const slowest = r.cornerMin.reduce((a, b) => (b.speed < a.speed ? b : a), r.cornerMin[0]);
  return (
    <div class="test-track" data-testid="test-track">
      <ChartPicker label="Test track" testId="track-picker" options={TRACKS.map((t) => ({ id: t.id, label: t.name, title: trackDescription(t) }))} value={track.id} onPick={setId} />
      <p class="muted">{trackDescription(track)}</p>
      <div class="lap-top">
        <div class="cards lap-cards">
          <div class="card"><div class="card-k">Lap time</div><div class="card-v mono" data-testid="lap-time">{lapTimeString(r.lapTime)}</div><div class="card-s">{(r.length / 1000).toFixed(2)} km, avg {kmh(r.avgSpeed).toFixed(0)} km/h</div></div>
          <div class="card"><div class="card-k">Max speed</div><div class="card-v mono">{kmh(r.maxSpeed).toFixed(0)}<small> km/h</small></div></div>
          <div class="card"><div class="card-k">Slowest corner</div><div class="card-v mono">{kmh(slowest.speed).toFixed(0)}<small> km/h</small></div><div class="card-s">turn {slowest.corner}, radius {slowest.radius.toFixed(0)} m</div></div>
          <div class="card"><div class="card-k">Limited by</div><div class="card-v mono lap-share" data-testid="lap-share">{pct(r.share.throttle)} / {pct(r.share.brake)} / {pct(r.share.corner)}</div><div class="card-s">throttle / braking / cornering (of distance)</div></div>
        </div>
        <TrackMap r={r} />
      </div>
      <LineChart
        testId="lap-trace"
        aria="Speed against distance for one lap"
        xLabel="Distance (m)"
        yLabel="Speed (km/h)"
        xRange={[0, r.length]}
        yRange={[0, Math.ceil(kmh(r.maxSpeed) / 50) * 50]}
        series={[{ label: 'Speed', points: r.samples.map((p) => ({ x: p.s, y: kmh(p.v) })) }]}
      />
      <details>
        <summary class="sub">Corner speeds</summary>
        <div class="chips corner-speeds" data-testid="corner-speeds">
          {r.cornerMin.map((c) => (
            <span class="chip" key={c.corner} title={`radius ${c.radius.toFixed(0)} m`}>T{c.corner} {kmh(c.speed).toFixed(0)}</span>
          ))}
        </div>
      </details>
      <p class="muted">Quasi-steady-state point mass, flying lap: lateral limit and downforce from the handling model, power from the drivetrain force curve, braking from the brake model. No shift time, driver error or weather.</p>
    </div>
  );
}
