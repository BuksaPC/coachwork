import { drivetrainParamDefs } from '../../beamng';
import type { Values } from '../../core/design';
import { GearChart } from '../components/charts';
import { ValuesPanel } from '../components/ValuesPanel';
import { buildStore, designStore } from '../state/app';
import { useStore } from '../state/store';
import { simulateEngine } from '../../engine';
import { useMemo } from 'preact/hooks';
import { GearboxTiles, setGearboxType } from '../components/GearboxTiles';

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
  return (
    <div class="stack" data-testid="drivetrain-tab">
      {!electric && <GearboxTiles value={String(design.drivetrain['gearbox.type'] ?? 'manual')} onPick={setGearboxType} />}
      {gears.length > 0 && spec && radius ? (
        <div class="chart-wrap">
          <h3 class="sub">{electric ? 'Single-speed electric drive' : 'Speed per gear'}</h3>
          <GearChart gears={gears} maxRpm={spec.maxRPM} idle={spec.idleRPM} redline={spec.redlineRPM} tyreRadius={radius} finalDrive={finalDrive} />
          <p class="muted">Shaded band: idle to redline. Final drive {finalDrive.toFixed(2)}:1, tyre radius {(radius * 1000).toFixed(0)} mm.</p>
        </div>
      ) : (
        <div class="empty">Gear chart appears when the drivetrain defines gear ratios.</div>
      )}
      <ValuesPanel defs={drivetrainParamDefs} target={{ kind: 'drivetrain' }} id="drivetrain-params" empty="The BeamNG module does not define drivetrain parameters yet." />
    </div>
  );
}
