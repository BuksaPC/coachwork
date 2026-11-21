import type { BodyLine, CarDesign } from '../../core/design';
import { createBodyLine } from '../../body/lines';
import { uniqueId } from './design-ops';

export function addBodyLine(design: CarDesign, preset?: number): { design: CarDesign; id: string } {
  const lines = design.body.lines ?? [];
  const id = uniqueId('line', lines.map((l) => l.id));
  return { id, design: { ...design, body: { ...design.body, lines: [...lines, createBodyLine(id, preset, design)] } } };
}
export function withBodyLine(design: CarDesign, id: string, patch: Partial<Omit<BodyLine, 'id'>>): CarDesign {
  return { ...design, body: { ...design.body, lines: (design.body.lines ?? []).map((l) => l.id === id ? { ...l, ...patch } : l) } };
}
export function moveLinePoint(design: CarDesign, id: string, index: number, uv: [number, number]): CarDesign {
  const line = design.body.lines?.find((l) => l.id === id);
  if (!line || !line.points[index]) return design;
  return withBodyLine(design, id, { points: line.points.map((p, i) => i === index ? [Math.min(1, Math.max(0, uv[0])), Math.min(1, Math.max(0, uv[1]))] : p) });
}
