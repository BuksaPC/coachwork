import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { EngineSpec } from '../../core/contracts';
import { ENGINE_PRESETS, engineParamDefs, simulateEngine } from '../../engine';
import { createEngineSound, type EngineSoundController } from '../../engine/sound';
import { defaultsOf } from '../../core/params';
import { EngineChart } from '../components/charts';
import { ValuesPanel } from '../components/ValuesPanel';
import { buildStore, designStore, ui } from '../state/app';
import { uniqueId } from '../state/design-ops';
import { useStore } from '../state/store';

export function EngineTab() {
  const design = useStore(designStore.state, (s) => s.design);
  const car = useStore(buildStore, (s) => s.car);
  const editId0 = useStore(ui, (s) => s.engineEditId);
  const engineView = useStore(ui, (s) => s.engineView);
  const [unit, setUnit] = useState<'kW' | 'hp'>('kW');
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

  return (
    <div class="stack" data-testid="engine-tab">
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
        <button class="btn danger" disabled={design.engines.length < 2} onClick={del}>Delete</button>
      </div>
      <label class="field">
        <span>Name</span>
        <input type="text" value={variant.name} onInput={(e) => rename((e.target as HTMLInputElement).value)} onBlur={() => designStore.endCoalesce()} />
      </label>
      {ENGINE_PRESETS.length > 0 && (
        <label class="field">
          <span>Apply preset to this engine</span>
          <select aria-label="Apply preset" value="" onChange={(e) => {
            const p = ENGINE_PRESETS.find((x) => x.id === (e.target as HTMLSelectElement).value);
            if (p) designStore.update((d) => ({ ...d, engines: d.engines.map((x) => (x.id === variant.id ? { ...x, values: { ...defaultsOf(engineParamDefs), ...p.values } } : x)) }));
            (e.target as HTMLSelectElement).value = '';
          }}>
            <option value="">Choose preset…</option>
            {ENGINE_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>{p.label}</option>
            ))}
          </select>
        </label>
      )}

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
            <EngineChart spec={spec} unit={unit} />
            <div class="legend"><span class="lg torque">Torque (Nm)</span><span class="lg power">Power ({unit})</span></div>
          </div>
          <Stats spec={spec} unit={unit} />
          {(() => {
            // Fit check from the last car build (src/core/pipeline placeEngine): offer to raise the hood bulge.
            const fit = car?.warnings.find((w) => w.startsWith(`Engine "${variant.name}" doesn't fit`));
            if (!fit) return null;
            const cm = Number(/(\d+) cm taller/.exec(fit)?.[1] ?? 0);
            const bulge = design.body.values['nose.hoodBulge'];
            const canRaise = cm > 0 && design.body.values['layout.enginePlacement'] === 'front' && typeof bulge === 'number';
            return (
              <div class="fit-warning" data-testid="engine-fit">
                <p>{fit}</p>
                {canRaise && (
                  <button
                    class="btn small"
                    onClick={() =>
                      designStore.update((d) => ({
                        ...d,
                        body: { ...d.body, values: { ...d.body.values, 'nose.hoodBulge': Math.min(0.2, (bulge as number) + (cm + 1) / 100) } }
                      }))
                    }
                  >
                    Raise hood bulge to fit
                  </button>
                )}
              </div>
            );
          })()}
          {spec.warnings.length > 0 && (
            <ul class="warnings" data-testid="engine-warnings">
              {spec.warnings.map((w, i) => (<li key={i}>{w}</li>))}
            </ul>
          )}
        </>
      ) : (
        <div class="empty">Building engine…</div>
      )}

      <div class="row-actions wrap">
        <button class={`btn ${engineView ? 'primary' : ''}`} aria-pressed={engineView} onClick={() => ui.patch({ engineView: !engineView })}>
          Engine view
        </button>
      </div>
      {spec && <SoundPreview spec={spec} values={variant.values} />}
      <ValuesPanel defs={engineParamDefs} target={{ kind: 'engine', id: variant.id }} id="engine-params" />
    </div>
  );
}

function Stats({ spec, unit }: { spec: EngineSpec; unit: 'kW' | 'hp' }) {
  const k = unit === 'hp' ? 1.34102 : 1;
  const boost = spec.turbo ? `${spec.turbo.maxBoostBar.toFixed(2)} bar turbo` : spec.supercharger ? `${spec.supercharger.maxBoostBar.toFixed(2)} bar ${spec.supercharger.type}` : 'none';
  const cards: [string, string, string?][] = [
    ['Displacement', `${spec.displacementL.toFixed(2)} L`, `${spec.cylinders} cyl`],
    ['Peak power', `${(spec.peakPower.kw * k).toFixed(0)} ${unit}`, `at ${Math.round(spec.peakPower.rpm)} rpm`],
    ['Peak torque', `${spec.peakTorque.nm.toFixed(0)} Nm`, `at ${Math.round(spec.peakTorque.rpm)} rpm`],
    ['Redline', `${Math.round(spec.redlineRPM)} rpm`, `limiter ${Math.round(spec.maxRPM)}`],
    ['Mass', `${Math.round(spec.massKg)} kg`],
    ['Reliability', `${Math.round(spec.reliability)} / 100`],
    ['Fuel use', `${Math.round(spec.bsfcMin)} g/kWh`, `${spec.fuel}, best BSFC`],
    ['Boost', boost]
  ];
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
