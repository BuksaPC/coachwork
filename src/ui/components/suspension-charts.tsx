/** Suspension charts (reuse LineChart): kinematics, wheel rate, damper force-velocity, roll behaviour, pitch. */
import { LineChart, type Marker } from './handling-charts';
import type { Handling } from '../../analysis/types';
import { CAMBER_OPT } from '../../analysis/model';
import type { AxleSuspension } from '../../suspension/model';

const mm = (v: number) => v * 1000;

export function CamberToeChart({ s, travel, axle }: { s: AxleSuspension; travel: number; axle: string }) {
  return (
    <LineChart
      testId={`susp-camber-${axle}`}
      aria={`Camber and toe versus wheel travel, ${axle}`}
      xLabel="Wheel travel (mm, bump +)"
      yLabel="Angle (deg)"
      zeroLine
      vline={mm(travel)}
      series={[
        { label: 'Camber (top out +)', points: s.samples.map((p) => ({ x: mm(p.z), y: p.camber })) },
        { label: 'Toe-in', points: s.samples.map((p) => ({ x: mm(p.z), y: p.toe })) }
      ]}
    />
  );
}

export function TrackChart({ s, travel, axle }: { s: AxleSuspension; travel: number; axle: string }) {
  return (
    <LineChart
      testId={`susp-track-${axle}`}
      aria={`Track change versus wheel travel, ${axle}`}
      xLabel="Wheel travel (mm, bump +)"
      yLabel="Track change (mm, out +)"
      zeroLine
      vline={mm(travel)}
      series={[{ label: 'Contact patch', points: s.samples.map((p) => ({ x: mm(p.z), y: mm(p.track) })) }]}
    />
  );
}

export function RollCamberChart({ s, axle }: { s: AxleSuspension; axle: string }) {
  const c = s.roll.camberInRoll;
  return (
    <LineChart
      testId={`susp-rollcamber-${axle}`}
      aria={`Camber relative to the ground versus body roll, ${axle}`}
      xLabel="Body roll (deg)"
      yLabel="Camber to ground (deg)"
      zeroLine
      series={[
        { label: 'Outside wheel', points: c.map((p) => ({ x: p.roll, y: p.outer })) },
        { label: 'Inside wheel', points: c.map((p) => ({ x: p.roll, y: p.inner })) },
        { label: 'Best grip', points: c.map((p) => ({ x: p.roll, y: CAMBER_OPT })), dashed: true, color: 'var(--ok)' }
      ]}
    />
  );
}

export function RollCentreChart({ s, axle }: { s: AxleSuspension; axle: string }) {
  const m = s.roll.rcMigration;
  return (
    <LineChart
      testId={`susp-rc-${axle}`}
      aria={`Roll-centre height versus body roll, ${axle}`}
      xLabel="Body roll (deg)"
      yLabel="Roll-centre height (mm)"
      zeroLine
      series={[{ label: 'Roll centre', points: m.map((p) => ({ x: p.roll, y: mm(p.height) })) }]}
    />
  );
}

export function RateChart({ s, travel, axle }: { s: AxleSuspension; travel: number; axle: string }) {
  const differs = s.rates.some((r) => Math.abs(r.exported - r.rate) > 0.01 * r.rate);
  return (
    <LineChart
      testId={`susp-rate-${axle}`}
      aria={`Wheel rate versus wheel travel, ${axle}`}
      xLabel="Wheel travel (mm, bump +)"
      yLabel="Wheel rate (N/mm)"
      vline={mm(travel)}
      yRange={[0, Math.max(...s.rates.map((r) => Math.max(r.rate, r.exported))) / 1000 * 1.08]}
      series={[
        { label: differs ? 'Modelled' : 'Wheel rate', points: s.rates.map((r) => ({ x: mm(r.z), y: r.rate / 1000 })) },
        ...(differs ? [{ label: 'As exported', points: s.rates.map((r) => ({ x: mm(r.z), y: r.exported / 1000 })), dashed: true }] : [])
      ]}
    />
  );
}

export function DamperChart({ s, axle }: { s: AxleSuspension; axle: string }) {
  const d = s.damperCurve;
  const f = d.points.find((p) => Math.abs(p.v - Math.round(d.splitWheelSpeed / 0.025) * 0.025) < 1e-6);
  const markers: Marker[] = f && d.splitWheelSpeed <= 0.5 ? [{ x: f.v, y: f.f, label: 'split' }] : [];
  return (
    <LineChart
      testId={`susp-damper-${axle}`}
      aria={`Damper force versus wheel velocity, ${axle}`}
      xLabel="Wheel velocity (m/s): rebound < 0 < bump"
      yLabel="Damper force (N)"
      zeroLine
      markers={markers}
      series={[
        { label: 'Damper', points: d.points.map((p) => ({ x: p.v, y: p.f })) },
        ...(d.sport ? [{ label: 'Sport mode', points: d.sport.map((p) => ({ x: p.v, y: p.f })), dashed: true }] : [])
      ]}
    />
  );
}

export function PitchChart({ pitch }: { pitch: Handling['pitch'] }) {
  return (
    <LineChart
      testId="susp-pitch"
      aria="Body pitch versus longitudinal acceleration"
      xLabel="Longitudinal acceleration (g), braking < 0"
      yLabel="Pitch (deg, nose down +)"
      zeroLine
      regions={{ top: 'dive under braking', bottom: 'squat under power' }}
      series={[{ label: 'Pitch', points: pitch.curve }]}
    />
  );
}
