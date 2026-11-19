// @ts-nocheck -- dev tool; runs under vite-node/Node (no @types/node in this project)
/**
 * Renders PNG snapshots of every body type (3/4 front, side, 3/4 rear, top) into out/snapshots/<type>.png.
 *
 *   npx vite-node scripts/snapshot-body.ts [type ...] [--wire]
 *
 * Builds the body (and the real wheels from src/parts) in Node, serves three.js from node_modules plus the mesh
 * data from a tiny static server, and screenshots a WebGL page with Playwright's Chromium.
 */
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { BODY_TYPES, buildBody } from '../src/body';
import { createDefaultDesign } from '../src/core/pipeline';
import { buildFixtures, buildInterior, buildWheels, installFixture, materialLook, FIXTURE_CATEGORIES, FIXTURE_VARIANTS } from '../src/parts';
import type { MeshData } from '../src/core/mesh';

const root = resolve(import.meta.dirname ?? '.', '..');
const outDir = join(root, 'out', 'snapshots');
mkdirSync(outDir, { recursive: true });
const args = process.argv.slice(2);
const wire = args.includes('--wire');
const bare = args.includes('--bare');
const single = (args.find((a) => a.startsWith('--view=')) ?? '').slice(7);
const only = args.filter((a) => !a.startsWith('--'));
const types = BODY_TYPES.map((t) => t.id).filter((t) => !only.length || only.includes(t));

const b64 = (a: ArrayBufferView) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64');
const pack = (m: MeshData) => ({
  name: m.name,
  part: m.part,
  material: m.material,
  positions: b64(m.positions),
  normals: m.normals ? b64(m.normals) : null,
  indices: b64(m.indices)
});

const data: Record<string, unknown> = {};
for (const t of types) {
  const design = createDefaultDesign(t);
  const t0 = performance.now();
  const body = buildBody(design);
  const ms = performance.now() - t0;
  const wheels = buildWheels(design, body.surface.layout);
  const extra = [];
  if (!bare) {
    const kits = {
      a: ['hl_projector', 'tl_bar_full', 'grille_honeycomb', 'splitter_rods', 'sp_swan', 'diff_6', 'skirt_wide', 'flare_smooth', 'hood_scoop_ramp', 'mirror_aero', 'exh_quad', 'plate_front_eu', 'plate_rear_eu', 'badge_ring', 'wiper', 'handle_flush', 'ind_lens', 'fog_round_black', 'canard_single', 'roof_antenna_shark'],
      b: ['hl_round_twin', 'tl_round_twin', 'grille_eggcrate', 'lip_chin', 'sp_ducktail', 'diff_open', 'step_ribbed', 'flare_offroad', 'hood_louvres_6', 'mirror_classic', 'exh_round', 'plate_front_us', 'plate_rear_us', 'badge_shield', 'wiper', 'handle_pull', 'ind_bar', 'fog_rect', 'bull_bar_chrome', 'roof_rack', 'flaps_rear', 'window_louvres', 'guard_bars', 'hood_naca_twin'],
      c: ['hl_popup', 'tl_vertical', 'grille_twin', 'splitter_aggressive', 'sp_gt', 'diff_9', 'skirt_aggressive', 'arch_trim_chrome', 'hood_bulge', 'mirror_door', 'exh_oval', 'badge_wing', 'vent_gills', 'handle_chrome', 'canard_double', 'roof_light_bar', 'flaps_all', 'nudge_bar_twin', 'tow_hook_front', 'tow_hook_rear', 'roof_scoop', 'sp_lip']
    };
    const kit = kits[process.env.KIT ?? 'a'];
    design.fixtures = [];
    for (const vid of kit) {
      const v = FIXTURE_VARIANTS.find((x) => x.id === vid);
      const ex = FIXTURE_CATEGORIES.find((c) => c.id === v.category).exclusive ? design.fixtures.filter((f) => f.values._variant && FIXTURE_VARIANTS.find((x) => x.id === f.values._variant).category !== v.category) : design.fixtures;
      design.fixtures = [...ex, ...installFixture(vid, body.surface, ex)];
    }
    extra.push(...buildFixtures(design, body.surface), ...buildInterior(design, body.surface.layout));
  }
  const all = [...body.meshes, ...wheels.meshes, ...extra];
  const looks = {};
  for (const m of all) if (!looks[m.material]) looks[m.material] = materialLook(m.material, design.paint);
  data[t] = { meshes: all.map(pack), ms, warnings: body.warnings, looks };
  console.log(`${t}: ${body.meshes.length} meshes, ${ms.toFixed(1)} ms${body.warnings.length ? '  warnings: ' + body.warnings.join(' | ') : ''}`);
}

const page = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#dfe3e8}</style>
<script type="importmap">{"imports":{"three":"/three.module.js"}}</script></head><body>
<script type="module">
import * as THREE from 'three';
import { RoomEnvironment } from '/RoomEnvironment.js';
const W = 1400, H = 820;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(W, H); renderer.setPixelRatio(1);
renderer.shadowMap.enabled = true; renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);
const pmrem = new THREE.PMREMGenerator(renderer);
const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
const dec = (s, T) => { const b = atob(s); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return new T(u.buffer); };
const paints = { coupe: 0xb3121b, hatchback: 0x1d5fb8, sedan: 0x30343a, wagon: 0x5d7a52, convertible: 0xd8c9a8, pickup: 0x8a2a1a, van: 0xe9e9e9, suv: 0x2f4d63, supercar: 0xf2b705, prototype: 0x1b6b4f, kei: 0x9fd3c7 };
window.show = async (type, wire, single) => {
  const d = await (await fetch('/data.json')).json();
  const car = d[type];
  const scene = new THREE.Scene(); scene.environment = env; scene.background = new THREE.Color(0xdfe3e8);
  const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(4, -3, 8); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4 });
  scene.add(sun, new THREE.HemisphereLight(0xffffff, 0x445566, 0.5));
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ color: 0xcfd4da, roughness: 0.9 }));
  ground.receiveShadow = true; scene.add(ground);
  const mats = {
    paint: new THREE.MeshPhysicalMaterial({ color: paints[type] ?? 0x999999, metalness: 0.35, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.05 }),
    paint2: new THREE.MeshPhysicalMaterial({ color: 0x111111, metalness: 0.3, roughness: 0.3, clearcoat: 1 }),
    glass: new THREE.MeshPhysicalMaterial({ color: 0x0b1118, metalness: 0.1, roughness: 0.04, transparent: true, opacity: 0.82, clearcoat: 1, side: THREE.DoubleSide }),
    trim_black: new THREE.MeshStandardMaterial({ color: 0x0d0d0f, roughness: 0.65 }),
    grille_mesh: new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.7 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x121212, roughness: 0.92 }),
    rim: new THREE.MeshStandardMaterial({ color: 0xb8bcc2, metalness: 0.9, roughness: 0.25 }),
    brake_disc: new THREE.MeshStandardMaterial({ color: 0x777777, metalness: 0.8, roughness: 0.4 }),
    brake_caliper: new THREE.MeshStandardMaterial({ color: 0x992222, roughness: 0.5 }),
    other: new THREE.MeshStandardMaterial({ color: 0x777777, roughness: 0.5 })
  };
  const group = new THREE.Group(); scene.add(group);
  const box = new THREE.Box3();
  for (const m of car.meshes) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(dec(m.positions, Float32Array), 3));
    if (m.normals) g.setAttribute('normal', new THREE.BufferAttribute(dec(m.normals, Float32Array), 3)); else g.computeVertexNormals();
    g.setIndex(new THREE.BufferAttribute(dec(m.indices, Uint32Array), 1));
    let mat = wire ? new THREE.MeshBasicMaterial({ color: 0x223344, wireframe: true }) : mats[m.material];
    if (!mat) {
      const L = car.looks[m.material];
      mat = mats[m.material] = L ? new THREE.MeshPhysicalMaterial({ color: new THREE.Color(...L.color), metalness: L.metalness, roughness: L.roughness, transparent: L.opacity < 1, opacity: L.opacity, clearcoat: L.clearcoat ?? 0, emissive: L.emissive ? new THREE.Color(...L.emissive) : 0x000000 }) : mats.other;
    }
    const mesh = new THREE.Mesh(g, mat); mesh.castShadow = true; mesh.receiveShadow = true; group.add(mesh);
    if (!m.part.startsWith('wheel')) { g.computeBoundingBox(); box.union(g.boundingBox); }
  }
  const c = box.getCenter(new THREE.Vector3()); const size = box.getSize(new THREE.Vector3());
  const L = Math.max(size.y, 3.2);
  const views = [
    [[1, -1.05, 0.55], 0, 0], [[1, 0, 0.12], 1, 0], [[0.95, 1.05, 0.6], 0, 1], [[0.25, -0.1, 1], 1, 1]
  ];
  renderer.setScissorTest(true);
  const named = { front: [[0.25, -1, 0.35], 0, 0], side: [[1, 0, 0.12], 0, 0], rear: [[0.25, 1, 0.4], 0, 0], q3: [[1, -1.05, 0.55], 0, 0], r3: [[0.95, 1.05, 0.6], 0, 0], top: [[0.25, -0.1, 1], 0, 0] };
  let list = single ? [named[single]] : views;
  let target = null, zoom = 1;
  if (single && !named[single]) {
    // custom: dx,dy,dz,targetY,targetZ,zoom
    const a = single.split(',').map(Number);
    list = [[[a[0], a[1], a[2]], 0, 0]];
    target = [0, a[3] ?? 0, a[4] ?? 0.6];
    zoom = a[5] ?? 1;
  }
  for (const [dir, col, row] of list) {
    const cam = new THREE.PerspectiveCamera(single ? 16 : 24, (W / 2) / (H / 2), 0.1, 100);
    cam.up.set(0, 0, 1);
    const v = new THREE.Vector3(...dir).normalize();
    const dist = L * 1.65 * (single ? 1.4 : 1) / zoom;
    const cc = target ? new THREE.Vector3(c.x + (Math.sign(dir[0]) * 0.0), target[1], target[2]) : c;
    cam.position.copy(cc).addScaledVector(v, dist);
    if (dir[2] === 1) { cam.position.set(c.x + dist, c.y, c.z + 0.001); cam.up.set(0, -1, 0); cam.position.set(c.x, c.y, c.z + dist); cam.up.set(1, 0, 0); }
    cam.lookAt(cc);
    const x = col * W / 2, y = (1 - row) * H / 2;
    if (single) { renderer.setViewport(0, 0, W, H); renderer.setScissor(0, 0, W, H); }
    else { renderer.setViewport(x, y, W / 2, H / 2); renderer.setScissor(x, y, W / 2, H / 2); }
    renderer.render(scene, cam);
  }
  return true;
};
window.ready = true;
</script></body></html>`;

const files: Record<string, [string, string]> = {
  '/three.module.js': [join(root, 'node_modules/three/build/three.module.js'), 'text/javascript'],
  '/three.core.js': [join(root, 'node_modules/three/build/three.core.js'), 'text/javascript'],
  '/RoomEnvironment.js': [join(root, 'node_modules/three/examples/jsm/environments/RoomEnvironment.js'), 'text/javascript']
};
const json = JSON.stringify(data);
const server = createServer((req, res) => {
  const url = (req.url ?? '/').split('?')[0];
  if (url === '/' || url === '/index.html') {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(page);
  } else if (url === '/data.json') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(json);
  } else if (files[url]) {
    res.writeHead(200, { 'content-type': files[url][1] });
    res.end(readFileSync(files[url][0]));
  } else {
    res.writeHead(404);
    res.end();
  }
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
const port = (server.address() as { port: number }).port;
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const tab = await browser.newPage({ viewport: { width: 1400, height: 820 } });
tab.on('pageerror', (e) => console.error('page error:', e.message));
tab.on('console', (m) => m.type() === 'error' && console.error('console:', m.text()));
await tab.goto(`http://127.0.0.1:${port}/`);
await tab.waitForFunction(() => (window as unknown as { ready: boolean }).ready === true);
for (const t of types) {
  await tab.evaluate(([type, w, sv]) => window.show(type, w, sv), [t, wire, single]);
  const file = join(outDir, `car${process.env.KIT ?? 'a'}_${t}${wire ? '_wire' : ''}${single ? '_' + (single.includes(',') ? 'zoom' : single) : ''}.png`);
  await tab.locator('canvas').screenshot({ path: file });
  console.log('wrote', file);
}
await browser.close();
server.close();
writeFileSync(join(outDir, 'timings_car.json'), JSON.stringify(Object.fromEntries(types.map((t) => [t, (data[t] as { ms: number }).ms]))));
