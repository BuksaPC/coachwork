import { drivetrainParamDefs } from '../../beamng';
import type { Values } from '../../core/design';
import { GearChart } from '../components/charts';
import { ValuesPanel } from '../components/ValuesPanel';
import { buildStore, designStore } from '../state/app';
import { useStore } from '../state/store';
import { simulateEngine } from '../../engine';
import { useMemo } from 'preact/hooks';
import { GearboxTiles, setGearboxType } from '../components/GearboxTiles';
import { resolveParams } from '../../core/params';
import { analyseBraking, inputFromCar, simulateDrivetrain, drivetrainWarnings, type CarLike } from '../../analysis';
import { AWD_KINDS, CLUTCH_KINDS, DIFF_KINDS, DiffPanel, DriveCharts, GearTable, GearboxFacts, OptionTiles, RatioHelper, ResultCards, setDrivetrainValue } from '../components/drivetrain-ui';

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

export function DrivetrainTab() {
  const design = useStore(designStore.state, (s) => s.design);
  const car = useStore(buildStore, (s) => s.car);
  const variant = design.engines.find(e => e.id === design.activeEngine) ?? design.engines[0];
  // Simulated here (sub-millisecond) so the chart follows the engine settings live, not after the debounced car build.
  const liveSpec = useMemo(() => { try { return simulateEngine(variant.values); } catch { return undefined; } }, [variant.values]);
  const electric = variant.values.type === 'electric' ? liveSpec?.electric : undefined;
  const { gears, finalDrive } = electric ? { gears: [{ label: 'D', ratio: electric.reductionRatio }], finalDrive: 1 } : findGears(design.drivetrain);
  const spec = liveSpec ?? car?.engine;
  const radius = electric?.placement === 'front' ? car?.wheels.front.radius : car?.wheels.rear.radius;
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
      {!electric && <h3 class="sub">Gearbox</h3>}
      {!electric && <GearboxTiles value={String(design.drivetrain['gearbox.type'] ?? 'manual')} onPick={setGearboxType} />}
      {!electric && sim && <GearboxFacts input={sim.input} r={sim.result} values={values} />}
      {!electric && (type === 'manual' || type === 'sequential') && (
        <OptionTiles label="Clutch" testId="clutch-tiles" value={String(values['clutch.type'])} kinds={CLUTCH_KINDS} onPick={(id) => setDrivetrainValue('clutch.type', id)} />
      )}
      {!electric && <ValuesPanel defs={optionDefs.filter((d) => d.id !== 'clutch.type')} target={{ kind: 'drivetrain' }} id="drivetrain-options" openFirst={1} />}
      {!electric && sim && spec && (
        <>
          <h3 class="sub">Ratios</h3>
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
      {gears.length > 0 && spec && radius ? (
        <div class="chart-wrap">
          <h3 class="sub">{electric ? 'Single-speed electric drive' : 'Speed per gear'}</h3>
          <GearChart gears={gears} maxRpm={spec.maxRPM} idle={spec.idleRPM} redline={spec.redlineRPM} tyreRadius={radius} finalDrive={finalDrive} />
          <p class="muted">Shaded band: idle to redline. Final drive {finalDrive.toFixed(2)}:1, tyre radius {(radius * 1000).toFixed(0)} mm.</p>
        </div>
      ) : (
        <div class="empty">Gear chart appears when the drivetrain defines gear ratios.</div>
      )}
      {!electric && (
        <>
          <h3 class="sub">Differentials and all-wheel drive</h3>
          {drive === 'AWD' && <OptionTiles label="AWD system" testId="awd-tiles" value={String(values['awd.system'])} kinds={AWD_KINDS} onPick={(id) => setDrivetrainValue('awd.system', id)} />}
          {(drive === 'AWD' ? (['front', 'rear', ...(values['awd.system'] === 'permanent' ? ['centre'] : [])] as const) : drive === 'FWD' ? (['front'] as const) : (['rear'] as const)).map((w) => (
            <div key={w} class="chart-wrap">
              <h4 class="sub" style={{ marginTop: 0 }}>{w === 'centre' ? 'Centre' : w === 'front' ? 'Front' : 'Rear'} differential</h4>
              <OptionTiles compact label={`${w} differential`} testId={`diff-tiles-${w}`} value={String(values[`diff.${w}.type`])} kinds={DIFF_KINDS} onPick={(id) => setDrivetrainValue(`diff.${w}.type`, id)} />
            </div>
          ))}
          <ValuesPanel defs={drivetrainParamDefs} target={{ kind: 'drivetrain' }} id="drivetrain-diffs" filter={(d) => DIFF_PARAM.test(d.id) && !/\.type$|awd\.system$/.test(d.id)} />
          {sim && spec && <DiffPanel values={values} input={sim.input} peakTorque={spec.peakTorque.nm} firstBox={sim.input.gearRatios[0] / (sim.input.driveline?.finalDrive ?? 1)} drive={drive} r={sim.result} />}
        </>
      )}
      {sim && (
        <>
          <h3 class="sub">Performance graphs</h3>
          <DriveCharts r={sim.result} input={sim.input} electric={!!electric} />
        </>
      )}
      <details class="chart-wrap" data-testid="drivetrain-advanced">
        <summary class="sub">All drivetrain settings (advanced)</summary>
        <ValuesPanel defs={drivetrainParamDefs} target={{ kind: 'drivetrain' }} id="drivetrain-params" empty="The BeamNG module does not define drivetrain parameters yet." />
      </details>
    </div>
  );
}
