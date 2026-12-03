/** Step 0 of the guided build: numbers for the car's proportions, with presets. The wheels in the viewer follow live (no fit). */
import { archSeeds, applyProportions, PROPORTION_PRESETS, proportionsOf, rearOverhang, TYRE_DIAMETER, type Proportions } from '../../body/blueprint-setup';
import { bodyParamDefs } from '../../body/params';
import type { CarDesign } from '../../core/design';
import { designStore } from '../state/app';
import { useStore } from '../state/store';

type Key = keyof Proportions;
const lim = (id: string): [number, number] => { const p = bodyParamDefs.find((d) => d.id === id); return p && p.kind === 'number' ? [p.softMin ?? p.min, p.softMax ?? p.max] : [0, 10]; };
const FIELDS: { key: Key; label: string; range: [number, number]; step: number; help: string }[] = [
  { key: 'wheelbase', label: 'Wheelbase', range: lim('size.wheelbase'), step: 0.01, help: 'Distance between the front and rear wheel centres' },
  { key: 'tyreDiameter', label: 'Tyre diameter', range: TYRE_DIAMETER, step: 0.01, help: 'Outer diameter of the tyre (rim and sidewall are chosen to match)' },
  { key: 'trackFront', label: 'Front track', range: lim('size.trackFront'), step: 0.01, help: 'Distance between the front wheel centres, side to side' },
  { key: 'trackRear', label: 'Rear track', range: lim('size.trackRear'), step: 0.01, help: 'Distance between the rear wheel centres, side to side' },
  { key: 'length', label: 'Overall length', range: [2.6, 6.2], step: 0.01, help: 'Bumper to bumper' },
  { key: 'frontOverhang', label: 'Front overhang', range: lim('size.frontOverhang'), step: 0.01, help: 'Front wheel centre to the nose; the rear overhang is what is left of the length' },
  { key: 'height', label: 'Overall height', range: [0.8, 2.3], step: 0.01, help: 'Ground to the top of the roof' }
];

export const setProportion = (key: Key, v: number) => {
  if (!Number.isFinite(v)) return;
  const field=FIELDS.find((f)=>f.key===key);
  const next=field?Math.max(field.range[0],Math.min(field.range[1],v)):v;
  designStore.update((d) => applyProportions(d, { ...proportionsOf(d), [key]: next }), `bp:setup:${key}`);
};
export const setPreset = (p: Proportions) => { designStore.update((d) => applyProportions(d, p)); designStore.endCoalesce(); };

/** The arch lines are not on the wheels any more (the proportions changed after they were drawn). */
export function archesOffWheels(d: CarDesign): boolean {
  const seeds = archSeeds(d), cs = d.body.blueprint?.curves ?? [];
  return (['archF', 'archR'] as const).some((id) => {
    const c = cs.find((x) => x.id === id);
    if (!c) return false;
    const a = c.points.map((p) => p.h), mid = (Math.min(...a) + Math.max(...a)) / 2, want = seeds[id], wm = (Math.min(...want.map((p) => p.h)) + Math.max(...want.map((p) => p.h))) / 2;
    return Math.abs(mid - wm) > 0.005;
  });
}

export function SetupCard({ onContinue, onReseed }: { onContinue(): void; onReseed(): void }) {
  const design = useStore(designStore.state, (s) => s.design);
  const p = proportionsOf(design), off = archesOffWheels(design);
  return (
    <div class="bp-setup stack" data-testid="bp-setup">
      <div class="row-actions wrap" role="group" aria-label="Presets">
        {PROPORTION_PRESETS.map((x) => <button key={x.id} class="btn small" data-testid={`setup-preset-${x.id}`} onClick={() => setPreset(x.p)} title="Fill the numbers below with typical proportions">{x.label}</button>)}
      </div>
      <div class="bp-setup-grid">
        {FIELDS.map((f) => {
          const unit = f.key === 'tyreDiameter' ? 1000 : 1, show = unit === 1 ? Math.round(p[f.key] * 100) / 100 : Math.round(p[f.key] * unit);
          return <label key={f.key} class="bp-setup-field" title={f.help}>
            <span class="bp-setup-label">{f.label}</span>
            <input class="numeric mono" type="number" data-testid={`setup-${f.key}`} min={f.range[0] * unit} max={f.range[1] * unit} step={f.step * unit} value={show}
              onChange={(e) => { const n=e.currentTarget.valueAsNumber; if(Number.isFinite(n))setProportion(f.key, n / unit); designStore.endCoalesce(); }} />
            <span class="muted bp-setup-unit">{unit === 1 ? 'm' : 'mm'}</span>
            <input type="range" aria-label={f.label} data-testid={`setup-${f.key}-slider`} min={f.range[0]} max={f.range[1]} step={f.step} value={Math.min(f.range[1], Math.max(f.range[0], p[f.key]))}
              onInput={(e) => setProportion(f.key, e.currentTarget.valueAsNumber)} onChange={() => designStore.endCoalesce()} />
          </label>;
        })}
      </div>
      <span class="muted mono" data-testid="setup-rear-overhang">Rear overhang {rearOverhang(p).toFixed(2)} m (length - wheelbase - front overhang)</span>
      <div class="row-actions wrap">
        {off && <button class="btn small" data-testid="setup-reseed" onClick={onReseed} title="Put the drawn arch lines back on the wheels you set">Move arch lines to the wheels</button>}
        <button class="btn small primary" data-testid="setup-continue" onClick={onContinue}>Next: wheel arches</button>
      </div>
    </div>
  );
}
