/** Editable paint data; deliberately independent of DOM, three.js and texture resolution. */
import type { CarDesign } from '../core/design';
export const FINISHES = ['solid', 'gloss', 'metallic', 'pearl', 'matte', 'satin', 'chrome', 'carbon'] as const;
export type PaintFinish = typeof FINISHES[number];
export interface PartPaint {
  color: string;
  finish: PaintFinish;
}
export type PaintPoint = [
  number,
  number
];
export interface PaintLayer {
  id: string;
  target: string;
  kind: 'brush' | 'eraser' | 'line' | 'fill' | 'text' | 'image';
  color: string;
  opacity: number;
  size: number; // fraction of the panel chart, not pixels
  hardness: number;
  points: PaintPoint[];
  rotation: number;
  scale: [
    number,
    number
  ];
  mirror: boolean;
  text?: string;
  image?: {
    source: string;
    width: number;
    height: number;
    rgba: number[];
  };
}
export interface PaintArtwork {
  layers: PaintLayer[];
}
const finite = (v: unknown, d: number, min: number, max: number) => typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : d;
const color = (v: unknown) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : '#ffffff';
export function normalizePartPaint(raw: unknown): Record<string, PartPaint> {
  const out: Record<string, PartPaint> = {};
  if (!raw || typeof raw !== 'object')
    return out;
  for (const [id, p] of Object.entries(raw).slice(0, 256)) {
    if (['__proto__', 'constructor', 'prototype'].includes(id) || !/^[a-zA-Z0-9_]{1,100}$/.test(id) || !p || typeof p !== 'object')
      continue;
    out[id] = { color: color(p.color), finish: FINISHES.includes(p.finish) ? p.finish : 'metallic' };
  }
  return out;
}
export function normalizeArtwork(raw: unknown): PaintArtwork {
  const layers = (raw as PaintArtwork | null)?.layers;
  if (!Array.isArray(layers))
    return { layers: [] };
  return { layers: layers.slice(0, 1000).flatMap((l): PaintLayer[] => {
      if (!l || !/^[a-zA-Z0-9_]{1,100}$/.test(l.target) || !['brush', 'eraser', 'line', 'fill', 'text', 'image'].includes(l.kind))
        return [];
      const image = l.image;
      const validImage = image && Number.isInteger(image.width) && Number.isInteger(image.height) && image.width > 0 && image.height > 0 && image.width <= 1024 && image.height <= 1024 && Array.isArray(image.rgba) && image.rgba.length === image.width * image.height * 4 && typeof image.source === 'string' && image.source.length <= 7 * 1024 * 1024 && /^data:image\/(png|svg\+xml)[;,]/.test(image.source);
      if (l.kind === 'image' && !validImage)
        return [];
      return [{ id: String(l.id).slice(0, 100), target: l.target, kind: l.kind, color: color(l.color),
          opacity: finite(l.opacity, 1, 0, 1), size: finite(l.size, .04, .001, 1), hardness: finite(l.hardness, .8, 0, 1),
          points: Array.isArray(l.points) ? l.points.slice(0, 20000).filter(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)).map(p => [finite(p[0], .5, 0, 1), finite(p[1], .5, 0, 1)]) : [],
          rotation: finite(l.rotation, 0, -360, 360), scale: [finite(l.scale?.[0], .3, .001, 2), finite(l.scale?.[1], .15, .001, 2)],
          mirror: l.mirror === true, ...(typeof l.text === 'string' ? { text: l.text.slice(0, 80) } : {}),
          ...(validImage ? { image: { ...image, rgba: image.rgba.map(v => Math.round(finite(v, 0, 0, 255))) } } : {}) }];
    }) };
}
export function similarPaintTargets(target: string, targets: string[]): string[] {
  if (target.startsWith('fixture_'))
    return [target]; // fixture type grouping is resolved by the UI
  const family = target.replace(/_(FL|FR|RL|RR|L|R)$/, '');
  return targets.filter(t => t.replace(/_(FL|FR|RL|RR|L|R)$/, '') === family);
}
export function setPartPaint(d: CarDesign, targets: string[], paint?: PartPaint): CarDesign {
  const partPaint = { ...d.partPaint };
  for (const target of targets) {
    if (paint)
      partPaint[target] = paint;
    else
      delete partPaint[target];
  }
  return { ...d, partPaint };
}
