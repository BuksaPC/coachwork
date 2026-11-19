/** Small primitive builders shared by generators and stubs. All return MeshData in the given part/material. */
import type { MaterialId, MeshData, Vec3 } from './mesh';

export function box(name: string, part: string, material: MaterialId, min: Vec3, max: Vec3): MeshData {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  // 6 faces x 4 verts, flat normals
  const faces: [Vec3, Vec3, Vec3, Vec3, Vec3][] = [
    [[1, 0, 0], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]],
    [[-1, 0, 0], [x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]],
    [[0, 1, 0], [x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1]],
    [[0, -1, 0], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]],
    [[0, 0, 1], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]],
    [[0, 0, -1], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0], [x0, y0, z0]]
  ];
  const positions = new Float32Array(72);
  const normals = new Float32Array(72);
  const uvs = new Float32Array(48);
  const indices = new Uint32Array(36);
  faces.forEach(([n, a, b, c, d], f) => {
    [a, b, c, d].forEach((p, k) => {
      positions.set(p, (f * 4 + k) * 3);
      normals.set(n, (f * 4 + k) * 3);
      uvs.set([k === 1 || k === 2 ? 1 : 0, k >= 2 ? 1 : 0], (f * 4 + k) * 2);
    });
    indices.set([f * 4, f * 4 + 1, f * 4 + 2, f * 4, f * 4 + 2, f * 4 + 3], f * 6);
  });
  return { name, part, material, positions, normals, uvs, indices };
}

/** Closed cylinder along the given axis ('x' | 'y' | 'z'), centred at `center`. */
export function cylinder(
  name: string,
  part: string,
  material: MaterialId,
  center: Vec3,
  radius: number,
  length: number,
  axis: 'x' | 'y' | 'z' = 'x',
  segments = 24
): MeshData {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const place = (a: number, r: number, h: number): Vec3 => {
    const c = Math.cos(a) * r,
      s = Math.sin(a) * r;
    if (axis === 'x') return [center[0] + h, center[1] + c, center[2] + s];
    if (axis === 'y') return [center[0] + s, center[1] + h, center[2] + c];
    return [center[0] + c, center[1] + s, center[2] + h];
  };
  const dir = (a: number): Vec3 => {
    const p = place(a, 1, 0);
    return [p[0] - center[0], p[1] - center[1], p[2] - center[2]];
  };
  const axisVec: Vec3 = axis === 'x' ? [1, 0, 0] : axis === 'y' ? [0, 1, 0] : [0, 0, 1];
  // side
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    for (const h of [-length / 2, length / 2]) {
      pos.push(...place(a, radius, h));
      nor.push(...dir(a));
      uv.push(i / segments, h > 0 ? 1 : 0);
    }
  }
  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  // caps
  for (const sign of [-1, 1]) {
    const base = pos.length / 3;
    pos.push(...place(0, 0, (sign * length) / 2));
    nor.push(axisVec[0] * sign, axisVec[1] * sign, axisVec[2] * sign);
    uv.push(0.5, 0.5);
    for (let i = 0; i <= segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      pos.push(...place(a, radius, (sign * length) / 2));
      nor.push(axisVec[0] * sign, axisVec[1] * sign, axisVec[2] * sign);
      uv.push(0.5 + Math.cos(a) / 2, 0.5 + Math.sin(a) / 2);
    }
    for (let i = 0; i < segments; i++) {
      if (sign > 0) idx.push(base, base + 1 + i, base + 2 + i);
      else idx.push(base, base + 2 + i, base + 1 + i);
    }
  }
  // Fix winding for the side so normals face out regardless of axis handedness.
  const mesh: MeshData = {
    name,
    part,
    material,
    positions: new Float32Array(pos),
    normals: new Float32Array(nor),
    uvs: new Float32Array(uv),
    indices: new Uint32Array(idx)
  };
  return orientOutward(mesh, center);
}

/** Flips any triangle whose face normal points toward `center` (for convex-ish shapes). */
export function orientOutward(mesh: MeshData, center: Vec3): MeshData {
  const p = mesh.positions;
  const idx = mesh.indices.slice();
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3,
      b = idx[i + 1] * 3,
      c = idx[i + 2] * 3;
    const ux = p[b] - p[a],
      uy = p[b + 1] - p[a + 1],
      uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a],
      vy = p[c + 1] - p[a + 1],
      vz = p[c + 2] - p[a + 2];
    const nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx;
    const cx = (p[a] + p[b] + p[c]) / 3 - center[0],
      cy = (p[a + 1] + p[b + 1] + p[c + 1]) / 3 - center[1],
      cz = (p[a + 2] + p[b + 2] + p[c + 2]) / 3 - center[2];
    if (nx * cx + ny * cy + nz * cz < 0) {
      const t = idx[i + 1];
      idx[i + 1] = idx[i + 2];
      idx[i + 2] = t;
    }
  }
  return { ...mesh, indices: idx };
}
