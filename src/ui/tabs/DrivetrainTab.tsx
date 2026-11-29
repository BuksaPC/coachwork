import { drivetrainParamDefs } from '../../beamng';
import type { Values } from '../../core/design';
import { GearChart } from '../components/charts';
import { ValuesPanel } from '../components/ValuesPanel';
import { buildStore, designStore } from '../state/app';
import { useStore } from '../state/store';
import { simulateEngine } from '../../engine';
import { useMemo, useState } from 'preact/hooks';
import { GearboxTiles, setGearboxType } from '../components/GearboxTiles';
import { resolveParams } from '../../core/params';
import { analyseBraking, inputFromCar, simulateDrivetrain, drivetrainWarnings, type CarLike } from '../../analysis';
import { AWD_KINDS, CLUTCH_KINDS, DIFF_KINDS, DRIVE_CHARTS, DiffPanel, DriveCharts, GearTable, GearboxFacts, OptionTiles, RatioHelper, ResultCards, setDrivetrainValue, type DriveChart } from '../components/drivetrain-ui';
import { ChartPicker } from '../components/ChartPicker';
import { TestTrackPanel } from '../components/TestTrackPanel';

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

const OPTION_IDS = ['clutch.type', 'clutch.capacity', 'converter.stall', 'converter.torqueRatio', 'converter.lockup', 'gearbox.shiftTime', 'driveline.flywheel'];
const LAYOUT_IDS = ['drive', 'engine.orientation', 'gearbox.finalDrive'];
const DIFF_PARAM = /^(diff\.|awd\.|transfer\.)/;

type Section = 'gearbox' | 'ratios' | 'diffs' | 'graphs';
const SECTION_LABELS: Record<Section, string> = { gearbox: 'Gearbox', ratios: 'Ratios', diffs: 'Diffs & AWD', graphs: 'Graphs' };
type Graph = DriveChart | 'gear';

export function DrivetrainTab() {
  const design = useStore(designStore.state, (s) => s.design);
  const car = useStore(buildStore, (s) => s.car);
  const [section, setSection] = useState<Section>('gearbox');
  const [graph, setGraph] = useState<Graph>('tractive');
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
  const sim = useMemo(() => {
    if (!car || !spec) return undefined;
    try {
      const input = inputFromCar({ ...(car as unknown as CarLike), design, engine: spec });
      const result = simulateDrivetrain(input);
      return { input, result, warnings: drivetrainWarnings(input, input.driveline!, result), braking: analyseBraking(input).stop };
    } catch {
      return undefined;
    }
  }, [car, design, spec]);
  const peakPowerRpm = spec?.peakPower.rpm ?? 5000;
  const drive = sim?.input.drive ?? String(values.drive ?? 'RWD');
  const type = String(values['gearbox.type'] ?? 'manual');
  const optionDefs = drivetrainParamDefs.filter((d) => OPTION_IDS.includes(d.id));
  const sections: Section[] = electric ? ['ratios', 'graphs'] : ['gearbox', 'ratios', 'diffs', 'graphs'];
  const current = sections.includes(section) ? section : sections[0];
  const hasGearChart = gears.length > 0 && !!spec && !!radius;
  const graphs: { id: Graph; label: string; title: string }[] = [
    ...(sim ? DRIVE_CHARTS.map((c) => ({ id: c.id as Graph, label: c.label, title: c.title })) : []),
    ...(hasGearChart ? [{ id: 'gear' as Graph, label: 'Speed per gear', title: electric ? 'Single-speed electric drive: speed against motor speed per gear' : 'Speed against engine speed for each gear' }] : [])
  ];
  const graphId = graphs.some((g) => g.id === graph) ? graph : graphs[0]?.id;
  return (
    <div class="stack" data-testid="drivetrain-tab">
      {sim && (
        <>
          <ResultCards r={sim.result} input={sim.input} braking={sim.braking} />
          {sim.warnings.length > 0 && (
            <ul class="warnings" data-testid="drivetrain-warnings">
              {sim.warnings.map((w) => <li key={w}>{w}</li>)}
            </ul>
          )}
        </>
      )}
      <div class="seg dt-sections" role="group" aria-label="Drivetrain section" data-testid="drivetrain-sections">
        {sections.map((id) => (
          <button key={id} type="button" class={current === id ? 'on' : ''} aria-pressed={current === id} data-section={id} onClick={() => setSection(id)}>
            {SECTION_LABELS[id]}
          </button>
        ))}
      </div>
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
          {!electric && sim && spec && (
            <>
              <div class="chart-wrap">
                <RatioHelper key={`${type}-${values['gearbox.gears']}`} input={sim.input} values={values} redline={spec.redlineRPM} peakPowerRpm={peakPowerRpm} />
              </div>
              <ValuesPanel defs={drivetrainParamDefs} target={{ kind: 'drivetrain' }} id="drivetrain-layout" filter={(d) => LAYOUT_IDS.includes(d.id)} />
            </>
          )}
          {sim && spec && (
            <div class="chart-wrap">
              <h3 class="sub">{electric ? 'Single-speed reduction' : 'Gear table'}</h3>
              <GearTable r={sim.result} input={sim.input} redline={spec.redlineRPM} />
            </div>
          )}
        </section>
      )}
      {current === 'diffs' && !electric && (
        <section class="stack" data-section="diffs">
          {drive === 'AWD' && <OptionTiles label="AWD system" testId="awd-tiles" value={String(values['awd.system'])} kinds={AWD_KINDS} onPick={(id) => setDrivetrainValue('awd.system', id)} />}
          {(drive === 'AWD' ? (['front', 'rear', ...(values['awd.system'] === 'permanent' ? ['centre'] : [])] as const) : drive === 'FWD' ? (['front'] as const) : (['rear'] as const)).map((w) => (
            <div key={w} class="chart-wrap">
              <h4 class="sub" style={{ marginTop: 0 }}>{w === 'centre' ? 'Centre' : w === 'front' ? 'Front' : 'Rear'} differential</h4>
              <OptionTiles compact label={`${w} differential`} testId={`diff-tiles-${w}`} value={String(values[`diff.${w}.type`])} kinds={DIFF_KINDS} onPick={(id) => setDrivetrainValue(`diff.${w}.type`, id)} />
            </div>
          ))}
          <ValuesPanel defs={drivetrainParamDefs} target={{ kind: 'drivetrain' }} id="drivetrain-diffs" filter={(d) => DIFF_PARAM.test(d.id) && !/\.type$|awd\.system$/.test(d.id)} />
          {sim && spec && <DiffPanel values={values} input={sim.input} peakTorque={spec.peakTorque.nm} firstBox={sim.input.gearRatios[0] / (sim.input.driveline?.finalDrive ?? 1)} drive={drive} r={sim.result} />}
        </section>
      )}
      {current === 'graphs' && (
        <section class="stack" data-section="graphs">
          {graphs.length > 0 && <ChartPicker label="Performance graph" testId="drive-chart-picker" options={graphs} value={graphId as Graph} onPick={(id) => setGraph(id)} />}
          {graphId === 'gear' && spec && radius && (
            <div class="chart-wrap" data-testid="gear-chart">
              <GearChart gears={gears} maxRpm={spec.maxRPM} idle={spec.idleRPM} redline={spec.redlineRPM} tyreRadius={radius} finalDrive={finalDrive} />
              <p class="muted">Shaded band: idle to redline. Final drive {finalDrive.toFixed(2)}:1, tyre radius {(radius * 1000).toFixed(0)} mm.</p>
            </div>
          )}
          {graphId && graphId !== 'gear' && sim && <DriveCharts r={sim.result} input={sim.input} electric={!!electric} chart={graphId} />}
          {!hasGearChart && !sim && <div class="empty">Gear chart appears when the drivetrain defines gear ratios.</div>}
          {sim && (
            <details class="chart-wrap" data-testid="test-track-section" open>
              <summary class="sub">Test track (lap time)</summary>
              <TestTrackPanel input={sim.input} />
            </details>
          )}
        </section>
      )}
      <details class="chart-wrap" data-testid="drivetrain-advanced">
        <summary class="sub">All drivetrain settings (advanced)</summary>
        <ValuesPanel defs={drivetrainParamDefs} target={{ kind: 'drivetrain' }} id="drivetrain-params" empty="The BeamNG module does not define drivetrain parameters yet." />
      </details>
    </div>
  );
}
