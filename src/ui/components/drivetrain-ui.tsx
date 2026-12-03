/** Drivetrain tab building blocks: option tiles, ratio helper, gear table, charts. All numbers come from analysis/drivetrain.ts. */
import { useEffect, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import {
  GEARBOX_INFO,
  CLUTCH_INFO,
  gearForSpeed,
  gearboxMassKg,
  lockCurve,
  lockSpecFromValues,
  powerBalancedTopSpeed,
  progressiveRatios,
  splitMuTraction,
  torqueBias,
  upshiftDrops,
  type DrivetrainResult
} from '../../analysis/drivetrain';
import type { VehicleInput } from '../../analysis/types';
import type { Values } from '../../core/design';
import { designStore } from '../state/app';
import { withValue } from '../state/design-ops';
import { LineChart, type Series } from './handling-charts';
import { Stat } from './HandlingPanel';

export interface Kind {
  id: string;
  name: string;
  text: string;
  pro: string;
  con: string;
  icon: string;
}

const set = (id: string, value: string | number | boolean) => designStore.update((d) => withValue(d, { kind: 'drivetrain' }, id, value));

/** A radiogroup of tiles; `compact` drops the description so seven choices still fit in a row. */
export function OptionTiles({ label, value, kinds, onPick, testId, compact }: { label: string; value: string; kinds: Kind[]; onPick(id: string): void; testId: string; compact?: boolean }) {
  const on = kinds.find((k) => k.id === value);
  return (
    <div class="stack" style={{ gap: '6px' }}>
      <div class={`tiles ${compact ? 'compact' : ''}`} role="radiogroup" aria-label={label} data-testid={testId}>
        {kinds.map((k) => (
          <button key={k.id} type="button" role="radio" aria-checked={value === k.id} class={`tile ${value === k.id ? 'on' : ''}`} data-option={k.id} title={k.text} onClick={() => onPick(k.id)}>
            <svg viewBox="0 0 32 34" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d={k.icon} /></svg>
            <span class="t-name">{k.name}</span>
            {!compact && <span>{k.text}</span>}
            {!compact && <span class="t-pro">+ {k.pro}</span>}
            {!compact && <span class="t-con">- {k.con}</span>}
          </button>
        ))}
      </div>
      {compact && on && (
        <p class="muted" data-testid={`${testId}-note`}>
          <b>{on.name}.</b> {on.text} <span class="t-pro">+ {on.pro}</span> <span class="t-con">- {on.con}</span>
        </p>
      )}
    </div>
  );
}

export const DIFF_KINDS: Kind[] = [
  { id: 'open', name: 'Open', text: 'Splits torque equally; the wheel with less grip decides how much the axle can pull.', pro: 'Cheap, light, smooth.', con: 'One-wheel spin on low grip.', icon: 'M8 17a4 4 0 1 0 8 0 4 4 0 1 0-8 0M16 17a4 4 0 1 0 8 0 4 4 0 1 0-8 0' },
  { id: 'lsd', name: 'Clutch LSD', text: 'Clutch packs resist a speed difference: preload plus a share of the input torque. Coast lock of 0 is 1-way, below power lock 1.5-way, equal 2-way.', pro: 'Tunable, strong lock.', con: 'Wears, can push in corners.', icon: 'M6 8v18M26 8v18M10 10h4M10 15h4M10 20h4M18 10h4M18 15h4M18 20h4' },
  { id: 'torsen', name: 'Torsen', text: 'Worm gears bias torque to the wheel with grip up to a bias ratio; reacts in no time, no wear parts.', pro: 'Smooth, instant, durable.', con: 'Needs torque on both wheels.', icon: 'M6 11l20 12M6 23l20-12M16 6v22' },
  { id: 'viscous', name: 'Viscous', text: 'A silicone coupling stiffens as the two sides turn at different speeds.', pro: 'Cheap, progressive.', con: 'Slow to act, fades with heat.', icon: 'M5 11c4-4 6 4 11 0s7 4 11 0M5 18c4-4 6 4 11 0s7 4 11 0M5 25c4-4 6 4 11 0s7 4 11 0' },
  { id: 'locked', name: 'Locked / spool', text: 'Both wheels forced to the same speed.', pro: 'Total traction.', con: 'Hops and scrubs in turns.', icon: 'M5 17h22M5 12v10M27 12v10' },
  { id: 'ediff', name: 'Electronic', text: 'The brakes clamp a spinning wheel so torque moves across the axle. Analysis-only control: exported as a fixed LSD.', pro: 'Light, programmable.', con: 'Brake heat, limited torque.', icon: 'M16 6a10 10 0 1 0 0 20 10 10 0 1 0 0-20M16 10v6l4 3' },
  { id: 'tvec', name: 'Torque vectoring', text: 'Active clutches send extra torque to the outer wheel in a corner (analysis-only); exported as a strong LSD.', pro: 'Sharper turn-in.', con: 'Complex and costly.', icon: 'M6 24l8-8 4 4 8-12M20 8h6v6' }
];
const DIFF_NAMES: Record<string, string> = Object.fromEntries(DIFF_KINDS.map((k) => [k.id, k.name]));

export const AWD_KINDS: Kind[] = [
  { id: 'permanent', name: 'Permanent AWD', text: 'A centre differential shares torque front and rear all the time.', pro: 'Predictable grip.', con: 'Heavy, more driveline loss.', icon: 'M4 12h24M4 22h24M16 12v10M9 8v8M23 8v8' },
  { id: 'ondemand', name: 'On-demand clutch', text: 'Mostly drives one axle; a clutch sends torque to the other only when it slips (Haldex style).', pro: 'Light, efficient.', con: 'Reacts after the slip.', icon: 'M4 12h24M4 22h14M18 22l4-4M22 22h6' },
  { id: 'parttime', name: 'Part-time 4x4', text: 'Centre locked like a transfer case in 4H, low range optional. Both axles always turn together.', pro: 'Rugged, off-road.', con: 'Binds on tarmac turns.', icon: 'M4 12h24M4 22h24M16 12v10M4 12v10M28 12v10' }
];
export const CLUTCH_KINDS: Kind[] = [
  { id: 'single', name: 'Single plate', text: 'One friction disc. Light, progressive take-up.', pro: 'Cheap, light, smooth.', con: 'Limited torque capacity.', icon: 'M10 6v22M22 6v22M14 8v18' },
  { id: 'twin', name: 'Twin plate', text: 'Two smaller discs. More torque in less inertia, but heavier and grabbier.', pro: 'Holds big torque.', con: '+3 kg, harsh, costly.', icon: 'M8 6v22M24 6v22M13 8v18M19 8v18' }
];

const hue = (i: number, n: number) => `hsl(${30 + (i * 300) / Math.max(1, n)} 70% 62%)`;
const f1 = (x: number | undefined, d = 1) => (x === undefined ? 'n/a' : x.toFixed(d));

// ---------------------------------------------------------------------------------------------------------------

export function ResultCards({ r, input, braking }: { r: DrivetrainResult; input: VehicleInput; braking?: { distance: number } }) {
  const top = r.topSpeed * 3.6;
  const limit = r.topLimit === 'rev' ? 'rev-limited: gearing is the limit' : 'drag-limited: power is the limit';
  return (
    <div class="cards" data-testid="drivetrain-results">
      <Stat k="0-100 km/h" v={f1(r.t0to100)} unit="s" sub={r.t0to60mph ? `0-60 mph ${r.t0to60mph.toFixed(1)} s` : undefined} />
      <Stat k="Quarter mile" v={f1(r.quarterMile?.time)} unit="s" sub={r.quarterMile ? `${r.quarterMile.trapSpeed.toFixed(0)} km/h at the line` : undefined} />
      <Stat k="Top speed" v={top.toFixed(0)} unit="km/h" sub={`${input.electric ? 'single speed' : input.driveline?.type === 'cvt' ? 'CVT' : `gear ${r.topGear}`}, ${r.topRpm.toFixed(0)} rpm`} />
      <Stat k="Top speed is" v={r.topLimit === 'rev' ? 'Rev-limited' : 'Drag-limited'} sub={limit} />
      <Stat k="0-200 km/h" v={f1(r.t0to200)} unit="s" sub={r.t0to200 ? undefined : 'not reached'} />
      <Stat k="100-0 km/h" v={braking ? braking.distance.toFixed(1) : 'n/a'} unit="m" sub={`peak accel ${r.peakAccelG.toFixed(2)} g`} />
    </div>
  );
}

export function GearboxFacts({ input, r, values }: { input: VehicleInput; r: DrivetrainResult; values: Values }) {
  const dl = input.driveline;
  if (!dl || dl.type === 'ev') return null;
  const type = dl.type;
  const eff = dl.gearEff;
  const lo = Math.min(...eff),
    hi = Math.max(...eff);
  const clutch = String(values['clutch.type'] ?? 'single') === 'twin' ? 'twin' : 'single';
  const first = r.gears[0],
    last = r.gears[r.gears.length - 1];
  return (
    <div class="cards" data-testid="gearbox-facts">
      <Stat k="Driveline efficiency" v={`${(100 * lo).toFixed(1)}-${(100 * hi).toFixed(1)}`} unit="%" sub="per gear; the direct gear is best" />
      <Stat k="Shift time" v={dl.shiftTime.toFixed(2)} unit="s" sub={dl.shiftTorque >= 1 ? 'no torque interruption' : `${Math.round((1 - dl.shiftTorque) * 100)} % torque cut while shifting`} />
      <Stat k="Gearbox mass" v={gearboxMassKg(type, String(values.drive ?? 'RWD'), clutch).toFixed(0)} unit="kg" sub={`${(dl.engineInertia * 1000).toFixed(0)} g·m² rotating at the engine`} />
      <Stat k="Rotating mass" v={`+${((first.massFactor - 1) * 100).toFixed(0)}`} unit="% in 1st" sub={`+${((last.massFactor - 1) * 100).toFixed(0)} % in top gear`} />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

/** Radius of the driven wheels (front for FWD, rear otherwise), as the drivetrain simulation uses it. */
export const drivenTyreRadius = (input: VehicleInput): number => (input.primaryDrive === 'FWD' || (!input.primaryDrive && input.drive === 'FWD') ? input.front.tyreRadius : input.rear.tyreRadius);

type Solve = 'spacing' | 'redline' | 'peak' | 'best';

/** Gear count, first/top gear and spacing, with the top gear optionally solved from a speed target. Applies to the design. */
export function RatioHelper({ input, values, redline, peakPowerRpm }: { input: VehicleInput; values: Values; redline: number; peakPowerRpm: number }) {
  const n0 = Math.round(Number(values['gearbox.gears'] ?? 6));
  const g1 = Number(values['gearbox.gear1'] ?? 3.6);
  const gn = Number(values[`gearbox.gear${n0}`] ?? 0.7);
  const fd = Number(values['gearbox.finalDrive'] ?? 3.73);
  const r = drivenTyreRadius(input);
  const [n, setN] = useState(n0);
  const [first, setFirst] = useState(g1);
  const [topManual, setTopManual] = useState(gn);
  // follow the design when its ratios change underneath (direct edit, undo/redo, load)
  useEffect(() => {
    setN(n0);
    setFirst(g1);
    setTopManual(gn);
  }, [n0, g1, gn]);
  const [prog, setProg] = useState(0.4);
  const [mode, setMode] = useState<Solve>('spacing');
  const [target, setTarget] = useState(250);
  const best = powerBalancedTopSpeed(input);
  const top =
    mode === 'redline' ? gearForSpeed(target, redline, r, fd) : mode === 'peak' ? gearForSpeed(target, peakPowerRpm, r, fd) : mode === 'best' ? gearForSpeed(best.speed * 3.6, best.rpm, r, fd) : topManual;
  const ratios = progressiveRatios(first, Math.max(0.2, top), n, prog);
  const apply = () =>
    designStore.update((d) => {
      let out = withValue(d, { kind: 'drivetrain' }, 'gearbox.gears', n);
      ratios.forEach((x, i) => (out = withValue(out, { kind: 'drivetrain' }, `gearbox.gear${i + 1}`, Math.round(clampRatio(x) * 100) / 100)));
      return out;
    });
  const field = (label: string, v: number, onInput: (x: number) => void, step: number, min: number, max: number, id: string, disabled = false) => (
    <label class="rh-field">
      <span>{label}</span>
      <input type="number" value={Number.isFinite(v) ? Number(v.toFixed(2)) : min} step={step} min={min} max={max} disabled={disabled} data-testid={id} aria-label={label} onInput={(e) => { const n=(e.currentTarget as HTMLInputElement).valueAsNumber; if(Number.isFinite(n))onInput(Math.max(min,Math.min(max,n))); }} />
    </label>
  );
  return (
    <div class="stack" data-testid="ratio-helper" style={{ gap: '6px' }}>
      <div class="rh-grid">
        {field('Gears', n, (x) => setN(Math.max(2, Math.min(10, Math.round(x)))), 1, 2, 10, 'rh-gears')}
        {field('1st gear', first, setFirst, 0.05, 1, 8, 'rh-first')}
        {field(mode === 'spacing' ? 'Top gear' : 'Top gear (solved)', top, setTopManual, 0.01, 0.2, 3, 'rh-top', mode !== 'spacing')}
        <label class="rh-field">
          <span>Spacing</span>
          <input type="range" min="0" max="1" step="0.05" value={prog} aria-label="Spacing progression" data-testid="rh-prog" onInput={(e) => setProg(parseFloat((e.currentTarget as HTMLInputElement).value))} />
          <small class="muted">{prog === 0 ? 'geometric' : `progressive ${Math.round(prog * 100)} %`}</small>
        </label>
      </div>
      <div class="rh-grid">
        <label class="rh-field">
          <span>Top gear from</span>
          <select value={mode} aria-label="Top gear solve mode" data-testid="rh-mode" onChange={(e) => setMode((e.currentTarget as HTMLSelectElement).value as Solve)}>
            <option value="spacing">entered ratio</option>
            <option value="redline">redline at target speed</option>
            <option value="peak">power peak at target speed</option>
            <option value="best">best top speed (power balance)</option>
          </select>
        </label>
        {field('Target speed km/h', mode === 'best' ? best.speed * 3.6 : target, setTarget, 5, 60, 500, 'rh-target', mode === 'spacing' || mode === 'best')}
        <button type="button" class="chip on" data-testid="rh-apply" onClick={apply} style={{ alignSelf: 'end' }}>Apply to gearbox</button>
      </div>
      <p class="muted" data-testid="rh-preview">
        {ratios.map((x) => x.toFixed(2)).join(' / ')}. Steps {ratios.slice(1).map((x, i) => (ratios[i] / x).toFixed(2)).join(', ')}.
        {mode === 'best' && ` Best top speed is about ${(best.speed * 3.6).toFixed(0)} km/h with peak power (${best.rpm.toFixed(0)} rpm) there.`}
      </p>
    </div>
  );
}
const clampRatio = (x: number) => Math.min(8, Math.max(0.2, x));

// ---------------------------------------------------------------------------------------------------------------

export function GearTable({ r, input, redline }: { r: DrivetrainResult; input: VehicleInput; redline: number }) {
  const box = input.gearRatios;
  const drops = upshiftDrops(box, redline);
  const fd = input.driveline?.finalDrive ?? 1;
  const cvt = input.driveline?.type === 'cvt';
  const real = (g: number) => r.shifts.find((s) => s.from === g + 1);
  return (
    <div style={{ overflowX: 'auto' }}>
      <table class="spec-table" data-testid="gear-table">
        <thead>
          <tr>
            <th>Gear</th>
            <th>Ratio</th>
            <th>Overall</th>
            <th>km/h at redline</th>
            <th title="Highest speed the gear can still accelerate at (km/h); rev = redline, drag = road load">Usable max km/h</th>
            {!cvt && <th>Step</th>}
            {!cvt && <th>rpm drop (redline / run)</th>}
            <th>Eff.</th>
          </tr>
        </thead>
        <tbody>
          {r.gears.map((g, i) => {
            const d = real(i);
            return (
              <tr key={g.label}>
                <th scope="row">{g.label}</th>
                <td>{(input.electric ? g.ratio : g.ratio / fd).toFixed(2)}</td>
                <td>{g.ratio.toFixed(2)}</td>
                <td>{g.vRedline.toFixed(0)}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{g.vMax.toFixed(0)} ({g.limit === 'rev' ? 'rev' : 'drag'})</td>
                {!cvt && <td>{i < box.length - 1 ? (box[i] / box[i + 1]).toFixed(2) : ''}</td>}
                {!cvt && <td>{i < box.length - 1 ? `${drops[i].toFixed(0)}${d ? ` / ${d.drop.toFixed(0)}` : ''}` : ''}</td>}
                <td>{(g.efficiency * 100).toFixed(1)} %</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

export const DRIVE_CHARTS = [
  { id: 'tractive', label: 'Tractive force', title: 'Tractive force per gear against speed, with road load and the traction limit' },
  { id: 'torque', label: 'Wheel torque', title: 'Best-gear wheel torque against speed, with the traction limit' },
  { id: 'speed', label: 'Speed-time', title: 'Speed against time during a full-throttle run' },
  { id: 'rpm', label: 'Engine rpm', title: 'Engine speed against time, with the gear changes' }
] as const;
export type DriveChart = (typeof DRIVE_CHARTS)[number]['id'];

/** One performance graph at a time (picked by the tab): tractive force, wheel torque, speed-time or rpm-time. */
export function DriveCharts({ r, input, electric, chart }: { r: DrivetrainResult; input: VehicleInput; electric: boolean; chart: DriveChart }) {
  const n = r.tractive.gears.length;
  const gearSeries: Series[] = r.tractive.gears.map((g, i) => ({ label: electric ? 'Motor' : input.driveline?.type === 'cvt' ? 'CVT envelope' : `Gear ${g.label}`, points: g.points, color: hue(i, n) }));
  const kN = (p: { x: number; y: number }[]) => p.map((q) => ({ x: q.x, y: q.y / 1000 }));
  // show the run up to 0-200 (or 30 s), not the long crawl to top speed
  const tMax = r.t0to200 ? r.t0to200 * 1.08 : Math.min(30, r.trace[r.trace.length - 1].t);
  const shown = r.trace.filter((p) => p.t <= tMax);
  const traceT = shown.map((p) => ({ x: p.t, y: p.kmh }));
  const rpmT = shown.map((p) => ({ x: p.t, y: p.rpm }));
  // the label sits up and to the left of its point: the speed curve is below and to the left there, so it stays clear of the line
  const mark = (target: number, label: string) => {
    const p = r.trace.find((q) => q.kmh >= target);
    return p ? [{ x: p.t, y: p.kmh, label, anchor: 'end' as const }] : [];
  };
  const shiftMarks = r.shifts.slice(0, 9).map((s) => {
    const p = shown.find((q) => q.kmh >= s.speed);
    return p ? { x: p.t, y: p.rpm, label: `${s.from}-${s.to}` } : undefined;
  }).filter((m): m is { x: number; y: number; label: string } => !!m);
  const xMax = Math.max(...r.tractive.envelope.map((p) => p.x));
  if (chart === 'tractive') {
    return (
      <div class="chart-wrap" data-testid="drive-charts">
        <LineChart
          testId="tractive-force-chart"
          aria="Tractive force per gear against speed with the road-load curve and the traction limit"
          xLabel="Speed (km/h)"
          yLabel="Force at the tyres (kN)"
          xRange={[0, xMax]}
          series={[
            ...gearSeries.map((s) => ({ ...s, points: kN(s.points) })),
            { label: 'Road load', points: kN(r.tractive.resistance), color: 'var(--bad)', dashed: true },
            { label: 'Traction limit', points: kN(r.tractive.tractionLimit), color: 'var(--text-dim)', dashed: true }
          ]}
        />
        <p class="muted">A gear's road-load crossing is that gear's drag limit. Overall top speed is the highest usable point across all gears (or the redline if gearing ends first).</p>
      </div>
    );
  }
  if (chart === 'torque') {
    return (
      <div class="chart-wrap" data-testid="drive-charts">
        <LineChart
          testId="wheel-torque-chart"
          aria="Best-gear wheel torque against speed with the traction limit"
          xLabel="Speed (km/h)"
          yLabel="Wheel torque (Nm)"
          xRange={[0, xMax]}
          series={[
            { label: 'Best gear', points: r.wheelTorque.envelope },
            { label: 'Traction limit', points: r.wheelTorque.tractionLimit, dashed: true, color: 'var(--text-dim)' }
          ]}
        />
        <p class="muted">Torque at both driven wheels together, taking the best gear at every speed. Above the dashed line the tyres spin.</p>
      </div>
    );
  }
  if (chart === 'speed') {
    return (
      <div class="chart-wrap" data-testid="drive-charts">
        <LineChart testId="speed-time-chart" aria="Speed against time during a full-throttle run" xLabel="Time (s)" yLabel="Speed (km/h)" series={[{ label: 'Speed', points: traceT }]} markers={[...mark(100, `100 km/h ${f1(r.t0to100)} s`)]} />
      </div>
    );
  }
  return (
    <div class="chart-wrap" data-testid="drive-charts">
      <LineChart testId="rpm-time-chart" aria="Engine speed against time with the gear changes" xLabel="Time (s)" yLabel="Engine speed (rpm)" series={[{ label: 'Engine rpm', points: rpmT, cls: 'hs1' }]} markers={shiftMarks} />
      <p class="muted">Each dip in the rpm trace is a shift; the labels show which gears. Slip and torque cut during the shift are included.</p>
    </div>
  );
}

export function DiffPanel({ values, input, peakTorque, firstBox, drive, r, independentAxles = false }: { values: Values; input: VehicleInput; peakTorque: number; firstBox: number; drive: string; r: DrivetrainResult; independentAxles?: boolean }) {
  const where = (drive === 'AWD' ? (independentAxles ? ['front', 'rear'] : ['front', 'rear', 'centre']) : drive === 'FWD' ? ['front'] : ['rear']) as ('front' | 'rear' | 'centre')[];
  const awd = String(values['awd.system'] ?? 'permanent');
  const series: Series[] = [];
  const maxIn = Math.max(200, Math.round((peakTorque * firstBox) / 100) * 100);
  const rows: ComponentChildren[] = [];
  where.forEach((w) => {
    let spec = lockSpecFromValues(values, w);
    if (w === 'centre' && awd === 'ondemand') spec = { ...spec, kind: 'ediff', activeTorque: Number(values['awd.coupling'] ?? 700) };
    if (w === 'centre' && awd === 'parttime') spec = { ...spec, kind: 'locked' };
    const name = `${w === 'centre' ? 'Centre' : w === 'front' ? 'Front' : 'Rear'} ${w === 'centre' && awd !== 'permanent' ? (awd === 'ondemand' ? 'coupling' : 'locked') : DIFF_NAMES[spec.kind].toLowerCase()}`;
    series.push({ label: name, points: lockCurve(spec, maxIn, false) });
    if (spec.kind === 'lsd' && spec.coast !== spec.power) series.push({ label: `${name} (coast)`, points: lockCurve(spec, maxIn, true), dashed: true });
    const ref = peakTorque * firstBox * 0.5;
    const bias = torqueBias(spec, ref);
    const split = splitMuTraction(spec, ref / 2);
    const lsdWay = spec.kind === 'lsd' ? (spec.coast < 0.005 ? ', 1-way' : spec.coast < spec.power * 0.8 ? ', 1.5-way' : ', 2-way') : '';
    rows.push(
      <tr key={w}>
        <th scope="row">{name}{lsdWay}</th>
        <td>{bias >= 50 ? 'locked' : `${bias.toFixed(1)}:1`}</td>
        <td>{(split * 100).toFixed(0)} %</td>
      </tr>
    );
  });
  const tEnd = r.t0to200 ? r.t0to200 * 1.08 : 30;
  const rearTrace = r.trace.filter((p) => p.kmh > 0.5 && p.t <= tEnd);
  const interesting = drive === 'AWD';
  return (
    <div class="stack" data-testid="diff-panel">
      <div class="chart-wrap">
        <h3 class="sub">Differential locking</h3>
        <LineChart testId="diff-lock-chart" aria="Locking torque against input torque for each differential" xLabel="Torque into the differential (Nm)" yLabel="Locking torque (Nm)" xRange={[0, maxIn]} series={series} />
        <table class="spec-table">
          <thead>
            <tr><th>Differential</th><th>Torque bias at launch load</th><th>Split-grip traction*</th></tr>
          </thead>
          <tbody>{rows}</tbody>
        </table>
        <p class="muted">*Share of the axle's full traction kept with one wheel on 30 % grip (an open diff keeps 30 %). Locking torque is what the diff holds between the wheels; the more it holds, the more the good wheel can pull.</p>
      </div>
      {interesting && (
        <div class="chart-wrap">
          <h3 class="sub">Front/rear torque split in the launch</h3>
          <LineChart
            testId="split-chart"
            aria="Share of drive force at the rear axle during the launch"
            xLabel="Time (s)"
            yLabel="Rear share (%)"
            yRange={[0, 100]}
            series={[{ label: 'Rear axle', points: rearTrace.map((p) => ({ x: p.t, y: p.rear * 100 })) }]}
          />
          <p class="muted">{independentAxles ? 'Independent front and rear motors each keep their own demand; there is no centre differential transferring torque between them.' : awd === 'ondemand' ? 'An on-demand clutch drives one axle until it slips, then sends torque to the other.' : awd === 'parttime' ? 'The locked centre splits by grip.' : 'The centre differential holds its base split until one axle runs out of grip.'}</p>
        </div>
      )}
    </div>
  );
}

export { set as setDrivetrainValue, CLUTCH_INFO };
