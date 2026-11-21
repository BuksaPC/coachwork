/** Non-mirrored panel charts. Surface u/v interpolation survives sculpt/subdivision and panel gaps. */
import type { CarDesign } from '../core/design';
import type { CarLayout } from '../core/contracts';
import type { MeshData } from '../core/mesh';
export const PAINT_CHART_TARGETS = ['body', 'hood', 'roof', 'trunk', 'door_FL', 'door_FR', 'door_RL', 'door_RR', 'bumper_F', 'bumper_R', 'fender_FL', 'fender_FR', 'fender_RL', 'fender_RR', 'pillar_A_L', 'pillar_A_R', 'pillar_B_L', 'pillar_B_R', 'pillar_C_L', 'pillar_C_R', 'pillar_D_L', 'pillar_D_R', 'sill_L', 'sill_R', 'cycle_fender_FL', 'cycle_fender_FR', 'cycle_fender_RL', 'cycle_fender_RR', 'underbody'];
export const ATLAS_GRID = 8;
export const ATLAS_PADDING = .025; // >= 6 export texels at standard quality
export type PaintRect = [
  number,
  number,
  number,
  number
];
export function chartRect(slot: number): PaintRect {
  const pad = ATLAS_PADDING / ATLAS_GRID;
  return [(slot % ATLAS_GRID) / ATLAS_GRID + pad, Math.floor(slot / ATLAS_GRID) / ATLAS_GRID + pad, (1 - 2 * ATLAS_PADDING) / ATLAS_GRID, (1 - 2 * ATLAS_PADDING) / ATLAS_GRID];
}
/** Partition fixed shell and door-frame skin. Physical names/groups and its shared smooth normals are retained. */
function shellTargets(m: MeshData, layout: CarLayout): MeshData[] {
  if (!(m.part === 'body' || m.part.startsWith('door_')) || (!['paint', 'paint2'].includes(m.material) && m.name !== 'body_trim') || !m.uvs)
    return [m];
  const groups = new Map<string, number[]>();
  for (let t = 0; t < m.indices.length; t += 3) {
    const ids = [m.indices[t], m.indices[t + 1], m.indices[t + 2]];
    const y = ids.reduce((s, i) => s + m.positions[i * 3 + 1], 0) / 3;
    const v = ids.reduce((s, i) => s + m.uvs![i * 2 + 1], 0) / 3;
    const side = v < .5 ? 'L' : 'R', w = Math.min(v, 1 - v);
    const cabin = y >= layout.cabin.min[1] && y <= layout.cabin.max[1];
    let target = m.part;
    if (m.part === 'body' && cabin && w > .42)
      target = 'roof';
    else if (cabin && w > .30) {
      const f = (y - layout.cabin.min[1]) / Math.max(.1, layout.cabin.max[1] - layout.cabin.min[1]);
      target = `pillar_${f < .30 ? 'A' : f < .65 ? 'B' : f < .9 ? 'C' : 'D'}_${side}`;
    }
    else if (m.part === 'body' && cabin && w > .12 && w < .22)
      target = `sill_${side}`;
    if (m.name === 'body_trim' && target === 'body')
      target = 'underbody';
    const indices = groups.get(target) ?? [];
    indices.push(...ids);
    groups.set(target, indices);
  }
  return [...groups].map(([target, indices]) => {
    const old = new Map<number, number>(), p: number[] = [], n: number[] = [], uv: number[] = [], ix: number[] = [];
    for (const id of indices) {
      let k = old.get(id);
      if (k === undefined) {
        k = old.size;
        old.set(id, k);
        p.push(...m.positions.subarray(id * 3, id * 3 + 3));
        if (m.normals)
          n.push(...m.normals.subarray(id * 3, id * 3 + 3));
        uv.push(m.uvs![id * 2], m.uvs![id * 2 + 1]);
      }
      ix.push(k);
    }
    return { ...m, name: `${m.name}_paint_${target}`, paintTarget: target, positions: new Float32Array(p), normals: m.normals ? new Float32Array(n) : undefined, uvs: new Float32Array(uv), indices: new Uint32Array(ix) };
  });
}
export function prepareBodyPaint(meshes: MeshData[], layout: CarLayout): MeshData[] {
  const out = meshes.flatMap(m => shellTargets(m, layout)).map(m => (['paint', 'paint2'].includes(m.material) || /^(body_trim|(?:hood|roof|trunk|door_.+|bumper_.+|fender_.+)_trim)$/.test(m.name)) ? { ...m, paintTarget: m.paintTarget ?? m.part } : m);
  const extra = [...new Set(out.map(m => m.paintTarget).filter((t): t is string => !!t && !PAINT_CHART_TARGETS.includes(t)))].sort();
  const targets = [...PAINT_CHART_TARGETS, ...extra];
  if (targets.length > 64)
    throw new Error('Paint atlas supports up to 64 body panel charts');
  for (const target of new Set(out.map(m => m.paintTarget))) {
    if (!target)
      continue;
    const own = out.filter(m => m.paintTarget === target && m.uvs);
    let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
    for (const m of own)
      for (let i = 0; i < m.uvs!.length; i += 2) {
        u0 = Math.min(u0, m.uvs![i]);
        u1 = Math.max(u1, m.uvs![i]);
        v0 = Math.min(v0, m.uvs![i + 1]);
        v1 = Math.max(v1, m.uvs![i + 1]);
      }
    const rect = chartRect(targets.indexOf(target));
    // Fit each chart's aspect using its area-weighted surface metric, not its arbitrary parameter span.
    // This removes the large longitudinal/circumferential stretch of the old whole-car UV rectangle.
    let duLength = 0, dvLength = 0, area = 0;
    for (const m of own)
      for (let t = 0; t < m.indices.length; t += 3) {
        const a = m.indices[t], b = m.indices[t + 1], c = m.indices[t + 2], uv = m.uvs!;
        const du1 = uv[b * 2] - uv[a * 2], dv1 = uv[b * 2 + 1] - uv[a * 2 + 1], du2 = uv[c * 2] - uv[a * 2], dv2 = uv[c * 2 + 1] - uv[a * 2 + 1], det = du1 * dv2 - du2 * dv1;
        if (Math.abs(det) < 1e-12)
          continue;
        const pu: number[] = [], pv: number[] = [];
        for (let j = 0; j < 3; j++) {
          const e1 = m.positions[b * 3 + j] - m.positions[a * 3 + j], e2 = m.positions[c * 3 + j] - m.positions[a * 3 + j];
          pu.push((e1 * dv2 - e2 * dv1) / det);
          pv.push((e2 * du1 - e1 * du2) / det);
        }
        const weight = Math.abs(det);
        duLength += Math.hypot(...pu) * weight;
        dvLength += Math.hypot(...pv) * weight;
        area += weight;
      }
    if (area > 0) {
      const aspect = Math.max(.15, Math.min(6, (u1 - u0) * duLength / Math.max(1e-8, (v1 - v0) * dvLength)));
      const width = rect[2] * Math.min(1, aspect), height = rect[3] * Math.min(1, 1 / aspect);
      rect[0] += (rect[2] - width) / 2;
      rect[1] += (rect[3] - height) / 2;
      rect[2] = width;
      rect[3] = height;
    }
    for (const m of own) {
      m.paintChart = rect;
      m.uvs = new Float32Array(m.uvs!);
      for (let i = 0; i < m.uvs.length; i += 2) {
        m.uvs[i] = rect[0] + (m.uvs[i] - u0) / Math.max(1e-6, u1 - u0) * rect[2];
        m.uvs[i + 1] = rect[1] + (m.uvs[i + 1] - v0) / Math.max(1e-6, v1 - v0) * rect[3];
      }
    }
  }
  return out;
}
export function paintTarget(m: MeshData, d: CarDesign): string | undefined {
  if (m.paintTarget)
    return m.paintTarget;
  const fixture = d.fixtures.find(f => m.name.startsWith(`fx_${f.id}_`));
  if (fixture && !m.material.startsWith('light_') && !['glass', 'glass_tinted', 'glass_clear', 'glass_optical', 'glass_tinted_optical', 'rubber', 'rubber_tire', 'plate'].includes(m.material))
    return `fixture_${fixture.id}${fixture.mirror ? '_' + ((fixture.anchor.v < .5) !== m.name.startsWith(`fx_${fixture.id}_m_`) ? 'L' : 'R') : ''}`;
  if (m.material === 'rim')
    return `rim_${m.part.replace('wheel_', '')}`;
  if (m.material === 'brake_caliper')
    return `caliper_${m.part.replace('hub_', '')}`;
  if (m.material === 'paint' || m.material === 'paint2')
    return m.part;
}
export function applyPaintMaterials(meshes: MeshData[], d: CarDesign): MeshData[] {
  const atlasMaterials = new Set(meshes.filter(m => m.paintChart).map(m => m.material));
  return meshes.map(m => {
    // Optics and instrument covers share tint factors, but must not sample the cabin's UV frit atlas.
    if ((m.material === 'glass' || m.material === 'glass_tinted') && (m.name.startsWith('fx_') || m.part === 'interior'))
      return { ...m, material: m.material === 'glass' ? 'glass_optical' : 'glass_tinted_optical' };
    const target = paintTarget(m, d);
    const decorated = target && m.paintChart && !!d.artwork?.layers.length;
    // Keep atlas-only body maps off metre-tiled fixtures; isolate body trim from generic black plastic.
    const isolateTexture = m.paintChart ? m.material === 'trim_black' : atlasMaterials.has(m.material) && (m.material === 'paint' || m.material === 'paint2');
    return { ...m, paintTarget: target, material: target && (d.partPaint?.[target] || decorated || isolateTexture) ? `${m.material === 'paint2' || m.material.startsWith('paintpart2_') ? 'paintpart2_' : m.material === 'trim_black' || m.material.startsWith('paintpart_trim_') ? 'paintpart_trim_' : 'paintpart_'}${target}` : m.material };
  });
}
