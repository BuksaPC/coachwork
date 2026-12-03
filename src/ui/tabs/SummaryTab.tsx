import { BlueprintDefectBadge } from './BlueprintMeasurement';
import { useEffect, useState } from 'preact/hooks';
import { lintVehicle } from '../../beamng';
import type { Issue } from '../../core/contracts';
import { BODY_TYPES } from '../../body';
import { buildStore, designStore, downloadBlob, notify, service } from '../state/app';
import { useStore } from '../state/store';
import { AccelChart, BalanceChart, GgChart, RideTable, TractiveChart, UndersteerChart } from '../components/handling-charts';
import { KeyFigures, Stat, balanceWord, useAnalysis } from '../components/HandlingPanel';
import { realismScore } from '../../core/proportions';
import { specSheetText } from '../../analysis/spec-sheet';
import { TrimCompare } from '../components/TrimCompare';
import { ChassisSummary } from '../components/ChassisSummary';
import { StatsPanel, useStats } from '../components/StatsPanel';
import { engineParamDefs } from '../../engine';
import { chassisParamDefs, drivetrainParamDefs } from '../../beamng';
import { choiceLabel, humanizeIdentifier } from '../components/display-labels';

const finite = (value: unknown, digits?: number): string => {
  const n = Number(value);
  return Number.isFinite(n) ? (digits === undefined ? String(n) : n.toFixed(digits)) : '—';
};
const mm = (m: number) => Number.isFinite(m) ? `${Math.round(m * 1000)} mm` : '—';

export function SummaryTab() {
  const design = useStore(designStore.state, (s) => s.design);
  const rev = useStore(designStore.state, (s) => s.rev);
  const car = useStore(buildStore, (s) => s.car);
  const buildError = useStore(buildStore, (s) => s.error);
  const buildRev = useStore(buildStore, (s) => s.rev);
  const fresh = car !== null && buildRev === rev;
  const a = useAnalysis(car);
  const stats = useStats(car as never, a, design);
  const [img, setImg] = useState<string | null>(null);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [previewError, setPreviewError] = useState('');
  useEffect(() => {
    setPreviewError('');
    if (!fresh) { setImg(null); setBytes(null); return; }
    let url: string | null = null;
    let live = true;
    service
      .preview(design, rev)
      .then((b) => {
        if (!live) return;
        if (!b) { setImg(null); setBytes(null); setPreviewError('A preview image is not available for this build.'); return; }
        setBytes(b);
        url = URL.createObjectURL(new Blob([b as BlobPart], { type: 'image/png' }));
        setImg(url);
      })
      .catch((e) => { if (live) { setImg(null); setBytes(null); setPreviewError(`Preview render failed: ${e instanceof Error ? e.message : String(e)}`); } });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [fresh, rev]);

  if (!car || !a) return <div class="empty" data-testid="summary-tab">{buildError ? `The car preview could not be built: ${buildError}` : 'Preparing the first car build. Summary figures and the preview will appear here when it is ready.'}</div>;
  const L = car.body.layout;
  const e = car.engine;
  const meta = design.meta;
  const variant = design.engines.find((v) => v.id === design.activeEngine) ?? design.engines[0];
  const body = BODY_TYPES.find((b) => b.id === design.body.template)?.label ?? humanizeIdentifier(design.body.template);
  const v = car.vehicle;
  const ff = v.frontWeightFraction ?? a.input.frontFrac;
  const ch = design.chassis as Record<string, unknown>;
  const dt = design.drivetrain as Record<string, unknown>;
  const lint: Issue[] = (() => {
    try {
      return lintVehicle(v);
    } catch {
      return [];
    }
  })();
  const issues = [...v.issues, ...lint].filter((i) => i.level === 'error' || i.level === 'warning');
  const induction = e.electric ? `electric (${e.electric.motorCount} motor${e.electric.motorCount > 1 ? 's' : ''})` : e.turbo ? `${e.turbo.count}× turbo, ${e.turbo.maxBoostBar.toFixed(2)} bar` : e.supercharger ? `${humanizeIdentifier(e.supercharger.type)} supercharger` : 'naturally aspirated';
  const sheet = () => specSheetText({ meta, body, layout: L, mass: v.massKg, frontFraction: ff, engine: e, engineName: variant?.name ?? 'Engine', induction, drivetrain: dt, chassis: ch, analysis: a, warnings: [...car.warnings, ...issues.map((i) => i.message)] });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(sheet());
      notify('Spec sheet copied.');
    } catch {
      downloadBlob(sheet(), `${meta.vehicleId}-spec.txt`, 'text/plain');
    }
  };
  const susp = (axle: 'front' | 'rear') => `${choiceLabel(chassisParamDefs, `${axle}.suspension`, ch[`${axle}.suspension`])}, ${finite(ch[`${axle}.springRate`])} N/mm, anti-roll bar ${ch[`${axle}.antiRollBarOn`] === false ? 'off' : `${finite(ch[`${axle}.antiRollBar`])} N/mm`}`;

  return (
    <div class="summary" data-testid="summary-tab">
      {!fresh && <div class="empty" role="status">Updating the summary after your latest change…</div>}
      <div class="summary-head">
        {img ? <img src={img} alt={`${meta.name} render`} data-testid="summary-image" /> : <div class="empty">{previewError || 'Preview is being rendered. The specification below is already available.'}</div>}
        <div>
          <h2>{meta.brand} {meta.name}</h2>
          <div class="muted">{body} · {meta.year}{meta.author ? ` · ${meta.author}` : ''}</div>
          <div class="muted">{L.length.toFixed(2)} x {L.width.toFixed(2)} x {L.height.toFixed(2)} m, wheelbase {L.wheelbase.toFixed(2)} m</div>
        </div>
      </div>
      <div class="no-print row" style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
        <button class="btn primary" onClick={() => window.print()} data-testid="summary-print">Print / save as PDF</button>
        <button class="btn" disabled={!bytes} title={bytes ? 'Save the spec sheet as a PNG image' : 'Render a preview first, then download the image'} onClick={() => bytes && downloadBlob(bytes as BlobPart, `${meta.vehicleId}.png`, 'image/png')}>Download image</button>
        <button class="btn" onClick={() => void copy()}>Copy spec sheet</button>
      </div>

      <TrimCompare />
      <KeyFigures a={a} />

      {(() => {
        const r = realismScore(car);
        return <div data-testid="realism-summary"><h3 class="sub">Realism vs {r.classLabel}: {r.score} / 100</h3>
          {r.hints.length ? <ul>{r.hints.map((t) => <li key={t}>{t}</li>)}</ul> : <p>Proportions sit inside the typical range for this body class.</p>}</div>;
      })()}
      {stats && <StatsPanel stats={stats} design={design} />}

      <div class="summary-grid">
        <div>
          <h3 class="sub">Dimensions and mass</h3>
          <table class="spec-table">
            <tbody>
              <tr><th scope="row">Mass</th><td>{Math.round(v.massKg)} kg ({Math.round(ff * 100)} / {Math.round((1 - ff) * 100)} F/R)</td></tr>
              <tr><th scope="row">Centre of gravity</th><td>{mm(a.input.cogHeight)} high</td></tr>
              <tr><th scope="row">Track F / R</th><td>{mm(L.trackFront)} / {mm(L.trackRear)}</td></tr>
              <tr><th scope="row">Tyres F / R</th><td>{mm(car.wheels.front.width)} / {mm(car.wheels.rear.width)} wide, {mm(car.wheels.front.radius * 2)} / {mm(car.wheels.rear.radius * 2)} dia.</td></tr>
              <tr><th scope="row">Power to weight</th><td>{a.performance.powerToWeight.toFixed(0)} kW/t at the wheels</td></tr>
              <tr><th scope="row">0-100 km/h / top speed</th><td>{a.performance.t0to100 ? a.performance.t0to100.toFixed(1) + ' s' : 'n/a'} / {Math.round(a.performance.topSpeed * 3.6)} km/h (drivetrain simulation)</td></tr>
            </tbody>
          </table>
        </div>
        <div>
          <h3 class="sub">Engine and drivetrain</h3>
          <table class="spec-table">
            <tbody>
              <tr><th scope="row">Engine</th><td>{variant?.name || 'Unnamed engine'}</td></tr>
              <tr><th scope="row">Layout</th><td>{e.electric ? 'Electric' : `${choiceLabel(engineParamDefs, 'layout.type', variant?.values['layout.type'])} ${e.cylinders}-cylinder`}, {e.displacementL ? `${e.displacementL.toFixed(2)} L, ` : ''}{induction}</td></tr>
              <tr><th scope="row">Output</th><td>{e.peakPower.kw.toFixed(0)} kW @ {Math.round(e.peakPower.rpm)} rpm, {e.peakTorque.nm.toFixed(0)} Nm @ {Math.round(e.peakTorque.rpm)}{e.hybrid ? `; with motor ${e.hybrid.systemPeakKw.toFixed(0)} kW, ${e.hybrid.systemPeakNm.toFixed(0)} Nm` : ''}</td></tr>
              <tr><th scope="row">{e.electric ? 'Maximum motor speed' : 'Redline'}</th><td>{Math.round(e.redlineRPM)} rpm</td></tr>
              <tr><th scope="row">Reliability</th><td>{e.reliability.toFixed(0)} / 100{e.warnings.length ? ` (${e.warnings.length} warning${e.warnings.length > 1 ? 's' : ''})` : ''}</td></tr>
              <tr><th scope="row">Drive</th><td>{a.input.drive}, {e.electric ? 'single-speed reduction' : `${choiceLabel(drivetrainParamDefs, 'gearbox.type', dt['gearbox.type'])}, ${a.input.gearRatios.length} gears`}</td></tr>
            </tbody>
          </table>
        </div>
        <div>
          <h3 class="sub">Suspension and brakes</h3>
          <table class="spec-table">
            <tbody>
              <tr><th scope="row">Front</th><td>{susp('front')}</td></tr>
              <tr><th scope="row">Rear</th><td>{susp('rear')}</td></tr>
              <tr><th scope="row">Brakes</th><td>{finite(ch['brakes.torque'])} Nm total, {finite(Number(ch['brakes.bias']) * 100, 0)} % front{ch['brakes.abs'] === false ? '' : ', ABS'}</td></tr>
              <tr><th scope="row">Steering</th><td>{finite(ch['steering.ratio'])}:1, {finite(ch['steering.lock'])}° lock</td></tr>
              <tr><th scope="row">Balance</th><td>{balanceWord(a.handling.kLow)} ({a.handling.kLow.toFixed(2)}°/g)</td></tr>
            </tbody>
          </table>
        </div>
        <div>
          <h3 class="sub">Ride</h3>
          <RideTable a={a} />
        </div>
      </div>

      <ChassisSummary a={a} />

      <BlueprintDefectBadge compact />
      <div class="summary-grid">
        <div class="chart-wrap"><h3 class="sub">Understeer / oversteer</h3><UndersteerChart a={a} /></div>
        <div class="chart-wrap"><h3 class="sub">Balance vs speed</h3><BalanceChart a={a} /></div>
        <div class="chart-wrap"><h3 class="sub">Acceleration</h3><AccelChart a={a} /></div>
        <div class="chart-wrap"><h3 class="sub">Tractive force</h3><TractiveChart a={a} /></div>
        <div class="chart-wrap"><h3 class="sub">g-g estimate</h3><GgChart a={a} /></div>
        <div class="chart-wrap">
          <h3 class="sub">Engine curves</h3>
          <div class="cards">
            <Stat k="Peak power" v={e.peakPower.kw.toFixed(0)} unit="kW" />
            <Stat k="Peak torque" v={e.peakTorque.nm.toFixed(0)} unit="Nm" />
            {e.hybrid && <Stat k="System power" v={e.hybrid.systemPeakKw.toFixed(0)} unit="kW" />}
            {e.hybrid && <Stat k="System torque" v={e.hybrid.systemPeakNm.toFixed(0)} unit="Nm" />}
          </div>
        </div>
      </div>

      <h3 class="sub">Warnings</h3>
      <ul class="issues summary-notes" data-testid="summary-warnings">
        {issues.length + car.warnings.length + a.notes.length === 0 && <li class="ok">No problems found.</li>}
        {issues.map((i, n) => (
          <li key={`i${n}`} class={i.level}><span class="lvl">{i.level}</span> {i.message}</li>
        ))}
        {car.warnings.map((w, n) => (
          <li key={`w${n}`} class="warning"><span class="lvl">warning</span> {w}</li>
        ))}
        {a.notes.map((w, n) => (
          <li key={`a${n}`} class="warning"><span class="lvl">note</span> {w}</li>
        ))}
      </ul>
      <p class="muted">Performance and handling figures are estimates from a steady-state model (docs/handling.md); BeamNG simulates the real tyres and beams.</p>
    </div>
  );
}
