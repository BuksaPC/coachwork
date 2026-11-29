/** Automation-style quality sliders: per section, -15..+15, default 0 (no change). See docs/stats.md. */
export const SECTIONS = ['body', 'chassis', 'engine', 'drivetrain', 'suspension', 'interior', 'fixtures'] as const;
export type Section = (typeof SECTIONS)[number];
export type Quality = Partial<Record<Section, number>>;

export const SECTION_LABEL: Record<Section, string> = {
  body: 'Body', chassis: 'Chassis', engine: 'Engine', drivetrain: 'Drivetrain', suspension: 'Suspension', interior: 'Interior', fixtures: 'Fixtures'
};
export const QUALITY_MIN = -15;
export const QUALITY_MAX = 15;

/** Clamped, rounded slider value; anything unusable is 0. */
export const qv = (q: Quality | undefined, s: Section): number => {
  const x = q?.[s];
  return typeof x === 'number' && Number.isFinite(x) ? Math.max(QUALITY_MIN, Math.min(QUALITY_MAX, Math.round(x))) : 0;
};

/** Material and manufacturing cost multiplier: +15 is about +39 %, -15 about -28 %. */
export const costFactor = (q: number) => Math.exp(0.022 * q);
/** Engineering time multiplier: +15 is about +69 %, -15 about -41 %. */
export const engFactor = (q: number) => Math.exp(0.035 * q);
/** Reliability points (0-100 scale) per slider step for the section's own contribution. */
export const RELIABILITY_PER_STEP = 0.9;
/** Share of the reliability rating that each section's quality moves. */
export const RELIABILITY_WEIGHT: Record<Section, number> = { body: 0.1, chassis: 0.1, engine: 0.3, drivetrain: 0.2, suspension: 0.1, interior: 0.1, fixtures: 0.1 };

export function normalizeQuality(raw: unknown): Quality {
  const out: Quality = {};
  if (raw && typeof raw === 'object') for (const s of SECTIONS) {
    const v = qv(raw as Quality, s);
    if (v !== 0) out[s] = v;
  }
  return out;
}
