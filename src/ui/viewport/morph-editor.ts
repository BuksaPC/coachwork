/** Renderer adapter for the pure surface selection tools. Transform drags commit once, on release. */
import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { buildShape, SCULPT_LEVEL, type ShapeBuild } from '../../body/build';
import { insidePolygon, selectionCentroid, selectionDomain, morphSelection, softWeights, visibleVertex } from '../../body/select-morph';
import { makeSurface } from '../../body/surface';
import type { BodySurface, CarLayout } from '../../core/contracts';
import type { CarDesign, SculptLayer } from '../../core/design';
import type { Vec3 } from '../../core/mesh';
import type { UiState } from '../state/app';
import { commitMorph } from '../state/morph-ops';

type Settings = UiState['morph'];
export class MorphEditor {
  private points = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ size: 5, sizeAttenuation: false, vertexColors: true, depthTest: true, depthWrite: false, transparent: true, opacity: 0.95 }));
  private anchor = new THREE.Object3D();
  private gizmo: TransformControls;
  private design: CarDesign | null = null;
  private shapeDesign: CarDesign | null = null;
  private shape: ShapeBuild | null = null;
  private shell: BodySurface | null = null;
  private settings: Settings | null = null;
  private weights: Float64Array = new Float64Array();
  private proxy = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ color: 0x6f918c, metalness: 0.25, roughness: 0.4, side: THREE.DoubleSide }));
  private previewShape: ShapeBuild | null = null;
  private previewShell: BodySurface | null = null;
  private previewFrame = 0;
  private onCameraChange = () => {
    if (this.enabled && this.shape) this.drawPoints(this.previewShape ?? this.shape);
  };
  private enabled = false;
  private symmetric = true;
  private axis: UiState['axis'] = null;
  private drag: { design: CarDesign; shape: ShapeBuild; settings: Settings; symmetric: boolean; origin: THREE.Vector3; normal: THREE.Vector3; after: SculptLayer | null } | null = null;
  private helper: THREE.Object3D;
  constructor(private scene: THREE.Scene, private camera: THREE.PerspectiveCamera, private el: HTMLElement, private orbit: OrbitControls, private dirty: () => void, private showPreview: (active: boolean) => void = () => {}) {
    this.gizmo = new TransformControls(camera, el);
    this.helper = this.gizmo.getHelper();
    this.gizmo.setSize(0.8);
    scene.add(this.points, this.anchor, this.helper, this.proxy);
    this.proxy.visible = false;
    this.orbit.addEventListener('change', this.onCameraChange);
    this.points.renderOrder = 25;
    this.points.frustumCulled = false;
    this.points.visible = false;
    this.helper.visible = false;
    this.gizmo.enabled = false;
    this.gizmo.addEventListener('mouseDown', () => {
      if (!this.design || !this.shape || !this.settings) return;
      this.orbit.enabled = false;
      this.drag = { design: this.design, shape: this.shape, settings: this.settings, symmetric: this.symmetric, origin: this.anchor.position.clone(), normal: new THREE.Vector3(0, 0, 1).applyQuaternion(this.anchor.quaternion), after: null };
    });
    this.gizmo.addEventListener('objectChange', () => {
      if (!this.drag || this.previewFrame) return;
      this.previewFrame = requestAnimationFrame(() => { this.previewFrame = 0; this.preview(); });
    });
    this.gizmo.addEventListener('change', () => dirty());
    this.gizmo.addEventListener('mouseUp', () => {
      if (this.previewFrame) { cancelAnimationFrame(this.previewFrame); this.previewFrame = 0; this.preview(); }
      const drag = this.drag;
      this.drag = null;
      this.clearPreview();
      this.orbit.enabled = true;
      if (drag?.after) commitMorph(drag.design, drag.after);
      this.refresh();
    });
  }
  cancelDrag() {
    if (!this.drag) return;
    this.drag = null;
    this.gizmo.reset();
    this.gizmo.dragging = false;
    this.gizmo.axis = null;
    this.clearPreview();
    this.orbit.enabled = true;
    this.refresh();
  }
  dispose() {
    if (this.drag) this.orbit.enabled = true;
    this.drag = null;
    this.clearPreview();
    this.orbit.removeEventListener('change', this.onCameraChange);
    this.gizmo.dispose();
    this.scene.remove(this.points, this.anchor, this.helper, this.proxy);
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
    this.proxy.geometry.dispose(); this.proxy.material.dispose();
    this.warnEl?.remove(); this.warnEl = null;
  }
  /** True only over a gizmo handle, so every other left drag starts selection, even on selected points. */
  handlesPointer(): boolean { return this.enabled && this.gizmo.axis !== null; }
  get dragging(): boolean { return this.drag !== null; }
  setState(design: CarDesign, settings: Settings, axis: UiState['axis'], symmetric: boolean, enabled: boolean) {
    if (this.drag && (!enabled || design !== this.drag.design || settings !== this.settings || axis !== this.axis || symmetric !== this.symmetric)) this.cancelDrag();
    this.design = design;
    if (enabled && (design !== this.shapeDesign || !this.shape)) {
      this.shape = buildShape(design, SCULPT_LEVEL);
      this.shapeDesign = design;
      this.shell = makeSurface(this.shape.grid, null as unknown as CarLayout);
    }
    this.settings = settings; this.axis = axis; this.symmetric = symmetric; this.enabled = enabled;
    this.refresh();
  }
  private refresh() {
    this.points.visible = this.enabled;
    this.gizmo.enabled = this.enabled && !!this.settings?.ids.length;
    this.helper.visible = this.enabled && !!this.settings?.ids.length;
    if (!this.enabled) this.gizmo.detach();
    if (!this.enabled || !this.shape || !this.settings || this.drag) { this.dirty(); return; }
    const m = this.settings, g = this.shape.grid;
    this.weights = softWeights(g, m.ids, m.falloff, m.curve, m.creases ?? 'ignore');
    if (this.symmetric) for (let i = 0; i < this.weights.length; i++) {
      const mirror = Math.floor(i / g.V) * g.V + (g.V - i % g.V) % g.V;
      this.weights[i] = this.weights[mirror] = Math.max(this.weights[i], this.weights[mirror]);
    }
    this.drawPoints(this.shape);
    this.gizmo.detach();
    if (m.ids.length) {
      this.anchor.position.set(...selectionCentroid(g, m.ids));
      this.anchor.rotation.set(0, 0, 0); this.anchor.scale.set(1, 1, 1);
      if (m.transform === 'normal') {
        const normal = new THREE.Vector3();
        for (const i of m.ids) normal.add(new THREE.Vector3(g.nrm[i * 3], g.nrm[i * 3 + 1], g.nrm[i * 3 + 2]));
        if (normal.lengthSq() < 1e-8) normal.set(0, 0, 1);
        this.anchor.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal.normalize());
      }
      this.gizmo.setMode(m.transform === 'normal' ? 'translate' : m.transform);
      this.gizmo.setSpace(m.transform === 'normal' ? 'local' : 'world');
      this.gizmo.showX = m.transform !== 'normal' && (!this.axis || this.axis === 'x');
      this.gizmo.showY = m.transform !== 'normal' && (!this.axis || this.axis === 'y');
      this.gizmo.showZ = m.transform === 'normal' || !this.axis || this.axis === 'z';
      this.gizmo.attach(this.anchor);
    }
    this.dirty();
  }
  private drawPoints(shape: ShapeBuild) {
    const pos: number[] = [], colors: number[] = [], g = shape.grid;
    const selected = new Set(this.settings?.ids), coarse = this.settings?.coarse;
    const domain = coarse ? selectionDomain(g, true) : this.weights.keys();
    const shell = shape === this.previewShape ? this.previewShell : this.shell;
    const camera: Vec3 = [this.camera.position.x, this.camera.position.y, this.camera.position.z];
    for (const i of domain) {
      const w = this.weights[i];
      if (w < 0.001) continue;
      // CPU visibility also hides far-side overlays in wireframe and X-ray, which don't write shell depth.
      if (shell && !visibleVertex([g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2]], [g.nrm[i * 3], g.nrm[i * 3 + 1], g.nrm[i * 3 + 2]], camera, shell.raycast)) continue;
      for (let c = 0; c < 3; c++) pos.push(g.pos[i * 3 + c] + g.nrm[i * 3 + c] * 0.003);
      // Gold core -> teal feather -> dim edge. All overlay points obey shell depth.
      const color = new THREE.Color().setRGB(0.15 + 0.85 * w, 0.25 + 0.45 * w, 0.32 - 0.18 * w);
      if (selected.has(i)) color.setHex(0xffd48a);
      colors.push(color.r, color.g, color.b);
    }
    this.points.geometry.dispose();
    this.points.geometry = new THREE.BufferGeometry();
    this.points.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    this.points.geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    (this.points.material as THREE.PointsMaterial).size = coarse ? 9 : 5;
  }
  private preview() {
    const drag = this.drag;
    if (!drag) return;
    const m = drag.settings, delta = this.anchor.position.clone().sub(drag.origin);
    const values: Vec3 = m.transform === 'rotate' ? [this.anchor.rotation.x * 180 / Math.PI, this.anchor.rotation.y * 180 / Math.PI, this.anchor.rotation.z * 180 / Math.PI] : m.transform === 'scale' ? [this.anchor.scale.x, this.anchor.scale.y, this.anchor.scale.z] : m.transform === 'normal' ? [delta.dot(drag.normal), 0, 0] : [delta.x, delta.y, delta.z];
    const r = morphSelection(drag.design, drag.shape, m.ids, m.falloff, m.curve, { kind: m.transform, delta: values, symmetric: drag.symmetric }, { creases: m.creases ?? 'ignore', clamp: m.clamp ?? false });
    drag.after = r.layer;
    this.warn(r.clamped ? `Fold limit: transform clamped to ${(r.factor * 100).toFixed(0)}% to keep the surface from folding` : r.folds ? `Warning: this transform folds ${r.folds} surface cells (clamping is off)` : null);
    const preview = buildShape({ ...drag.design, body: { ...drag.design.body, sculpt: drag.after } }, SCULPT_LEVEL);
    this.previewShape = preview;
    this.previewShell = makeSurface(preview.grid, null as unknown as CarLayout);
    const g = preview.grid;
    if (!this.proxy.geometry.index || this.proxy.geometry.getAttribute('position').count !== g.U * g.V) {
      const indices: number[] = [];
      for (let u = 0; u < g.U - 1; u++) for (let v = 0; v < g.V; v++) {
        const a = u * g.V + v, b = a + g.V, d = u * g.V + (v + 1) % g.V, c = d + g.V;
        indices.push(a, b, c, a, c, d);
      }
      this.proxy.geometry.dispose();
      this.proxy.geometry = new THREE.BufferGeometry();
      this.proxy.geometry.setIndex(indices);
    }
    this.proxy.geometry.setAttribute('position', new THREE.Float32BufferAttribute(g.pos, 3));
    this.proxy.geometry.setAttribute('normal', new THREE.Float32BufferAttribute(g.nrm, 3));
    this.proxy.geometry.computeBoundingSphere();
    if (!this.proxy.visible) { this.proxy.visible = true; this.showPreview(true); }
    this.drawPoints(preview);
    this.dirty();
  }
  private warnEl: HTMLDivElement | null = null;
  /** Visible fold warning shown over the viewport while dragging. */
  private warnText: string | null = null;
  private warn(text: string | null) {
    this.warnText = text;
    if (typeof document === 'undefined') return;
    if (!text) { if (this.warnEl) this.warnEl.style.display = 'none'; return; }
    if (!this.warnEl) {
      const d = document.createElement('div');
      d.setAttribute('role', 'alert'); d.dataset.testid = 'morph-fold-warning';
      d.style.cssText = 'position:absolute;top:10px;left:50%;transform:translateX(-50%);padding:6px 12px;border-radius:6px;background:#7a2a1a;color:#ffe3d6;font:12px sans-serif;pointer-events:none;z-index:30';
      (this.el.parentElement ?? this.el).appendChild(d);
      this.warnEl = d;
    }
    this.warnEl.textContent = text; this.warnEl.style.display = 'block';
  }
  get warning(): string | null { return this.warnText; }
  private clearPreview() {
    this.warn(null);
    if (this.previewFrame) cancelAnimationFrame(this.previewFrame);
    this.previewFrame = 0;
    this.previewShape = null; this.previewShell = null;
    if (this.proxy.visible) { this.proxy.visible = false; this.showPreview(false); }
  }
  pickPaint(x: number, y: number): number[] {
    return this.pick((sx, sy) => Math.hypot(sx - x, sy - y) <= (this.settings?.radius ?? 32));
  }
  pickPolygon(polygon: [number, number][]): number[] {
    return this.pick((x, y) => insidePolygon(x, y, polygon));
  }
  private pick(contains: (x: number, y: number) => boolean): number[] {
    if (!this.enabled || !this.shape || !this.shell) return [];
    const g = this.shape.grid, r = this.el.getBoundingClientRect(), v = new THREE.Vector3();
    const camera: Vec3 = [this.camera.position.x, this.camera.position.y, this.camera.position.z];
    const hits: number[] = [];
    this.camera.updateMatrixWorld();
    for (const i of selectionDomain(g, this.settings?.coarse)) {
      const p: Vec3 = [g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2]];
      v.set(...p).project(this.camera);
      if (v.z < -1 || v.z > 1 || v.x < -1 || v.x > 1 || v.y < -1 || v.y > 1 || !contains((v.x + 1) / 2 * r.width + r.left, (1 - v.y) / 2 * r.height + r.top)) continue;
      if (visibleVertex(p, [g.nrm[i * 3], g.nrm[i * 3 + 1], g.nrm[i * 3 + 2]], camera, this.shell.raycast)) hits.push(i);
    }
    return hits;
  }
}
