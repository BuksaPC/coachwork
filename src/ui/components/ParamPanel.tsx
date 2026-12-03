import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { helpFor } from '../help-text';
import type { ChoiceParam, GroupPreset, NumberParam, ParamDef, ParamValue } from '../../core/params';
import { CHOICE_TILES } from './choice-tiles';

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
  /** What the owning module derived for params on 'auto' (id -> stored-unit value); shown greyed. */
  derived?: Record<string, number>;
  /** One-click presets, shown in the header of the group they name. */
  groupPresets?: GroupPreset[];
  /** Applies several values as ONE change (one undo step). Falls back to onChange per id + onEnd. */
  onChangeMany?(changes: Record<string, ParamValue>): void;
  /** Ids pulled out of their own groups into a pinned, always-open first group (the tab picks them; defs are untouched). */
  essentials?: string[];
  /** Extra content rendered right under a param's row (e.g. a live readout under bore/stroke). */
  afterParam?: (def: ParamDef) => ComponentChildren;
  /** Fired with the param id while a row is hovered, focused or being dragged, and with null when that ends. */
  onFocusParam?(id: string | null): void;
}

export const ESSENTIALS_GROUP = 'Essentials';

/** Moves the essential params (in the given order) into a leading 'Essentials' group. */
export function withEssentials(defs: ParamDef[], essentials: string[] | undefined): ParamDef[] {
  if (!essentials || essentials.length === 0) return defs;
  const picked = essentials.map((id) => defs.find((d) => d.id === id)).filter((d): d is ParamDef => !!d).map((d) => ({ ...d, group: ESSENTIALS_GROUP }) as ParamDef);
  const ids = new Set(picked.map((d) => d.id));
  return [...picked, ...defs.filter((d) => !ids.has(d.id))];
}

/** What a param resets to: 'auto' for auto params, otherwise its default. */
export const resetValueOf = (def: ParamDef): ParamValue => (def.kind === 'number' && def.auto ? 'auto' : def.default);

/** True when every id the preset sets already holds that value (missing values count as the default). */
export function presetMatches(preset: GroupPreset, defs: ParamDef[], values: Record<string, ParamValue>): boolean {
  const entries = Object.entries(preset.values).filter(([id]) => defs.some((d) => d.id === id));
  if (entries.length === 0) return false;
  return entries.every(([id, want]) => {
    const def = defs.find((d) => d.id === id)!;
    const have = values[id] ?? resetValueOf(def);
    if (typeof want === 'number' && typeof have === 'number') return Math.abs(want - have) <= 1e-9 * Math.max(1, Math.abs(want));
    return have === want;
  });
}

/** The changes a preset makes: only ids that exist in defs, numbers clamped to hard limits. */
export function presetChanges(preset: GroupPreset, defs: ParamDef[]): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  for (const [id, v] of Object.entries(preset.values)) {
    const def = defs.find((d) => d.id === id);
    if (!def) continue;
    if (def.kind === 'number') {
      if (v === 'auto') { if (def.auto) out[id] = 'auto'; }
      else if (typeof v === 'number' && Number.isFinite(v)) out[id] = Math.min(def.max, Math.max(def.min, v));
    } else out[id] = v;
  }
  return out;
}

/** Positions of marks along the slider (percent) and whether each has room for a text label. */
export function markLayout(def: NumberParam): { value: number; label: string; pct: number; showLabel: boolean }[] {
  const span = def.max - def.min || 1;
  const items = (def.marks ?? [])
    .filter((m) => Number.isFinite(m.value) && m.value >= def.min && m.value <= def.max)
    .map((m) => ({ ...m, pct: ((m.value - def.min) / span) * 100, showLabel: true }))
    .sort((a, b) => a.pct - b.pct);
  // Labels are centred on their tick; on a ~280 px slider one character is about 2.5 % of the width. Closer marks keep
  // only the tick and a hover title.
  const CH = 2.5;
  let lastShown = -Infinity, lastLen = 0;
  for (const m of items) {
    const need = ((lastLen + m.label.length) / 2) * CH + 3;
    if (m.pct - lastShown < need) m.showLabel = false;
    else { lastShown = m.pct; lastLen = m.label.length; }
  }
  return items;
}

export function decimalsFor(step: number, scale = 1): number {
  const s = step * scale;
  if (!(s > 0)) return 2;
  return Math.max(0, Math.min(4, Math.ceil(-Math.log10(s) - 1e-9)));
}
export const fmt = (v: number, d: number) => v.toFixed(d);
/** Strict decimal parsing for editable readouts; unlike parseFloat, rejects partial values such as "12mm". */
export function parseDisplayNumber(text: string): number | null {
  const normalized = text.trim().replace(',', '.');
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(normalized)) return null;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

export function ParamPanel({ defs: rawDefs, essentials, values, onChange, onEnd, empty, searchFrom = 8, id = 'params', openFirst = Infinity, derived, groupPresets, onChangeMany, afterParam, onFocusParam }: Props) {
  const defs = useMemo(() => withEssentials(rawDefs, essentials), [rawDefs, essentials]);
  const [query, setQuery] = useState('');
  const [advanced, setAdvanced] = useState(false);
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const order = useMemo(() => [...new Set(defs.map((d) => d.group))], [defs]);
  const defaultOpen = (g: string) => g === ESSENTIALS_GROUP || order.indexOf(g) - (order[0] === ESSENTIALS_GROUP ? 1 : 0) < openFirst;

  const hasAdvanced = defs.some((d) => d.advanced);
  const advancedCount = defs.filter((d) => d.advanced && (!d.visible || d.visible(values))).length;
  const applyPreset = (p: GroupPreset) => {
    const changes = presetChanges(p, defs);
    if (Object.keys(changes).length === 0) return;
    if (onChangeMany) onChangeMany(changes);
    else for (const [pid, v] of Object.entries(changes)) onChange(pid, v);
    onEnd?.();
  };
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return defs.filter((d) => {
      if (d.advanced && !advanced && !q) return false;
      if (d.visible && !d.visible(values)) return false;
      if (!q) return true;
      return `${d.label} ${d.group} ${d.id} ${d.help ?? ''} ${helpFor(d)?.what ?? ''}`.toLowerCase().includes(q);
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
            <div class="search-wrap">
              <input class="search" type="search" placeholder="Search settings" title="Filter by name, e.g. redline, boost or bore" aria-label="Filter parameters" value={query} onInput={(e) => setQuery((e.target as HTMLInputElement).value)} />
              {query.trim() && (
                <span class="search-count" role="status">
                  {visible.length} match{visible.length === 1 ? '' : 'es'} in {groups.length} group{groups.length === 1 ? '' : 's'}
                  <button type="button" class="chip" onClick={() => setQuery('')}>Clear</button>
                </span>
              )}
            </div>
          )}
          {hasAdvanced && (
            <label class="check advanced-toggle" title="Show the detailed expert inputs">
              <input type="checkbox" checked={advanced} onChange={(e) => setAdvanced((e.target as HTMLInputElement).checked)} /> Show advanced inputs{advancedCount > 0 ? ` (${advancedCount})` : ''}
            </label>
          )}
        </div>
      )}
      {groups.length === 0 && <div class="empty">No parameters match.</div>}
      {groups.map((g) => {
        const open = query.trim() ? true : (toggled[g.name] ?? defaultOpen(g.name));
        const presets = (groupPresets ?? []).filter((p) => p.group === g.name);
        return (
          <section class="group" key={g.name}>
            <button class="group-head" aria-expanded={open} onClick={() => setToggled({ ...toggled, [g.name]: !open })}>
              <span class={`chev ${open ? 'open' : ''}`} aria-hidden="true" />
              {g.name}
              <span class="count">{g.defs.length}</span>
            </button>
            {presets.length > 0 && (
              <div class="group-presets chips" role="group" aria-label={`${g.name} presets`}>
                {presets.map((p) => {
                  const on = presetMatches(p, defs, values);
                  return (
                    <button key={p.label} class={`chip preset ${on ? 'on' : ''}`} aria-pressed={on} title={p.help ?? p.label} data-preset={p.label} onClick={() => applyPreset(p)}>
                      {p.label}
                    </button>
                  );
                })}
              </div>
            )}
            {open && g.defs.map((d) => [<ParamRow key={d.id} def={d} value={values[d.id]} derived={derived?.[d.id]} onChange={onChange} onEnd={onEnd} onFocusParam={onFocusParam} />, afterParam?.(d)])}
          </section>
        );
      })}
    </div>
  );
}

function ParamRow({ def, value, derived, onChange, onEnd, onFocusParam }: { onFocusParam?(id: string | null): void; def: ParamDef; value: ParamValue | undefined; derived?: number; onChange(id: string, v: ParamValue): void; onEnd?(): void }) {
  const v = value ?? resetValueOf(def);
  const changed = v !== resetValueOf(def);
  const reset = () => {
    onChange(def.id, resetValueOf(def));
    onEnd?.();
  };
  const [tipOpen, setTipOpen] = useState(false);
  const tip = helpFor(def);
  // Hover, keyboard focus and drags all report the row; a drag keeps it until the pointer is released.
  const state = useRef({ over: false, focus: false, drag: false });
  const releaseRef = useRef<(() => void) | null>(null);
  useEffect(() => () => { releaseRef.current?.(); releaseRef.current = null; onFocusParam?.(null); }, []);
  const report = () => { const s = state.current; onFocusParam?.(s.over || s.focus || s.drag ? def.id : null); };
  const track = onFocusParam ? {
    onPointerEnter: () => { state.current.over = true; report(); },
    onPointerLeave: () => { state.current.over = false; report(); },
    onFocusIn: () => { state.current.focus = true; report(); },
    onFocusOut: () => { state.current.focus = false; report(); },
    onPointerDown: () => {
      releaseRef.current?.();
      state.current.drag = true; report();
      const up = () => { window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); state.current.drag = false; releaseRef.current = null; report(); };
      releaseRef.current = up;
      window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    }
  } : {};
  let badge = false;
  if (def.kind === 'number' && typeof v === 'number') badge = (def.softMin !== undefined && v < def.softMin) || (def.softMax !== undefined && v > def.softMax);
  return (
    <div class={`param ${def.kind}`} data-param={def.id} {...track}>
      <div class="param-head">
        <label class="param-label" for={`p-${def.id}`}>
          {def.label}
        </label>
        {tip && (
          <button
            type="button"
            class={`info-btn ${tipOpen ? 'on' : ''}`}
            aria-label={`About ${def.label}`}
            aria-expanded={tipOpen}
            aria-controls={`tip-${def.id}`}
            title={tip.what}
            onClick={() => setTipOpen(!tipOpen)}
            onKeyDown={(e) => e.key === 'Escape' && setTipOpen(false)}
          >
            i
          </button>
        )}
        {badge && (
          <span class="badge warn" title="Outside the realistic range. Allowed, but the car may behave unrealistically.">
            unrealistic
          </span>
        )}
        <button class="reset" disabled={!changed} onClick={reset} aria-label={`Reset ${def.label}`} title="Reset to default">
          ↺
        </button>
      </div>
      {tip && tipOpen && (
        <div class="info-pop" id={`tip-${def.id}`} role="note" data-tip={def.id}>
          <p>{tip.what}</p>
          {tip.typical && <p><strong>Typical:</strong> {tip.typical}</p>}
          {tip.effect && <p><strong>Affects:</strong> {tip.effect}</p>}
        </div>
      )}
      {def.kind === 'number' && <NumberControl def={def} value={typeof v === 'number' ? v : v === 'auto' && def.auto ? 'auto' : def.default} derived={derived} onChange={onChange} onEnd={onEnd} />}
      {def.kind === 'choice' && <ChoiceControl def={def} value={String(v)} onChange={onChange} onEnd={onEnd} />}
      {def.kind === 'boolean' && (
        <button id={`p-${def.id}`} role="switch" aria-checked={!!v} class={`switch ${v ? 'on' : ''}`} onClick={() => { onChange(def.id, !v); onEnd?.(); }}>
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

function NumberControl({ def, value, derived, onChange, onEnd }: { def: NumberParam; value: number | 'auto'; derived?: number; onChange(id: string, v: ParamValue): void; onEnd?(): void }) {
  const scale = def.displayScale ?? 1;
  const dec = decimalsFor(def.step, scale);
  const [draft, setDraft] = useState<string | null>(null);
  const isAuto = value === 'auto';
  const hasDerived = typeof derived === 'number' && Number.isFinite(derived);
  // The number the slider and readout show: the user's value, or what the module derived (else the starting point).
  const shown = isAuto ? (hasDerived ? derived : def.default) : value;
  const span = def.max - def.min || 1;
  const pct = (x: number) => `${Math.max(0, Math.min(100, ((x - def.min) / span) * 100))}%`;
  const lo = def.softMin !== undefined ? pct(def.softMin) : '0%';
  const hi = def.softMax !== undefined ? pct(def.softMax) : '100%';
  const track = `linear-gradient(90deg, var(--track-out) ${lo}, var(--track-in) ${lo}, var(--track-in) ${hi}, var(--track-out) ${hi})`;
  const clamp = (n: number) => Math.min(def.max, Math.max(def.min, n));
  const commit = (text: string) => {
    setDraft(null);
    const n = parseDisplayNumber(text);
    if (n !== null) onChange(def.id, clamp(n / scale));
    onEnd?.();
  };
  const marks = markLayout(def);
  const readout = draft ?? (isAuto && !hasDerived ? 'auto' : fmt(shown * scale, dec));
  return (
    <div class={`num-wrap ${isAuto ? 'is-auto' : ''}`}>
      <div class="num">
        <div class="slider-col">
          <input
            id={`p-${def.id}`}
            class="slider"
            type="range"
            min={def.min}
            max={def.max}
            step={def.step}
            value={shown}
            style={{ '--fill': pct(shown), background: track }}
            aria-label={def.label}
            onInput={(e) => onChange(def.id, parseFloat((e.target as HTMLInputElement).value))}
            onChange={() => onEnd?.()}
            onPointerUp={() => onEnd?.()}
          />
          {marks.length > 0 && (
            <div class="marks" role="group" aria-label={`${def.label} reference points`}>
              {marks.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  class={`mark ${m.showLabel ? '' : 'nolabel'} ${!isAuto && Math.abs(shown - m.value) < def.step / 2 ? 'on' : ''}`}
                  style={{ left: `${m.pct}%` }}
                  title={`${m.label} (${fmt(m.value * scale, dec)}${def.unit ? ' ' + def.unit : ''})`}
                  data-mark={m.label}
                  onClick={() => {
                    onChange(def.id, m.value);
                    onEnd?.();
                  }}
                >
                  <span class="tick" aria-hidden="true" />
                  <span class="mark-label">{m.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <input
          class={`numeric mono ${isAuto ? 'auto' : ''}`}
          type="text"
          inputMode="decimal"
          aria-label={`${def.label} value`}
          value={readout}
          onFocus={(e) => (e.target as HTMLInputElement).select()}
          onInput={(e) => setDraft((e.target as HTMLInputElement).value)}
          onBlur={(e) => draft !== null && commit((e.target as HTMLInputElement).value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') setDraft(null);
          }}
        />
        <span class="unit mono">{def.unit ?? ''}</span>
        {def.auto && (
          <button
            type="button"
            class={`chip auto-chip ${isAuto ? 'on' : ''}`}
            aria-pressed={isAuto}
            aria-label={`${def.label} auto`}
            title={isAuto ? 'Derived automatically. Click to set it by hand.' : 'Click to derive this automatically again.'}
            onClick={() => {
              onChange(def.id, isAuto ? clamp(shown) : 'auto');
              onEnd?.();
            }}
          >
            Auto
          </button>
        )}
      </div>
    </div>
  );
}

function ChoiceControl({ def, value, onChange, onEnd }: { def: ChoiceParam; value: string; onChange(id: string, v: ParamValue): void; onEnd?(): void }) {
  const tiles = CHOICE_TILES[def.id];
  const pick = (next: string) => { onChange(def.id, next); onEnd?.(); };
  if (tiles)
    return (
      <div class="tiles" role="radiogroup" aria-label={def.label} data-testid={`tiles-${def.id}`}>
        {def.options.map((o) => (
          <button key={o.value} role="radio" aria-checked={o.value === value} class={`tile ${o.value === value ? 'on' : ''}`} title={o.label} onClick={() => pick(o.value)}>
            {tiles[o.value]?.()}
            <span>{o.label}</span>
          </button>
        ))}
      </div>
    );
  const short = def.options.length <= 4 && def.options.every((o) => o.label.length <= 12);
  if (short)
    return (
      <div class="seg" role="radiogroup" aria-label={def.label}>
        {def.options.map((o) => (
          <button key={o.value} role="radio" aria-checked={o.value === value} class={o.value === value ? 'on' : ''} onClick={() => pick(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    );
  return (
    <select id={`p-${def.id}`} value={value} onChange={(e) => pick((e.target as HTMLSelectElement).value)}>
      {def.options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
