/**
 * Tyre compounds: one table shared by the wheel build (grip), the handling analysis (load sensitivity, rolling
 * resistance), the Wheels tab notes and the BeamNG export (softness, tread). Pure data.
 * The five original compounds (eco, standard, sport, semislick, slick) keep their old grip and rolling resistance and
 * add nothing (loadSens x1, softness +0), so existing designs export and simulate exactly as before.
 */
export interface TyreCompound {
  id: string;
  label: string;
  /** Peak grip multiplier vs a standard road tyre. */
  grip: number;
  /** Rolling-resistance coefficient. */
  crr: number;
  /** Multiplies the Chassis "tyre load sensitivity": soft racing rubber loses grip faster with load. */
  loadSens: number;
  /** Added to the exported BeamNG softnessCoef (0 for the original compounds). */
  softness: number;
  /** Ability on loose ground (gravel, mud, snow), 0..1. Analysis note only; the simulator drives on tarmac. */
  offroad: number;
  /** Tread coefficient override for the BeamNG export (undefined = the old grip-based rule). */
  treadCoef?: number;
  wear: string;
  temp: string;
}

export const TYRE_COMPOUNDS: TyreCompound[] = [
  { id: 'eco', label: 'Eco / low rolling resistance', grip: 0.9, crr: 0.009, loadSens: 1, softness: 0, offroad: 0.2, wear: 'Long life (60-80 k km).', temp: 'Works from cold; fades above about 90 C.' },
  { id: 'standard', label: 'Standard', grip: 1, crr: 0.012, loadSens: 1, softness: 0, offroad: 0.3, wear: 'Typical life (40-50 k km).', temp: 'Works from cold; best 20-80 C.' },
  { id: 'sport', label: 'Sport', grip: 1.12, crr: 0.013, loadSens: 1, softness: 0, offroad: 0.25, wear: 'Shorter life (25-35 k km).', temp: 'Wants some warmth; good to about 100 C.' },
  { id: 'semislick', label: 'Semi-slick', grip: 1.25, crr: 0.015, loadSens: 1, softness: 0, offroad: 0.1, wear: 'Short life (8-15 k km), wears fast on track.', temp: 'Needs 60-100 C; poor when cold or wet.' },
  { id: 'slick', label: 'Racing slick', grip: 1.4, crr: 0.017, loadSens: 1, softness: 0, offroad: 0, wear: 'Very short life (a few hundred km).', temp: 'Needs 80-110 C to work; useless cold or wet.' },
  { id: 'hard', label: 'Hard (long-life track)', grip: 0.96, crr: 0.010, loadSens: 0.85, softness: -0.08, offroad: 0.25, wear: 'Very long life, hardly wears.', temp: 'Slow to warm up; stable from 50 to 120 C.' },
  { id: 'medium', label: 'Medium', grip: 1.06, crr: 0.013, loadSens: 1.05, softness: 0, offroad: 0.2, wear: 'Moderate wear, a balanced stint tyre.', temp: 'Best 70-100 C, forgiving window.' },
  { id: 'soft', label: 'Soft (qualifying)', grip: 1.17, crr: 0.014, loadSens: 1.2, softness: 0.1, offroad: 0.1, wear: 'Wears quickly, grip falls off after a few laps.', temp: 'Warms fast, overheats above about 105 C.' },
  { id: 'allseason', label: 'All-season', grip: 0.95, crr: 0.0125, loadSens: 0.9, softness: -0.04, offroad: 0.45, treadCoef: 0.7, wear: 'Long life (50-60 k km).', temp: 'Wide window, good down to freezing and in rain.' },
  { id: 'offroad', label: 'Off-road / all-terrain', grip: 0.88, crr: 0.016, loadSens: 0.8, softness: -0.05, offroad: 1, treadCoef: 0.95, wear: 'Long life; chunky tread wears evenly.', temp: 'Tolerant of temperature; loud and draggy on tarmac.' }
];

export const TYRE_COMPOUND_BY_ID: Record<string, TyreCompound> = Object.fromEntries(TYRE_COMPOUNDS.map((c) => [c.id, c]));
export const compoundOf = (id: string): TyreCompound => TYRE_COMPOUND_BY_ID[id] ?? TYRE_COMPOUND_BY_ID.standard;
