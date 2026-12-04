import { drivetrainParamDefs } from '../../beamng';
import type { Values } from '../../core/design';
import { GearChart } from '../components/charts';
import { ValuesPanel } from '../components/ValuesPanel';
import { buildStore, designStore } from '../state/app';
import { useStore } from '../state/store';
import { simulateEngine } from '../../engine';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { GearboxTiles, setGearboxType } from '../components/GearboxTiles';
import { resolveParams } from '../../core/params';
import { analyseBraking, inputFromCar, simulateDrivetrain, drivetrainWarnings, drivetrainFixActions, type CarLike } from '../../analysis';
import { AWD_KINDS, CLUTCH_KINDS, DIFF_KINDS, DRIVE_CHARTS, DiffPanel, DriveCharts, GearTable, GearboxFacts, OptionTiles, RatioHelper, ResultCards, setDrivetrainValue, type DriveChart } from '../components/drivetrain-ui';
import { ChartPicker } from '../components/ChartPicker';
import { TestTrackPanel } from '../components/TestTrackPanel';
import { DeltaReadout, DriveLivePanel, sameSnap, snapOf, type Snap } from '../components/DriveLive';
import { withValue } from '../state/design-ops';
import { humanizeIdentifier } from '../components/display-labels';

/** Finds gear ratios among numeric drivetrain params by id/label (ids belong to the beamng module, so match loosely). */
export function findGears(values: Values): { gears: { label: string; ratio: number }[]; finalDrive: number } {
  const gears: { n: number; label: string; ratio: number }[] = [];
  let finalDrive = 1;
  for (const def of drivetrainParamDefs) {
    if (def.kind !== 'number' || (def.visible && !def.visible(values))) continue;
    const v = values[def.id];
    if (typeof v !== 'number' || v <= 0) continue;
    const text = `${def.id} ${def.label}`;
    if (/final|diff/i.test(text) && /ratio|drive|final/i.test(text)) finalDrive = v;
    else if (/gear|ratio/i.test(text) && !/rev|final|diff|transfer|count|number/i.test(text)) {
      const m = /(\d+)(?!.*\d)/.exec(text);
      if (m) gears.push({ n: +m[1], label: `${m[1]}`, ratio: v });
    }
  }
  gears.sort((a, b) => a.n - b.n);
  return { gears, finalDrive };
}

const OPTION_IDS = ['clutch.type', 'clutch.capacity', 'converter.stall', 'converter.torqueRatio', 'converter.lockup', 'gearbox.shiftTime', 'driveline.flywheel', 'gearbox.friction', 'gearbox.lossCoef'];
const LAYOUT_IDS = ['drive', 'engine.orientation'];
const RATIO_IDS = ['gearbox.finalDrive'];
/** Gear count, each forward ratio and reverse: the per-gear sliders next to the ratio helper. */
const GEAR_PARAM = /^gearbox\.(gears|gear\d+|reverse)$/;
const CVT_RATIO_IDS = ['gearbox.cvtLow', 'gearbox.cvtHigh', 'gearbox.finalDrive'];
const DIFF_PARAM = /^(diff\.|awd\.|transfer\.)/;

type Section = 'layout' | 'gearbox' | 'ratios' | 'diffs' | 'track';
const SECTION_LABELS: Record<Section, string> = { layout: 'Layout', gearbox: 'Gearbox', ratios: 'Ratios', diffs: 'Diffs & traction', track: 'Test track' };

/** A value that follows `v` after it has been stable for `ms`: keeps the simulation off the slider-drag hot path. */
function useDebounced<T>(v: T, ms: number): T {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}

/** Names the drivetrain settings that differ between two value sets. */
function changedLabel(a: Record<string, unknown>, b: Record<string, unknown>): string | undefined {
  const ids = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
  if (ids.length === 0) return undefined;
  const name = (id: string) => drivetrainParamDefs.find((d) => d.id === id)?.label ?? humanizeIdentifier(id);
  return ids.length > 2 ? `${name(ids[0])} and ${ids.length - 1} more` : ids.map(name).join(', ');
}
type Graph = DriveChart | 'gear';

export function DrivetrainTab() {
  const design = useStore(designStore.state, (s) => s.design);
  const car = useStore(buildStore, (s) => s.car);
  const [section, setSection] = useState<Section>('layout');
  const [graph, setGraph] = useState<Graph>('tractive');
  const [fixNote, setFixNote] = useState('');
  const variant = design.engines.find(e => e.id === design.activeEngine) ?? design.engines[0];
  // Simulated here (sub-millisecond) so the chart follows the engine settings live, not after the debounced car build.
  const liveSpec = useMemo(() => { try { return simulateEngine(variant.values); } catch { return undefined; } }, [variant.values]);
  const electric = variant.values.type === 'electric' ? liveSpec?.electric : undefined;
  const { gears, finalDrive } = electric ? { gears: [{ label: 'D', ratio: electric.reductionRatio }], finalDrive: 1 } : findGears(design.drivetrain);
  const spec = liveSpec ?? car?.engine;
  const frontDriven = electric ? electric.placement === 'front' : String(design.drivetrain.drive ?? 'RWD') === 'FWD';
  const radius = frontDriven ? car?.wheels.front.radius : car?.wheels.rear.radius;
  const values = useMemo<Values>(() => ({ ...resolveParams(drivetrainParamDefs, design.drivetrain), 'engine.type': electric ? 'electric' : 'combustion' }), [design.drivetrain, electric]);
  // The simulation follows the live drivetrain and engine values; mass and tyres come from the last car build.
  const liveDesign = useDebounced(design, 120);
  const sim = useMemo(() => {
    if (!car || !spec) return undefined;
    try {
      const input = inputFromCar({ ...(car as unknown as CarLike), design: liveDesign, engine: spec });
      const result = simulateDrivetrain(input);
      return { input, result, warnings: drivetrainWarnings(input, input.driveline!, result), braking: analyseBraking(input).stop };
    } catch {
      return undefined;
    }
  }, [car, liveDesign, spec]);
  // Before/after: remember the figures from before the latest change that moved them.
  const hist = useRef<{ cur?: Snap; prev?: Snap; label?: string; dt?: Record<string, unknown> }>({});
  const delta = useMemo(() => {
    const h = hist.current;
    if (!sim) return { cur: h.cur, prev: h.prev, label: h.label };
    const snap = snapOf(sim.result);
    const dtChanged = h.dt !== undefined && h.dt !== liveDesign.drivetrain;
    if (h.cur && (dtChanged || !sameSnap(h.cur, snap))) {
      h.prev = h.cur;
      h.label = (dtChanged ? changedLabel(h.dt!, liveDesign.drivetrain) : undefined) ?? 'engine or body change';
    }
    h.cur = snap;
    h.dt = liveDesign.drivetrain;
    return { cur: h.cur, prev: h.prev, label: h.label };
  }, [sim, liveDesign.drivetrain]);
  const peakPowerRpm = spec?.peakPower.rpm ?? 5000;
  const drive = sim?.input.drive ?? String(values.drive ?? 'RWD');
  const type = String(values['gearbox.type'] ?? 'manual');
  const optionDefs = drivetrainParamDefs.filter((d) => OPTION_IDS.includes(d.id));
  const sections: Section[] = electric ? ['ratios', 'diffs', 'track'] : ['layout', 'gearbox', 'ratios', 'diffs', 'track'];
  const current = sections.includes(section) ? section : sections[0];
  const hasGearChart = gears.length > 0 && !!spec && !!radius;
  const graphs: { id: Graph; label: string; title: string }[] = [
    ...(sim ? DRIVE_CHARTS.map((c) => ({ id: c.id as Graph, label: c.label, title: c.title })) : []),
    ...(hasGearChart ? [{ id: 'gear' as Graph, label: 'Speed per gear', title: electric ? 'Single-speed electric drive: speed against motor speed per gear' : 'Speed against engine speed for each gear' }] : [])
  ];
  const graphId = graphs.some((g) => g.id === graph) ? graph : graphs[0]?.id;
  const warningFixes = sim ? drivetrainFixActions(sim.input, sim.input.driveline!, sim.result) : [];
  const applyWarningFix = (label: string, changes: Record<string, number>) => {
    designStore.update((d) => Object.entries(changes).reduce((out, [id, value]) => withValue(out, { kind: 'drivetrain' }, id, value), d));
    designStore.endCoalesce();
    setFixNote(`${label}. Undo restores the previous settings.`);
  };
  return (
    <div class="stack" data-testid="drivetrain-tab">
      {sim && (
        <DriveLivePanel delta={delta.cur ? <DeltaReadout cur={delta.cur} prev={delta.prev} label={delta.label} /> : null}>
          <details class="chart-wrap dt-live-graph" open>
            <summary class="sub">Live graph</summary>
            {graphs.length > 0 && <ChartPicker label="Performance graph" testId="drive-chart-picker" options={graphs} value={graphId as Graph} onPick={(id) => setGraph(id)} />}
            {graphId === 'gear' && spec && radius && (
              <div data-testid="gear-chart">
                <GearChart gears={gears} maxRpm={spec.maxRPM} idle={spec.idleRPM} redline={spec.redlineRPM} tyreRadius={radius} finalDrive={finalDrive} />
                <p class="muted">Shaded band: idle to redline. Final drive {finalDrive.toFixed(2)}:1, tyre radius {(radius * 1000).toFixed(0)} mm.</p>
              </div>
            )}
            {graphId && graphId !== 'gear' && <DriveCharts r={sim.result} input={sim.input} electric={!!electric} chart={graphId} />}
          </details>
          <details class="chart-wrap" data-testid="drivetrain-results-wrap">
            <summary class="sub">All performance figures</summary>
            <ResultCards r={sim.result} input={sim.input} braking={sim.braking} />
          </details>
          {sim.warnings.length > 0 && (
            <div class="stack" style={{ gap: '6px' }}>
              <ul class="warnings" data-testid="drivetrain-warnings">
                {sim.warnings.map((w) => <li key={w}>{w}</li>)}
              </ul>
              {warningFixes.length > 0 && <div class="row-actions wrap" data-testid="drivetrain-warning-fixes">
                {warningFixes.map((a) => <button key={a.label} type="button" class="btn small" onClick={() => applyWarningFix(a.label, a.changes)}>{a.label}</button>)}
              </div>}
              {fixNote && <span class="muted" role="status">{fixNote}</span>}
            </div>
          )}
        </DriveLivePanel>
      )}
      <div class="seg dt-sections" role="group" aria-label="Drivetrain section" data-testid="drivetrain-sections">
        {sections.map((id) => (
          <button key={id} type="button" class={current === id ? 'on' : ''} aria-pressed={current === id} data-section={id} onClick={() => setSection(id)}>
            {SECTION_LABELS[id]}
          </button>
        ))}
      </div>
      {current === 'layout' && !electric && (
        <section class="stack" data-section="layout">
          <ValuesPanel defs={drivetrainParamDefs} target={{ kind: 'drivetrain' }} id="drivetrain-layout" filter={(d) => LAYOUT_IDS.includes(d.id)} />
          {sim && <p class="muted">Layout: {drive}, {sim.input.gearRatios.length} gears. Gearbox, ratios and differentials are in the next sections; the panel above updates as you edit.</p>}
        </section>
      )}
      {current === 'gearbox' && !electric && (
        <section class="stack" data-section="gearbox">
          <GearboxTiles value={String(design.drivetrain['gearbox.type'] ?? 'manual')} onPick={setGearboxType} />
          {sim && <GearboxFacts input={sim.input} r={sim.result} values={values} />}
          {(type === 'manual' || type === 'sequential') && (
            <OptionTiles label="Clutch" testId="clutch-tiles" value={String(values['clutch.type'])} kinds={CLUTCH_KINDS} onPick={(id) => setDrivetrainValue('clutch.type', id)} />
          )}
          <ValuesPanel defs={optionDefs.filter((d) => d.id !== 'clutch.type')} target={{ kind: 'drivetrain' }} id="drivetrain-options" openFirst={1} />
        </section>
      )}
      {current === 'ratios' && (
        <section class="stack" data-section="ratios">
          {!electric && type !== 'cvt' && sim && spec && (
            <>
              <div class="chart-wrap">
                <RatioHelper key={`${type}-${values['gearbox.gears']}`} input={sim.input} values={values} redline={spec.redlineRPM} peakPowerRpm={peakPowerRpm} />
              </div>
              <ValuesPanel defs={drivetrainParamDefs.map((d) => (RATIO_IDS.includes(d.id) ? { ...d, group: 'Final drive' } : d))} target={{ kind: 'drivetrain' }} id="drivetrain-ratios" filter={(d) => RATIO_IDS.includes(d.id)} />
              <ValuesPanel defs={drivetrainParamDefs.map((d) => (GEAR_PARAM.test(d.id) ? { ...d, group: 'Gear ratios' } : d))} target={{ kind: 'drivetrain' }} id="drivetrain-gear-ratios" filter={(d) => GEAR_PARAM.test(d.id)} openFirst={1} />
            </>
          )}
          {!electric && type === 'cvt' && (
            <>
              <p class="muted">A CVT continuously varies between its low (launch) and high (cruise) ratios; it has no stepped gears or rpm-drop spacing.</p>
              <ValuesPanel defs={drivetrainParamDefs.map((d) => (CVT_RATIO_IDS.includes(d.id) ? { ...d, group: 'CVT ratios' } : d))} target={{ kind: 'drivetrain' }} id="drivetrain-cvt-ratios" filter={(d) => CVT_RATIO_IDS.includes(d.id)} />
            </>
          )}
          {electric && (
            <p class="muted" data-testid="ev-reduction-note">The {electric.reductionRatio.toFixed(2)}:1 single-speed reduction is the <b>Reduction ratio</b> setting in Engine → Motor &amp; Drive. The table uses the live motor speed limit and driven-wheel radius.</p>
          )}
          {sim && spec && (
            <div class="chart-wrap">
              <h3 class="sub">{electric ? 'Single-speed reduction' : 'Gear table'}</h3>
              <GearTable r={sim.result} input={sim.input} redline={spec.redlineRPM} />
            </div>
          )}
        </section>
      )}
      {current === 'diffs' && (
        <section class="stack" data-section="diffs">
          {!electric && drive === 'AWD' && <OptionTiles label="AWD system" testId="awd-tiles" value={String(values['awd.system'])} kinds={AWD_KINDS} onPick={(id) => setDrivetrainValue('awd.system', id)} />}
          {(drive === 'AWD' ? (['front', 'rear', ...(!electric && values['awd.system'] === 'permanent' ? ['centre'] : [])] as const) : drive === 'FWD' ? (['front'] as const) : (['rear'] as const)).map((w) => (
            <div key={w} class="chart-wrap">
              <h4 class="sub" style={{ marginTop: 0 }}>{w === 'centre' ? 'Centre' : w === 'front' ? 'Front' : 'Rear'} differential</h4>
              <OptionTiles compact label={`${w} differential`} testId={`diff-tiles-${w}`} value={String(values[`diff.${w}.type`])} kinds={DIFF_KINDS} onPick={(id) => setDrivetrainValue(`diff.${w}.type`, id)} />
            </div>
          ))}
          <ValuesPanel defs={drivetrainParamDefs} target={{ kind: 'drivetrain' }} id="drivetrain-diffs" filter={(d) => DIFF_PARAM.test(d.id) && !/\.type$|awd\.system$/.test(d.id)} />
          {electric && drive === 'AWD' && <p class="muted">Dual-motor AWD has independent front and rear reducers, so there is no centre differential or transfer case.</p>}
          {sim && spec && <DiffPanel values={values} input={sim.input} peakTorque={Math.max(...sim.input.torqueCurve.map(([, t]) => t)) / (sim.input.driveline?.independentAxles ? 2 : 1)} firstBox={sim.input.gearRatios[0] / (sim.input.driveline?.finalDrive ?? 1)} drive={drive} r={sim.result} independentAxles={!!sim.input.driveline?.independentAxles} />}
        </section>
      )}
      {current === 'track' && (
        <section class="stack" data-section="track">
          {sim ? (
            <div class="chart-wrap" data-testid="test-track-section">
              <h3 class="sub">Test track (lap time)</h3>
              <TestTrackPanel input={sim.input} />
            </div>
          ) : <div class="empty">The test track appears once the car has built.</div>}
        </section>
      )}
    </div>
  );
}
