import * as THREE from 'three';
import { ENGINE_PRESETS, simulateEngine, buildEngineMeshes } from '../../src/engine/index';

const COLORS: Record<string, [number, number, number, number, number]> = {
  engine_block: [0.55, 0.57, 0.6, 0.7, 0.45], engine_head: [0.7, 0.72, 0.75, 0.8, 0.35], engine_cover: [0.75, 0.12, 0.1, 0.4, 0.4],
  metal_bare: [0.8, 0.8, 0.82, 0.9, 0.3], exhaust: [0.45, 0.33, 0.25, 0.8, 0.45], trim_black: [0.06, 0.06, 0.07, 0.2, 0.6], rubber: [0.03, 0.03, 0.03, 0, 0.9],
  carbon: [0.1, 0.1, 0.12, 0.3, 0.3], trim_chrome: [0.95, 0.95, 0.97, 1, 0.12]
};
const q = new URLSearchParams(location.search);
const preset = ENGINE_PRESETS.find((p) => p.id === q.get('preset')) ?? ENGINE_PRESETS[0];
const values = { ...preset.values, ...(q.get('v') ? JSON.parse(q.get('v')!) : {}) };
const spec = simulateEngine(values);
const meshes = buildEngineMeshes(values, spec);
const W = 900, H = 640;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(W, H);
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x2b2f36);
const group = new THREE.Group();
for (const m of meshes) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(m.normals!, 3));
  g.setIndex(new THREE.BufferAttribute(m.indices, 1));
  const c = COLORS[m.material] ?? [0.5, 0.5, 0.5, 0.5, 0.5];
  const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(c[0], c[1], c[2]), metalness: c[3], roughness: c[4] });
  group.add(new THREE.Mesh(g, mat));
}
// Z up -> three Y up
group.rotation.x = -Math.PI / 2;
scene.add(group);
scene.add(new THREE.HemisphereLight(0xffffff, 0x404050, 1.1));
const d1 = new THREE.DirectionalLight(0xffffff, 2.4); d1.position.set(2, 3, 2); scene.add(d1);
const d2 = new THREE.DirectionalLight(0xaaccff, 1.2); d2.position.set(-3, 1, -2); scene.add(d2);
const cam = new THREE.PerspectiveCamera(32, W / H, 0.05, 20);
const [sx, sy, sz] = spec.size;
const view = q.get('view') ?? 'front34';
const R = Math.max(sx, sy, sz) * 2.3;
// scene coords after rotation: x->x, engine y (front -Y) -> scene -z... (rotation.x = -90deg maps y->-z, z->y)
const target = new THREE.Vector3(0, sz * 0.45, 0);
const dirs: Record<string, [number, number, number]> = { front34: [0.75, 0.6, 0.9], rear34: [-0.8, 0.6, -0.85], top: [0.001, 1.6, 0.3], side: [1.2, 0.25, 0.0], front: [0.0, 0.3, 1.2] };
const d = dirs[view] ?? dirs.front34;
cam.position.set(target.x + d[0] * R / 1.2, target.y + d[1] * R / 1.2, target.z + d[2] * R / 1.2);
cam.lookAt(target);
renderer.render(scene, cam);
(window as any).__info = { name: preset.label, kw: spec.peakPower.kw, nm: spec.peakTorque.nm, size: spec.size };
(window as any).__done = true;
