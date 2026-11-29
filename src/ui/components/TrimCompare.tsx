import { useEffect, useState } from 'preact/hooks';
import { lapTimeString } from '../../analysis';
import { RATING_IDS } from '../../stats';
import { COMPARE_RATINGS, compareTrims, type TrimFigures } from '../../stats/trim-compare';
import { activeTrimId, trimList } from '../../core/trims';
import { designStore } from '../state/app';
import { useStore } from '../state/store';

const usd = (n: number) => { const r = Math.round(n / 100) * 100; return r >= 1e6 ? `$${(r / 1e6).toFixed(2)}M` : `$${r.toLocaleString('en-US')}`; };
const LABEL: Record<string, string> = { sportiness: 'Sportiness', drivability: 'Drivability', comfort: 'Comfort', safety: 'Safety', economy: 'Economy rating', prestige: 'Prestige', reliability: 'Reliability' };

/** Summary table comparing every trim: performance, lap time, economy, price and key ratings. Shown only when there is more than one trim. */
export function TrimCompare() {
  const rev = useStore(designStore.state, (s) => s.rev);
  const raw = designStore.raw;
  const multi = (raw.trims?.length ?? 0) > 0;
  const [rows, setRows] = useState<TrimFigures[] | null>(null);
  useEffect(() => {
    if (!multi) return setRows(null);
    let live = true;
    const t = setTimeout(() => {
      try {
        if (live) setRows(compareTrims(designStore.raw));
      } catch {
        if (live) setRows([]);
      }
    }, 150);
    return () => { live = false; clearTimeout(t); };
  }, [rev, multi]);
  if (!multi) return null;
  const active = activeTrimId(raw);
  const list = trimList(raw);
  const best = (f: (r: TrimFigures) => number | null | undefined, low: boolean) => {
    const v = (rows ?? []).map(f).filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
    const lo = Math.min(...v), hi = Math.max(...v);
    return v.length > 1 && hi - lo > 1e-9 ? (low ? lo : hi) : undefined;
  };
  const cell = (r: TrimFigures, text: string, v: number | null | undefined, b: number | undefined) => <td key={r.id} class={`${r.id === active ? 'cur' : ''} ${b !== undefined && v === b ? 'best' : ''}`}>{text}</td>;
  const line = (label: string, f: (r: TrimFigures) => number | null | undefined, fmt: (r: TrimFigures) => string, low: boolean) => {
    const b = best(f, low);
    return <tr key={label}><th scope="row">{label}</th>{rows!.map((r) => cell(r, fmt(r), f(r), b))}</tr>;
  };
  return (
    <div data-testid="trim-compare">
      <h3 class="sub">Trims compared</h3>
      {!rows ? <p class="muted">Comparing trims...</p> : rows.length === 0 ? <p class="muted">Comparison unavailable for this design.</p> : (
        <div class="table-scroll">
          <table class="spec-table trim-table">
            <thead><tr><th />{rows.map((r, i) => <th key={r.id} scope="col" class={r.id === active ? 'cur' : ''}>{list[i]?.name ?? r.name}</th>)}</tr></thead>
            <tbody>
              <tr><th scope="row">Engine</th>{rows.map((r) => <td key={r.id} class={`eng ${r.id === active ? 'cur' : ''}`}>{r.engine}</td>)}</tr>
              {line('0-100 km/h', (r) => r.t0to100, (r) => (r.t0to100 ? `${r.t0to100.toFixed(1)} s` : 'n/a'), true)}
              {line('Top speed', (r) => r.topSpeedKmh, (r) => `${Math.round(r.topSpeedKmh)} km/h`, false)}
              {line('Lap time', (r) => r.lapTime, (r) => (r.lapTime ? lapTimeString(r.lapTime) : 'n/a'), true)}
              {line('Economy', (r) => (r.electric ? null : r.consumption), (r) => (r.electric ? `${r.consumption.toFixed(1)} kWh/100 km` : `${r.consumption.toFixed(1)} L/100 km`), true)}
              {line('Price', (r) => r.price, (r) => usd(r.price), true)}
              {line('Mass', (r) => r.massKg, (r) => `${Math.round(r.massKg)} kg`, true)}
              {RATING_IDS.filter((id) => COMPARE_RATINGS.includes(id)).map((id) => line(LABEL[id], (r) => r.ratings[id], (r) => String(r.ratings[id] ?? '-'), false))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
