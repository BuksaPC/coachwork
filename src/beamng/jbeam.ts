/**
 * JBeam writing and reading.
 *
 * Writing: `Part` collects nodes/beams/triangles/... with per-row property dicts and serialises them the way real
 * BeamNG files do: a header row, "modifier" dict rows that set sticky properties for the rows that follow, and
 * plain rows with an optional inline dict for one-off properties. Output is strict JSON (a subset of JBeam).
 *
 * Reading: `loadVehicle(files, configPath?)` parses the files back, resolves the slot tree from the main part (or a
 * .pc config), evaluates $variables and "$=" expressions, and flattens every table exactly like BeamNG does: parts in
 * depth-first slot order, sections concatenated, modifiers persisting until changed. lintVehicle() and the settle
 * simulator both work on that flattened result, so they check what the game will load, not an internal model.
 */
import type { Vec3 } from '../core/mesh';

export type Props = Record<string, unknown>;

export interface JNode {
  id: string;
  pos: Vec3;
  /** Optional position written instead of `pos` (numbers or `$=` expressions, e.g. a track-width tuning variable). */
  posExpr?: (string | number)[];
  props: Props;
}
export interface JBeam {
  a: string;
  b: string;
  props: Props;
}
export interface JTri {
  a: string;
  b: string;
  c: string;
  props: Props;
}

const r5 = (v: number) => Math.round(v * 100000) / 100000;

/** Sticky keys per table and the value that means "unset" (used for resets). */
const NODE_STICKY: Record<string, unknown> = {
  nodeWeight: undefined,
  group: '',
  engineGroup: '',
  collision: true,
  selfCollision: false,
  frictionCoef: 1,
  nodeMaterial: '|NM_METAL'
};
const BEAM_STICKY: Record<string, unknown> = {
  beamType: '|NORMAL',
  beamSpring: undefined,
  beamDamp: undefined,
  beamDeform: undefined,
  beamStrength: undefined,
  beamPrecompression: 1,
  beamLongBound: 1,
  beamShortBound: 1,
  breakGroup: '',
  deformGroup: '',
  deformLimitExpansion: '',
  optional: false
};
const TRI_STICKY: Record<string, unknown> = { group: '', breakGroup: '', triangleType: 'NORMALTYPE', dragCoef: 10, groundModel: 'metal' };

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Serialises rows with sticky modifiers. `rowOf` gives the plain columns, props hold everything else. */
function table<T extends { props: Props }>(header: string[], items: T[], sticky: Record<string, unknown>, rowOf: (t: T) => unknown[]): unknown[] {
  const out: unknown[] = [header];
  const state: Record<string, unknown> = {};
  const used = new Set<string>();
  for (const it of items) for (const k of Object.keys(it.props)) if (k in sticky) used.add(k);
  for (const it of items) {
    const mod: Props = {};
    for (const k of used) {
      const want = k in it.props ? it.props[k] : sticky[k];
      if (want === undefined) continue;
      if (!(k in state) || !same(state[k], want)) {
        mod[k] = want;
        state[k] = want;
      }
    }
    if (Object.keys(mod).length) out.push(mod);
    const inline: Props = {};
    for (const [k, v] of Object.entries(it.props)) if (!(k in sticky)) inline[k] = v;
    const row = rowOf(it);
    if (Object.keys(inline).length) row.push(inline);
    out.push(row);
  }
  // reset sticky properties so nothing leaks into the next part (BeamNG concatenates tables across parts)
  const reset: Props = {};
  for (const k of used) if (sticky[k] !== undefined && k in state && !same(state[k], sticky[k])) reset[k] = sticky[k];
  if (Object.keys(reset).length) out.push(reset);
  return out;
}

export class Part {
  readonly nodes: JNode[] = [];
  readonly beams: JBeam[] = [];
  readonly hydros: JBeam[] = [];
  readonly triangles: JTri[] = [];
  readonly torsionbars: { ids: [string, string, string, string]; props: Props }[] = [];
  /** Other sections, written verbatim (information, slotType, slots, variables, powertrain, mainEngine, ...). */
  readonly data: Record<string, unknown> = {};

  constructor(
    readonly name: string,
    slotType: string,
    info: { name: string; authors: string; value?: number }
  ) {
    this.data.information = { authors: info.authors, name: info.name, value: info.value ?? 0 };
    this.data.slotType = slotType;
  }

  node(id: string, pos: Vec3, props: Props): JNode {
    const n = { id, pos: [r5(pos[0]), r5(pos[1]), r5(pos[2])] as Vec3, props: { ...props } };
    this.nodes.push(n);
    return n;
  }
  beam(a: string, b: string, props: Props): JBeam {
    const bm = { a, b, props: { ...props } }; // copied: the stability budget edits props per beam
    this.beams.push(bm);
    return bm;
  }
  hydro(a: string, b: string, props: Props): JBeam {
    const h = { a, b, props: { ...props } };
    this.hydros.push(h);
    return h;
  }
  tri(a: string, b: string, c: string, props: Props = {}): void {
    this.triangles.push({ a, b, c, props: { ...props } });
  }

  toJSON(): Record<string, unknown> {
    const out: Record<string, unknown> = { ...this.data };
    if (this.nodes.length) out.nodes = table(['id', 'posX', 'posY', 'posZ'], this.nodes, NODE_STICKY, (n) => [n.id, ...(n.posExpr ?? n.pos)]);
    if (this.beams.length) out.beams = table(['id1:', 'id2:'], this.beams, BEAM_STICKY, (b) => [b.a, b.b]);
    if (this.hydros.length) out.hydros = table(['id1:', 'id2:'], this.hydros, BEAM_STICKY, (b) => [b.a, b.b]);
    if (this.torsionbars.length)
      out.torsionbars = table(['id1:', 'id2:', 'id3:', 'id4:'], this.torsionbars, {}, (t) => [...t.ids]);
    if (this.triangles.length) out.triangles = table(['id1:', 'id2:', 'id3:'], this.triangles, TRI_STICKY, (t) => [t.a, t.b, t.c]);
    return out;
  }
}

/** One .jbeam file: an object of parts, pretty enough to diff and read. */
export function writeJbeam(parts: Part[]): string {
  const obj: Record<string, unknown> = {};
  for (const p of parts) obj[p.name] = p.toJSON();
  return stringifyCompactRows(obj);
}

/** JSON with one table row per line (like hand-written jbeam) instead of one number per line. */
export function stringifyCompactRows(value: unknown, indent = ''): string {
  if (Array.isArray(value)) {
    const flat = value.every((v) => v === null || typeof v !== 'object' || (!Array.isArray(v) && Object.keys(v).length <= 6 && Object.values(v).every((x) => x === null || typeof x !== 'object' || Array.isArray(x))));
    const short = JSON.stringify(value);
    if (flat && short.length < 160) return short;
    const inner = indent + '  ';
    return `[\n${value.map((v) => inner + stringifyCompactRows(v, inner)).join(',\n')}\n${indent}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined);
    const short = JSON.stringify(value);
    if (short.length < 120) return short;
    const inner = indent + '  ';
    return `{\n${entries.map(([k, v]) => `${inner}${JSON.stringify(k)}: ${stringifyCompactRows(v, inner)}`).join(',\n')}\n${indent}}`;
  }
  return JSON.stringify(value);
}

// ---------------------------------------------------------------------------------------------------------------
// Reading

export const FLT_MAX = 3.4028235e38;
export const BEAMNG_DEFAULTS = { nodeWeight: 25, beamSpring: 4300000, beamDamp: 580, beamDeform: 220000, beamStrength: FLT_MAX };

/** Evaluates "$var" and "$=expression" values (arithmetic, parentheses, min/max/abs/clamp). */
export function evalValue(v: unknown, vars: Record<string, number>, errors?: string[]): unknown {
  if (typeof v !== 'string' || !v.startsWith('$')) return v;
  if (v === 'FLT_MAX') return FLT_MAX;
  if (v.startsWith('$=')) {
    try {
      return evalExpr(v.slice(2), vars);
    } catch (e) {
      errors?.push(`expression "${v}": ${(e as Error).message}`);
      return NaN;
    }
  }
  if (v in vars) return vars[v];
  errors?.push(`unknown variable ${v}`);
  return NaN;
}

export function evalExpr(src: string, vars: Record<string, number>): number {
  const toks = src.match(/\$[A-Za-z_][A-Za-z0-9_]*|[0-9]*\.?[0-9]+(?:[eE][-+]?[0-9]+)?|[A-Za-z_]+|[-+*/^(),]/g) ?? [];
  let i = 0;
  const peek = () => toks[i];
  const take = (t?: string) => {
    const x = toks[i++];
    if (t !== undefined && x !== t) throw new Error(`expected ${t}`);
    return x;
  };
  const fns: Record<string, (...a: number[]) => number> = { min: Math.min, max: Math.max, abs: Math.abs, sqrt: Math.sqrt, clamp: (x, a, b) => Math.min(b, Math.max(a, x)) };
  const primary = (): number => {
    const t = take();
    if (t === undefined) throw new Error('unexpected end');
    if (t === '(') {
      const v = expr();
      take(')');
      return v;
    }
    if (t === '-') return -primary();
    if (t === '+') return primary();
    if (t.startsWith('$')) {
      if (!(t in vars)) throw new Error(`unknown variable ${t}`);
      return vars[t];
    }
    if (/^[A-Za-z_]+$/.test(t)) {
      const f = fns[t];
      if (!f) throw new Error(`unknown function ${t}`);
      take('(');
      const args = [expr()];
      while (peek() === ',') {
        take(',');
        args.push(expr());
      }
      take(')');
      return f(...args);
    }
    const n = Number(t);
    if (!Number.isFinite(n)) throw new Error(`bad token ${t}`);
    return n;
  };
  const power = (): number => {
    const b = primary();
    if (peek() === '^') {
      take();
      return Math.pow(b, power());
    }
    return b;
  };
  const term = (): number => {
    let v = power();
    while (peek() === '*' || peek() === '/') v = take() === '*' ? v * power() : v / power();
    return v;
  };
  const expr = (): number => {
    let v = term();
    while (peek() === '+' || peek() === '-') v = take() === '+' ? v + term() : v - term();
    return v;
  };
  const v = expr();
  if (i !== toks.length) throw new Error(`trailing tokens in "${src}"`);
  return v;
}

export interface LNode {
  id: string;
  pos: Vec3;
  mass: number;
  collision: boolean;
  selfCollision: boolean;
  friction: number;
  groups: string[];
  engineGroups: string[];
  part: string;
}

export type BeamKind = 'NORMAL' | 'BOUNDED' | 'SUPPORT' | 'HYDRO' | 'ANISOTROPIC' | 'PRESSURED' | 'LBEAM';

export interface LBeam {
  a: string;
  b: string;
  part: string;
  section: 'beams' | 'hydros' | 'camera';
  kind: BeamKind;
  k: number;
  c: number;
  cRebound: number;
  deform: number;
  strength: number;
  precompression: number;
  precompressionRange?: number;
  longBound: number;
  shortBound: number;
  longBoundRange?: number;
  shortBoundRange?: number;
  limitK: number;
  limitC: number;
  limitCRebound: number;
  boundZone: number;
  breakGroups: string[];
  name?: string;
  optional: boolean;
  /** hydros */
  factor?: number;
  steeringWheelLock?: number;
  /** Synthesised from a coupler node pair (couplerTag). */
  coupler?: boolean;
}

export interface LTriangle {
  a: string;
  b: string;
  c: string;
  part: string;
  collidable: boolean;
  /** Aero properties as exported (percent of a flat plate, rad); liftCoef/stallAngle are undefined when not written. */
  dragCoef: number;
  liftCoef?: number;
  stallAngle?: number;
}

export interface LTorsionbar {
  ids: [string, string, string, string];
  k: number;
  c: number;
  deform: number;
  strength: number;
  part: string;
}

export interface LWheel {
  name: string;
  hubGroup: string;
  group: string;
  node1: string;
  node2: string;
  nodeS: string | number;
  nodeArm: string;
  wheelDir: number;
  props: Props;
  part: string;
}

export interface LDevice {
  type: string;
  name: string;
  input: string;
  index: number;
  props: Props;
  part: string;
}

export interface LoadedVehicle {
  mainPart: string;
  activeParts: string[];
  /** Every part defined in the files (name -> slotType). */
  allParts: Record<string, string>;
  nodes: Map<string, LNode>;
  beams: LBeam[];
  triangles: LTriangle[];
  torsionbars: LTorsionbar[];
  /** Vanilla `rails` (object keyed by rail name) and `slidenodes` (nodes constrained to slide along a rail). */
  rails: Record<string, { links: string[]; looped: boolean; capped: boolean; part: string }>;
  slidenodes: { node: string; rail: string; attached: boolean; fixToRail: boolean; tolerance: number; spring: number; strength: number; part: string }[];
  wheels: LWheel[];
  devices: LDevice[];
  /** Object sections merged across active parts (mainEngine, gearbox, turbocharger, mainTank, ...). */
  sections: Record<string, Props>;
  energyStorage: { type: string; name: string }[];
  flexbodies: { mesh: string; groups: string[]; part: string; props: Props }[];
  refNodes: Record<string, string> | null;
  variables: Record<string, number>;
  /** Raw issues found while loading (parse errors, unresolved slots, bad references). */
  errors: { where: string; message: string }[];
  controllers: string[];
  glowMap: Record<string, Props>;
}

function rows(section: unknown): { header: string[]; items: { cols: Record<string, unknown>; props: Props }[] } | null {
  if (!Array.isArray(section) || section.length === 0 || !Array.isArray(section[0])) return null;
  const header = (section[0] as unknown[]).map((h) => String(h).replace(/:$/, ''));
  const items: { cols: Record<string, unknown>; props: Props }[] = [];
  let mods: Props = {};
  for (const r of section.slice(1)) {
    if (r && typeof r === 'object' && !Array.isArray(r)) {
      mods = { ...mods, ...(r as Props) };
      continue;
    }
    if (!Array.isArray(r)) continue;
    const cols: Record<string, unknown> = {};
    header.forEach((h, i) => (cols[h] = r[i]));
    const last = r[r.length - 1];
    const inline = r.length > header.length && last && typeof last === 'object' && !Array.isArray(last) ? (last as Props) : {};
    items.push({ cols, props: { ...mods, ...inline } });
  }
  return { header, items };
}

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : v === 'FLT_MAX' ? FLT_MAX : d);
const asList = (v: unknown): string[] => (Array.isArray(v) ? v.map(String).filter(Boolean) : typeof v === 'string' && v ? [v] : []);

/** Loads and flattens a vehicle as BeamNG would. `configPath` names a .pc file in `files` (its parts/vars apply). */
export function loadVehicle(files: Record<string, string>, configPath?: string): LoadedVehicle {
  const errors: { where: string; message: string }[] = [];
  const parts = new Map<string, { file: string; obj: Record<string, unknown> }>();
  for (const [path, text] of Object.entries(files)) {
    if (!path.endsWith('.jbeam')) continue;
    let obj: unknown;
    try {
      obj = JSON.parse(text);
    } catch (e) {
      errors.push({ where: path, message: `invalid JSON: ${(e as Error).message}` });
      continue;
    }
    for (const [name, part] of Object.entries(obj as Record<string, unknown>)) {
      if (parts.has(name)) errors.push({ where: path, message: `duplicate part name ${name} (also in ${parts.get(name)!.file})` });
      parts.set(name, { file: path, obj: part as Record<string, unknown> });
    }
  }
  let pcParts: Record<string, string> = {};
  let pcVars: Record<string, number> = {};
  if (configPath) {
    try {
      const pc = JSON.parse(files[configPath]);
      pcParts = pc.parts ?? {};
      pcVars = pc.vars ?? {};
    } catch (e) {
      errors.push({ where: configPath, message: `invalid .pc: ${(e as Error).message}` });
    }
  }
  const mains = [...parts].filter(([, p]) => p.obj.slotType === 'main');
  if (mains.length !== 1) errors.push({ where: 'slots', message: `expected exactly one part with slotType "main", found ${mains.length}` });
  const mainPart = mains[0]?.[0] ?? '';

  // depth-first, parent before children, slot order
  const active: string[] = [];
  const visit = (name: string, trail: string[]) => {
    if (trail.includes(name)) {
      errors.push({ where: name, message: 'slot cycle' });
      return;
    }
    active.push(name);
    const p = parts.get(name)!;
    const slots = rows(p.obj.slots);
    for (const it of slots?.items ?? []) {
      const type = String(it.cols.type ?? '');
      const chosen = type in pcParts ? pcParts[type] : String(it.cols.default ?? '');
      if (!chosen) continue;
      const child = parts.get(chosen);
      if (!child) {
        errors.push({ where: `${name}.slots`, message: `slot ${type} wants part "${chosen}" which does not exist` });
        continue;
      }
      if (child.obj.slotType !== type) {
        errors.push({ where: `${name}.slots`, message: `part "${chosen}" has slotType ${String(child.obj.slotType)}, slot is ${type}` });
        continue;
      }
      visit(chosen, [...trail, name]);
    }
  };
  if (mainPart) visit(mainPart, []);

  // variables: defaults from active parts, then .pc overrides
  const variables: Record<string, number> = {};
  for (const name of active) {
    const vt = rows(parts.get(name)!.obj.variables);
    for (const it of vt?.items ?? []) {
      const n = String(it.cols.name);
      if (it.cols.type !== 'range') errors.push({ where: `${name}.variables`, message: `${n}: only type "range" is supported` });
      const d = Number(it.cols.default),
        lo = Number(it.cols.min),
        hi = Number(it.cols.max);
      if (!(lo <= d && d <= hi)) errors.push({ where: `${name}.variables`, message: `${n}: default ${d} outside [${lo}, ${hi}]` });
      variables[n] = d;
    }
  }
  for (const [k, v] of Object.entries(pcVars)) {
    if (!(k in variables)) errors.push({ where: configPath ?? 'pc', message: `config sets ${k} but no active part defines it` });
    variables[k] = Number(v);
  }
  const evErr: string[] = [];
  const ev = (v: unknown) => evalValue(v, variables, evErr);
  const deep = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(deep) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v as Props).map(([k, x]) => [k, deep(x)])) : ev(v);
  const evProps = (p: Props): Props => deep(p) as Props;

  // concatenate table sections across active parts (modifiers persist like in BeamNG)
  const concat = (key: string): { part: string; section: unknown[] } => {
    const merged: unknown[] = [];
    let header: unknown[] | null = null;
    const owner: string[] = [];
    for (const name of active) {
      const s = parts.get(name)!.obj[key];
      if (!Array.isArray(s) || !s.length) continue;
      if (!header) {
        header = s[0] as unknown[];
        merged.push(header);
        owner.push(name);
      }
      for (const r of s.slice(1)) {
        merged.push(r);
        owner.push(name);
      }
    }
    return { part: owner.join('|'), section: merged.length ? merged : [] };
  };
  // owner per row: recompute by walking (simple approach: tag rows by part via a second pass)
  const tagged = (key: string) => {
    const out: { part: string; header: string[]; cols: Record<string, unknown>; props: Props }[] = [];
    let mods: Props = {};
    let header: string[] | null = null;
    for (const name of active) {
      const s = parts.get(name)!.obj[key];
      if (!Array.isArray(s) || !s.length) continue;
      const h = Array.isArray(s[0]) ? (s[0] as unknown[]).map((x) => String(x).replace(/:$/, '')) : null;
      if (h) header = h;
      if (!header) continue;
      for (const r of s.slice(h ? 1 : 0)) {
        if (r && typeof r === 'object' && !Array.isArray(r)) {
          mods = { ...mods, ...(r as Props) };
          continue;
        }
        if (!Array.isArray(r)) continue;
        const cols: Record<string, unknown> = {};
        header.forEach((hh, i) => (cols[hh] = r[i]));
        const last = r[r.length - 1];
        const inline = r.length > header.length && last && typeof last === 'object' && !Array.isArray(last) ? (last as Props) : {};
        out.push({ part: name, header, cols, props: evProps({ ...mods, ...inline }) });
      }
    }
    return out;
  };
  void concat;

  const nodes = new Map<string, LNode>();
  for (const r of tagged('nodes')) {
    const id = String(r.cols.id);
    const pos: Vec3 = [Number(ev(r.cols.posX)), Number(ev(r.cols.posY)), Number(ev(r.cols.posZ))];
    if (nodes.has(id)) errors.push({ where: `${r.part}.nodes`, message: `duplicate node id ${id} (also in ${nodes.get(id)!.part})` });
    if (!pos.every(Number.isFinite)) errors.push({ where: `${r.part}.nodes`, message: `node ${id} has a non-numeric position` });
    nodes.set(id, {
      id,
      pos,
      mass: num(r.props.nodeWeight, BEAMNG_DEFAULTS.nodeWeight),
      collision: r.props.collision !== false,
      selfCollision: r.props.selfCollision === true,
      friction: num(r.props.frictionCoef, 1),
      groups: asList(r.props.group),
      engineGroups: asList(r.props.engineGroup),
      part: r.part
    });
  }

  const beams: LBeam[] = [];
  const beamOf = (r: { part: string; cols: Record<string, unknown>; props: Props }, section: LBeam['section']): LBeam => {
    const p = r.props;
    const kindRaw = String(p.beamType ?? '|NORMAL').replace('|', '').toUpperCase();
    const kind = (section === 'hydros' ? 'HYDRO' : kindRaw) as BeamKind;
    const c = num(p.beamDamp, BEAMNG_DEFAULTS.beamDamp);
    const limitC = num(p.beamLimitDamp, 0);
    return {
      a: String(r.cols.id1),
      b: String(r.cols.id2),
      part: r.part,
      section,
      kind,
      k: num(p.beamSpring, BEAMNG_DEFAULTS.beamSpring),
      c,
      cRebound: num(p.beamDampRebound, c),
      deform: num(p.beamDeform, BEAMNG_DEFAULTS.beamDeform),
      strength: num(p.beamStrength, BEAMNG_DEFAULTS.beamStrength),
      precompression: num(p.beamPrecompression, 1),
      precompressionRange: typeof p.precompressionRange === 'number' ? p.precompressionRange : undefined,
      longBound: num(p.beamLongBound, 1),
      shortBound: num(p.beamShortBound, 1),
      longBoundRange: typeof p.longBoundRange === 'number' ? p.longBoundRange : undefined,
      shortBoundRange: typeof p.shortBoundRange === 'number' ? p.shortBoundRange : undefined,
      limitK: num(p.beamLimitSpring, 1),
      limitC,
      limitCRebound: num(p.beamLimitDampRebound, limitC),
      boundZone: num(p.boundZone, 1),
      breakGroups: asList(p.breakGroup),
      name: typeof p.name === 'string' ? p.name : undefined,
      optional: p.optional === true,
      factor: typeof p.factor === 'number' ? p.factor : undefined,
      steeringWheelLock: typeof p.steeringWheelLock === 'number' ? p.steeringWheelLock : undefined
    };
  };
  for (const r of tagged('beams')) beams.push(beamOf(r, 'beams'));
  for (const r of tagged('hydros')) beams.push(beamOf(r, 'hydros'));
  // coupler node pairs (same couplerTag) act as one strong breakable beam while latched (the simulator starts closed)
  const coupled = new Map<string, { id: string; part: string; props: Props }[]>();
  for (const r of tagged('nodes')) {
    if (typeof r.props.couplerTag !== 'string') continue;
    const list = coupled.get(r.props.couplerTag) ?? [];
    list.push({ id: String(r.cols.id), part: r.part, props: r.props });
    coupled.set(r.props.couplerTag, list);
  }
  for (const [tag, list] of coupled) {
    if (list.length !== 2) {
      errors.push({ where: 'nodes', message: `couplerTag ${tag} is on ${list.length} nodes (expected a pair)` });
      continue;
    }
    const s = num(list[0].props.couplerStrength, FLT_MAX);
    const bg = list[0].props.breakGroup;
    const cb = beamOf({ part: list[0].part, cols: { id1: list[0].id, id2: list[1].id }, props: { beamSpring: 1501000, beamDamp: 600, beamDeform: s >= FLT_MAX ? FLT_MAX : s * 0.43, beamStrength: s, ...(bg ? { breakGroup: bg } : {}) } }, 'beams');
    cb.coupler = true;
    beams.push(cb);
  }

  const triangles: LTriangle[] = tagged('triangles').map((r) => ({
    a: String(r.cols.id1),
    b: String(r.cols.id2),
    c: String(r.cols.id3),
    part: r.part,
    collidable: r.props.triangleType !== 'NONCOLLIDABLE',
    dragCoef: typeof r.props.dragCoef === 'number' ? r.props.dragCoef : 100,
    ...(typeof r.props.liftCoef === 'number' ? { liftCoef: r.props.liftCoef } : {}),
    ...(typeof r.props.stallAngle === 'number' ? { stallAngle: r.props.stallAngle } : {})
  }));

  const torsionbars: LTorsionbar[] = tagged('torsionbars').map((r) => ({
    ids: [String(r.cols.id1), String(r.cols.id2), String(r.cols.id3), String(r.cols.id4)],
    k: num(r.props.spring, 0),
    c: num(r.props.damp, 0),
    deform: num(r.props.deform, FLT_MAX),
    strength: num(r.props.strength, FLT_MAX),
    part: r.part
  }));

  const rails: LoadedVehicle['rails'] = {};
  for (const name of active) {
    const rt = parts.get(name)!.obj.rails;
    if (!rt || typeof rt !== 'object' || Array.isArray(rt)) continue;
    for (const [rn, rv] of Object.entries(rt as Record<string, Props>)) {
      rails[rn] = { links: asList(rv['links:'] ?? rv.links), looped: rv.looped === true, capped: rv.capped !== false, part: name };
    }
  }
  const slidenodes: LoadedVehicle['slidenodes'] = tagged('slidenodes').map((r) => ({
    node: String(r.cols.nodeID),
    rail: String(r.cols.railName),
    attached: r.cols.attached !== false,
    fixToRail: r.cols.fixToRail !== false,
    tolerance: num(r.cols.tolerance, 0),
    spring: num(r.cols.spring, FLT_MAX),
    strength: num(r.cols.strength, FLT_MAX),
    part: r.part
  }));

  const wheels: LWheel[] = tagged('pressureWheels').map((r) => ({
    name: String(r.cols.name),
    hubGroup: String(r.cols.hubGroup),
    group: String(r.cols.group),
    node1: String(r.cols.node1),
    node2: String(r.cols.node2),
    nodeS: r.cols.nodeS as string | number,
    nodeArm: String(r.cols.nodeArm),
    wheelDir: Number(r.cols.wheelDir),
    props: r.props,
    part: r.part
  }));

  // cameras create a node + beams to up to six nodes
  for (const r of tagged('camerasInternal')) {
    const id = `cam_${String(r.cols.type)}`;
    const pos: Vec3 = [Number(r.cols.x), Number(r.cols.y), Number(r.cols.z)];
    nodes.set(id, { id, pos, mass: num(r.props.nodeWeight, 1), collision: false, selfCollision: false, friction: 1, groups: [], engineGroups: [], part: r.part });
    for (let i = 1; i <= 6; i++) {
      const target = r.cols[`id${i}`];
      if (typeof target !== 'string' || !target) continue;
      beams.push(beamOf({ part: r.part, cols: { id1: id, id2: target }, props: r.props }, 'camera'));
    }
  }

  const devices: LDevice[] = tagged('powertrain').map((r) => ({
    type: String(r.cols.type),
    name: String(r.cols.name),
    input: String(r.cols.inputName),
    index: Number(r.cols.inputIndex),
    props: r.props,
    part: r.part
  }));
  const energyStorage = tagged('energyStorage').map((r) => ({ type: String(r.cols.type), name: String(r.cols.name) }));
  const flexbodies = tagged('flexbodies').map((r) => ({ mesh: String(r.cols.mesh), groups: asList(r.cols['[group]'] ?? r.cols.group), part: r.part, props: r.props }));
  const controllers = tagged('controller').map((r) => String(r.cols.fileName));

  let refNodes: Record<string, string> | null = null;
  const sections: Record<string, Props> = {};
  const glowMap: Record<string, Props> = {};
  const TABLES = new Set(['nodes', 'beams', 'hydros', 'triangles', 'torsionbars', 'slidenodes', 'rails', 'pressureWheels', 'camerasInternal', 'powertrain', 'energyStorage', 'flexbodies', 'controller', 'slots', 'variables', 'refNodes', 'props', 'information', 'slotType', 'glowMap']);
  for (const name of active) {
    const obj = parts.get(name)!.obj;
    const rt = rows(obj.refNodes);
    if (rt?.items.length) {
      refNodes = {};
      for (const [k, v] of Object.entries(rt.items[0].cols)) refNodes[k.replace(/:$/, '')] = String(v);
    }
    if (obj.glowMap && typeof obj.glowMap === 'object') Object.assign(glowMap, obj.glowMap);
    for (const [k, v] of Object.entries(obj)) {
      if (TABLES.has(k) || !v || typeof v !== 'object' || Array.isArray(v)) continue;
      sections[k] = { ...(sections[k] ?? {}), ...evProps(v as Props) };
    }
  }

  for (const e of evErr) errors.push({ where: 'variables', message: e });
  const allParts: Record<string, string> = {};
  for (const [n, p] of parts) allParts[n] = String(p.obj.slotType);
  return { mainPart, activeParts: active, allParts, nodes, beams, triangles, torsionbars, rails, slidenodes, wheels, devices, sections, energyStorage, flexbodies, refNodes, variables, errors, controllers, glowMap };
}

/** Mass of the nodes BeamNG generates for a pressureWheel (2 rings of tyre nodes + 2 rings of hub nodes). */
export function generatedWheelMass(w: LWheel): { tire: number; hub: number } {
  const rays = num(w.props.numRays, 10);
  const hasTire = w.props.hasTire !== false;
  return { tire: hasTire ? 2 * rays * num(w.props.nodeWeight, 0) : 0, hub: 2 * rays * num(w.props.hubNodeWeight, 0) };
}
