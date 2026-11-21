/** CPU vertex-hemisphere AO, interpolated onto the existing body UV0 atlas. */
import { BufferAttribute, BufferGeometry, DoubleSide, Ray, Vector3 } from 'three';
import { CENTER, MeshBVH } from 'three-mesh-bvh';
import type { BuiltCar } from '../core/contracts';
import { computeNormals, type MeshData } from '../core/mesh';
import { materialLook } from '../parts/paint';
import { isPlateFixtureMesh } from '../parts/light-meshes';
import { dilate, rasterUv, type TextureRaster } from './texture-raster';

export function aoSettings(built: BuiltCar): { size: number; samples: number } | null {
  if (built.design.paint['paint.aoQuality'] === 'off') return null;
  return built.design.paint['paint.aoQuality'] === 'high' || built.design.exportQuality === 'high'
    ? { size: 2048, samples: 24 } : { size: 1024, samples: 8 };
}

export function bodyAoMeshes(built: BuiltCar): MeshData[] {
  return built.meshes.filter(m => m.paintChart && m.uvs && materialLook(m.material, built.design.paint, built.design.partPaint).opacity === 1);
}

/** Active engine only: mutually exclusive engine variants must never shadow one another. */
export function bakeAmbientOcclusion(built: BuiltCar, options = aoSettings(built)): TextureRaster | null {
  const receivers = bodyAoMeshes(built);
  if (!options || !receivers.length) return null;
  const { size, samples } = options;
  const occluders = built.meshes.filter(m => !isPlateFixtureMesh(built.design.fixtures, m) && !m.material.startsWith('light_') && materialLook(m.material, built.design.paint, built.design.partPaint).opacity === 1);
  const positions = new Float32Array(occluders.reduce((n, m) => n + m.positions.length, 0));
  const indices = new Uint32Array(occluders.reduce((n, m) => n + m.indices.length, 0));
  let v = 0, t = 0;
  for (const m of occluders) {
    positions.set(m.positions, v * 3);
    for (const i of m.indices) indices[t++] = i + v;
    v += m.positions.length / 3;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setIndex(new BufferAttribute(indices, 1));
  const bvh = new MeshBVH(geometry, { strategy: CENTER, maxLeafTris: 8 });
  const ray = new Ray(), n = new Vector3(), tangent = new Vector3(), bitangent = new Vector3();
  const radius = .22, bias = .0008;
  const directions = Array.from({ length: samples }, (_, i) => {
    const r = Math.sqrt((i + .5) / samples), angle = i * 2.399963229728653;
    return [r * Math.cos(angle), r * Math.sin(angle), Math.sqrt(1 - r * r)];
  });
  const pixels = new Uint8Array(size * size * 3).fill(255), mask = new Uint8Array(size * size);
  // Quantised position AND normal: do not weld hard edges or opposing faces.
  const cache = new Map<string, number>();
  for (const m of receivers) {
    const normals = m.normals ?? computeNormals(m), values = new Float32Array(m.positions.length / 3);
    for (let i = 0; i < values.length; i++) {
      n.fromArray(normals, i * 3).normalize();
      const x = m.positions[i * 3], y = m.positions[i * 3 + 1], z = m.positions[i * 3 + 2];
      const key = `${Math.round(x * 10000)},${Math.round(y * 10000)},${Math.round(z * 10000)},${Math.round(n.x * 100)},${Math.round(n.y * 100)},${Math.round(n.z * 100)}`;
      const cached = cache.get(key);
      if (cached !== undefined) { values[i] = cached; continue; }
      tangent.set(0, Math.abs(n.z) < .9 ? 0 : 1, Math.abs(n.z) < .9 ? 1 : 0).cross(n).normalize();
      bitangent.crossVectors(n, tangent);
      ray.origin.set(x + n.x * bias, y + n.y * bias, z + n.z * bias);
      let blocked = 0;
      for (const [dx, dy, dz] of directions) {
        ray.direction.copy(tangent).multiplyScalar(dx).addScaledVector(bitangent, dy).addScaledVector(n, dz);
        const hit = bvh.raycastFirst(ray, DoubleSide, bias, radius);
        if (hit) blocked += 1 - hit.distance / radius;
      }
      const value = 255 * (1 - .85 * blocked / samples);
      values[i] = value;
      cache.set(key, value);
    }
    rasterUv(m, size, (i, a, b, c, wa, wb, wc) => {
      const value = Math.round(values[a] * wa + values[b] * wb + values[c] * wc);
      const shade = mask[i] ? Math.min(pixels[i * 3], value) : value;
      pixels.fill(shade, i * 3, i * 3 + 3);
      mask[i] = 1;
    });
  }
  geometry.dispose();
  dilate(pixels, mask, size, 3, 4);
  return { size, pixels, channels: 3 };
}
