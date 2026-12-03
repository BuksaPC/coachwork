import { currentDyno } from '../../engine/cycle/stored';
import { DetailedDynoPanel } from '../components/DetailedDyno';
import { EngineFailure } from '../components/EngineFailure';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { EngineSpec } from '../../core/contracts';
import { ENGINE_PRESETS, engineParamDefs, simulateEngine } from '../../engine';
import { engineGroupPresets } from '../../engine/params';
import * as engineMod from '../../engine';
import { drivetrainParamDefs } from '../../beamng';
import { bodyParamDefs } from '../../body';
import { createEngineSound, type EngineSoundController } from '../../engine/sound';
import { defaultsOf } from '../../core/params';
import { EngineChart, engineBoostCurve, hybridCombinedCurve, hybridCombined } from '../components/charts';
import { EnginePreview, EngineSummary, SizeReadout } from '../components/EngineExtras';
import { ref } from '../../engine/fixes';
import { fixActions, type FixAction } from '../../engine/solutions';
import { engineFeasibility, type FeasibilityItem } from '../../engine/feasibility';
import { inputFromCar, simulateDrivetrain, topSpeedOf, plainDriveline, type CarLike } from '../../analysis';
import { simulateEconomy } from '../../stats';
import { chassisParamDefs } from '../../beamng';
import { separateAxleMotor } from '../../beamng/electric';
import type { DriveType } from '../../beamng/params';
import { resolveParams } from '../../core/params';
import { ValuesPanel } from '../components/ValuesPanel';
import { buildStore, designStore, ui } from '../state/app';
import { uniqueId } from '../state/design-ops';
import { withValue } from '../state/design-ops';
import { useStore } from '../state/store';
import { optionalExport } from '../state/optional';
import { humanizeIdentifier } from '../components/display-labels';

/** Settings sub-tabs, most used first. Groups not listed here (Calibration) stay hidden. */
const SECTIONS = [
  { id: 'size', label: 'Layout & Size', groups: ['Layout', 'Bottom end', 'Rotating assembly'] },
  { id: 'top', label: 'Top end', groups: ['Top end', 'Cams'] },
  { id: 'induction', label: 'Induction', groups: ['Induction', 'Intake', 'Nitrous'] },
  { id: 'fuel', label: 'Fuel & Ignition', groups: ['Fuel & ignition', 'Fuel system', 'Diesel', 'Ignition'] },
  { id: 'exhaust', label: 'Exhaust', groups: ['Exhaust'] },
  { id: 'tune', label: 'Tune & Limits', groups: ['ECU', 'Lubrication & cooling'] },
  { id: 'hybrid', label: 'Hybrid', groups: ['Hybrid'] },
  { id: 'motor', label: 'Motor & Drive', groups: ['Electric drive'], electric: true },
  { id: 'battery', label: 'Battery', groups: ['Traction battery'], electric: true }
] as const;
type SectionId = (typeof SECTIONS)[number]['id'];

export function EngineTab() {
  const design = useStore(designStore.state, (s) => s.design);
  const car = useStore(buildStore, (s) => s.car);
  const editId0 = useStore(ui, (s) => s.engineEditId);
  const engineView = useStore(ui, (s) => s.engineView);
  const [unit, setUnit] = useState<'kW' | 'hp'>('kW');
  const [showBoost, setShowBoost] = useState(true);
  const [showHybrid, setShowHybrid] = useState(true);
  const [section, setSection] = useState<SectionId>('size');
  const [note, setNote] = useState('');
  const editId = design.engines.some((e) => e.id === editId0) ? (editId0 as string) : design.activeEngine;
  const variant = design.engines.find((e) => e.id === editId) ?? design.engines[0];
  // Simulated right here (a few ms) so the chart follows the edited variant without waiting for the full car build.
  const spec = useMemo(() => {
    try {
      return simulateEngine(variant.values);
    } catch {
      return car?.engineVariants.find((v) => v.id === variant.id)?.spec ?? car?.engine;
    }
  }, [variant.values, car]);

  const detailed = useMemo(() => currentDyno(variant), [variant]);

  const edit = (id: string) => ui.patch({ engineEditId: id });
  const addEngine = (name: string, values: Record<string, never> | Record<string, string | number | boolean>) => {
    const id = uniqueId('engine_', design.engines.map((e) => e.id));
    designStore.update((d) => ({ ...d, engines: [...d.engines, { id, name, values: { ...defaultsOf(engineParamDefs), ...values } }] }));
    edit(id);
  };
  const dup = () => {
    const id = uniqueId('engine_', design.engines.map((e) => e.id));
    designStore.update((d) => ({ ...d, engines: [...d.engines, { id, name: `${variant.name} copy`, values: { ...variant.values } }] }));
    edit(id);
  };
  const del = () => {
    if (design.engines.length < 2) return;
    designStore.update((d) => {
      const engines = d.engines.filter((e) => e.id !== variant.id);
      return { ...d, engines, activeEngine: d.activeEngine === variant.id ? engines[0].id : d.activeEngine };
    });
    edit(design.engines.find((e) => e.id !== variant.id)!.id);
  };
  const rename = (name: string) => designStore.update((d) => ({ ...d, engines: d.engines.map((e) => (e.id === variant.id ? { ...e, name } : e)) }), `rename:${variant.id}`);

  const electricMode = variant.values.type === 'electric';
  const sections = SECTIONS.filter((x) => ('electric' in x ? electricMode : !electricMode));
  const current = sections.find((x) => x.id === section) ?? sections[0];
  const isDefaultName = (n: string) => n === 'New engine' || /^engine/i.test(n) || ENGINE_PRESETS.some((x) => x.label === n);
  const setPowertrain = (type: string) => {
    if ((type === 'electric') === electricMode) return;
    designStore.update((d) => ({ ...d, engines: d.engines.map((x) => {
      if (x.id !== variant.id) return x;
      const values = { ...x.values, type };
      let name = x.name;
      if (isDefaultName(x.name) || /^Electric \d/.test(x.name) || x.name === 'Custom combustion engine') {
        if (type === 'electric') {
          try {
            const e = simulateEngine(values).electric;
            name = e ? `Electric ${Math.round(simulateEngine(values).peakPower.kw)} kW, ${e.placement === 'both' ? 'AWD' : e.placement === 'front' ? 'FWD' : 'RWD'}` : 'Electric drive';
          } catch { name = 'Electric drive'; }
        } else name = 'Custom combustion engine';
      }
      return { ...x, name, values };
    }) }));
    designStore.endCoalesce();
  };
  const applyPreset = (p: (typeof ENGINE_PRESETS)[number]) => {
    designStore.update((d) => ({ ...d, engines: d.engines.map((x) => (x.id === variant.id ? { ...x, name: isDefaultName(x.name) ? p.label : x.name, values: { ...defaultsOf(engineParamDefs), ...p.values } } : x)) }));
    designStore.endCoalesce();
    setNote(`Applied "${p.label}": every setting of this engine was replaced (Undo restores the previous one).`);
  };
  // Car-level result for the live panel: the car mass and tyres come from the last build, the engine from the live edit.
  const vehicle = useMemo(() => {
    if (!car || !spec) return undefined;
    try {
      const input = inputFromCar({ ...(car as unknown as CarLike), design, engine: spec });
      const result = simulateDrivetrain(input);
      const eco = simulateEconomy(input, spec, { tankL: Number(resolveParams(chassisParamDefs, design.chassis)['fuel.tankLitres']) || 55 });
      return { result, eco, top: topSpeedOf(input, input.driveline ?? plainDriveline(input)).speed };
    } catch { return undefined; }
  }, [car, design, spec]);
  const drive = String(design.drivetrain.drive ?? 'RWD');
  const items = useMemo(() => {
    if (!spec) return [];
    const list = engineFeasibility(spec, variant.values);
    const h = spec.hybrid;
    if (h && h.placement !== 'crank' && !separateAxleMotor(h, drive as DriveType)) {
      list.push({ level: 'warn', label: `The ${h.placement === 'front_axle' ? 'front' : 'rear'} e-axle motor sits on an axle the ${drive} combustion drive already powers`, detail: 'It is exported and analysed as crank assist, not as a separate axle.', fix: `Set ${ref('hybrid.placement', h.placement === 'front_axle' ? 'rear_axle' : 'front_axle')} for e-AWD, or ${ref('hybrid.placement', 'crank')}.`, section: 'hybrid' });
    }
    return list;
  }, [spec, variant.values, drive]);
  // One-click remedies: each value is found by re-running the model, so compute them for the few items on screen only.
  const actions = useMemo(() => {
    const m: Record<string, FixAction[]> = {};
    if (electricMode) return m;
    for (const i of items.slice(0, 6)) { try { const a = fixActions(i, variant.values); if (a.length) m[i.label] = a; } catch { /* no fix offered */ } }
    return m;
  }, [items, variant.values, electricMode]);
  const applyFix = (a: FixAction) => {
    designStore.update((d) => withValue(d, { kind: 'engine', id: variant.id }, a.paramId, a.value));
    designStore.endCoalesce();
    setNote(`${a.label}. Undo restores the previous value.`);
  };

  return (
    <div class="engine-tab" data-testid="engine-tab"><div class="engine-grid">
      <div class="engine-main stack">
      {spec && <EngineSummary spec={spec} layout={String(variant.values['layout.type'] ?? 'inline')} gearbox={String(design.drivetrain['gearbox.type'] ?? 'manual')} />}
      <ul class="list" data-testid="engine-list">
        {design.engines.map((e) => (
          <li key={e.id} class={e.id === variant.id ? 'sel' : ''}>
            <button class="list-main" onClick={() => edit(e.id)}>
              <span class="name">{e.name}</span>
              {e.id === design.activeEngine && <span class="badge ok">active</span>}
            </button>
            {e.id !== design.activeEngine && (
              <button class="btn small" onClick={() => designStore.update((d) => ({ ...d, activeEngine: e.id }))}>
                Set active
              </button>
            )}
          </li>
        ))}
      </ul>
      <div class="row-actions wrap">
        <select aria-label="Add engine from preset" value="" onChange={(e) => {
          const v = (e.target as HTMLSelectElement).value;
          const p = ENGINE_PRESETS.find((x) => x.id === v);
          if (p) addEngine(p.label, p.values as never);
          else if (v === '__blank') addEngine('New engine', {});
          (e.target as HTMLSelectElement).value = '';
        }}>
          <option value="">Add engine…</option>
          <option value="__blank">Blank engine</option>
          {ENGINE_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
        <button class="btn" onClick={dup}>Duplicate</button>
        <button class="btn danger" disabled={design.engines.length < 2} title={design.engines.length < 2 ? 'Add a second engine to delete this one' : 'Delete this engine'} onClick={del}>Delete</button>
      </div>
      <label class="field">
        <span>Name</span>
        <input type="text" value={variant.name} onInput={(e) => rename((e.target as HTMLInputElement).value)} onBlur={() => designStore.endCoalesce()} />
      </label>
      <label class="field">
        <span>Apply preset to this engine</span>
        <select aria-label="Apply preset" data-testid="apply-preset" value="" onChange={(e) => {
          const el = e.target as HTMLSelectElement;
          const p = ENGINE_PRESETS.find((x) => x.id === el.value);
          if (p) applyPreset(p);
          el.value = '';
        }}>
          <option value="">Choose preset…</option>
          {ENGINE_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>{p.label}</option>
          ))}
        </select>
        {note && <span class="preset-note" role="status" data-testid="preset-note">{note}</span>}
      </label>
      <div class="seg" role="radiogroup" aria-label="Powertrain type" data-testid="powertrain-type">
        {[['combustion', 'Combustion / hybrid'], ['electric', 'Pure electric']].map(([id, label]) => (
          <button key={id} role="radio" aria-checked={electricMode === (id === 'electric')} class={electricMode === (id === 'electric') ? 'on' : ''} onClick={() => setPowertrain(id)}>{label}</button>
        ))}
      </div>

      <div class="seg engine-sections" role="tablist" aria-label="Engine settings section" data-testid="engine-sections">
        {sections.map((x) => (
          <button key={x.id} role="tab" aria-selected={current.id === x.id} class={current.id === x.id ? 'on' : ''} data-section={x.id} onClick={() => setSection(x.id)}>{x.label}</button>
        ))}
      </div>
      <ValuesPanel key={current.id} defs={engineParamDefs} target={{ kind: 'engine', id: variant.id }} id="engine-params" openFirst={2} filter={(d) => (current.groups as readonly string[]).includes(d.group)}
        afterParam={(d) => (d.id === 'bottom.stroke' ? <SizeReadout key="size-readout" values={variant.values} /> : null)} derived={spec?.derived} groupPresets={engineGroupPresets} />

      <Installation variantName={variant.name} electric={spec?.electric} />
      {!spec?.electric && <EnginePreview values={variant.values} />}
      {spec ? (
        <>
          {spec.failure && <details data-testid="engine-failure-details"><summary>Failure analysis and dyno to destruction</summary><EngineFailure analysis={spec.failure} values={variant.values} /></details>}
          <DetailedDynoPanel key={variant.id} variant={variant} spec={spec} />
          <Stats spec={spec} unit={unit} />
          <Reference spec={spec} />
          {!spec.electric && <FuelConversion variantId={variant.id} values={variant.values} />}
        </>
      ) : (
        <div class="empty">Building engine…</div>
      )}

      <div class="row-actions wrap">
        <button class={`btn ${engineView ? 'primary' : ''}`} aria-pressed={engineView} onClick={() => ui.patch({ engineView: !engineView })}>
          3D engine view in the viewport: {engineView ? 'on' : 'off'}
        </button>
      </div>
      {spec && <SoundPreview spec={spec} values={variant.values} />}
      </div>
      <aside class="engine-live" data-testid="engine-live" aria-label="Live power and torque">
        {spec ? (
          <>
            <div class="chart-wrap">
              <div class="chart-head">
                <h3 class="sub">Torque and power</h3>
                <div class="seg small" role="radiogroup" aria-label="Power unit">
                  {(['kW', 'hp'] as const).map((u) => (
                    <button key={u} role="radio" aria-checked={unit === u} class={unit === u ? 'on' : ''} onClick={() => setUnit(u)}>{u}</button>
                  ))}
                </div>
              </div>
              {(engineBoostCurve(spec) || hybridCombinedCurve(spec)) && (
                <div class="chips chart-chips" role="group" aria-label="Chart overlays">
                  {engineBoostCurve(spec) && <button class="chip" aria-pressed={showBoost} onClick={() => setShowBoost(!showBoost)}>Boost (bar)</button>}
                  {hybridCombinedCurve(spec) && <button class="chip" aria-pressed={showHybrid} onClick={() => setShowHybrid(!showHybrid)}>Motor assist</button>}
                </div>
              )}
              <EngineChart spec={spec} detailed={detailed} unit={unit} showBoost={showBoost} showHybrid={showHybrid} />
              <div class="legend">
                <span class="lg torque">Torque (Nm)</span><span class="lg power">Power ({unit})</span>
                {showBoost && engineBoostCurve(spec) && <span class="lg boost">Boost (0 to {Math.max(...engineBoostCurve(spec)!.map((p) => p[1])).toFixed(2)} bar, own scale)</span>}
                {showHybrid && hybridCombinedCurve(spec) && <span class="lg hybrid">Engine + motor (dashed; shaded = motor share)</span>}
              </div>
              <LiveReadout spec={spec} unit={unit} vehicle={vehicle} />
            </div>
            <Feasibility items={items} actions={actions} onApply={applyFix} onGo={(id) => setSection(id as SectionId)} electric={electricMode} />
          </>
        ) : <div class="empty">Building engine…</div>}
      </aside>
    </div></div>
  );
}

type Vehicle = { result: { t0to100?: number; t0to60mph?: number }; eco: { rangeKm: number; kwh100: number; l100: number }; top: number };

/** Peak numbers and the car-level result, directly under the live chart. */
function LiveReadout({ spec, unit, vehicle }: { spec: EngineSpec; unit: 'kW' | 'hp'; vehicle?: Vehicle }) {
  const k = unit === 'hp' ? 1.34102 : 1;
  const sys = hybridCombined(spec);
  const cells: [string, string][] = sys ? [
    ['System power', `${(sys.peakPower.kw * k).toFixed(0)} ${unit} @ ${Math.round(sys.peakPower.rpm)}`],
    ['System torque', `${sys.peakTorque.nm.toFixed(0)} Nm @ ${Math.round(sys.peakTorque.rpm)}`],
    ['Engine alone', `${(spec.peakPower.kw * k).toFixed(0)} ${unit}, ${spec.peakTorque.nm.toFixed(0)} Nm`],
    ['Motor assist', `${(spec.hybrid!.motorKw * (spec.hybrid!.assistScale ?? 1) * k).toFixed(0)} ${unit}, ${(spec.hybrid!.motorNm * (spec.hybrid!.assistScale ?? 1)).toFixed(0)} Nm`]
  ] : [
    ['Power', `${(spec.peakPower.kw * k).toFixed(0)} ${unit} @ ${Math.round(spec.peakPower.rpm)}`],
    ['Torque', `${spec.peakTorque.nm.toFixed(0)} Nm @ ${Math.round(spec.peakTorque.rpm)}`]
  ];
  if (!spec.electric) cells.push(['Displacement', `${spec.displacementL.toFixed(2)} L`], ['Redline', `${Math.round(spec.redlineRPM)} rpm`]);
  cells.push(['Engine mass', `${Math.round(spec.massKg)} kg`]);
  if (spec.hybrid) cells.push(['Battery mass', `${Math.round(spec.hybrid.batteryMassKg)} kg`], ['Powertrain mass', `${Math.round(spec.massKg + spec.hybrid.batteryMassKg)} kg`]);
  if (vehicle) {
    cells.push(['0-100 km/h', vehicle.result.t0to100 ? `${vehicle.result.t0to100.toFixed(1)} s` : 'not reached'], ['Top speed', `${Math.round(vehicle.top * 3.6)} km/h`]);
    cells.push(spec.electric ? ['Range', `${Math.round(vehicle.eco.rangeKm)} km`] : ['Fuel use', `${vehicle.eco.l100.toFixed(1)} L/100 km`]);
  }
  return (
    <dl class="live-readout mono" data-testid="live-readout">
      {cells.map(([k2, v]) => <div key={k2}><dt>{k2}</dt><dd>{v}</dd></div>)}
    </dl>
  );
}

/** What is impossible or doubtful about the current settings: red = will not work, amber = doubtful. */
function Feasibility({ items, actions, onApply, onGo, electric }: { items: FeasibilityItem[]; actions: Record<string, FixAction[]>; onApply(a: FixAction): void; onGo(section: string): void; electric: boolean }) {
  const bad = items.filter((i) => i.level === 'bad').length;
  const warn = items.length - bad;
  const known = new Set<string>(SECTIONS.map((x) => x.id));
  return (
    <section class={`feasibility ${bad ? 'bad' : warn ? 'warn' : 'ok'}`} data-testid="feasibility" aria-label="Feasibility">
      <div class="feas-head" role="status">
        <h3 class="sub">Feasibility</h3>
        {bad > 0 && <span class="badge bad" data-testid="feas-bad">{bad} impossible or failing</span>}
        {warn > 0 && <span class="badge warn" data-testid="feas-warn">{warn} to check</span>}
        {items.length === 0 && <span class="badge ok">Nothing wrong found</span>}
      </div>
      {items.length > 0 && (
        <ul class="feas-list">
          {items.map((i) => (
            <li key={i.label} class={`feas-item ${i.level}`} data-level={i.level}>
              <span class="feas-dot" aria-hidden="true" />
              <div>
                <strong>{i.label}</strong>
                {i.detail && <span class="feas-detail"> {i.detail}</span>}
                {i.fix && <span class="feas-fix"> Fix: {i.fix}</span>}
                {actions[i.label] && <div class="feas-actions" data-testid="feas-actions">{actions[i.label].map((a) => <button key={a.paramId + String(a.value)} class="btn small feas-apply" data-testid="feas-apply" onClick={() => onApply(a)}>{a.label}</button>)}</div>}
                {i.section && known.has(i.section) && !(electric && !['motor', 'battery'].includes(i.section)) && <button class="link-btn feas-go" onClick={() => onGo(i.section!)}>Go to settings</button>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Stats({ spec, unit }: { spec: EngineSpec; unit: 'kW' | 'hp' }) {
  const k = unit === 'hp' ? 1.34102 : 1;
  const boost = spec.turbo ? `${spec.turbo.maxBoostBar.toFixed(2)} bar turbo` : spec.supercharger ? `${spec.supercharger.maxBoostBar.toFixed(2)} bar ${spec.supercharger.type}` : 'none';
  let cards: [string, string, string?][] = [
    ['Displacement', `${spec.displacementL.toFixed(2)} L`, `${spec.cylinders} cyl`],
    ['Peak power', `${(spec.peakPower.kw * k).toFixed(0)} ${unit}`, `at ${Math.round(spec.peakPower.rpm)} rpm`],
    ['Peak torque', `${spec.peakTorque.nm.toFixed(0)} Nm`, `at ${Math.round(spec.peakTorque.rpm)} rpm`],
    ['Redline', `${Math.round(spec.redlineRPM)} rpm`, `limiter ${Math.round(spec.maxRPM)}`],
    ['Mass', `${Math.round(spec.massKg)} kg`],
    ['Reliability', `${Math.round(spec.reliability)} / 100`],
    ['Efficiency', `${Math.round(spec.bsfcMin)} g/kWh`, `${spec.fuel}, best BSFC`],
    ['Boost', boost]
  ];
  if (spec.nvh) cards.push(['Vibration (NVH)', `${spec.nvh.score.toFixed(1)} / 100`, 'Lower is smoother']);
  if (spec.electric) {
    const e = spec.electric;
    cards = [
      ['Peak power', `${(spec.peakPower.kw * k).toFixed(0)} ${unit}`, 'Combined motor output'],
      ['Peak torque', `${spec.peakTorque.nm.toFixed(0)} Nm`, 'Combined motor-shaft torque'],
      ['Motors', `${e.motorCount} × ${e.motorType.toUpperCase()}`, e.placement === 'both' ? 'AWD' : `${e.placement} axle`],
      ['Maximum speed', `${e.motorMaxRpm} rpm`],
      ['Battery', `${e.batteryKWh.toFixed(1)} kWh`, `${e.batteryVoltage} V ${e.chemistry.toUpperCase()}`],
      ['Battery mass', `${Math.round(e.batteryMassKg)} kg`, 'Distributed under the cabin'],
      ['Drive unit mass', `${Math.round(e.motorMassKg * e.motorCount)} kg`, 'Motor, inverter and reduction'],
      ['Efficiency', `${Math.round(e.electricalEfficiency * 100)} %`, 'Motor and inverter estimate'],
      ['Reduction', `${e.reductionRatio.toFixed(2)}:1`]
    ];
  }
  if (spec.fuelUse) {
    const u = spec.fuel === 'cng' ? 'kg/100 km' : 'L/100 km';
    cards.push(['Fuel use', `${spec.fuelUse.cruise100.toFixed(1)} ${u}`, `100 km/h cruise, mixed ${spec.fuelUse.mixed.toFixed(1)}`]);
  }
  if (spec.nitrous) cards.push(['Nitrous', `+${spec.nitrous.shotKw.toFixed(0)} kW`, `${humanizeIdentifier(spec.nitrous.kind)}, ${spec.nitrous.bottleKg.toFixed(1)} kg bottle`]);
  if (spec.ecu) cards.push(['ECU', `${spec.ecu.revLimiter} limiter`, [spec.ecu.launchControlRpm > 0 ? `launch ${Math.round(spec.ecu.launchControlRpm)} rpm` : 'no launch control', spec.ecu.antiLag ? 'anti-lag' : ''].filter(Boolean).join(', ')]);
  if (spec.inertia > 0) cards.push([spec.electric ? 'Rotor inertia' : 'Flywheel inertia', `${spec.inertia.toFixed(3)} kg·m²`]);
  if (spec.hybrid) cards.push(
    ['Motor power', `${spec.hybrid.motorKw.toFixed(0)} kW`],
    ['Motor torque', `${spec.hybrid.motorNm.toFixed(0)} Nm`],
    ['Battery', `${spec.hybrid.batteryKWh.toFixed(1)} kWh`],
    ['Battery mass', `${Math.round(spec.hybrid.batteryMassKg)} kg`, `separate from the ${Math.round(spec.massKg)} kg engine`],
    ['EV range', `${spec.hybrid.evRangeKm.toFixed(0)} km`],
    ['Assist', `${Math.round((spec.hybrid.assistScale ?? 1) * 100)} %`, `${spec.hybrid.strategy ?? 'balanced'} strategy`],
    ['Pack current', `${Math.round(spec.hybrid.peakCurrentA ?? 0)} A`, `at ${spec.hybrid.batteryVoltage.toFixed(0)} V`],
    ['System power', `${spec.hybrid.systemPeakKw.toFixed(0)} kW`],
    ['System torque', `${spec.hybrid.systemPeakNm.toFixed(0)} Nm`]
  );
  return (
    <div class="cards" data-testid="engine-stats">
      {cards.map(([k2, v, s]) => (
        <div class="card" key={k2}>
          <div class="card-k">{k2}</div>
          <div class="card-v mono">{v}</div>
          {s && <div class="card-s">{s}</div>}
        </div>
      ))}
    </div>
  );
}

function Installation({ variantName, electric }: { variantName: string; electric?: EngineSpec['electric'] }) {
  const design = useStore(designStore.state, (s) => s.design);
  const car = useStore(buildStore, (s) => s.car);
  const fit = car?.warnings.find((w) => w.startsWith(`Engine "${variantName}" doesn't fit`));
  const placementDef = bodyParamDefs.find((d) => d.id === 'layout.enginePlacement' && d.kind === 'choice');
  const orientationDef = drivetrainParamDefs.find((d) => d.id === 'engine.orientation' && d.kind === 'choice');
  const setBody = (id: string, value: string | number) => designStore.update((d) => withValue(d, { kind: 'body' }, id, value));
  const bump = (patterns: RegExp[], amount: number) => {
    const def = bodyParamDefs.find((d) => d.kind === 'number' && patterns.some((p) => p.test(`${d.id} ${d.label}`)));
    if (!def || def.kind !== 'number') return;
    const current = Number(design.body.values[def.id] ?? def.default);
    setBody(def.id, Math.max(def.min, Math.min(def.max, current + amount)));
  };
  const cm = Number(/(\d+) cm taller/.exec(fit ?? '')?.[1] ?? 0);
  const box = useRef<HTMLDivElement>(null);
  const focus = useStore(ui, (s) => s.focusSection);
  useEffect(() => {
    if (focus?.id !== 'engine-installation') return;
    box.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    box.current?.classList.add('flash');
    const t = setTimeout(() => box.current?.classList.remove('flash'), 1600);
    ui.patch({ focusSection: null });
    return () => clearTimeout(t);
  }, [focus?.n]);
  return (
    <div class="selected-box" id="engine-installation" ref={box} data-testid="engine-installation">
      <h3 class="sub">Installation</h3>
      {electric ? <p>Compact drive unit on the {electric.placement === 'both' ? 'front and rear axles (AWD)' : `${electric.placement} axle`}. Battery mass is carried under the cabin. Motor placement is set in Electric drive.</p> : <div class="two">
        <label class="field"><span>Placement</span><select aria-label="Engine placement" value={String(design.body.values['layout.enginePlacement'])} onChange={(e) => setBody('layout.enginePlacement', (e.target as HTMLSelectElement).value)}>{placementDef?.kind === 'choice' && placementDef.options.map((o) => <option value={o.value} key={o.value}>{o.label}</option>)}</select></label>
        <label class="field"><span>Orientation</span><select aria-label="Engine orientation" value={String(design.drivetrain['engine.orientation'])} onChange={(e) => designStore.update((d) => withValue(d, { kind: 'drivetrain' }, 'engine.orientation', (e.target as HTMLSelectElement).value))}>{orientationDef?.kind === 'choice' && orientationDef.options.map((o) => <option value={o.value} key={o.value}>{o.label}</option>)}</select></label>
      </div>}
      <div class={`fit-status ${fit ? 'bad' : 'ok'}`}><span class={`badge ${fit ? 'warn' : 'ok'}`}>{fit ? 'Does not fit' : 'Fits'}</span><span>{fit ?? 'The engine clears the current bay, body and wheel envelopes.'}</span></div>
      {fit && <div class="row-actions wrap" data-testid="engine-fit">
        {cm > 0 && typeof design.body.values['nose.hoodBulge'] === 'number' && <button class="btn small" onClick={() => bump([/hood.*bulge/i], (cm + 1) / 100)}>Raise hood bulge to fit</button>}
        {/long|length|nose|tail/i.test(fit) && <button class="btn small" onClick={() => bump([/nose.*length/i, /hood.*length/i, /front.*overhang/i], 0.1)}>Lengthen hood</button>}
        {/firewall|cabin/i.test(fit) && <button class="btn small" onClick={() => bump([/cabin.*position/i, /a.?pillar/i], 0.1)}>Move cabin back</button>}
        {/wide|wheel|side/i.test(fit) && <button class="btn small" onClick={() => {
          designStore.update((d) => {
            let next = d;
            for (const def of bodyParamDefs) if (def.kind === 'number' && /track/i.test(def.id)) next = withValue(next, { kind: 'body' }, def.id, Math.min(def.max, Number(next.body.values[def.id]) + 0.06));
            return next;
          });
        }}>Widen track</button>}
      </div>}
    </div>
  );
}

function Reference({ spec }: { spec: EngineSpec }) {
  if (!spec.reference) return null;
  const pd = ((spec.peakPower.kw - spec.reference.kw) / Math.max(1, spec.reference.kw)) * 100;
  const td = ((spec.peakTorque.nm - spec.reference.nm) / Math.max(1, spec.reference.nm)) * 100;
  return <div class="reference" data-testid="engine-reference"><strong>Real-world reference: {spec.reference.label} - {spec.reference.kw} kW / {spec.reference.nm} Nm</strong><span> Difference: power {pd >= 0 ? '+' : ''}{pd.toFixed(1)}%, torque {td >= 0 ? '+' : ''}{td.toFixed(1)}%</span></div>;
}

function FuelConversion({ variantId, values }: { variantId: string; values: Record<string, string | number | boolean> }) {
  const convert = optionalExport<(input: Record<string, string | number | boolean>, fuel: string) => Record<string, string | number | boolean>>(engineMod, 'convertFuel');
  if (!convert) return null;
  const current = String(values['fuel.type'] ?? values.fuel ?? 'gasoline');
  return <div class="selected-box" data-testid="fuel-conversion"><strong>Convert fuel calibration</strong><div class="row-actions wrap">{['gasoline', 'diesel', 'e85', 'methanol'].filter((f) => f !== current).map((fuel) => <button class="btn small" key={fuel} onClick={() => designStore.update((d) => ({ ...d, engines: d.engines.map((e) => e.id === variantId ? { ...e, values: convert(e.values, fuel) } : e) }))}>{fuel}</button>)}</div></div>;
}

function SoundPreview({ spec, values }: { spec: EngineSpec; values: Record<string, string | number | boolean> }) {
  const [playing, setPlaying] = useState(false);
  const [rpm, setRpm] = useState(spec.idleRPM);
  const [throttle, setThrottle] = useState(0.4);
  const ctx = useRef<AudioContext | null>(null);
  const ctl = useRef<EngineSoundController | null>(null);
  const live = useRef({ rpm, throttle });
  live.current = { rpm, throttle };

  const stop = () => {
    ctl.current?.stop();
    ctl.current = null;
    void ctx.current?.close().catch(() => {});
    ctx.current = null;
    setPlaying(false);
  };
  const start = () => {
    try {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctx.current = new AC();
      ctl.current = createEngineSound(ctx.current, spec, values);
      ctl.current.setRpm(live.current.rpm);
      ctl.current.setThrottle(live.current.throttle);
      setPlaying(true);
    } catch {
      stop();
    }
  };
  useEffect(() => stop, []); // stops when the tab is left
  useEffect(() => {
    if (playing) {
      stop();
      start();
    }
  }, [spec]);
  useEffect(() => ctl.current?.setRpm(rpm), [rpm]);
  useEffect(() => ctl.current?.setThrottle(throttle), [throttle]);
  return (
    <div class="sound" data-testid="sound-preview">
      <div class="row-actions">
        <button class={`btn ${playing ? 'primary' : ''}`} onClick={() => (playing ? stop() : start())}>{playing ? 'Stop sound' : 'Play sound'}</button>
      </div>
      <div class="param">
        <div class="param-head"><label class="param-label" for="snd-rpm">Engine speed</label></div>
        <div class="num"><input id="snd-rpm" class="slider" type="range" min={0} max={spec.maxRPM} step={50} value={rpm} onInput={(e) => setRpm(+(e.target as HTMLInputElement).value)} /><span class="numeric mono ro">{Math.round(rpm)}</span><span class="unit mono">rpm</span></div>
      </div>
      <div class="param">
        <div class="param-head"><label class="param-label" for="snd-thr">Throttle</label></div>
        <div class="num"><input id="snd-thr" class="slider" type="range" min={0} max={1} step={0.01} value={throttle} onInput={(e) => setThrottle(+(e.target as HTMLInputElement).value)} /><span class="numeric mono ro">{Math.round(throttle * 100)}</span><span class="unit mono">%</span></div>
      </div>
    </div>
  );
}
