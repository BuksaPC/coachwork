import { EngineFitNotice } from '../components/EngineFitNotice';
import { HandlingPanel, useAnalysis } from '../components/HandlingPanel';
import { useState } from 'preact/hooks';
import { BodyGallery } from '../components/BodyGallery';
import { changeBodyType } from '../state/design-ops';
import { designStore, ui } from '../state/app';
import { bodyParamDefs, ERA_DEFS, applyEraStyle, eraOf } from '../../body';
import { RealismBadge } from '../components/RealismBadge';
import type { BeamNGVehicle } from '../../core/contracts';
import { interiorParamDefs, wheelParamDefs, WHEEL_ERA_PRESETS } from '../../parts';
import { CompoundNotes } from '../components/CompoundNotes';
import { ValuesPanel } from '../components/ValuesPanel';
import { SuspensionSection, nonSuspensionDefs } from '../components/SuspensionPanel';
import { buildStore } from '../state/app';
import { useStore } from '../state/store';
import { BrakePanel } from '../components/BrakePanel';

export function BodyTab() {
  const [open, setOpen] = useState(false);
  const template = useStore(designStore.state, (s) => s.design.body.template);
  const design = useStore(designStore.state, (s) => s.design);
  const era = eraOf(design);
  return <div class="stack"><EngineFitNotice /><div class="row-actions wrap"><button class="btn" onClick={() => setOpen(true)}>Change body type</button><RealismBadge design={design} /></div>
    <div class="row-actions wrap" aria-label="Era styles" data-testid="era-styles">
      {ERA_DEFS.map((e) => <button class={`btn${era === e.id ? ' on' : ''}`} key={e.id} title={e.label} aria-pressed={era === e.id} onClick={() => designStore.update((d) => applyEraStyle(d, e.id))}>{e.id === 'none' ? 'Preset era' : e.id === 'modern' ? 'Modern' : e.id === '70s' ? '1970s' : '1990s'}</button>)}
    </div>
    {open && <BodyGallery title="Change body type" current={template} onClose={() => setOpen(false)} onChoose={(id) => {
      if (!window.confirm('Apply this body preset? Body sliders, sculpt, lines, holes and panel edits will reset. Engine, wheels, chassis, paint and installed fixtures stay. You can undo this change.')) return;
      designStore.update((d) => changeBodyType(d, id)); ui.patch({ selection: null }); setOpen(false);
    }} />}
    <ValuesPanel defs={bodyParamDefs} target={{ kind: 'body' }} id="body-params" /></div>;
}
export const WheelsTab = () => <div class="stack"><div class="row-actions wrap" aria-label="Wheel era presets">
  {WHEEL_ERA_PRESETS.map((p) => <button class="btn" key={p.id} onClick={() => designStore.update((d) => ({ ...d, wheels: { ...d.wheels, ...p.values } }))}>{p.label}</button>)}
  </div><ValuesPanel essentials={['rim.style', 'front.rimDiameterIn', 'front.tireWidthMm', 'front.aspect']} defs={wheelParamDefs} target={{ kind: 'wheels' }} id="wheels-params" empty="The parts module does not define wheel parameters yet." /><CompoundNotes /></div>;
export const InteriorTab = () => <ValuesPanel defs={interiorParamDefs} target={{ kind: 'interior' }} id="interior-params" empty="The parts module does not define interior parameters yet." />;
export { PaintTab } from './PaintTab';

type ChassisSection = 'suspension' | 'brakes' | 'steering' | 'structure';
const CH_LABELS: Record<ChassisSection, string> = { suspension: 'Suspension', brakes: 'Brakes', steering: 'Steering & tyres', structure: 'Structure & mass' };
const CH_GROUPS: Record<ChassisSection, string[] | undefined> = { suspension: undefined, brakes: ['Brakes'], steering: ['Steering', 'Tyres'], structure: undefined };

export function ChassisTab() {
  const car = useStore(buildStore, (s) => s.car);
  const [section, setSection] = useState<ChassisSection>('suspension');
  const v = car?.vehicle as (BeamNGVehicle & { weightDistribution?: number; frontWeightFraction?: number }) | undefined;
  const front = v?.frontWeightFraction ?? v?.weightDistribution;
  const a = useAnalysis(car);
  const claimed = new Set(Object.values(CH_GROUPS).flatMap((g) => g ?? []));
  const sectionDefs = (id: ChassisSection) => nonSuspensionDefs.filter((d) => (id === 'structure' ? !claimed.has(d.group ?? '') : (CH_GROUPS[id] ?? []).includes(d.group ?? '')));
  return (
    <div class="stack">
      <div class="cards ch-summary" data-testid="chassis-summary">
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
      <div class="seg ch-sections" role="group" aria-label="Chassis section" data-testid="chassis-sections">
        {(Object.keys(CH_LABELS) as ChassisSection[]).map((id) => (
          <button key={id} type="button" class={section === id ? 'on' : ''} aria-pressed={section === id} data-section={id} onClick={() => setSection(id)}>{CH_LABELS[id]}</button>
        ))}
      </div>
      {section === 'suspension' && <SuspensionSection car={car} />}
      {section === 'brakes' && (
        <section class="stack" data-section="brakes">
          <ValuesPanel defs={sectionDefs('brakes')} target={{ kind: 'chassis' }} id="chassis-brakes" openFirst={1} />
          {a && <BrakePanel input={a.input} />}
        </section>
      )}
      {section === 'steering' && <ValuesPanel defs={sectionDefs('steering')} target={{ kind: 'chassis' }} id="chassis-steering" openFirst={2} />}
      {section === 'structure' && <ValuesPanel defs={sectionDefs('structure')} target={{ kind: 'chassis' }} id="chassis-params" empty="The BeamNG module does not define chassis parameters yet." />}
      <details class="chart-wrap ch-charts" data-testid="chassis-charts">
        <summary class="sub">Handling charts and analysis</summary>
        <HandlingPanel car={car} omitBrakes />
      </details>
    </div>
  );
}
