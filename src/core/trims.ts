/**
 * Trims within a model. The top-level design fields are the base trim; every other trim is a patch of overrides on the
 * base (a subset of engine, drivetrain, chassis, wheels, interior, quality, fixtures). The body is always shared. A
 * design without `trims` is a model with one implicit trim and loads and builds unchanged.
 *
 * The editor works on the *resolved* design of the active trim (resolveTrim); edits made to it are folded back into
 * that trim's overrides (foldEdit). Pure functions of plain JSON, so undo/redo and saving just store the raw design.
 */
import type { CarDesign, Trim, TrimOverrides, Values } from './design';

export const BASE_TRIM = 'base';
export type TrimSection = 'engine' | 'drivetrain' | 'chassis' | 'wheels' | 'interior' | 'quality' | 'fixtures';
export const TRIM_SECTIONS: TrimSection[] = ['engine', 'drivetrain', 'chassis', 'wheels', 'interior', 'quality', 'fixtures'];
export const TRIM_SECTION_LABEL: Record<TrimSection, string> = { engine: 'Engine', drivetrain: 'Drivetrain', chassis: 'Chassis', wheels: 'Wheels & tyres', interior: 'Interior', quality: 'Quality', fixtures: 'Fixtures' };
const VALUE_KEYS = ['drivetrain', 'chassis', 'wheels', 'interior', 'quality'] as const;

export interface TrimInfo { id: string; name: string }

export function trimList(d: CarDesign): TrimInfo[] {
  return [{ id: BASE_TRIM, name: d.baseTrimName || 'Base' }, ...(d.trims ?? []).map((t) => ({ id: t.id, name: t.name }))];
}
export function activeTrimId(d: CarDesign): string {
  return d.activeTrim && (d.trims ?? []).some((t) => t.id === d.activeTrim) ? d.activeTrim : BASE_TRIM;
}
const trimOf = (d: CarDesign, id: string): Trim | undefined => (d.trims ?? []).find((t) => t.id === id);

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** The design as built/edited for one trim: base fields with that trim's overrides applied. Identity for the base trim. */
export function resolveTrim(d: CarDesign, id: string = activeTrimId(d)): CarDesign {
  const t = id === BASE_TRIM ? undefined : trimOf(d, id);
  if (!t) {
    if (d.activeTrim === undefined) return d;
    const { activeTrim: _drop, ...rest } = d;
    return rest as CarDesign;
  }
  const o = t.overrides;
  const out: CarDesign = { ...d, activeTrim: t.id };
  if (o.engines) out.engines = o.engines;
  if (o.activeEngine !== undefined) out.activeEngine = o.activeEngine;
  if (o.drivetrain) out.drivetrain = { ...d.drivetrain, ...o.drivetrain };
  if (o.chassis) out.chassis = { ...d.chassis, ...o.chassis };
  if (o.wheels) out.wheels = { ...d.wheels, ...o.wheels };
  if (o.interior) out.interior = { ...d.interior, ...o.interior };
  if (o.quality) {
    const q = { ...(d.quality ?? {}), ...o.quality };
    if (Object.keys(q).length) out.quality = q;
    else delete out.quality;
  }
  if (o.fixtures) out.fixtures = o.fixtures;
  if (!out.engines.some((e) => e.id === out.activeEngine)) out.activeEngine = out.engines[0].id;
  return out;
}

/** Sections the given trim overrides (empty for the base trim). */
export function overriddenSections(d: CarDesign, id: string = activeTrimId(d)): TrimSection[] {
  const o = trimOf(d, id)?.overrides;
  if (!o) return [];
  const out: TrimSection[] = [];
  if (o.engines || o.activeEngine !== undefined) out.push('engine');
  for (const k of VALUE_KEYS) if (o[k] && Object.keys(o[k]!).length) out.push(k);
  if (o.fixtures) out.push('fixtures');
  return TRIM_SECTIONS.filter((s) => out.includes(s));
}

function withTrim(d: CarDesign, id: string, fn: (t: Trim) => Trim): CarDesign {
  return { ...d, trims: (d.trims ?? []).map((t) => (t.id === id ? fn(t) : t)) };
}

/** `next` with the trim list, active trim and base-trim name of `raw` (edits never change those). */
function keepTrimFields(raw: CarDesign, next: CarDesign): CarDesign {
  if (raw.trims === next.trims && raw.activeTrim === next.activeTrim && raw.baseTrimName === next.baseTrimName) return next;
  const out = { ...next };
  for (const k of ['trims', 'activeTrim', 'baseTrimName'] as const) {
    if (raw[k] === undefined) delete out[k];
    else (out as Record<string, unknown>)[k] = raw[k];
  }
  return out;
}

/**
 * Folds an edit made on the resolved design `eff` (of the active trim) back into the raw design `raw`. For the base trim the
 * edit simply replaces the design. For another trim, changes to overridable sections become overrides; everything else
 * (body, paint, meta, ...) goes to the shared fields. The trim list itself is never changed through here.
 */
export function foldEdit(raw: CarDesign, eff: CarDesign, next: CarDesign): CarDesign {
  const id = activeTrimId(raw);
  if (id === BASE_TRIM) return keepTrimFields(raw, next);
  const out: CarDesign = { ...keepTrimFields(raw, next), engines: raw.engines, activeEngine: raw.activeEngine, drivetrain: raw.drivetrain, chassis: raw.chassis, wheels: raw.wheels, interior: raw.interior, fixtures: raw.fixtures };
  if (raw.quality) out.quality = raw.quality;
  else delete out.quality;
  const patch: TrimOverrides = {};
  if (next.engines !== eff.engines && !same(next.engines, eff.engines)) patch.engines = next.engines;
  if (next.activeEngine !== eff.activeEngine) patch.activeEngine = next.activeEngine;
  if (next.fixtures !== eff.fixtures && !same(next.fixtures, eff.fixtures)) patch.fixtures = next.fixtures;
  for (const k of VALUE_KEYS) {
    const n = (next[k] ?? {}) as Record<string, unknown>;
    const e = (eff[k] ?? {}) as Record<string, unknown>;
    if (n === e) continue;
    const diff: Record<string, unknown> = {};
    for (const key of Object.keys(n)) if (!same(n[key], e[key])) diff[key] = n[key];
    // a quality slider set back to 0 is removed from the quality record, so record that as an explicit 0 override
    if (k === 'quality') for (const key of Object.keys(e)) if (!(key in n)) diff[key] = 0;
    if (Object.keys(diff).length) (patch as Record<string, unknown>)[k] = diff;
  }
  if (!Object.keys(patch).length) return out;
  return withTrim(out, id, (t) => {
    const o: TrimOverrides = { ...t.overrides };
    for (const [k, v] of Object.entries(patch)) {
      if ((VALUE_KEYS as readonly string[]).includes(k)) (o as Record<string, unknown>)[k] = { ...((o as Record<string, Values>)[k] ?? {}), ...(v as Values) };
      else (o as Record<string, unknown>)[k] = v;
    }
    return { ...t, overrides: o };
  });
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24) || 'trim';
function uniqueTrimId(d: CarDesign, name: string): string {
  const taken = new Set([BASE_TRIM, ...(d.trims ?? []).map((t) => t.id)]);
  const base = slug(name) === BASE_TRIM ? 'trim' : slug(name);
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}_${n}`;
  return id;
}

/** Adds an empty trim (it inherits everything from the base) and makes it active. */
export function addTrim(d: CarDesign, name: string): CarDesign {
  const id = uniqueTrimId(d, name);
  return { ...d, trims: [...(d.trims ?? []), { id, name: name.trim() || 'Trim', overrides: {} }], activeTrim: id };
}

/** Copies a trim (the base trim copies as an empty trim, which resolves to the same car) and makes the copy active. */
export function duplicateTrim(d: CarDesign, id: string): CarDesign {
  const src = trimOf(d, id);
  const name = `${src?.name ?? d.baseTrimName ?? 'Base'} copy`;
  const nid = uniqueTrimId(d, name);
  const overrides = src ? (JSON.parse(JSON.stringify(src.overrides)) as TrimOverrides) : {};
  return { ...d, trims: [...(d.trims ?? []), { id: nid, name, overrides }], activeTrim: nid };
}

export function renameTrim(d: CarDesign, id: string, name: string): CarDesign {
  const n = name.trim();
  if (!n) return d;
  if (id === BASE_TRIM) return n === (d.baseTrimName || 'Base') ? d : { ...d, baseTrimName: n };
  return withTrim(d, id, (t) => ({ ...t, name: n }));
}

/** Deletes a trim and all its overrides. The base trim cannot be deleted. */
export function deleteTrim(d: CarDesign, id: string): CarDesign {
  if (id === BASE_TRIM || !trimOf(d, id)) return d;
  const trims = (d.trims ?? []).filter((t) => t.id !== id);
  const out: CarDesign = { ...d, activeTrim: d.activeTrim === id ? undefined : d.activeTrim };
  if (trims.length) out.trims = trims;
  else delete out.trims;
  if (out.activeTrim === undefined) delete out.activeTrim;
  return out;
}

export function setActiveTrim(d: CarDesign, id: string): CarDesign {
  const target = id === BASE_TRIM || !trimOf(d, id) ? undefined : id;
  if (target === d.activeTrim) return d;
  const out = { ...d };
  if (target) out.activeTrim = target;
  else delete out.activeTrim;
  return out;
}

/** Drops one section's overrides so the trim inherits the base again. */
export function resetTrimSection(d: CarDesign, id: string, section: TrimSection): CarDesign {
  if (id === BASE_TRIM) return d;
  return withTrim(d, id, (t) => {
    const o = { ...t.overrides };
    if (section === 'engine') {
      delete o.engines;
      delete o.activeEngine;
    } else delete o[section];
    return { ...t, overrides: o };
  });
}

/** Cleans trims from untrusted JSON (used by normalizeDesign). */
export function normalizeTrims(raw: unknown): Pick<CarDesign, 'trims' | 'activeTrim' | 'baseTrimName'> {
  const d = raw as Partial<CarDesign>;
  const out: Pick<CarDesign, 'trims' | 'activeTrim' | 'baseTrimName'> = {};
  if (typeof d.baseTrimName === 'string' && d.baseTrimName.trim()) out.baseTrimName = d.baseTrimName.trim().slice(0, 40);
  if (Array.isArray(d.trims)) {
    const used = new Set<string>([BASE_TRIM]);
    const trims: Trim[] = [];
    for (const t of d.trims as Partial<Trim>[]) {
      if (!t || typeof t !== 'object') continue;
      let id = String(t.id ?? '').toLowerCase().replace(/[^a-z0-9_]/g, '_') || 'trim';
      const b = id;
      for (let n = 2; used.has(id); n++) id = `${b}_${n}`;
      used.add(id);
      const o = (t.overrides && typeof t.overrides === 'object' ? t.overrides : {}) as TrimOverrides;
      const ov: TrimOverrides = {};
      if (Array.isArray(o.engines) && o.engines.length) ov.engines = o.engines;
      if (typeof o.activeEngine === 'string') ov.activeEngine = o.activeEngine;
      if (Array.isArray(o.fixtures)) ov.fixtures = o.fixtures;
      for (const k of VALUE_KEYS) if (o[k] && typeof o[k] === 'object') (ov as Record<string, unknown>)[k] = o[k];
      trims.push({ id, name: String(t.name ?? id).slice(0, 40), overrides: ov });
    }
    if (trims.length) out.trims = trims;
    if (out.trims && typeof d.activeTrim === 'string' && out.trims.some((t) => t.id === d.activeTrim)) out.activeTrim = d.activeTrim;
  }
  return out;
}

/**
 * Design for the export: the base trim, with the engine list widened to every engine any trim uses (an edited engine that
 * clashes with a base engine id gets a new id) so each trim's .pc can pick its own engine part. The returned trims carry
 * only `activeEngine` (pointing into the widened list) and their value overrides; the build resolves them per config.
 */
export function exportDesign(d: CarDesign): CarDesign {
  if (!d.trims?.length) return d;
  const base = resolveTrim(d, BASE_TRIM);
  const engines = [...base.engines];
  const trims = d.trims.map((t) => {
    const { engines: own, ...rest } = t.overrides;
    const o: TrimOverrides = { ...rest };
    const active = t.overrides.activeEngine ?? base.activeEngine;
    for (const e of own ?? []) {
      const clash = engines.find((x) => x.id === e.id);
      if (clash && same(clash, e)) continue;
      let id = clash ? `${t.id}_${e.id}` : e.id;
      for (let n = 2; engines.some((x) => x.id === id); n++) id = `${t.id}_${e.id}_${n}`;
      engines.push({ ...e, id });
      if (e.id === active) o.activeEngine = id;
    }
    return { ...t, overrides: o };
  });
  return { ...base, engines, trims, activeTrim: undefined };
}

/**
 * Override keys that map to a BeamNG tuning variable, so a trim's .pc can change them (src/core/pipeline.ts applyTrimVars).
 * Every other key reshapes the shared jbeam and applies to the editor and analysis only.
 */
const VARIABLE_KEYS: Record<'chassis' | 'drivetrain' | 'wheels', RegExp> = {
  chassis: /^(front|rear)\.(springRate|damperBump|damperRebound|camber|toe|caster|rideHeight|tirePressureDelta)$|^brakes\.(torque|bias)$|^tires\.(loadSensitivity|softness)$|^(esc|tcs)\./,
  drivetrain: /^gearbox\.(gear\d+|reverse|finalDrive|cvtLow|cvtHigh)$|^diff\.(front|rear|centre)\.(preload|powerLock|coastLock)$|^awd\.(rearSplit|coupling)$/,
  wheels: /^tire\.(type|compound|pressure)$|^(front|rear)\.(tire|pressure)/
};

/** Which axles/driveline a trim changes structurally, which makes that part's variables meaningless for the base jbeam. */
export function structuralChanges(base: CarDesign, trim: CarDesign): { front: boolean; rear: boolean; driveline: boolean } {
  const c = (k: string) => !same(base.chassis[k], trim.chassis[k]);
  const dd = (k: string) => !same(base.drivetrain[k], trim.drivetrain[k]);
  return {
    front: c('front.suspension') || c('front.springType') || c('front.damperType'),
    rear: c('rear.suspension') || c('rear.springType') || c('rear.damperType'),
    driveline: ['gearbox.type', 'drive', 'engine.orientation', 'awd.system', 'gearbox.gears', 'diff.front.type', 'diff.rear.type', 'diff.centre.type', 'transfer.lowRange'].some(dd)
  };
}

/** Human-readable list of the trim's overrides that BeamNG cannot vary per config (the base is used there). */
export function sharedOverrides(d: CarDesign, id: string = activeTrimId(d)): { section: TrimSection; keys: string[] }[] {
  const t = trimOf(d, id);
  if (!t) return [];
  const o = t.overrides;
  const out: { section: TrimSection; keys: string[] }[] = [];
  const base = resolveTrim(d, BASE_TRIM);
  const eff = resolveTrim(d, id);
  const sc = structuralChanges(base, eff);
  for (const k of ['chassis', 'drivetrain', 'wheels'] as const) {
    const ov = o[k] ?? {};
    const keys = Object.keys(ov).filter((key) => {
      if (same(ov[key], (base[k] as Values)[key])) return false;
      if (!VARIABLE_KEYS[k].test(key)) return true;
      if (k === 'chassis') return (/^front\./.test(key) && sc.front) || (/^rear\./.test(key) && sc.rear);
      if (k === 'drivetrain') return sc.driveline;
      return false;
    });
    if (keys.length) out.push({ section: k, keys });
  }
  if (o.interior && Object.keys(o.interior).length) out.push({ section: 'interior', keys: Object.keys(o.interior) });
  if (o.fixtures) out.push({ section: 'fixtures', keys: ['fixtures'] });
  return out;
}

export const VARIABLE_KEY_PATTERNS = VARIABLE_KEYS;
