import { describe, expect, it } from 'vitest';
import { renderPreviewRgb } from '../src/export/preview';
import { createDefaultDesign } from '../src/core/pipeline';
import type { MeshData } from '../src/core/mesh';

function plate(y: number, columns: number, rows: number, material: MeshData['material']): MeshData {
  const p: number[] = [], ix: number[] = [];
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= columns; i++) p.push(-1 + 2 * i / columns, y, -0.5 + j / rows);
  for (let j = 0; j < rows; j++) for (let i = 0; i < columns; i++) {
    const a = j * (columns + 1) + i, b = a + 1, c = b + columns + 1, d = c - 1;
    ix.push(a, b, c, a, c, d);
  }
  return { name: material, material, part: 'body', positions: new Float32Array(p), indices: new Uint32Array(ix) };
}

describe('blueprint preview depth', () => {
  it('keeps a grille backing in front of a more densely tessellated body', () => {
    const d = createDefaultDesign('hatchback');
    d.body.blueprint = { enabled: true, curves: [] };
    const meshes = [plate(0, 24, 8, 'paint'), plate(-0.005, 1, 1, 'trim_black')];
    const render = () => renderPreviewRgb(meshes, d.paint, 240, 160, [0.75, -1, 0.3], d);
    const exact = render();
    d.body.blueprint.enabled = false;
    const legacy = render();
    delete d.body.blueprint;
    // Disabled blueprint / no blueprint retains the historical export rendering.
    expect(render()).toEqual(legacy);
    const redCentre = (rgb: Uint8Array) => {
      let n = 0;
      for (let y = 64; y < 96; y++) for (let x = 85; x < 155; x++) {
        const k = (y * 240 + x) * 3;
        if (rgb[k] > 60 && rgb[k] > rgb[k + 1] * 1.4 && rgb[k] > rgb[k + 2] * 1.4) n++;
      }
      return n;
    };
    expect(redCentre(legacy)).toBeGreaterThan(50);
    expect(redCentre(exact)).toBe(0);
  });
});
