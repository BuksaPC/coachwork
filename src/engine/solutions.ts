/** One-click remedies for feasibility items: the nearest setting value that really clears the finding, found by re-running the model. */
import type { ParamValue } from '../core/params';
import { setEngineValue } from './config';
import { engineFeasibility, type FeasibilityItem } from './feasibility';
import { engineParamDefs } from './params';
import { simulateEngine } from './sim';

type V = Record<string, ParamValue>;
export interface FixAction {
  /** Exact UI label of the setting. */
  setting: string;
  paramId: string;
  value: ParamValue;
  /** Button text, e.g. `Set Compression ratio to 9.5:1`. */
  label: string;
}

const def = (id: string) => engineParamDefs.find((d) => d.id === id)!;
const hasKey = (values: V, key: string): boolean => {
  try { return engineFeasibility(simulateEngine(values), values).some((i) => i.key === key); } catch { return true; }
};

/** Candidate settings per problem, safest-to-most-invasive. `down`/`up` = which way a number must move. */
type Cand = { id: string; dir?: 'down' | 'up'; options?: string[] };
const BOOSTED = (v: V) => String(v['ind.aspiration']) !== 'na';
function candidates(key: string, v: V): Cand[] {
  const cr = Number(v['bottom.compression']);
  const press: Cand[] = [{ id: 'bottom.compression', dir: 'down' }, ...(BOOSTED(v) ? [{ id: 'ind.boost', dir: 'down' } as Cand] : [])];
  // after switching an NA engine to boost, compression is the first thing to give
  const pressOrder = BOOSTED(v) && cr <= 10.5 ? [...press].reverse() : press;
  switch (key) {
    case 'headGasket': return [...pressOrder, { id: 'bottom.gasket', options: ['mls', 'copper'] }, { id: 'bottom.block', options: ['cgi', 'iron'] }];
    case 'detonation':
    case 'detonationRisk': return [...pressOrder, { id: 'fuel.type', options: ['gas100', 'e85'] }, { id: 'ind.waterMeth', options: ['true'] }];
    case 'rodPiston': return [{ id: 'misc.redline', dir: 'down' }, { id: 'bottom.pistons', options: ['forged'] }, { id: 'bottom.rods', options: ['forged', 'titanium'] }, { id: 'bottom.crank', options: ['forged', 'billet'] }];
    case 'valveFloat': return [{ id: 'misc.redline', dir: 'down' }, { id: 'top.springs', options: ['stiff', 'race'] }];
    case 'redline': return [{ id: 'misc.redline', dir: 'down' }, { id: 'bottom.pistons', options: ['forged'] }, { id: 'bottom.crank', options: ['forged', 'billet'] }, { id: 'top.springs', options: ['stiff', 'race'] }];
    case 'pistonSpeed': return [{ id: 'misc.redline', dir: 'down' }, { id: 'bottom.pistons', options: ['forged'] }, { id: 'bottom.crank', options: ['forged', 'billet'] }];
    case 'crankTorsion':
    case 'bearing': return [{ id: 'misc.redline', dir: 'down' }, { id: 'bottom.balance', options: ['true'] }];
    case 'leanMelt': return [{ id: 'fuel.injectorSize', dir: 'up' }, { id: 'fuel.pump', dir: 'up' }];
    case 'oilStarvation': return [{ id: 'misc.lube', options: ['dry'] }];
    case 'overheating': return [{ id: 'misc.cooling', dir: 'up' }, { id: 'misc.radiator', dir: 'up' }];
    case 'turboOverspeed':
    case 'beltSlip': return [{ id: 'ind.boost', dir: 'down' }];
    case 'turboLag': return [{ id: 'ind.turboSize', dir: 'down' }, { id: 'ind.bearing', options: ['ball'] }];
    case 'packCurrent': return [{ id: v.type === 'electric' ? 'electric.voltage' : 'hybrid.voltage', dir: 'up' }];
    default: return [];
  }
}

const fmt = (d: ReturnType<typeof def>, x: number): string => {
  const shown = (d.kind === 'number' && d.displayScale ? x * d.displayScale : x);
  const step = d.kind === 'number' ? d.step * (d.displayScale ?? 1) : 1;
  const dp = step >= 1 ? 0 : step >= 0.1 ? 1 : 2;
  const unit = d.kind === 'number' && d.unit ? d.unit : '';
  return `${shown.toFixed(dp)}${unit === ':1' ? ':1' : unit ? ` ${unit}` : ''}`;
};

/** Nearest number in the `dir` direction at which the problem is gone (grid-rounded to the safe side), or undefined. */
function nearestNumber(key: string, v: V, c: Cand): number | undefined {
  const d = def(c.id);
  if (d.kind !== 'number') return undefined;
  const cur = Number(v[c.id]);
  const down = c.dir === 'down';
  const far = down ? (d.softMin ?? d.min) : (d.softMax ?? d.max);
  if (down ? far >= cur : far <= cur) return undefined;
  const ok = (x: number) => !hasKey(setEngineValue(v, c.id, x) as V, key);
  if (!ok(far)) return undefined;
  let bad = cur, good = far;
  for (let i = 0; i < 9; i++) { const m = (bad + good) / 2; if (ok(m)) good = m; else bad = m; }
  const step = d.step;
  const snap = (x: number) => (down ? Math.floor(x / step + 1e-9) : Math.ceil(x / step - 1e-9)) * step;
  let x = snap(good);
  if (!ok(x)) x = down ? x - step : x + step;
  x = Math.min(d.max, Math.max(d.min, Number(x.toFixed(6))));
  return ok(x) && x !== cur ? x : undefined;
}

/** Up to `max` one-click fixes for a feasibility item; each is verified to clear the item by re-simulating. */
export function fixActions(item: FeasibilityItem, values: V, max = 3): FixAction[] {
  if (!item.key) return [];
  const out: FixAction[] = [];
  for (const c of candidates(item.key, values)) {
    if (out.length >= max) break;
    const d = def(c.id);
    if (c.options) {
      const cur = String(values[c.id]);
      for (const o of c.options) {
        if (o === cur || out.length >= max) continue;
        const value: ParamValue = o === 'true' ? true : o;
        if (d.kind === 'choice' && !d.options.some((x) => x.value === o) && o !== 'true') continue;
        if (hasKey(setEngineValue(values, c.id, value) as V, item.key)) continue;
        const optLabel = d.kind === 'choice' ? d.options.find((x) => x.value === o)?.label : undefined;
        out.push({ setting: d.label, paramId: c.id, value, label: optLabel ? `Fit ${d.label}: ${optLabel}` : `Turn on ${d.label}` });
        break;
      }
      continue;
    }
    const x = nearestNumber(item.key, values, c);
    if (x !== undefined) out.push({ setting: d.label, paramId: c.id, value: x, label: `Set ${d.label} to ${fmt(d, x)}` });
  }
  return out;
}
