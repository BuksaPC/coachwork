import { helpTitle } from '../help-text';
import { useMemo } from 'preact/hooks';
import { analyseCar, type Analysis } from '../../analysis';
import type { BuiltLite } from '../build/types';
import { AccelChart, BalanceChart, GgChart, RideTable, TractiveChart, UndersteerChart, YawGainChart } from './handling-charts';
import { GearChart } from './charts';
import { BrakePanel } from './BrakePanel';

/** Runs the handling analysis for the current build; recomputed only when the build changes. */
export function useAnalysis(car: BuiltLite | null): Analysis | null {
  return useMemo(() => {
    if (!car) return null;
    try {
      return analyseCar(car);
    } catch {
      return null;
    }
  }, [car]);
}

export function balanceWord(k: number): string {
  if (k > 0.3) return 'understeer';
  if (k < -0.3) return 'oversteer';
  return 'near neutral';
}

export function Stat({ k, v, unit, sub, help }: { k: string; v: string; unit?: string; sub?: string; help?: string }) {
  return (
    <div class="card" title={help}>
      <div class="card-k">{k}</div>
      <div class="card-v mono">{v}{unit && <small> {unit}</small>}</div>
      {sub && <div class="card-s">{sub}</div>}
    </div>
  );
}

export function KeyFigures({ a }: { a: Analysis }) {
  const h = a.handling,
    p = a.performance;
  return (
    <div class="cards" data-testid="handling-figures">
      <Stat k="Understeer gradient" v={h.kLow.toFixed(2)} unit="deg/g" sub={`${balanceWord(h.kLow)}; ${h.kHigh.toFixed(1)} at 80 % of the limit`} help={helpTitle('chassis.understeerGradient')} />
      <Stat k="Max lateral" v={h.maxLatG.toFixed(2)} unit="g" sub={`limit: ${h.limitBalance}`} />
      <Stat k="Roll gradient" v={h.rollGradient.toFixed(1)} unit="deg/g" sub={`${Math.round(h.rollStiffShare * 100)} % of roll stiffness at the front`} help={helpTitle('chassis.rollGradient')} />
      <Stat k="0-100 km/h" v={p.t0to100 ? p.t0to100.toFixed(1) : 'n/a'} unit="s" sub={p.quarterMile ? `quarter mile ${p.quarterMile.time.toFixed(1)} s at ${p.quarterMile.trapSpeed.toFixed(0)} km/h` : undefined} />
      <Stat k="Top speed" v={(p.topSpeed * 3.6).toFixed(0)} unit="km/h" sub={p.topSpeedLimit === 'gearing' ? 'limited by gearing' : 'limited by power and drag'} />
      <Stat k="Braking 100-0" v={p.brake100.distance.toFixed(1)} unit="m" sub={`${p.brake100.avgDecel.toFixed(2)} g average, ${p.brake100.limit}`} />
    </div>
  );
}

function Sec({ title, children, open }: { title: string; children: preact.ComponentChildren; open?: boolean }) {
  return (
    <details class="chart-wrap" open={open}>
      <summary class="sub">{title}</summary>
      {children}
    </details>
  );
}

/** Live handling readout shown above the chassis sliders. */
export function HandlingPanel({ car, omitBrakes, omitFigures, omitPowertrain }: { car: BuiltLite | null; omitBrakes?: boolean; omitFigures?: boolean; omitPowertrain?: boolean }) {
  const a = useAnalysis(car);
  if (!a) return null;
  const finalDrive = 1;
  const radius = a.input.drive === 'FWD' ? a.input.front.tyreRadius : a.input.rear.tyreRadius;
  return (
    <div class="handling-panel" data-testid="handling-panel">
      {!omitFigures && <KeyFigures a={a} />}
      <Sec title="Understeer / oversteer" open>
        <UndersteerChart a={a} />
        <p class="muted" title={helpTitle('chassis.characteristicSpeed')}>Steering needed at {(a.handling.refSpeed * 3.6).toFixed(0)} km/h. Above the dashed neutral line the car understeers, below it oversteers. Characteristic speed: {a.handling.characteristicSpeed ? `${(a.handling.characteristicSpeed * 3.6).toFixed(0)} km/h` : a.handling.criticalSpeed ? `critical ${(a.handling.criticalSpeed * 3.6).toFixed(0)} km/h (oversteer)` : 'neutral'}.</p>
      </Sec>
      <Sec title="Balance vs speed">
        <BalanceChart a={a} />
      </Sec>
      <Sec title="Yaw rate gain vs speed">
        <YawGainChart a={a} />
      </Sec>
      <Sec title="Ride frequency and damping">
        <RideTable a={a} />
      </Sec>
      {!omitPowertrain && <>
        <Sec title="Tractive force vs speed"><TractiveChart a={a} /></Sec>
        <Sec title="Acceleration"><AccelChart a={a} /></Sec>
        <Sec title="Speed per gear vs rpm"><GearChart gears={a.performance.gearing.map((g) => ({ label: g.label, ratio: g.ratio }))} maxRpm={a.input.maxRpm} idle={a.input.idleRpm} redline={a.input.redlineRpm} tyreRadius={radius} finalDrive={finalDrive} /></Sec>
      </>}
      {!omitBrakes && (
        <Sec title="Brakes: torque, balance and fade">
          <BrakePanel input={a.input} />
        </Sec>
      )}
      <Sec title="g-g diagram (estimate)">
        <GgChart a={a} />
      </Sec>
      {a.notes.length > 0 && (
        <ul class="issues">
          {a.notes.map((n) => (
            <li key={n} class="warning"><span class="lvl">note</span> {n}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
