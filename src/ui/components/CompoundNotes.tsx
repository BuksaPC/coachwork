import { compoundOf } from '../../core/tyre-compounds';
import { designStore } from '../state/app';
import { useStore } from '../state/store';

/** What the chosen tyre compound does: grip, load sensitivity, rolling resistance, wear, temperature, off-road ability. */
export function CompoundNotes() {
  const id = useStore(designStore.state, (s) => String(s.design.wheels['tire.compound'] ?? 'standard'));
  const c = compoundOf(id);
  const offroad = c.offroad >= 0.8 ? 'excellent' : c.offroad >= 0.4 ? 'fair' : c.offroad >= 0.2 ? 'poor' : 'none';
  return (
    <div class="chart-wrap compound-notes" data-testid="compound-notes">
      <h4 class="sub" style={{ margin: 0 }}>{c.label}</h4>
      <dl>
        <dt>Grip</dt><dd>{Math.round(c.grip * 100)} % of a standard tyre</dd>
        <dt>Load sensitivity</dt><dd>{c.loadSens < 0.95 ? 'low' : c.loadSens > 1.05 ? 'high' : 'normal'} (x{c.loadSens.toFixed(2)})</dd>
        <dt>Rolling resistance</dt><dd>{c.crr.toFixed(4)}</dd>
        <dt>Wear</dt><dd>{c.wear}</dd>
        <dt>Temperature</dt><dd>{c.temp}</dd>
        <dt>Off-road</dt><dd>{offroad}</dd>
      </dl>
    </div>
  );
}
