/** Paint / material looks: sliders for colours and finishes, and PBR values for every MaterialId. */
import type { PartPaint } from './paint-design';
import type { MaterialLook } from '../core/contracts';
import type { Values } from '../core/design';
import type { MaterialId } from '../core/mesh';
import type { ParamDef } from '../core/params';

export const paintParamDefs: ParamDef[] = [
  { id: 'paint.color', label: 'Body colour', group: 'Paint', kind: 'color', default: '#9b1c1f' },
  { id: 'paint.secondaryColor', label: 'Secondary colour', group: 'Paint', kind: 'color', default: '#1b1d20', help: 'Roof / two-tone / stripe colour (material paint2)' },
  {
    id: 'paint.finish',
    label: 'Finish',
    group: 'Paint',
    kind: 'choice',
    default: 'metallic',
    options: [
      { value: 'solid', label: 'Solid' },
      { value: 'gloss', label: 'Gloss (legacy solid)' },
      { value: 'metallic', label: 'Metallic' },
      { value: 'pearl', label: 'Pearl' },
      { value: 'matte', label: 'Matte' },
      { value: 'satin', label: 'Satin' },
      { value: 'carbon', label: 'Carbon' },
      { value: 'chrome', label: 'Chrome' }
    ]
  },
  {
    id: 'paint.trim',
    label: 'Exterior trim',
    group: 'Paint',
    kind: 'choice',
    default: 'chrome',
    help: 'Finish of chrome trim parts: bright chrome, blacked-out, or body colour.',
    options: [
      { value: 'chrome', label: 'Chrome' },
      { value: 'black', label: 'Black' },
      { value: 'body', label: 'Body colour' }
    ]
  },
  { id: 'paint.aoQuality', label: 'AO bake quality', group: 'Export materials', kind: 'choice', default: 'standard', options: [{ value: 'off', label: 'Off' }, { value: 'standard', label: 'Standard · 8 rays' }, { value: 'high', label: 'High · 24 rays' }] },
  { id: 'paint.grime', label: 'Road grime', group: 'Export materials', kind: 'number', default: 0, min: 0, max: 1, step: 0.05 },
  { id: 'paint.rimColor', label: 'Rim colour', group: 'Paint', kind: 'color', default: '#b8bcc4' },
  { id: 'paint.caliperColor', label: 'Brake caliper colour', group: 'Paint', kind: 'color', default: '#d4161b' },
  { id: 'paint.interiorColor', label: 'Dash / trim colour', group: 'Interior colour', kind: 'color', default: '#25272b' },
  { id: 'paint.seatColor', label: 'Upholstery colour', group: 'Interior colour', kind: 'color', default: '#3b2a22' },
  {
    id: 'paint.glassTint',
    label: 'Glass tint',
    group: 'Glass & lenses',
    kind: 'choice',
    default: 'light',
    options: [
      { value: 'clear', label: 'Clear' },
      { value: 'light', label: 'Light green' },
      { value: 'grey', label: 'Grey' },
      { value: 'blue', label: 'Blue' },
      { value: 'dark', label: 'Privacy dark' }
    ]
  },
  {
    id: 'paint.headLens',
    label: 'Headlight lens',
    group: 'Glass & lenses',
    kind: 'choice',
    default: 'clear',
    options: [
      { value: 'clear', label: 'Clear white' },
      { value: 'blue', label: 'Cool blue-white' },
      { value: 'yellow', label: 'Selective yellow' }
    ]
  },
  {
    id: 'paint.tailLens',
    label: 'Taillight lens',
    group: 'Glass & lenses',
    kind: 'choice',
    default: 'red',
    options: [
      { value: 'red', label: 'Red' },
      { value: 'dark', label: 'Dark red' },
      { value: 'smoked', label: 'Smoked' }
    ]
  }
];

export function hexToRgb(hex: unknown, fallback: [number, number, number] = [0.5, 0.5, 0.5]): [number, number, number] {
  if (typeof hex !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(hex)) return fallback;
  return [parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255];
}

const s = (p: Values, id: string, d: string): string => (typeof p[id] === 'string' ? (p[id] as string) : d);
const mixW = (c: [number, number, number], t: number): [number, number, number] => [c[0] + (1 - c[0]) * t, c[1] + (1 - c[1]) * t, c[2] + (1 - c[2]) * t];

export function paintLook(color: [number, number, number], finish: string): MaterialLook {
  switch (finish) {
    case 'solid':
    case 'gloss':
      return { color, metalness: 0.05, roughness: 0.22, opacity: 1, clearcoat: 1, clearcoatRoughness: 0.06 };
    case 'pearl':
      return { color: mixW(color, 0.18), metalness: 0.55, roughness: 0.2, opacity: 1, clearcoat: 1, clearcoatRoughness: 0.045 };
    case 'carbon':
      return { color: [0.045, 0.047, 0.055], metalness: 0.35, roughness: 0.28, opacity: 1, clearcoat: 1 };
    case 'satin':
      return { color, metalness: 0.05, roughness: 0.5, opacity: 1, clearcoat: 0.25, clearcoatRoughness: 0.22 };
    case 'matte':
      return { color, metalness: 0.02, roughness: 0.85, opacity: 1, clearcoat: 0 };
    case 'chrome':
      return { color: mixW(color, 0.55), metalness: 1, roughness: 0.05, opacity: 1, clearcoat: 0 };
    default:
      return { color, metalness: 0.75, roughness: 0.3, opacity: 1, clearcoat: 1, clearcoatRoughness: 0.07 };
  }
}

export function materialLook(id: MaterialId, paint: Values, overrides?: Record<string, PartPaint>): MaterialLook {
  // optical smoked cover (lamps, sensors, roof panel): always dark-tinted, independent of the cabin glass tint
  if (id === 'glass_tinted_optical') return { color: [0.035, 0.03, 0.035], metalness: 0, roughness: 0.04, opacity: 0.55, clearcoat: 1 };
  if (id === 'glass_optical') return materialLook('glass', paint);
  if (id.startsWith('paintpart_') || id.startsWith('paintpart2_')) {
    const secondary = id.startsWith('paintpart2_'), trim = id.startsWith('paintpart_trim_');
    const p = overrides?.[id.slice(trim ? 15 : secondary ? 11 : 10)];
    if(trim && !p) return materialLook('trim_black',paint);
    return paintLook(hexToRgb(p?.color ?? paint[secondary ? 'paint.secondaryColor' : 'paint.color'], [0.6, 0.1, 0.1]), p?.finish ?? s(paint, 'paint.finish', 'metallic'));
  }
  const body = hexToRgb(paint['paint.color'], [0.6, 0.1, 0.1]);
  if (/_[LR]$/.test(id)) return materialLook(id.replace(/_[LR]$/, '') as MaterialId, paint);
  switch (id) {
    case 'paint':
      return paintLook(body, s(paint, 'paint.finish', 'metallic'));
    case 'paint2':
      return paintLook(hexToRgb(paint['paint.secondaryColor'], [0.1, 0.1, 0.12]), s(paint, 'paint.finish', 'metallic'));
    case 'trim_chrome': {
      const t = s(paint, 'paint.trim', 'chrome');
      if (t === 'black') return { color: [0.025, 0.025, 0.027], metalness: 0, roughness: 0.42, opacity: 1 };
      if (t === 'body') return paintLook(body, s(paint, 'paint.finish', 'metallic'));
      return { color: [0.86, 0.87, 0.9], metalness: 1, roughness: 0.065, opacity: 1 };
    }
    case 'trim_black':
      return { color: [0.03, 0.03, 0.033], metalness: 0, roughness: 0.58, opacity: 1 };
    case 'carbon':
      return { color: [0.045, 0.047, 0.055], metalness: 0.35, roughness: 0.28, opacity: 1, clearcoat: 1 };
    case 'glass_clear':
      return { color: [0.78, 0.84, 0.86], metalness: 0, roughness: 0.035, opacity: 0.1, clearcoat: 1 };
    case 'glass':
    case 'glass_tinted': {
      const tint = s(paint, 'paint.glassTint', 'light');
      const tints: Record<string, [[number, number, number], number]> = {
        clear: [[0.78, 0.84, 0.86], 0.12],
        light: [[0.45, 0.58, 0.55], 0.22],
        grey: [[0.22, 0.24, 0.26], 0.3],
        blue: [[0.2, 0.32, 0.5], 0.3],
        dark: [[0.04, 0.045, 0.05], 0.55]
      };
      const [c, a] = tints[tint] ?? tints.light;
      if (id === 'glass_tinted') return { color: [c[0] * 0.5, c[1] * 0.5, c[2] * 0.5], metalness: 0, roughness: 0.04, opacity: Math.min(0.85, a + 0.3) };
      return { color: c, metalness: 0, roughness: 0.04, opacity: a, clearcoat: 1 };
    }
    case 'light_fog':
    case 'light_head': {
      const l = s(paint, 'paint.headLens', 'clear');
      const c: [number, number, number] = l === 'blue' ? [0.8, 0.9, 1] : l === 'yellow' ? [1, 0.85, 0.35] : [0.96, 0.97, 1];
      return { color: c, metalness: 0, roughness: 0.05, opacity: 0.85, clearcoat: 1, emissive: [c[0] * 0.9, c[1] * 0.9, c[2] * 0.9] };
    }
    case 'light_brake':
    case 'light_tail': {
      const l = s(paint, 'paint.tailLens', 'red');
      if (l === 'smoked') return { color: [0.25, 0.04, 0.04], metalness: 0, roughness: 0.06, opacity: 0.92, clearcoat: 1, emissive: [0.7, 0.03, 0.03] };
      if (l === 'dark') return { color: [0.5, 0.03, 0.04], metalness: 0, roughness: 0.06, opacity: 0.95, clearcoat: 1, emissive: [0.85, 0.04, 0.04] };
      return { color: [0.85, 0.05, 0.06], metalness: 0, roughness: 0.06, opacity: 0.95, clearcoat: 1, emissive: [1, 0.06, 0.06] };
    }
    case 'light_indicator':
      return { color: [1, 0.55, 0.05], metalness: 0, roughness: 0.08, opacity: 0.95, clearcoat: 1, emissive: [1, 0.5, 0.02] };
    case 'light_reverse':
      return { color: [0.95, 0.95, 0.95], metalness: 0, roughness: 0.08, opacity: 0.95, clearcoat: 1, emissive: [0.95, 0.95, 1] };
    case 'rubber_tire':
      return { color: [0.028, 0.029, 0.032], metalness: 0, roughness: 0.86, opacity: 1 };
    case 'rubber':
      return { color: [0.025, 0.025, 0.027], metalness: 0, roughness: 0.92, opacity: 1 };
    case 'rim':
      return { color: hexToRgb(paint['paint.rimColor'], [0.72, 0.74, 0.77]), metalness: 0.95, roughness: 0.25, opacity: 1 };
    case 'brake_disc':
      return { color: [0.5, 0.5, 0.52], metalness: 0.9, roughness: 0.4, opacity: 1 };
    case 'brake_caliper':
      return { color: hexToRgb(paint['paint.caliperColor'], [0.8, 0.08, 0.08]), metalness: 0.2, roughness: 0.3, opacity: 1, clearcoat: 1 };
    case 'engine_block':
      return { color: [0.34, 0.35, 0.37], metalness: 0.8, roughness: 0.55, opacity: 1 };
    case 'engine_head':
      return { color: [0.5, 0.52, 0.55], metalness: 0.85, roughness: 0.4, opacity: 1 };
    case 'engine_cover':
      return { color: [0.1, 0.1, 0.11], metalness: 0.2, roughness: 0.5, opacity: 1 };
    case 'metal_bare':
      return { color: [0.62, 0.63, 0.65], metalness: 1, roughness: 0.45, opacity: 1 };
    case 'exhaust':
      return { color: [0.55, 0.52, 0.5], metalness: 1, roughness: 0.3, opacity: 1 };
    case 'interior':
      return { color: hexToRgb(paint['paint.interiorColor'], [0.15, 0.15, 0.17]), metalness: 0, roughness: 0.75, opacity: 1 };
    case 'interior_seat':
      return { color: hexToRgb(paint['paint.seatColor'], [0.23, 0.17, 0.13]), metalness: 0, roughness: 0.65, opacity: 1 };
    case 'plate':
      return { color: [0.93, 0.93, 0.9], metalness: 0, roughness: 0.4, opacity: 1 };
    case 'grille_mesh':
      return { color: [0.04, 0.04, 0.045], metalness: 0.65, roughness: 0.36, opacity: 1 };
    default:
      return { color: [0.5, 0.5, 0.5], metalness: 0.5, roughness: 0.5, opacity: 1 };
  }
}
