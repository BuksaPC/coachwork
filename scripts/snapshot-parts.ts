// @ts-nocheck -- dev tool; runs under vite-node/Node (no @types/node in this project)
/**
 * Renders PNG sheets of the parts module (rims/tyres, fixture catalogue, interior, mock car) into out/snapshots/.
 * Run: npx vite-node scripts/snapshot-parts.ts
 */
import { chromium } from '@playwright/test';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import type { CarDesign } from '../src/core/design';
import { computeNormals, meshBounds, type MeshData, type Vec3 } from '../src/core/mesh';
import { mockLayout, mockSurface } from '../src/core/mock-surface';
import { defaultsOf } from '../src/core/params';
import { FIXTURE_CATEGORIES, FIXTURE_VARIANTS, variantPreviewMeshes, FIXTURE_TYPES, buildFixtures, buildInterior, buildWheels, defaultFixtures, interiorParamDefs, materialLook, paintParamDefs, wheelParamDefs } from '../src/parts';

const root = resolve(__dirname, '..');
const out = join(root, 'out', 'snapshots');
mkdirSync(out, { recursive: true });

const design = (over: Record<string, unknown> = {}): CarDesign =>
  ({ fixtures: [], wheels: defaultsOf(wheelParamDefs), interior: defaultsOf(interiorParamDefs), paint: defaultsOf(paintParamDefs), body: { template: 'coupe' }, ...over }) as unknown as CarDesign;
const paint = defaultsOf(paintParamDefs);

interface Cell {
  label: string;
  meshes: MeshData[];
  eye: Vec3;
  target: Vec3;
  fov?: number;
}
const ser = (m: MeshData) => ({
  p: Array.from(m.positions, (x) => Math.round(x * 10000) / 10000),
  n: Array.from(m.normals!, (x) => Math.round(x * 1000) / 1000),
  i: Array.from(m.indices),
  look: materialLook(m.material, paint)
});
const center = (ms: MeshData[]): { c: Vec3; r: number } => {
  const b = meshBounds(ms);
  const c: Vec3 = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
  return { c, r: Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) / 2 };
};

const sheets: Record<string, { cols: number; cell: number; cells: Cell[] }> = {};
const layout = mockLayout();
layout.seats.push([0.37, 1.0, 0.45], [-0.37, 1.0, 0.45]);

// rims
{
  const cells: Cell[] = [];
  for (const style of ['fivespoke', 'multispoke', 'split', 'mesh', 'turbine', 'steelie', 'dished', 'monoblock', 'wire']) {
    const spokes = style === 'multispoke' ? 12 : style === 'split' ? 6 : style === 'mesh' ? 10 : style === 'turbine' ? 14 : style === 'steelie' ? 8 : style === 'monoblock' ? 6 : style === 'wire' ? 36 : 5;
    const w = buildWheels(design({ wheels: { ...defaultsOf(wheelParamDefs), 'rim.style': style, 'rim.spokes': spokes, 'tire.type': 'sport', 'brake.disc': 'drilled' } }), layout);
    const ms = w.meshes.filter((m) => m.name.endsWith('_FL'));
    const { c, r } = center(ms);
    cells.push({ label: style, meshes: ms, eye: [c[0] + r * 3.2, c[1] - r * 0.25, c[2] + r * 0.45], target: c });
  }
  sheets.rims = { cols: 3, cell: 420, cells };
}
// tyres (angled view)
{
  const cells: Cell[] = [];
  for (const [type, ww] of [['road', false], ['sport', false], ['slick', false], ['allterrain', false], ['offroad', false], ['road', true]] as const) {
    const w = buildWheels(design({ wheels: { ...defaultsOf(wheelParamDefs), 'tire.type': type, 'tire.whitewall': ww, 'rim.style': 'multispoke', 'rim.spokes': 14 } }), layout);
    const ms = w.meshes.filter((m) => m.name.endsWith('_FL'));
    const { c, r } = center(ms);
    cells.push({ label: type + (ww ? ' whitewall' : ''), meshes: ms, eye: [c[0] + r * 1.6, c[1] - r * 2.2, c[2] + r * 1.2], target: c });
  }
  sheets.tyres = { cols: 3, cell: 420, cells };
}
// fixtures
{
  const cells: Cell[] = FIXTURE_TYPES.map((t) => {
    const ms = t.build({}, [1, 1, 1]);
    const { c, r } = center(ms);
    return { label: t.id, meshes: ms, eye: [c[0] + r * 2.4, c[1] - r * 3.0, c[2] + r * 2.7], target: c };
  });
  sheets.fixtures = { cols: 6, cell: 300, cells };
}
// catalogue galleries, one sheet per category
for (const cat of FIXTURE_CATEGORIES) {
  const cells: Cell[] = FIXTURE_VARIANTS.filter((v) => v.category === cat.id).map((v) => {
    const ms = variantPreviewMeshes(v.id);
    const { c, r } = center(ms);
    return { label: v.label, meshes: ms, eye: [c[0] + r * 2.2, c[1] - r * 2.8, c[2] + r * 2.4], target: c };
  });
  sheets['cat_' + cat.id] = { cols: Math.min(5, cells.length), cell: 260, cells };
}
// interior
{
  const ms = buildInterior(design(), layout);
  const { c, r } = center(ms);
  const full = buildInterior(design({ interior: { ...defaultsOf(interiorParamDefs), 'seats.front': 'bucket', cage: 'full', 'steering.style': 'racing', shifter: 'sequential' } }), layout);
  sheets.interior = {
    cols: 2,
    cell: 640,
    cells: [
      { label: 'comfort, from rear-above', meshes: ms, eye: [c[0] + r * 1.1, c[1] + r * 2.0, c[2] + r * 1.4], target: c },
      { label: 'bucket + full cage, from front-side', meshes: full, eye: [c[0] + r * 2.2, c[1] - r * 1.5, c[2] + r * 1.2], target: c }
    ]
  };
}
// mock car with default fixtures
{
  const d = design({ fixtures: defaultFixtures("coupe", mockSurface()) });
  const surf = mockSurface();
  const rowsS: Vec3[][] = [];
  for (let i = 0; i <= 40; i++) rowsS.push(Array.from({ length: 48 }, (_, j) => surf.pointAt(i / 40, j / 48).position));
  const pos: number[] = [], idx: number[] = [];
  rowsS.forEach((row) => row.forEach((p) => pos.push(...p)));
  for (let i = 0; i < 40; i++) for (let j = 0; j < 48; j++) { const a = i * 48 + j, b = i * 48 + ((j + 1) % 48), c2 = (i + 1) * 48 + j, d2 = (i + 1) * 48 + ((j + 1) % 48); idx.push(a, b, c2, b, d2, c2); }
  const shell: MeshData = { name: 'shell', part: 'body', material: 'glass', positions: new Float32Array(pos), indices: new Uint32Array(idx) };
  shell.normals = computeNormals(shell);
  const ms = [shell, ...buildWheels(d, layout).meshes, ...buildFixtures(d, mockSurface()), ...buildInterior(d, layout)];
  const { c, r } = center(ms);
  sheets.car = {
    cols: 2,
    cell: 640,
    cells: [
      { label: 'front 3/4', meshes: ms, eye: [c[0] + r * 1.5, c[1] - r * 1.9, c[2] + r * 0.9], target: c },
      { label: 'rear 3/4', meshes: ms, eye: [c[0] + r * 1.5, c[1] + r * 1.9, c[2] + r * 0.9], target: c }
    ]
  };
}

const html = `<!doctype html><html><body style="margin:0;background:#2a2d33"><canvas id="c"></canvas>
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
<script type="module">
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
const sheet = await (await fetch('/sheet.json')).json();
const W = sheet.cols * sheet.cell, rows = Math.ceil(sheet.cells.length / sheet.cols), H = rows * sheet.cell;
const canvas = document.getElementById('c');
const r = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
r.setPixelRatio(1); r.setSize(W, H); r.setScissorTest(true);
r.toneMapping = THREE.ACESFilmicToneMapping;
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x3a3e46);
scene.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture;
const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(3, -2, 5); scene.add(sun);
scene.add(new THREE.HemisphereLight(0xffffff, 0x333344, 0.5));
const ov = document.createElement('div');
sheet.cells.forEach((cell, k) => {
  const g = new THREE.Group();
  for (const m of cell.meshes) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(m.p, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(m.n, 3));
    geo.setIndex(m.i);
    const l = m.look;
    const mat = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(l.color[0], l.color[1], l.color[2]), metalness: l.metalness, roughness: l.roughness, clearcoat: l.clearcoat || 0, transparent: l.opacity < 1, opacity: l.opacity, side: THREE.DoubleSide });
    if (l.emissive) { mat.emissive = new THREE.Color(l.emissive[0], l.emissive[1], l.emissive[2]); mat.emissiveIntensity = 0.5; }
    g.add(new THREE.Mesh(geo, mat));
  }
  scene.add(g);
  const cam = new THREE.PerspectiveCamera(cell.fov || 32, 1, 0.01, 100);
  cam.up.set(0, 0, 1); cam.position.set(...cell.eye); cam.lookAt(...cell.target);
  const x = (k % sheet.cols) * sheet.cell, y = H - (Math.floor(k / sheet.cols) + 1) * sheet.cell;
  r.setViewport(x, y, sheet.cell, sheet.cell); r.setScissor(x, y, sheet.cell, sheet.cell);
  r.render(scene, cam);
  scene.remove(g);
});
// labels drawn onto a 2D overlay copy
const out = document.createElement('canvas'); out.width = W; out.height = H; out.id = 'out';
const ctx = out.getContext('2d'); ctx.drawImage(canvas, 0, 0); ctx.fillStyle = '#fff'; ctx.font = '14px sans-serif';
sheet.cells.forEach((cell, k) => ctx.fillText(cell.label, (k % sheet.cols) * sheet.cell + 8, Math.floor(k / sheet.cols) * sheet.cell + 18));
document.body.appendChild(out);
window.__done = true;
</script></body></html>`;

const mime: Record<string, string> = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.json': 'application/json' };
let current = '';
const server = createServer((req, res) => {
  const url = (req.url ?? '/').split('?')[0];
  if (url === '/') return void res.writeHead(200, { 'content-type': 'text/html' }).end(html);
  if (url === '/sheet.json') return void res.writeHead(200, { 'content-type': 'application/json' }).end(current);
  if (url.startsWith('/three/')) {
    const f = join(root, 'node_modules', 'three', url.slice(7));
    if (existsSync(f)) return void res.writeHead(200, { 'content-type': mime[extname(f)] ?? 'application/octet-stream' }).end(readFileSync(f));
  }
  res.writeHead(404).end();
});
await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
const port = (server.address() as { port: number }).port;
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
for (const [name, sheet] of Object.entries(sheets)) {
  current = JSON.stringify({ cols: sheet.cols, cell: sheet.cell, cells: sheet.cells.map((c) => ({ label: c.label, eye: c.eye, target: c.target, fov: c.fov, meshes: c.meshes.map(ser) })) });
  const page = await browser.newPage({ viewport: { width: sheet.cols * sheet.cell, height: Math.ceil(sheet.cells.length / sheet.cols) * sheet.cell } });
  page.on('pageerror', (e) => console.log('page error', e.message));
  page.on('console', (m) => m.type() === 'error' && console.log('console', m.text()));
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction('window.__done === true', undefined, { timeout: 120000 });
  await page.locator('#out').screenshot({ path: join(out, `${name}.png`) });
  await page.close();
  console.log('wrote', join(out, `${name}.png`));
}
await browser.close();
server.close();
writeFileSync(join(out, '.keep'), '');
