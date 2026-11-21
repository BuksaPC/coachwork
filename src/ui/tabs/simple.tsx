import { EngineFitNotice } from '../components/EngineFitNotice';
import { HandlingPanel } from '../components/HandlingPanel';
import { useState } from 'preact/hooks';
import { BodyGallery } from '../components/BodyGallery';
import { changeBodyType } from '../state/design-ops';
import { designStore, ui } from '../state/app';
import { bodyParamDefs } from '../../body';
import { chassisParamDefs } from '../../beamng';
import type { BeamNGVehicle } from '../../core/contracts';
import { interiorParamDefs, wheelParamDefs, WHEEL_ERA_PRESETS } from '../../parts';
import { ValuesPanel } from '../components/ValuesPanel';
import { buildStore } from '../state/app';
import { useStore } from '../state/store';

export function BodyTab() {
  const [open, setOpen] = useState(false);
  const template = useStore(designStore.state, (s) => s.design.body.template);
  return <div class="stack"><EngineFitNotice /><button class="btn" onClick={() => setOpen(true)}>Change body type</button>
    {open && <BodyGallery title="Change body type" current={template} onClose={() => setOpen(false)} onChoose={(id) => {
      if (!window.confirm('Apply this body preset? Body sliders, sculpt, lines, holes and panel edits will reset. Engine, wheels, chassis, paint and installed fixtures stay. You can undo this change.')) return;
      designStore.update((d) => changeBodyType(d, id)); ui.patch({ selection: null }); setOpen(false);
    }} />}
    <ValuesPanel defs={bodyParamDefs} target={{ kind: 'body' }} id="body-params" /></div>;
}
export const WheelsTab = () => <div class="stack"><div class="row-actions wrap" aria-label="Wheel era presets">
  {WHEEL_ERA_PRESETS.map((p) => <button class="btn" key={p.id} onClick={() => designStore.update((d) => ({ ...d, wheels: { ...d.wheels, ...p.values } }))}>{p.label}</button>)}
  </div><ValuesPanel essentials={['rim.style', 'front.rimDiameterIn', 'front.tireWidthMm', 'front.aspect']} defs={wheelParamDefs} target={{ kind: 'wheels' }} id="wheels-params" empty="The parts module does not define wheel parameters yet." /></div>;
export const InteriorTab = () => <ValuesPanel defs={interiorParamDefs} target={{ kind: 'interior' }} id="interior-params" empty="The parts module does not define interior parameters yet." />;
export { PaintTab } from './PaintTab';

export function ChassisTab() {
  const car = useStore(buildStore, (s) => s.car);
  const v = car?.vehicle as (BeamNGVehicle & { weightDistribution?: number; frontWeightFraction?: number }) | undefined;
  const front = v?.frontWeightFraction ?? v?.weightDistribution;
  return (
    <div>
      <div class="cards" data-testid="chassis-summary">
        <div class="card">
          <div class="card-k">Mass</div>
          <div class="card-v mono">{v ? Math.round(v.massKg) : '-'}<small> kg</small></div>
        </div>
        <div class="card">
          <div class="card-k">Weight F / R</div>
          <div class="card-v mono">{typeof front === 'number' ? `${Math.round(front * 100)} / ${Math.round((1 - front) * 100)}` : 'n/a'}</div>
        </div>
        <div class="card">
          <div class="card-k">Wheelbase</div>
          <div class="card-v mono">{car ? car.body.layout.wheelbase.toFixed(2) : '-'}<small> m</small></div>
        </div>
        <div class="card">
          <div class="card-k">Track F / R</div>
          <div class="card-v mono">{car ? `${car.body.layout.trackFront.toFixed(2)} / ${car.body.layout.trackRear.toFixed(2)}` : '-'}<small> m</small></div>
        </div>
      </div>
      <HandlingPanel car={car} />
      <ValuesPanel defs={chassisParamDefs} target={{ kind: 'chassis' }} id="chassis-params" empty="The BeamNG module does not define chassis parameters yet." />
    </div>
  );
}
