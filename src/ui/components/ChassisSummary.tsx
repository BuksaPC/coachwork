/** Summary tab "Chassis" section: key suspension and brake readouts plus the most useful charts. */
import type { Analysis } from '../../analysis';
import type { AxleSuspension } from '../../suspension/model';
import { BrakePanel } from './BrakePanel';
import { Stat } from './HandlingPanel';
import { CamberToeChart, PitchChart, RateChart } from './suspension-charts';

export function ChassisSummary({ a }: { a: Analysis }) {
  const h = a.handling;
  const f = a.input.front.susp as AxleSuspension | undefined;
  const r = a.input.rear.susp as AxleSuspension | undefined;
  return (
    <div data-testid="summary-chassis">
      <h3 class="sub">Chassis</h3>
      <div class="cards">
        <Stat k="Ride frequency F / R" v={`${h.ride.front.freq.toFixed(2)} / ${h.ride.rear.freq.toFixed(2)}`} unit="Hz" sub={`flat-ride ratio ${h.flatRideRatio.toFixed(2)}`} />
        <Stat k="Roll gradient" v={h.rollGradient.toFixed(1)} unit="deg/g" sub={`${Math.round(h.rollStiffShare * 100)} % of roll stiffness at the front`} />
        <Stat k="Braking dive" v={h.pitch.diveDegPerG.toFixed(2)} unit="deg/g" sub={`power squat ${h.pitch.squatDegPerG.toFixed(2)} deg/g`} />
        {f && r && <Stat k="Roll centre F / R" v={`${(f.rollCentre * 1000).toFixed(0)} / ${(r.rollCentre * 1000).toFixed(0)}`} unit="mm" />}
      </div>
      <div class="summary-grid">
        {f && <div class="chart-wrap"><h4 class="sub">Front camber and toe vs travel</h4><CamberToeChart s={f} travel={0} axle="front" /></div>}
        {f && <div class="chart-wrap"><h4 class="sub">Front wheel rate</h4><RateChart s={f} travel={0} axle="front" /></div>}
        <div class="chart-wrap"><h4 class="sub">Pitch under braking and power</h4><PitchChart pitch={h.pitch} /></div>
        <div class="chart-wrap"><h4 class="sub">Brakes</h4><BrakePanel input={a.input} /></div>
      </div>
    </div>
  );
}
