/**
 * Chassis tab suspension section: a type picker, a front-view linkage schematic with a travel scrubber, the key options,
 * kinematic / spring / damper charts and a summary row, per axle. Everything is recomputed live from the chassis values
 * (the build supplies the layout, tyres and mass); advanced raw sliders stay reachable in a collapsible panel.
 */
import { helpTitle } from '../help-text';
import { useMemo, useState } from 'preact/hooks';
import { analyseCar, type Analysis } from '../../analysis';
import { chassisParamDefs } from '../../beamng';
import { axleValues, SUSPENSION_TYPES, type SuspensionType } from '../../beamng/params';
import type { ParamDef } from '../../core/params';
import { resolveParams } from '../../core/params';
import { at, isLinkage } from '../../suspension/kinematics';
import type { AxleSuspension } from '../../suspension/model';
import { designStore, buildStore } from '../state/app';
import { withValue } from '../state/design-ops';
import { useStore } from '../state/store';
import type { BuiltLite } from '../build/types';
import { Stat } from './HandlingPanel';
import { ChartPicker } from './ChartPicker';
import { CamberToeChart, DamperChart, PitchChart, RateChart, RollCamberChart, RollCentreChart, TrackChart } from './suspension-charts';
import { SuspensionSchematic } from './suspension-schematic';
import { ValuesPanel } from './ValuesPanel';
import { archBumpClearance, dampingForRatio, springRateForFrequency, TUNE_TARGETS, tuneChassis, type TuneMode } from '../../analysis/chassis-tuning';
import { G } from '../../analysis/model';

interface Kind { id: SuspensionType; name: string; blurb: string; pro: string; con: string; icon: string }

export const SUSPENSION_KINDS: Kind[] = [
  { id: 'macpherson', name: 'MacPherson strut', blurb: 'Spring and damper in one strut above a single lower arm.', pro: 'Compact, cheap, light.', con: 'Little camber gain, tall.', icon: 'M20 3v17M17 7l6 2M17 11l6 2M17 15l6 2M4 28h13l5-8M11 28v-3' },
  { id: 'double_wishbone', name: 'Double wishbone', blurb: 'Upper and lower arms hold the knuckle; geometry is freely tuneable.', pro: 'Best camber control.', con: 'Costly, more space.', icon: 'M5 8h20M5 24h22M25 8v16M25 8l3 0M13 16l6 0' },
  { id: 'multilink', name: 'Multi-link', blurb: 'Three to five links control each wheel in all directions.', pro: 'Great ride and handling.', con: 'Complex, many bushes.', icon: 'M4 8l21 2M4 22l21 2M4 15l21 0M25 8v16' },
  { id: 'pushrod', name: 'Pushrod (inboard)', blurb: 'Wishbones with a pushrod and rocker moving inboard springs.', pro: 'Low drag, tuneable ratio.', con: 'Race car complexity.', icon: 'M4 24h22M4 9h20M25 9v15M25 24l-7-9M14 11l5 0M10 8v6' },
  { id: 'torsion_beam', name: 'Torsion beam', blurb: 'Two trailing arms joined by a twisting cross beam.', pro: 'Cheap, compact, simple.', con: 'Camber follows body roll.', icon: 'M4 17h24M4 10v14M28 10v14M9 17l0-7M23 17l0-7' },
  { id: 'solid_axle_coil', name: 'Solid axle (coil)', blurb: 'A rigid axle on trailing links, a Panhard rod and coil springs.', pro: 'Tough, great articulation.', con: 'Heavy unsprung mass.', icon: 'M4 18h24M8 18v-9M24 18v-9M6 11h4M22 11h4M4 24v-3M28 24v-3' },
  { id: 'solid_axle_leaf', name: 'Solid axle (leaf)', blurb: 'A rigid axle hung from long leaf springs.', pro: 'Cheapest, carries loads.', con: 'Harsh, stiction.', icon: 'M2 22c8-7 20-7 28 0M2 25c8-6 20-6 28 0M16 22v-5M12 17h8' }
];

const SUSP_IDS = ['springType', 'springRate', 'progressive', 'antiRollBarOn', 'antiRollBar', 'damperType', 'damperBump', 'damperRebound', 'damperFastBump', 'damperFastRebound', 'camber', 'toe', 'caster', 'geoLowerAngle', 'geoUpperAngle', 'geoUpperRatio', 'geoStrutAngle', 'geoRollCentre', 'geoAntiDive', 'geoAntiSquat', 'geoTieOffset', 'travelBump', 'travelDroop', 'bumpStop', 'bumpStopStart', 'rideHeight', 'tirePressureDelta'];
const GROUP_OF: Record<string, string> = {
  springType: 'Springs', springRate: 'Springs', progressive: 'Springs', antiRollBarOn: 'Springs', antiRollBar: 'Springs',
  damperType: 'Dampers', damperBump: 'Dampers', damperRebound: 'Dampers', damperFastBump: 'Dampers', damperFastRebound: 'Dampers',
  geoLowerAngle: 'Geometry', geoUpperAngle: 'Geometry', geoUpperRatio: 'Geometry', geoStrutAngle: 'Geometry', geoRollCentre: 'Geometry', geoAntiDive: 'Geometry', geoAntiSquat: 'Geometry', geoTieOffset: 'Geometry',
  camber: 'Alignment', toe: 'Alignment', caster: 'Alignment',
  travelBump: 'Travel and ride height', travelDroop: 'Travel and ride height', bumpStop: 'Travel and ride height', bumpStopStart: 'Travel and ride height', rideHeight: 'Travel and ride height', tirePressureDelta: 'Travel and ride height'
};
const SHARED_IDS = ['dampers.adaptive', 'dampers.sportScale', 'dampers.splitSpeed'];
const defById = new Map(chassisParamDefs.map((d) => [d.id, d]));

/** The chassis ParamDefs that make up the suspension, regrouped for one axle. */
export function axleOptionDefs(axle: 'front' | 'rear'): ParamDef[] {
  return SUSP_IDS.map((k) => defById.get(`${axle}.${k}`)).filter((d): d is ParamDef => !!d).map((d) => ({ ...d, group: GROUP_OF[d.id.slice(axle.length + 1)] ?? d.group }));
}
const sharedDefs: ParamDef[] = SHARED_IDS.map((id) => defById.get(id)!).filter(Boolean).map((d) => ({ ...d, group: 'Dampers (both axles)' }));
const suspensionIds = new Set([...SUSP_IDS.flatMap((k) => [`front.${k}`, `rear.${k}`]), 'front.suspension', 'rear.suspension', ...SHARED_IDS]);
/** Defs of the suspension, unchanged, for the collapsible raw-slider panel. */
export const rawSuspensionDefs = chassisParamDefs.filter((d) => suspensionIds.has(d.id));
/** Defs the generic chassis panel keeps (everything that is not suspension). */
export const nonSuspensionDefs = chassisParamDefs.filter((d) => !suspensionIds.has(d.id));

const setSusp = (axle: string, id: string, v: string) => designStore.update((d) => withValue(d, { kind: 'chassis' }, `${axle}.${id}`, v));

type Axle = 'front' | 'rear';
/** Charts behind the picker: one shown at a time, for the selected axle. */
export const SUSP_CHARTS = [
  { id: 'camber', label: 'Camber / toe', title: 'Camber and toe vs travel' },
  { id: 'rate', label: 'Wheel rate', title: 'Wheel rate vs travel' },
  { id: 'damper', label: 'Damper', title: 'Damper force vs velocity' },
  { id: 'rc', label: 'Roll centre', title: 'Roll-centre migration' },
  { id: 'rollcamber', label: 'Camber in roll', title: 'Camber in roll' },
  { id: 'track', label: 'Track', title: 'Track change vs travel' }
] as const;
export type SuspChart = (typeof SUSP_CHARTS)[number]['id'];
/** Every per-axle suspension param (type included) that "copy to other axle" carries over. */
const COPY_IDS = ['suspension', ...SUSP_IDS];

/** Copies one axle's suspension setup onto the other axle, in one undo step. */
function copyAxle(from: Axle, to: Axle) {
  designStore.update((d) => {
    const v = resolveParams(chassisParamDefs, d.chassis);
    return COPY_IDS.reduce((acc, k) => {
      const value = v[`${from}.${k}`];
      return value === undefined ? acc : withValue(acc, { kind: 'chassis' }, `${to}.${k}`, value);
    }, d);
  });
}

export function useLiveAnalysis(car: BuiltLite | null): Analysis | null {
  const design = useStore(designStore.state, (s) => s.design);
  return useMemo(() => {
    if (!car) return null;
    try {
      return analyseCar({ ...car, design });
    } catch {
      return null;
    }
  }, [car, design.chassis, design.drivetrain]);
}

function Tiles({ axle, value }: { axle: 'front' | 'rear'; value: string }) {
  return (
    <div class="tiles susp-tiles" role="radiogroup" aria-label={`${axle} suspension type`} data-testid={`susp-tiles-${axle}`}>
      {SUSPENSION_KINDS.map((k) => (
        <button key={k.id} type="button" role="radio" aria-checked={value === k.id} class={`tile ${value === k.id ? 'on' : ''}`} data-susp={k.id} title={k.blurb} onClick={() => setSusp(axle, 'suspension', k.id)}>
          <svg viewBox="0 0 32 34" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d={k.icon} /></svg>
          <span class="t-name">{k.name}</span>
          <span>{k.blurb}</span>
          <span class="t-pro">+ {k.pro}</span>
          <span class="t-con">- {k.con}</span>
        </button>
      ))}
    </div>
  );
}

function AxleSection({ axle, a, hidden, chart, onChart }: { axle: Axle; a: Analysis; hidden: boolean; chart: SuspChart; onChart(c: SuspChart): void }) {
  const design = useStore(designStore.state, (s) => s.design);
  const input = axle === 'front' ? a.input.front : a.input.rear;
  const s = input.susp as AxleSuspension;
  const ch = useMemo(() => resolveParams(chassisParamDefs, design.chassis), [design.chassis]);
  const av = axleValues(ch, axle);
  const [travel, setTravel] = useState(0);
  const z = Math.max(-s.travelDroop, Math.min(s.travelBump, travel));
  const defs = useMemo(() => axleOptionDefs(axle), [axle]);
  const derived = useMemo<Record<string, number>>(
    () => ({
      [`${axle}.geoLowerAngle`]: s.angles.lower,
      [`${axle}.geoUpperAngle`]: s.angles.upper,
      [`${axle}.geoUpperRatio`]: s.angles.ratio,
      [`${axle}.geoStrutAngle`]: s.angles.strut,
      [`${axle}.geoRollCentre`]: s.rollCentre
    }),
    [axle, s]
  );
  const r = a.handling.ride[axle];
  const kphi = ((axle === 'front' ? a.handling.rollStiffFront : a.handling.rollStiffRear) * Math.PI) / 180;
  const share = axle === 'front' ? a.handling.rollStiffShare : 1 - a.handling.rollStiffShare;
  const label = axle === 'front' ? 'Front' : 'Rear';
  const kp = s.kingpin;
  const linkage = isLinkage(av.type);
  const flags = [`ride ${r.freq.toFixed(2)} Hz`, `ζ ${r.zetaBump.toFixed(2)} / ${r.zetaRebound.toFixed(2)}`, `RC ${(s.rollCentre * 1000).toFixed(0)} mm`];
  const other: Axle = axle === 'front' ? 'rear' : 'front';
  const chartNode = (() => {
    switch (chart) {
      case 'camber': return <CamberToeChart s={s} travel={z} axle={axle} />;
      case 'rate': return <RateChart s={s} travel={z} axle={axle} />;
      case 'damper': return <DamperChart s={s} axle={axle} />;
      case 'rc': return <RollCentreChart s={s} axle={axle} />;
      case 'rollcamber': return <RollCamberChart s={s} axle={axle} />;
      case 'track': return <TrackChart s={s} travel={z} axle={axle} />;
    }
  })();
  const chartTitle = SUSP_CHARTS.find((c) => c.id === chart)?.title ?? '';
  return (
    <section class="susp-axle" data-testid={`susp-${axle}`} data-axle={axle} hidden={hidden}>
      <div class="susp-axle-bar">
        <h3 class="sub">{label} suspension <span class="muted">{flags.join('  ·  ')}</span></h3>
        <button type="button" class="chip" data-testid={`susp-copy-${axle}`} title={`Copy every ${label.toLowerCase()} suspension setting to the ${other} axle`} onClick={() => copyAxle(axle, other)}>
          Copy to {other}
        </button>
      </div>
      <Tiles axle={axle} value={av.type} />
      <div class="susp-grid">
        <div class="chart-wrap susp-sketch-wrap">
          <SuspensionSchematic s={s} travel={z} rideHeight={av.rideHeight} tyreWidth={input.tyreWidth} />
          <label class="susp-scrub">
            <span>Wheel travel</span>
            <input type="range" min={-s.travelDroop * 1000} max={s.travelBump * 1000} step={1} value={Math.round(z * 1000)} aria-label={`${label} wheel travel`} onInput={(e) => setTravel(Number((e.target as HTMLInputElement).value) / 1000)} />
            <span class="mono">{z >= 0 ? '+' : ''}{(z * 1000).toFixed(0)} mm</span>
          </label>
          <div class="susp-read mono" data-testid={`susp-readout-${axle}`}>
            <span>camber <b>{at(s.samples, z, 'camber').toFixed(2)}°</b></span>
            <span>toe <b>{at(s.samples, z, 'toe').toFixed(2)}°</b></span>
            <span>track <b>{(at(s.samples, z, 'track') * 1000).toFixed(1)} mm</b></span>
            <span>RC <b>{(at(s.samples, z, 'rc') * 1000).toFixed(0)} mm</b></span>
            <span>MR <b>{at(s.samples, z, 'mr').toFixed(2)}</b></span>
          </div>
        </div>
        <div class="susp-summary">
          <div class="cards">
            <Stat k="Ride frequency" v={r.freq.toFixed(2)} unit="Hz" sub={`wheel hop ${r.hopHz.toFixed(1)} Hz`} />
            <Stat k="Damping ratio ζ" v={`${r.zetaBump.toFixed(2)} / ${r.zetaRebound.toFixed(2)}`} sub="bump / rebound, aim 0.2-0.7" />
            <Stat k="Roll stiffness" v={(kphi / 1000).toFixed(1)} unit="kNm/deg" sub={`${Math.round(share * 100)} % of the car's total`} />
            <Stat k="Roll centre" v={(s.rollCentre * 1000).toFixed(0)} unit="mm" sub={isLinkage(av.type) || av.type === 'macpherson' ? 'from the linkage solve' : 'height of the lateral link'} />
            <Stat k="Motion ratio" v={s.motionRatio.toFixed(2)} sub={`installation ratio ${s.installRatio.toFixed(2)}, spring ${s.springBeamNmm.toFixed(0)} N/mm`} />
            <Stat k="Camber gain" v={s.camberGain25.toFixed(2)} unit="°/25 mm" sub={`bump steer ${s.bumpSteer25.toFixed(2)}°/25 mm`} />
            {(axle === 'front' || kp) && <Stat k="Kingpin" v={kp.inclinationDeg.toFixed(1)} unit="° KPI" sub={`scrub ${(kp.scrub * 1000).toFixed(0)} mm${axle === 'front' ? `, trail ${(kp.casterTrail * 1000).toFixed(0)} mm` : ''}`} />}
          </div>
          <p class="muted susp-note">
            Roll stiffness splits the {Math.round(share * 100)} / {Math.round((1 - share) * 100)} between axles: more at the front pushes the car toward understeer. {linkage ? 'The roll-centre target solves the upper-arm angle.' : ''}
          </p>
        </div>
      </div>
      <div class="susp-options">
        <ValuesPanel defs={defs} target={{ kind: 'chassis' }} derived={derived} id={`susp-${axle}-params`} openFirst={1} />
      </div>
      <details class="susp-charts susp-charts-wrap" data-testid={`susp-charts-${axle}`}>
        <summary class="sub">{label} charts</summary>
        <ChartPicker label={`${label} chart`} testId={`susp-chart-picker-${axle}`} options={SUSP_CHARTS} value={chart} onPick={onChart} />
        <div class="chart-wrap" data-chart-title={chartTitle}>
          <h4 class="sub">{chartTitle}</h4>
          {chartNode}
        </div>
      </details>
    </section>
  );
}

export function SuspensionSection({ car }: { car: BuiltLite | null }) {
  const a = useLiveAnalysis(car);
  const design = useStore(designStore.state, (s) => s.design);
  const [axle, setAxle] = useState<Axle>('front');
  const [chart, setChart] = useState<SuspChart>('camber');
  if (!a || !a.input.front.susp || !a.input.rear.susp) return <div class="empty">The suspension section appears once the car has built.</div>;
  const h = a.handling;
  const apply = (patch: Record<string, number | boolean>) => designStore.update((d) => ({ ...d, chassis: { ...d.chassis, ...patch } }));
  const tune = (mode: TuneMode) => apply(tuneChassis(a.input, mode));
  const ch = resolveParams(chassisParamDefs, design.chassis);
  const fixes: preact.ComponentChildren[] = [];
  for (const axleName of ['front', 'rear'] as const) {
    const label = axleName === 'front' ? 'Front' : 'Rear';
    const input = a.input[axleName];
    const ride = h.ride[axleName];
    const load = a.input.massKg * G * (axleName === 'front' ? a.input.frontFrac : 1 - a.input.frontFrac);
    if (ride.freq < 0.9 || ride.freq > 3) {
      const target = ride.freq < 0.9 ? 1.15 : 2.2;
      const rate = Math.min(400, Math.max(5, Math.round(springRateForFrequency(input, load, target))));
      fixes.push(<li key={`${axleName}-freq`} class="warning"><span class="lvl">fix</span> {label} Ride frequency is {ride.freq.toFixed(2)} Hz.
        <button class="btn small" onClick={() => apply({ [`${axleName}.springRate`]: rate })}>Set {label} Spring rate (wheel) to {rate} N/mm for {target.toFixed(2)} Hz</button></li>);
    }
    if (ride.zetaBump < 0.2 || ride.zetaBump > 0.8 || ride.zetaRebound < 0.25 || ride.zetaRebound > 1) {
      const bump = Math.min(20000, Math.max(200, Math.round(dampingForRatio(input, load, ride.freq, 0.35) / 50) * 50));
      const rebound = Math.min(30000, Math.max(200, Math.round(dampingForRatio(input, load, ride.freq, 0.55) / 50) * 50));
      fixes.push(<li key={`${axleName}-damp`} class="warning"><span class="lvl">fix</span> {label} damping is ζ {ride.zetaBump.toFixed(2)} / {ride.zetaRebound.toFixed(2)}.
        <button class="btn small" onClick={() => apply({ [`${axleName}.damperBump`]: bump, [`${axleName}.damperRebound`]: rebound })}>Set {label} Bump damping to {bump} and Rebound damping to {rebound} N·s/m</button></li>);
    }
    const clearance = archBumpClearance(design, axleName);
    const travel = input.susp!.travelBump;
    if (Number.isFinite(clearance) && travel > clearance + 0.002) {
      const currentRide = Number(ch[`${axleName}.rideHeight`]);
      const raised = Math.ceil((currentRide + travel - clearance + 0.01) / 0.005) * 0.005;
      fixes.push(<li key={`${axleName}-arch`} class="warning"><span class="lvl">fix</span> {label} tyre can touch the wheelhouse at full bump: {Math.round(travel * 1000)} mm travel, {Math.round(clearance * 1000)} mm room.
        {raised <= 0.15
          ? <button class="btn small" onClick={() => apply({ [`${axleName}.rideHeight`]: raised })}>Set {label} Ride height offset to {Math.round(raised * 1000)} mm</button>
          : <button class="btn small" onClick={() => apply({ [`${axleName}.travelBump`]: Math.max(0.02, Math.floor(clearance / 0.005) * 0.005) })}>Set {label} Bump travel to {Math.floor(clearance * 1000 / 5) * 5} mm</button>}
      </li>);
    }
  }
  return (
    <div class="susp-section" data-testid="suspension-section">
      <div class="row-actions wrap" aria-label="Tune suspension for" data-testid="suspension-presets">
        <span class="muted">Tune for:</span>
        {(Object.keys(TUNE_TARGETS) as TuneMode[]).map((mode) => <button class="btn" key={mode} onClick={() => tune(mode)} title={`${TUNE_TARGETS[mode].frontHz.toFixed(2)} / ${TUNE_TARGETS[mode].rearHz.toFixed(2)} Hz with matched damping and anti-roll bars`}>{mode[0].toUpperCase() + mode.slice(1)}</button>)}
      </div>
      {fixes.length > 0 && <ul class="issues chassis-solutions" data-testid="suspension-fixes">{fixes}</ul>}
      <div class="cards susp-top" data-testid="susp-figures">
        <Stat k="Roll gradient" v={h.rollGradient.toFixed(1)} unit="deg/g" sub={`${Math.round(h.rollStiffShare * 100)} % of roll stiffness at the front`} help={helpTitle('chassis.rollGradient')} />
        <Stat k="Flat-ride ratio" v={h.flatRideRatio.toFixed(2)} sub="rear / front ride frequency, aim 1.1-1.3" />
        <Stat k="Braking dive" v={h.pitch.diveDegPerG.toFixed(2)} unit="deg/g" sub={`power squat ${h.pitch.squatDegPerG.toFixed(2)} deg/g`} />
        <Stat k="Understeer gradient" v={h.kLow.toFixed(2)} unit="deg/g" sub="updates with roll stiffness, roll centre and camber" help={helpTitle('chassis.understeerGradient')} />
      </div>
      <div class="seg susp-axle-switch" role="group" aria-label="Axle" data-testid="susp-axle-switch">
        {(['front', 'rear'] as const).map((x) => (
          <button key={x} type="button" class={axle === x ? 'on' : ''} aria-pressed={axle === x} data-axle={x} onClick={() => setAxle(x)}>
            {x === 'front' ? 'Front' : 'Rear'} axle
          </button>
        ))}
      </div>
      <AxleSection axle="front" a={a} hidden={axle !== 'front'} chart={chart} onChart={setChart} />
      <AxleSection axle="rear" a={a} hidden={axle !== 'rear'} chart={chart} onChart={setChart} />
      <details class="chart-wrap susp-pitch"><summary class="sub">Pitch under braking and power</summary><PitchChart pitch={h.pitch} /></details>
      <ValuesPanel defs={sharedDefs} target={{ kind: 'chassis' }} id="susp-shared-params" openFirst={1} />
      <p class="muted susp-export" data-testid="susp-export-note">
        <b>Exported to BeamNG:</b> arm lengths and angles, the upper/lower arm ratio and the roll-centre target (as arm mount positions), strut angle, anti-dive on the front and anti-squat on the rear (arm pivot tilt), the Panhard rod height of solid axles, spring, damper, bump-stop and rising rates, and air or hydropneumatic springs as an extra rising-rate bound.
        <b> Analysis only:</b> damper type (seal friction), tie-rod height offset and the bump-steer curve, kingpin readouts, the gas-law wheel-rate curve (the export is a two-stage approximation), rear anti-dive, front anti-squat, the torsion-beam roll-centre target, and every handling consequence (roll stiffness, camber in roll, pitch).
      </p>
      <details class="susp-raw">
        <summary>All suspension sliders (raw)</summary>
        <ValuesPanel defs={rawSuspensionDefs} target={{ kind: 'chassis' }} id="chassis-susp-raw-params" />
      </details>
    </div>
  );
}

void SUSPENSION_TYPES;
