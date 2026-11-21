/** Surface-UV point editor. Only an uncut level-2 proxy is updated during a drag; release commits once. */
import * as THREE from 'three';
import { buildShape, SCULPT_LEVEL, type ShapeBuild } from '../../body/build';
import { applyBodyLines } from '../../body/lines';
import { gridNormals, pushClear, type SurfaceGrid } from '../../body/grid';
import { constrainTub, tubHalfWidth } from '../../body/open-wheel';
import { makeSurface } from '../../body/surface';
import type { BodySurface, CarLayout } from '../../core/contracts';
import type { CarDesign } from '../../core/design';
import type { Vec3 } from '../../core/mesh';
import { moveLinePoint, withBodyLine } from '../state/line-ops';
import type { DesignStore } from '../state/store';

export class LineEditor {
  private overlay = new THREE.Group();
  private proxy = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ color: 0x71958c, metalness: 0.25, roughness: 0.4, side: THREE.DoubleSide }));
  private design: CarDesign | null = null;
  private id: string | null = null;
  private enabled = false;
  private shell: BodySurface | null = null;
  private base: ShapeBuild | null = null;
  private handles: { index: number; point: Vec3 }[] = [];
  private ray = new THREE.Raycaster();
  private drag: { before: CarDesign; after: CarDesign; id: string; index: number; x: number; y: number } | null = null;
  private frame = 0;
  constructor(private scene: THREE.Scene, private camera: THREE.PerspectiveCamera, private el: HTMLElement, private store: DesignStore, private dirty: () => void, private showPreview: (on: boolean) => void) {
    scene.add(this.overlay, this.proxy); this.proxy.visible = false;
  }
  setState(design: CarDesign, id: string | null, enabled: boolean) {
    if (this.drag && (design !== this.drag.before || !enabled || id !== this.id)) this.cancel();
    const changed = design !== this.design;
    this.design = design; this.id = id; this.enabled = enabled;
    if (enabled && (changed || !this.base)) {
      this.base = buildShape({ ...design, body: { ...design.body, lines: [] } }, SCULPT_LEVEL);
      this.shell = makeSurface(this.base.grid, {} as CarLayout);
    }
    if (!enabled) { this.clearOverlay(); this.base = null; this.shell = null; }
    else this.draw(design);
  }
  private hit(x: number, y: number) {
    if (!this.shell) return null;
    const r = this.el.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2((x - r.left) / r.width * 2 - 1, 1 - (y - r.top) / r.height * 2), this.camera);
    const ray = this.ray.ray;
    return this.shell.raycast([ray.origin.x, ray.origin.y, ray.origin.z], [ray.direction.x, ray.direction.y, ray.direction.z]);
  }
  /** Left click appends a surface hit while drawing, or starts a visible-point drag. */
  down(x: number, y: number, drawing: boolean): boolean {
    if (!this.enabled || !this.design || !this.id || !this.base) return false;
    const line = this.design.body.lines?.find((l) => l.id === this.id);
    if (!line || !line.visible) return false;
    const hit = this.hit(x, y);
    if (drawing) {
      if (!hit) return false;
      this.store.update((d) => withBodyLine(d, line.id, { points: [...line.points, [hit.u, hit.v]] }));
      return true;
    }
    const r = this.el.getBoundingClientRect();
    let nearest = -1, best = 14 * 14;
    for (const h of this.handles) {
      const p = new THREE.Vector3(...h.point).project(this.camera);
      if (p.z < -1 || p.z > 1) continue;
      const dx = (p.x + 1) / 2 * r.width + r.left - x, dy = (1 - p.y) / 2 * r.height + r.top - y;
      // Occlusion against the uncut skin, including in X-ray mode.
      const eye: Vec3 = [this.camera.position.x, this.camera.position.y, this.camera.position.z];
      const delta = h.point.map((v, i) => v - eye[i]) as Vec3;
      const length = Math.hypot(...delta);
      const visible = this.shell!.raycast(eye, delta.map((v) => v / length) as Vec3);
      if (visible && Math.hypot(...visible.position.map((v, i) => v - h.point[i])) > Math.abs(line.depth) + 0.04) continue;
      if (dx * dx + dy * dy < best) { best = dx * dx + dy * dy; nearest = h.index; }
    }
    if (nearest < 0) return false;
    this.drag = { before: this.design, after: this.design, id: this.id, index: nearest, x, y };
    return true;
  }
  move(x: number, y: number) {
    if (!this.drag) return;
    this.drag.x = x; this.drag.y = y;
    if (!this.frame) this.frame = requestAnimationFrame(() => { this.frame = 0; this.preview(); });
  }
  private preview() {
    const d = this.drag, base = this.base;
    if (!d || !base) return;
    const hit = this.hit(d.x, d.y);
    if (!hit) return;
    d.after = moveLinePoint(d.before, d.id, d.index, [hit.u, hit.v]);
    const grid = { ...base.grid, pos: new Float64Array(base.grid.pos) };
    applyBodyLines(grid, d.after.body.lines);
    this.clearWheels(grid);
    const geometry = this.proxy.geometry;
    const positions = Float32Array.from(grid.pos), normals = Float32Array.from(gridNormals(grid.pos, grid.U, grid.V));
    if (!geometry.getAttribute('position')) {
      const indices: number[] = [];
      for (let i = 0; i < grid.U - 1; i++) for (let j = 0; j < grid.V; j++) {
        const a = i * grid.V + j, b = (i + 1) * grid.V + j, c = (i + 1) * grid.V + (j + 1) % grid.V, e = i * grid.V + (j + 1) % grid.V;
        indices.push(a, b, c, a, c, e);
      }
      geometry.setIndex(indices); geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3)); geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    } else {
      (geometry.getAttribute('position') as THREE.BufferAttribute).copyArray(positions).needsUpdate = true;
      (geometry.getAttribute('normal') as THREE.BufferAttribute).copyArray(normals).needsUpdate = true;
    }
    geometry.computeBoundingSphere();
    this.proxy.visible = true; this.showPreview(true); this.draw(d.after, grid); this.dirty();
  }
  up() {
    if (!this.drag) return;
    if (this.frame) { cancelAnimationFrame(this.frame); this.frame = 0; this.preview(); }
    const d = this.drag; this.drag = null;
    this.proxy.visible = false; this.showPreview(false);
    const before = d.before.body.lines?.find((l) => l.id === d.id)?.points[d.index];
    const after = d.after.body.lines?.find((l) => l.id === d.id)?.points[d.index];
    if (this.store.design === d.before && before && after && Math.hypot(before[0] - after[0], before[1] - after[1]) > 1e-6) this.store.commit(d.after);
    this.draw(this.store.design); this.dirty();
  }
  cancel() {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0; this.drag = null; this.proxy.visible = false; this.showPreview(false);
    if (this.design && this.enabled) this.draw(this.design);
    this.dirty();
  }
  private clearOverlay() {
    for (const o of [...this.overlay.children]) {
      const object = o as THREE.Line | THREE.Points;
      object.geometry.dispose(); (object.material as THREE.Material).dispose(); this.overlay.remove(o);
    }
    this.handles = [];
  }
  private clearWheels(grid: SurfaceGrid) {
    if (!this.base || !this.design) return;
    if (this.base.cage.info.openWheels) constrainTub(grid.pos, tubHalfWidth(this.base.cage.info.values, this.design.wheels));
    pushClear(grid.pos, this.base.cage.info.arches);
  }
  private draw(design: CarDesign, preview?: SurfaceGrid) {
    this.clearOverlay();
    if (!this.enabled || !this.shell) return;
    const grid = preview ?? { ...this.base!.grid, pos: new Float64Array(this.base!.grid.pos) };
    if (!preview) { applyBodyLines(grid, design.body.lines); this.clearWheels(grid); }
    const overlaySurface = makeSurface(grid, {} as CarLayout);
    for (const line of design.body.lines ?? []) {
      if (!line.visible) continue;
      const selected = line.id === this.id;
      for (const mirror of line.mirror ? [false, true] : [false]) {
        const markers: THREE.Vector3[] = [];
        const at = (u: number, v: number) => {
          const p = overlaySurface.pointAt(u, mirror ? 1 - v : v);
          return new THREE.Vector3(...p.position.map((x, c) => x + p.normal[c] * 0.006) as Vec3);
        };
        const points: THREE.Vector3[] = [];
        line.points.forEach(([u, v], i) => {
          const marker = at(u, v); markers.push(marker);
          if (selected && !mirror) this.handles.push({ index: i, point: marker.toArray() as Vec3 });
          if (i === 0) points.push(marker);
          else {
            const a = line.points[i - 1], dv = ((v - a[1] + 1.5) % 1) - 0.5;
            const samples = Math.max(2, Math.ceil(Math.hypot(u - a[0], dv) / 0.008));
            for (let k = 1; k <= samples; k++) points.push(at(a[0] + (u - a[0]) * k / samples, a[1] + dv * k / samples));
          }
        });
        if (!points.length) continue;
        const g = new THREE.BufferGeometry().setFromPoints(points);
        const path = new THREE.Line(g, new THREE.LineBasicMaterial({ color: selected ? 0xffd48a : 0x7fd6c9, depthTest: true }));
        this.overlay.add(path);
        if (selected && !mirror) this.overlay.add(new THREE.Points(new THREE.BufferGeometry().setFromPoints(markers), new THREE.PointsMaterial({ size: 12, sizeAttenuation: false, color: 0xffd48a, depthTest: true })));
      }
    }
    this.dirty();
  }
  dispose() { this.cancel(); this.clearOverlay(); this.scene.remove(this.proxy, this.overlay); this.proxy.geometry.dispose(); this.proxy.material.dispose(); }
}
