/**
 * Era styles: 1970s / 1990s / modern. Each sets creases, corner radii, glass angles and part styles together, on top of
 * whatever body preset is loaded. Deltas ('rel') are measured from the body preset's own values, so re-applying an era
 * (or choosing "Preset") never accumulates, and the same era works on every body type.
 */
import type { CarDesign, Values } from '../core/design';
import { bodyParamDefs, bodyPreset } from './params';

export const ERA_STYLES = ['none', '70s', '90s', 'modern'] as const;
export type EraStyle = (typeof ERA_STYLES)[number];

export interface EraDef {
  id: EraStyle;
  label: string;
  /** Absolute body values. */
  set: Values;
  /** Added to the body preset's value (then clamped to the param's hard range). */
  rel: Record<string, number>;
  /** Wheel part styles (never sizes). */
  wheels: Values;
}

export const ERA_DEFS: EraDef[] = [
  { id: 'none', label: 'Preset', set: {}, rel: {}, wheels: {} },
  {
    id: '70s', label: '1970s: flat panels, tall upright glass, hubcaps',
    set: {
      'details.creaseSharpness': 1.3, 'sides.shoulderSharpness': 2.0, 'sides.charSharpness': 2.4, 'arches.lipSharpness': 3.0,
      'details.cornerFront': 0.16, 'details.cornerRear': 0.14, 'details.edgeTop': 0.04, 'details.edgeTopRear': 0.04,
      'arches.shape': 'square', 'cabin.sideGlassCurve': 0.004, 'cabin.windscreenCurve': 0.006, 'layout.lowerTrim': true
    },
    rel: { 'cabin.windscreenAngle': 6, 'cabin.tumblehome': -7, 'rear.windowAngle': 6, 'cabin.glassHeight': 0.03 },
    wheels: { 'rim.style': 'steel_hubcap', 'rim.finish': 'rim' }
  },
  {
    id: '90s', label: '1990s: soft rounded bodies, raked glass',
    set: {
      'details.creaseSharpness': 0.5, 'sides.shoulderSharpness': 0.6, 'sides.charSharpness': 0.6, 'arches.lipSharpness': 1.2,
      'details.cornerFront': 0.6, 'details.cornerRear': 0.45, 'details.edgeTop': 0.2, 'details.edgeTopRear': 0.2,
      'arches.shape': 'round', 'cabin.sideGlassCurve': 0.025, 'cabin.windscreenCurve': 0.04, 'layout.lowerTrim': true
    },
    rel: { 'cabin.windscreenAngle': -4, 'cabin.tumblehome': 5, 'rear.windowAngle': -3 },
    wheels: { 'rim.style': 'fivespoke' }
  },
  {
    id: 'modern', label: 'Modern: crisp creases, low raked glass, big wheels',
    set: {
      'details.creaseSharpness': 1.6, 'sides.shoulderSharpness': 2.2, 'sides.charSharpness': 3.0, 'arches.lipSharpness': 3.2,
      'nose.fenderSharpness': 2, 'details.cornerFront': 0.3, 'details.cornerRear': 0.2, 'details.edgeTop': 0.06,
      'details.edgeTopRear': 0.06, 'arches.shape': 'round', 'cabin.sideGlassCurve': 0.01, 'cabin.windscreenCurve': 0.015
    },
    rel: { 'cabin.windscreenAngle': -2, 'cabin.tumblehome': 3, 'cabin.glassHeight': -0.03 },
    wheels: { 'rim.style': 'multispoke' }
  }
];

export const eraOf = (design: CarDesign): EraStyle => {
  const e = design.body.values['style.era'];
  return (ERA_STYLES as readonly string[]).includes(e as string) ? (e as EraStyle) : 'none';
};

/** Applies an era style over the design's body preset. Other edits (sizes, fixtures, sculpt) are kept. */
export function applyEraStyle(design: CarDesign, era: EraStyle): CarDesign {
  const def = ERA_DEFS.find((e) => e.id === era);
  if (!def) return design;
  const base = bodyPreset(design.body.template);
  // Undo the previous era first (restore every param any era touches to the preset), then apply the new one.
  const touched = new Set<string>(ERA_DEFS.flatMap((e) => [...Object.keys(e.set), ...Object.keys(e.rel)]));
  const values: Values = { ...design.body.values };
  for (const k of touched) if (k in base) values[k] = base[k];
  Object.assign(values, def.set);
  for (const [k, delta] of Object.entries(def.rel)) {
    const p = bodyParamDefs.find((d) => d.id === k);
    const cur = typeof base[k] === 'number' ? (base[k] as number) : 0;
    let x = cur + delta;
    if (p && p.kind === 'number') x = Math.min(p.max, Math.max(p.min, x));
    values[k] = x;
  }
  values['style.era'] = era;
  const wheels = era === 'none' ? design.wheels : { ...design.wheels, ...def.wheels };
  return { ...design, body: { ...design.body, values }, wheels };
}
