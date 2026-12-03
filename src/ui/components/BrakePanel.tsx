import { useMemo } from 'preact/hooks';
import { brakeFade, specOf, type VehicleInput } from '../../analysis';
import { LineChart } from './handling-charts';
import { designStore } from '../state/app';
import { humanizeIdentifier } from './display-labels';

const kind = (a: { kind: string; rotor: string; pistons: number }) => (a.kind === 'drum' ? 'Drum' : `${humanizeIdentifier(a.rotor)} disc, ${a.pistons}-piston`);

/** Brake hardware readout: torque, balance, thermal capacity, and fade over ten repeated 100-0 km/h stops. */
export function BrakePanel({ input, editable = false }: { input: VehicleInput; editable?: boolean }) {
  const r = useMemo(() => {
    try {
      return brakeFade(input);
    } catch {
      return null;
    }
  }, [input]);
  if (!r) return null;
  const spec = specOf(input);
  const first = r.stops[0],
    last = r.stops[r.stops.length - 1];
  const setBrake = (patch: Record<string, number>) => designStore.update((d) => ({ ...d, chassis: { ...d.chassis, ...patch } }));
  const biasPct = Math.round(r.idealControlFrontShare * 100);
  const torqueNeeded = Math.min(30000, Math.ceil(r.controlTorqueForGrip / 50) * 50);
  return (
    <div class="brake-panel" data-testid="brake-panel">
      <div class="cards">
        <div class="card"><div class="card-k">Torque F / R</div><div class="card-v mono">{Math.round(r.torqueFront)} / {Math.round(r.torqueRear)}<small> Nm</small></div><div class="card-s">{Math.round(r.frontShare * 100)} % front, ideal {Math.round(r.idealFrontShare * 100)} % ({r.balance})</div></div>
        <div class="card"><div class="card-k">Cold torque vs tyre grip</div><div class="card-v mono">{Math.round(input.brakeTorqueTotal)} / {Math.round(r.torqueForGrip)}<small> Nm</small></div><div class="card-s">fitted / needed to reach both axle limits</div></div>
        <div class="card"><div class="card-k">Caliper limit per wheel</div><div class="card-v mono">{Math.round(r.capacityFront)} / {Math.round(r.capacityRear)}<small> Nm</small></div><div class="card-s">F: {kind(spec.front)}; R: {kind(spec.rear)}</div></div>
        <div class="card"><div class="card-k">Heat capacity to fade</div><div class="card-v mono">{Math.round(r.thermalFrontKJ)} / {Math.round(r.thermalRearKJ)}<small> kJ</small></div><div class="card-s">per axle, from 20 C to the fade point</div></div>
        <div class="card"><div class="card-k">Fade over 10 stops</div><div class="card-v mono" data-testid="brake-fade">{r.fadePct > 0.005 ? `+${(r.fadePct * 100).toFixed(0)} %` : 'none'}</div><div class="card-s">{first.distance.toFixed(1)} to {last.distance.toFixed(1)} m; front disc {Math.round(last.tempFront)} C</div></div>
      </div>
      {editable && (r.balance !== 'balanced' || input.brakeTorqueTotal < r.torqueForGrip * 0.98) && (
        <div class="row-actions wrap chassis-fixes" data-testid="brake-fixes">
          {r.balance !== 'balanced' && <button class="btn small" onClick={() => setBrake({ 'brakes.bias': r.idealControlFrontShare })}>Set Front brake bias to {biasPct}% (both axles at grip limit)</button>}
          {input.brakeTorqueTotal < r.torqueForGrip * 0.98 && <button class="btn small" onClick={() => setBrake({ 'brakes.torque': torqueNeeded })}>Set Total brake torque to {torqueNeeded} Nm (reach tyre grip)</button>}
        </div>
      )}
      <LineChart
        testId="brake-fade-chart"
        aria="Stopping distance from 100 km/h over ten repeated stops"
        xLabel="Stop number (25 s apart)"
        yLabel="100-0 km/h distance (m)"
        xRange={[1, r.stops.length]}
        yRange={[Math.floor(first.distance * 0.9), Math.ceil(Math.max(last.distance, first.distance * 1.05) * 1.05)]}
        series={[{ label: 'Stopping distance', points: r.stops.map((s) => ({ x: s.n, y: s.distance })) }]}
      />
      {r.warnings.length > 0 && (
        <ul class="issues">
          {r.warnings.map((w) => <li key={w} class="warning"><span class="lvl">note</span> {w}</li>)}
        </ul>
      )}
      <p class="muted">Exported to BeamNG: brake type per axle, torque (drums 8 % lower), disc diameter (rim-limited), disc mass, rotor material, venting coefficient. Analysis only: caliper clamp limit, fade curves and the stop-by-stop heat model.</p>
    </div>
  );
}
