import { HandlingPanel } from '../components/HandlingPanel';
import { bodyParamDefs } from '../../body';
import { chassisParamDefs } from '../../beamng';
import type { BeamNGVehicle } from '../../core/contracts';
import { interiorParamDefs, paintParamDefs, wheelParamDefs } from '../../parts';
import { ValuesPanel } from '../components/ValuesPanel';
import { buildStore } from '../state/app';
import { useStore } from '../state/store';

export const BodyTab = () => <ValuesPanel defs={bodyParamDefs} target={{ kind: 'body' }} id="body-params" />;
export const WheelsTab = () => <ValuesPanel defs={wheelParamDefs} target={{ kind: 'wheels' }} id="wheels-params" empty="The parts module does not define wheel parameters yet." />;
export const InteriorTab = () => <ValuesPanel defs={interiorParamDefs} target={{ kind: 'interior' }} id="interior-params" empty="The parts module does not define interior parameters yet." />;
export const PaintTab = () => <ValuesPanel defs={paintParamDefs} target={{ kind: 'paint' }} id="paint-params" empty="The parts module does not define paint parameters yet." />;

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
