/**
 * Parameter definitions. Every module describes its sliders and options as ParamDefs; the UI renders them
 * generically and the design stores plain values keyed by id. Realism is a warning, never a block: `min`/`max` are
 * hard limits (kept wide so unrealistic designs are possible), `softMin`/`softMax` mark the realistic range.
 */
export type ParamValue = number | string | boolean;

interface ParamBase {
  /** Unique within its module, e.g. 'cabin.roofHeight'. Dotted prefix = sub-group. */
  id: string;
  label: string;
  /** Panel section heading, e.g. 'Cabin'. */
  group: string;
  /** One line shown on hover. */
  help?: string;
  /** Hidden unless this returns true (e.g. turbo settings only when a turbo is fitted). */
  visible?: (values: Record<string, ParamValue>) => boolean;
  /** Shown only in the "advanced" view. */
  advanced?: boolean;
}

export interface NumberParam extends ParamBase {
  kind: 'number';
  min: number;
  max: number;
  step: number;
  default: number;
  /** Display unit: 'm', 'mm', '°', 'kg', 'rpm', 'bar', '%', ':1', 'N/mm', ... */
  unit?: string;
  /** Multiply the stored value by this for display (e.g. stored metres, shown mm => 1000). */
  displayScale?: number;
  softMin?: number;
  softMax?: number;
  /**
   * Optional detailed input. When true the stored value may be the string 'auto' (and defaults to it): the owning
   * module derives the value from the simpler settings, and reports what it derived so the UI can show it.
   * Read it with numOrAuto(); `default` is only the slider's starting point when the user switches auto off.
   */
  auto?: boolean;
  /** Clickable reference points on the slider for less experienced users, e.g. { value: 1.0, label: 'Stock' }. */
  marks?: { value: number; label: string }[];
}

/**
 * A one-click preset for a whole panel group (e.g. Cams: 'Economy', 'Road', 'Sport', 'Race'). Applying it writes
 * `values` over the current ones; ids missing from `values` are untouched, and 'auto' re-enables auto mode.
 */
export interface GroupPreset {
  group: string;
  label: string;
  help?: string;
  values: Record<string, ParamValue>;
}

export interface ChoiceParam extends ParamBase {
  kind: 'choice';
  options: { value: string; label: string }[];
  default: string;
}

export interface BooleanParam extends ParamBase {
  kind: 'boolean';
  default: boolean;
}

export interface ColorParam extends ParamBase {
  kind: 'color';
  /** '#rrggbb' */
  default: string;
}

export type ParamDef = NumberParam | ChoiceParam | BooleanParam | ColorParam;

export function defaultsOf(defs: ParamDef[]): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  for (const def of defs) out[def.id] = def.kind === 'number' && def.auto ? 'auto' : def.default;
  return out;
}

/** Fills missing values with defaults and clamps numbers to their hard limits. */
export function resolveParams(defs: ParamDef[], values: Record<string, ParamValue> = {}): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  for (const def of defs) {
    const value = values[def.id];
    if (def.kind === 'number') {
      if (def.auto && (value === 'auto' || value === undefined)) { out[def.id] = 'auto'; continue; }
      const n = typeof value === 'number' && Number.isFinite(value) ? value : def.default;
      out[def.id] = Math.min(def.max, Math.max(def.min, n));
    } else if (def.kind === 'choice') {
      out[def.id] = typeof value === 'string' && def.options.some((o) => o.value === value) ? value : def.default;
    } else if (def.kind === 'color') {
      out[def.id] = typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value.toLowerCase() : def.default;
    } else {
      out[def.id] = typeof value === 'boolean' ? value : def.default;
    }
  }
  return out;
}

/** Ids of numeric params outside their realistic range. */
export function unrealistic(defs: ParamDef[], values: Record<string, ParamValue>): string[] {
  return defs
    .filter((d): d is NumberParam => d.kind === 'number')
    .filter((d) => {
      const v = values[d.id];
      return typeof v === 'number' && ((d.softMin !== undefined && v < d.softMin) || (d.softMax !== undefined && v > d.softMax));
    })
    .map((d) => d.id);
}

export const num = (values: Record<string, ParamValue>, id: string): number => {
  const v = values[id];
  if (typeof v !== 'number') throw new Error(`Param ${id} is not a number`);
  return v;
};
/** For NumberParam.auto params: the user's number, or undefined when it is on 'auto'. */
export const numOrAuto = (values: Record<string, ParamValue>, id: string): number | undefined => {
  const v = values[id];
  if (v === 'auto') return undefined;
  if (typeof v !== 'number') throw new Error(`Param ${id} is not a number or 'auto'`);
  return v;
};
export const str = (values: Record<string, ParamValue>, id: string): string => {
  const v = values[id];
  if (typeof v !== 'string') throw new Error(`Param ${id} is not a choice`);
  return v;
};
export const bool = (values: Record<string, ParamValue>, id: string): boolean => {
  const v = values[id];
  if (typeof v !== 'boolean') throw new Error(`Param ${id} is not a boolean`);
  return v;
};
