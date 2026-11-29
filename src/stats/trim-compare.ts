/** Side-by-side figures for every trim of a design, from the same analysis and stats functions the Summary uses. */
import { analyseCar, simulateLap, TRACKS } from '../analysis';
import { buildCar } from '../core/pipeline';
import type { CarDesign } from '../core/design';
import { resolveTrim, trimList } from '../core/trims';
import { engineDetails } from '../engine/sim';
import { computeStats, type RatingId } from '.';

export interface TrimFigures {
  id: string;
  name: string;
  engine: string;
  t0to100?: number;
  topSpeedKmh: number;
  /** Seconds on the first built-in test track (TRACKS[0]), null if the simulation failed. */
  lapTime: number | null;
  electric: boolean;
  /** L/100 km, or kWh/100 km for an electric trim. */
  consumption: number;
  price: number;
  massKg: number;
  ratings: Partial<Record<RatingId, number>>;
}

export const COMPARE_RATINGS: RatingId[] = ['sportiness', 'drivability', 'comfort', 'safety', 'economy', 'prestige', 'reliability'];

/** `raw` is the stored design (all trims). Builds the preview car of each trim, so it costs one build per trim. */
export function compareTrims(raw: CarDesign, trimId?: string): TrimFigures[] {
  return trimList(raw)
    .filter((t) => trimId === undefined || t.id === trimId)
    .map((t) => {
      const d = resolveTrim(raw, t.id);
      const car = buildCar(d, { quality: 'preview' });
      const a = analyseCar(car);
      const variant = d.engines.find((e) => e.id === d.activeEngine) ?? d.engines[0];
      let emissions: number | undefined;
      try {
        emissions = variant.values['type'] !== 'electric' ? engineDetails(variant.values).emissionsIndex : undefined;
      } catch {
        /* optional */
      }
      const s = computeStats(car, a, emissions);
      let lap: number | null = null;
      try {
        lap = simulateLap(a.input, TRACKS[0]).lapTime;
      } catch {
        /* leave null */
      }
      const ev = s.economy.electric;
      return {
        id: t.id,
        name: t.name,
        engine: variant.name,
        t0to100: a.performance.t0to100,
        topSpeedKmh: a.performance.topSpeed * 3.6,
        lapTime: lap,
        electric: ev,
        consumption: ev ? s.economy.kwh100 : s.economy.l100,
        price: s.cost.price,
        massKg: car.vehicle.massKg,
        ratings: Object.fromEntries(s.ratings.filter((r) => COMPARE_RATINGS.includes(r.id)).map((r) => [r.id, r.value]))
      };
    });
}
