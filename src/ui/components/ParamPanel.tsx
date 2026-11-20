import { useMemo, useState } from 'preact/hooks';
import type { ChoiceParam, NumberParam, ParamDef, ParamValue } from '../../core/params';

interface Props {
  defs: ParamDef[];
  values: Record<string, ParamValue>;
  onChange(id: string, value: ParamValue): void;
  /** Called when a drag/typing gesture ends so the store can close its undo-coalescing window. */
  onEnd?(): void;
  empty?: string;
  /** Show the search box when there are at least this many params. */
  searchFrom?: number;
  id?: string;
  /** Groups after the first N (in definition order) start collapsed. */
  openFirst?: number;
}

export function decimalsFor(step: number, scale = 1): number {
  const s = step * scale;
  if (!(s > 0)) return 2;
  return Math.max(0, Math.min(4, Math.ceil(-Math.log10(s) - 1e-9)));
}
export const fmt = (v: number, d: number) => v.toFixed(d);

export function ParamPanel({ defs, values, onChange, onEnd, empty, searchFrom = 8, id = 'params', openFirst = Infinity }: Props) {
  const [query, setQuery] = useState('');
  const [advanced, setAdvanced] = useState(false);
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const order = useMemo(() => [...new Set(defs.map((d) => d.group))], [defs]);
  const defaultOpen = (g: string) => order.indexOf(g) < openFirst;

  const hasAdvanced = defs.some((d) => d.advanced);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return defs.filter((d) => {
      if (d.advanced && !advanced && !q) return false;
      if (d.visible && !d.visible(values)) return false;
      if (!q) return true;
      return `${d.label} ${d.group} ${d.id} ${d.help ?? ''}`.toLowerCase().includes(q);
    });
  }, [defs, values, query, advanced]);

  const groups: { name: string; defs: ParamDef[] }[] = [];
  for (const d of visible) {
    let g = groups.find((x) => x.name === d.group);
    if (!g) groups.push((g = { name: d.group, defs: [] }));
    g.defs.push(d);
  }

  if (defs.length === 0) return <div class="empty">{empty ?? 'This module does not expose any parameters yet.'}</div>;

  return (
    <div class="params" data-testid={id}>
      {(defs.length >= searchFrom || hasAdvanced) && (
        <div class="params-tools">
          {defs.length >= searchFrom && (
            <input class="search" type="search" placeholder="Filter parameters" aria-label="Filter parameters" value={query} onInput={(e) => setQuery((e.target as HTMLInputElement).value)} />
          )}
          {hasAdvanced && (
            <label class="check">
              <input type="checkbox" checked={advanced} onChange={(e) => setAdvanced((e.target as HTMLInputElement).checked)} /> Advanced
            </label>
          )}
        </div>
      )}
      {groups.length === 0 && <div class="empty">No parameters match.</div>}
      {groups.map((g) => {
        const open = query.trim() ? true : (toggled[g.name] ?? defaultOpen(g.name));
        return (
          <section class="group" key={g.name}>
            <button class="group-head" aria-expanded={open} onClick={() => setToggled({ ...toggled, [g.name]: !open })}>
              <span class={`chev ${open ? 'open' : ''}`} aria-hidden="true" />
              {g.name}
              <span class="count">{g.defs.length}</span>
            </button>
            {open && g.defs.map((d) => <ParamRow key={d.id} def={d} value={values[d.id]} onChange={onChange} onEnd={onEnd} />)}
          </section>
        );
      })}
    </div>
  );
}

function ParamRow({ def, value, onChange, onEnd }: { def: ParamDef; value: ParamValue | undefined; onChange(id: string, v: ParamValue): void; onEnd?(): void }) {
  const v = value ?? def.default;
  const changed = v !== def.default;
  const reset = () => {
    onChange(def.id, def.default);
    onEnd?.();
  };
  let badge = false;
  if (def.kind === 'number' && typeof v === 'number') badge = (def.softMin !== undefined && v < def.softMin) || (def.softMax !== undefined && v > def.softMax);
  return (
    <div class={`param ${def.kind}`} data-param={def.id} title={def.help}>
      <div class="param-head">
        <label class="param-label" for={`p-${def.id}`}>
          {def.label}
        </label>
        {badge && (
          <span class="badge warn" title="Outside the realistic range. Allowed, but the car may behave unrealistically.">
            unrealistic
          </span>
        )}
        <button class="reset" disabled={!changed} onClick={reset} aria-label={`Reset ${def.label}`} title="Reset to default">
          ↺
        </button>
      </div>
      {def.kind === 'number' && <NumberControl def={def} value={typeof v === 'number' ? v : def.default} onChange={onChange} onEnd={onEnd} />}
      {def.kind === 'choice' && <ChoiceControl def={def} value={String(v)} onChange={onChange} />}
      {def.kind === 'boolean' && (
        <button id={`p-${def.id}`} role="switch" aria-checked={!!v} class={`switch ${v ? 'on' : ''}`} onClick={() => onChange(def.id, !v)}>
          <span class="knob" />
          <span class="switch-text">{v ? 'On' : 'Off'}</span>
        </button>
      )}
      {def.kind === 'color' && (
        <div class="color-row">
          <input id={`p-${def.id}`} type="color" value={String(v)} onInput={(e) => onChange(def.id, (e.target as HTMLInputElement).value)} onChange={() => onEnd?.()} />
          <input class="hex mono" type="text" value={String(v)} maxLength={7} aria-label={`${def.label} hex`} onChange={(e) => {
            const t = (e.target as HTMLInputElement).value.trim();
            if (/^#[0-9a-fA-F]{6}$/.test(t)) onChange(def.id, t.toLowerCase());
            onEnd?.();
          }} />
        </div>
      )}
    </div>
  );
}

function NumberControl({ def, value, onChange, onEnd }: { def: NumberParam; value: number; onChange(id: string, v: ParamValue): void; onEnd?(): void }) {
  const scale = def.displayScale ?? 1;
  const dec = decimalsFor(def.step, scale);
  const [draft, setDraft] = useState<string | null>(null);
  const span = def.max - def.min || 1;
  const pct = (x: number) => `${Math.max(0, Math.min(100, ((x - def.min) / span) * 100))}%`;
  const lo = def.softMin !== undefined ? pct(def.softMin) : '0%';
  const hi = def.softMax !== undefined ? pct(def.softMax) : '100%';
  const track = `linear-gradient(90deg, var(--track-out) ${lo}, var(--track-in) ${lo}, var(--track-in) ${hi}, var(--track-out) ${hi})`;
  const commit = (text: string) => {
    setDraft(null);
    const n = parseFloat(text.replace(',', '.'));
    if (Number.isFinite(n)) onChange(def.id, Math.min(def.max, Math.max(def.min, n / scale)));
    onEnd?.();
  };
  return (
    <div class="num">
      <input
        id={`p-${def.id}`}
        class="slider"
        type="range"
        min={def.min}
        max={def.max}
        step={def.step}
        value={value}
        style={{ '--fill': pct(value), background: track }}
        aria-label={def.label}
        onInput={(e) => onChange(def.id, parseFloat((e.target as HTMLInputElement).value))}
        onChange={() => onEnd?.()}
        onPointerUp={() => onEnd?.()}
      />
      <input
        class="numeric mono"
        type="text"
        inputMode="decimal"
        aria-label={`${def.label} value`}
        value={draft ?? fmt(value * scale, dec)}
        onFocus={(e) => (e.target as HTMLInputElement).select()}
        onInput={(e) => setDraft((e.target as HTMLInputElement).value)}
        onBlur={(e) => draft !== null && commit((e.target as HTMLInputElement).value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') setDraft(null);
        }}
      />
      <span class="unit mono">{def.unit ?? ''}</span>
    </div>
  );
}

function ChoiceControl({ def, value, onChange }: { def: ChoiceParam; value: string; onChange(id: string, v: ParamValue): void }) {
  const short = def.options.length <= 4 && def.options.every((o) => o.label.length <= 12);
  if (short)
    return (
      <div class="seg" role="radiogroup" aria-label={def.label}>
        {def.options.map((o) => (
          <button key={o.value} role="radio" aria-checked={o.value === value} class={o.value === value ? 'on' : ''} onClick={() => onChange(def.id, o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    );
  return (
    <select id={`p-${def.id}`} value={value} onChange={(e) => onChange(def.id, (e.target as HTMLSelectElement).value)}>
      {def.options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
