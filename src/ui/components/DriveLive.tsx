/**
 * Live side panel of the Drivetrain tab: a graph picker plus a "what did my last edit do" readout that compares the
 * headline figures with the values from before the edit. Pure presentation; the tab owns the (debounced) simulation.
 */
import type { DrivetrainResult } from '../../analysis';
import type { ComponentChildren } from 'preact';

export interface Snap { t100?: number; t200?: number; qm?: number; top: number; accelG: number; launchN?: number; topGear: number }

export const snapOf = (r: DrivetrainResult): Snap => ({
  t100: r.t0to100, t200: r.t0to200, qm: r.quarterMile?.time, top: r.topSpeed * 3.6, accelG: r.peakAccelG, topGear: r.topGear,
  launchN: r.tractive.tractionLimit[0]?.y
});

export const sameSnap = (a: Snap, b: Snap): boolean =>
  a.t100 === b.t100 && a.t200 === b.t200 && a.qm === b.qm && a.top === b.top && a.accelG === b.accelG && a.launchN === b.launchN;

interface Row { k: string; now: string; delta?: number; unit: string; digits: number; lowerBetter?: boolean }

function rows(cur: Snap, prev?: Snap): Row[] {
  const d = (a?: number, b?: number) => (a !== undefined && b !== undefined ? a - b : undefined);
  return [
    { k: '0-100 km/h', now: cur.t100 ? cur.t100.toFixed(1) : 'n/a', delta: prev ? d(cur.t100, prev.t100) : undefined, unit: 's', digits: 2, lowerBetter: true },
    { k: '0-200 km/h', now: cur.t200 ? cur.t200.toFixed(1) : 'n/a', delta: prev ? d(cur.t200, prev.t200) : undefined, unit: 's', digits: 2, lowerBetter: true },
    { k: 'Quarter mile', now: cur.qm ? cur.qm.toFixed(1) : 'n/a', delta: prev ? d(cur.qm, prev.qm) : undefined, unit: 's', digits: 2, lowerBetter: true },
    { k: 'Top speed', now: cur.top.toFixed(0), delta: prev ? cur.top - prev.top : undefined, unit: 'km/h', digits: 0 },
    { k: 'Peak accel', now: cur.accelG.toFixed(2), delta: prev ? cur.accelG - prev.accelG : undefined, unit: 'g', digits: 2 },
    { k: 'Launch traction', now: cur.launchN ? (cur.launchN / 1000).toFixed(1) : 'n/a', delta: prev && cur.launchN !== undefined && prev.launchN !== undefined ? (cur.launchN - prev.launchN) / 1000 : undefined, unit: 'kN', digits: 2 }
  ];
}

export function DeltaReadout({ cur, prev, label }: { cur: Snap; prev?: Snap; label?: string }) {
  const list = rows(cur, prev);
  const changed = prev && !sameSnap(cur, prev);
  return (
    <div class="dt-delta" data-testid="drivetrain-delta" role="status" aria-live="polite">
      <div class="dt-delta-head">{!prev ? 'Edit anything: this shows what changed' : changed ? <>Last edit: <b>{label ?? 'change'}</b></> : <>Last edit: <b>{label ?? 'change'}</b> (no effect on these figures)</>}</div>
      <div class="dt-delta-grid">
        {list.map((r) => {
          const eps = Math.pow(10, -r.digits) / 2;
          const has = changed && r.delta !== undefined && Math.abs(r.delta) >= eps;
          const better = has && (r.lowerBetter ? r.delta! < 0 : r.delta! > 0);
          return (
            <div key={r.k} class="dt-delta-item" data-k={r.k}>
              <span class="dt-delta-k">{r.k}</span>
              <span class="mono dt-delta-v">{r.now}<small> {r.unit}</small></span>
              <span class={`mono dt-delta-d ${has ? (better ? 'good' : 'bad') : ''}`} data-testid="drivetrain-delta-value">{has ? `${r.delta! > 0 ? '+' : '-'}${Math.abs(r.delta!).toFixed(r.digits)}` : '='}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function DriveLivePanel({ delta, children }: { delta: ComponentChildren; children: ComponentChildren }) {
  return (
    <aside class="dt-live" data-testid="drivetrain-live" aria-label="Live drivetrain results">
      <div class="dt-live-sticky">{delta}</div>
      {children}
    </aside>
  );
}

