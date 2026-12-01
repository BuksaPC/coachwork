/**
 * Default "blend into the body" settings per fixture type.
 *
 * `conform` is the height (m, local z) over which a part follows the panel; the bend fades out linearly above it, so a
 * large value wraps the whole part around the panel (lamps, vents, badges) while a small value bends only the mounting
 * feet and leaves the rest rigid (wings, racks, bars). `blend` is the default strength (0 = rigid, 1 = full wrap); an
 * instance's own `blend` overrides it. Types not listed keep the type's own `conform` and blend fully.
 */
import type { FixtureInstance } from '../core/design';

export interface BlendDefault {
  conform: number;
  blend: number;
  /** Extra sweep allowed per metre of footprint (m/m) beyond the base 0.08 m: long trims follow big curves, feet do not. */
  reach: number;
}

const wrap = (conform: number): BlendDefault => ({ conform, blend: 1, reach: 0.12 });
const feet = (conform: number, blend = 1): BlendDefault => ({ conform, blend, reach: 0 });

export const BLEND_DEFAULTS: Record<string, BlendDefault> = {
  // surface-mounted: wrap around the panel
  headlight: wrap(0.12), taillight: wrap(0.1), indicator: wrap(0.06), foglight: wrap(0.08), reverselight: wrap(0.06), brakelight3: wrap(0.06),
  door_handle: wrap(0.06), license_plate: wrap(0.05), badge: wrap(0.04), fuel_filler: wrap(0.04), hood_pin: wrap(0.04),
  hood_scoop: wrap(0.12), naca_duct: wrap(0.06), fender_vent: wrap(0.06), louvres: wrap(0.08), window_louvres: wrap(0.08),
  fender_flare: wrap(0.12), side_skirt: wrap(0.1), running_board: wrap(0.06), wind_deflector: wrap(0.06),
  light_strip: wrap(0.06), modern_headlight: wrap(0.12), modern_taillight: wrap(0.1), illum_badge: wrap(0.04), glass_roof: wrap(0.08), grille: wrap(0.25), side_intake: wrap(0.25), bumper: wrap(0.3),
  // free-standing: only the mounting feet / base follow the panel
  spoiler: feet(0.05, 0.7), roof_rack: feet(0.04), roof_rails: feet(0.04), roof_box: feet(0.05), rear_ladder: feet(0.05), spare_wheel: feet(0.05),
  snorkel: feet(0.05), mirror: feet(0.04), antenna: feet(0.03), light_bar: feet(0.03), tow_hook: feet(0.04), exhaust_tip: feet(0.03),
  bull_bar: feet(0.05), nudge_bar: feet(0.04), bumper_guard: feet(0.04), tow_hitch: feet(0.03), mud_flap: feet(0.03), splitter: feet(0.04),
  sensor_pod: feet(0.03), canard: feet(0.03), diffuser: feet(0.04), wiper: feet(0.03), driving_pod: feet(0.04), ditch_light: feet(0.04)
};

/** Default conform depth and blend for a fixture type (falls back to the type's own `conform`). */
export function blendDefault(typeId: string, typeConform = 0): BlendDefault {
  return BLEND_DEFAULTS[typeId] ?? { conform: typeConform, blend: typeConform > 0 ? 1 : 0, reach: 0 };
}

/** The blend actually used for an instance: its own value if set and finite, else the type's default. Always 0..1. */
export function resolveBlend(inst: Pick<FixtureInstance, 'type' | 'blend'>, typeConform = 0): number {
  const b = inst.blend;
  if (typeof b === 'number' && Number.isFinite(b)) return Math.min(1, Math.max(0, b));
  return blendDefault(inst.type, typeConform).blend;
}
