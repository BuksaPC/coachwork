/** Offscreen thumbnails of fixture variants, cached per variant and paint. */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Values } from '../../core/design';
import type { MaterialId } from '../../core/mesh';
import { materialLook } from '../../parts';
import { variantPreviewMeshes } from '../../parts/catalog';

const W = 200,
  H = 140;
let ctx: { renderer: THREE.WebGLRenderer; env: THREE.Texture } | null | undefined;
const cache = new Map<string, string>();

function getCtx() {
  if (ctx !== undefined) return ctx;
  try {
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setSize(W, H, false);
    renderer.setPixelRatio(1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    const pm = new THREE.PMREMGenerator(renderer);
    const env = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    pm.dispose();
    ctx = { renderer, env };
  } catch {
    ctx = null;
  }
  return ctx;
}

/** Returns a data URL, or null if nothing can be drawn. */
export function variantThumbnail(variantId: string, paint: Values): string | null {
  const key = `${variantId}|${JSON.stringify(paint)}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const c = getCtx();
  if (!c) return null;
  let meshes;
  try {
    meshes = variantPreviewMeshes(variantId);
  } catch {
    return null;
  }
  if (!meshes.length) return null;
  const scene = new THREE.Scene();
  scene.environment = c.env;
  const key1 = new THREE.DirectionalLight(0xfff1e0, 2);
  key1.position.set(-3, -4, 5);
  scene.add(key1);
  const group = new THREE.Group();
  const mats = new Map<string, THREE.MeshPhysicalMaterial>();
  for (const m of meshes) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(m.positions), 3));
    if (m.normals) g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(m.normals), 3));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(m.indices), 1));
    if (!m.normals) g.computeVertexNormals();
    let mat = mats.get(m.material);
    if (!mat) {
      const look = materialLook(m.material as MaterialId, paint);
      mat = new THREE.MeshPhysicalMaterial({ side: THREE.DoubleSide, metalness: look.metalness, roughness: look.roughness, clearcoat: look.clearcoat ?? 0, opacity: look.opacity, transparent: look.opacity < 1 });
      mat.color.setRGB(look.color[0], look.color[1], look.color[2], THREE.SRGBColorSpace);
      if (look.emissive) mat.emissive.setRGB(look.emissive[0], look.emissive[1], look.emissive[2], THREE.SRGBColorSpace);
      mats.set(m.material, mat);
    }
    group.add(new THREE.Mesh(g, mat));
  }
  scene.add(group);
  const box = new THREE.Box3().setFromObject(group);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const r = Math.max(size.length() / 2, 0.02);
  const cam = new THREE.PerspectiveCamera(30, W / H, r * 0.05, r * 40);
  cam.up.set(0, 0, 1);
  // fixture frame: +Z out of the surface; look from outside, slightly from the front and above
  cam.position.copy(center).add(new THREE.Vector3(0.9, -1.1, 1.2).normalize().multiplyScalar((r / Math.sin((15 * Math.PI) / 180)) * 0.95));
  cam.lookAt(center);
  c.renderer.setClearColor(0x000000, 0);
  c.renderer.render(scene, cam);
  const url = c.renderer.domElement.toDataURL('image/png');
  for (const ch of group.children) (ch as THREE.Mesh).geometry.dispose();
  cache.set(key, url);
  return url;
}
