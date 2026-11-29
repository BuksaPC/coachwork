import { useMemo } from 'preact/hooks';
import type { CarDesign } from '../../core/design';
import { engineDetails } from '../../engine/sim';
import { computeStats, formatHours, normalizeQuality, qv, QUALITY_MAX, QUALITY_MIN, SECTIONS, SECTION_LABEL, type CarStats, type Rating, type Section, type StatsCar } from '../../stats';
import { designStore } from '../state/app';
import type { Analysis } from '../../analysis/types';

const round100 = (n: number) => Math.round(n / 100) * 100;
const usd = (n: number) => {
  const r = round100(n);
  return r >= 1e6 ? `$${(r / 1e6).toFixed(2)}M` : r >= 10000 ? `$${Math.round(r / 1000)}k` : `$${r.toLocaleString('en-US')}`;
};
const tip = (r: Rating) =>
  `${r.label} ${r.value}/100: weighted mean of these inputs\n` +
  r.components.map((c) => `- ${c.label}: ${c.value} (${Math.round(c.score * 100)}%, weight ${c.weight})`).join('\n') +
  (r.qualityDelta ? `\nQuality sliders: ${r.qualityDelta > 0 ? '+' : ''}${r.qualityDelta.toFixed(1)} pts` : '');

export function useStats(car: StatsCar | null, a: Analysis | null, design: CarDesign): CarStats | null {
  const variant = design.engines.find((v) => v.id === design.activeEngine) ?? design.engines[0];
  const emissions = useMemo(() => {
    try {
      return variant && variant.values['type'] !== 'electric' ? engineDetails(variant.values).emissionsIndex : undefined;
    } catch {
      return undefined;
    }
  }, [variant?.values]);
  return useMemo(() => {
    if (!car || !a) return null;
    try {
      return computeStats(car, a, emissions);
    } catch {
      return null;
    }
  }, [car, a, emissions]);
}

function withQuality(d: CarDesign, q: Record<string, number>): CarDesign {
  const next = normalizeQuality(q);
  const out = { ...d };
  if (Object.keys(next).length) out.quality = next;
  else delete out.quality;
  return out;
}

export function StatsPanel({ stats, design }: { stats: CarStats; design: CarDesign }) {
  const e = stats.economy,
    c = stats.cost;
  const hasQ = SECTIONS.some((s) => qv(design.quality, s) !== 0);
  const set = (s: Section, v: number) => designStore.update((d) => withQuality(d, { ...d.quality, [s]: v }), `quality.${s}`);
  return (
    <div class="summary-grid stats-panel" data-testid="stats-panel">
      <div>
        <h3 class="sub">Ratings</h3>
        <div class="ratings" data-testid="ratings">
          {stats.ratings.map((r) => (
            <div class="rating" key={r.id} title={tip(r)} tabIndex={0} data-testid={`rating-${r.id}`} aria-label={tip(r).replace(/\n/g, '. ')}>
              <span class="rating-name">{r.label}</span>
              <span class="rating-bar"><i style={{ width: `${r.value}%` }} /></span>
              <span class="mono rating-val">{r.value}</span>
            </div>
          ))}
        </div>
        <p class="muted">Hover a rating to see the inputs behind it.</p>
      </div>
      <div>
        <h3 class="sub">Economy, cost and price</h3>
        <table class="spec-table" data-testid="economy-table">
          <tbody>
            {e.electric ? (
              <>
                <tr><th scope="row">Energy use</th><td>{e.kwh100.toFixed(1)} kWh/100 km (WLTP-like {e.wltp.kwh100.toFixed(1)}, highway {e.highway.kwh100.toFixed(1)})</td></tr>
                <tr><th scope="row">Range</th><td>{Math.round(e.rangeKm)} km</td></tr>
                <tr><th scope="row">CO2</th><td>0 g/km tailpipe, {Math.round(e.co2Lifecycle)} g/km on a 250 g/kWh grid</td></tr>
              </>
            ) : (
              <>
                <tr><th scope="row">Fuel use</th><td>{e.l100.toFixed(1)} L/100 km, {e.mpg.toFixed(0)} mpg (WLTP-like {e.wltp.l100.toFixed(1)}, highway {e.highway.l100.toFixed(1)})</td></tr>
                <tr><th scope="row">Range</th><td>{Math.round(e.rangeKm)} km on a full tank</td></tr>
                <tr><th scope="row">CO2</th><td>{Math.round(e.co2)} g/km</td></tr>
              </>
            )}
            <tr><th scope="row">Price estimate</th><td data-testid="price">{usd(c.price)} (unit cost {usd(c.unitCost)}, margin x{c.margin.toFixed(2)})</td></tr>
            <tr><th scope="row">Engineering</th><td>{formatHours(c.engineeringHours)}, about {Math.round(c.developmentMonths)} months for 500 engineers</td></tr>
            <tr><th scope="row">Cost by section</th><td class="cost-sections">{SECTIONS.map((s) => <span key={s}>{SECTION_LABEL[s]} <b class="mono">{usd(c.sections[s].total)}</b></span>)}</td></tr>
          </tbody>
        </table>
      </div>
      <div>
        <h3 class="sub">Quality {hasQ && <button class="btn" onClick={() => designStore.update((d) => withQuality(d, {}))}>Reset</button>}</h3>
        <div class="quality" data-testid="quality-sliders">
          {SECTIONS.map((s) => {
            const v = qv(design.quality, s);
            return (
              <label key={s} title={`${SECTION_LABEL[s]} quality ${v > 0 ? '+' : ''}${v}: cost x${Math.exp(0.022 * v).toFixed(2)}, engineering time x${Math.exp(0.035 * v).toFixed(2)}. Higher quality raises reliability and nudges comfort and performance; lower saves money and time. Section cost ${usd(c.sections[s].total)}.`}>
                <span>{SECTION_LABEL[s]}</span>
                <input type="range" min={QUALITY_MIN} max={QUALITY_MAX} step={1} value={v} data-testid={`quality-${s}`} onInput={(ev) => set(s, Number((ev.target as HTMLInputElement).value))} />
                <span class="mono qval">{v > 0 ? '+' : ''}{v}</span>
              </label>
            );
          })}
        </div>
        <p class="muted">Trades cost and engineering time against reliability and small comfort and performance effects. 0 leaves the design unchanged.</p>
      </div>
    </div>
  );
}
