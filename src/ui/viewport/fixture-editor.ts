/** Surface drag and local 3-axis gizmo. Render previews never enter history; release commits once. */
import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { CarDesign, FixtureInstance } from '../../core/design';
import type { Vec3 } from '../../core/mesh';
import { fixtureLocalOffset, fixturePose, frameMatrix, type FixtureFrame } from '../../parts/fixture-transform';
import { designStore, notify, projectPoint } from '../state/app';
import { commitFixtureGesture } from '../state/fixture-ops';

type Transform = 'translate' | 'rotate' | 'scale';
type Gesture = { design: CarDesign; fixture: FixtureInstance; frame: FixtureFrame; matrix: THREE.Matrix4; patch: Partial<FixtureInstance>; mirrored: boolean; startCursor?: Vec3; through?: Vec3; kind: 'gizmo' | 'surface'; targetFrame?: FixtureFrame };
/** The host's frame is already seated on the body at the slid position, so the slide offset is not applied twice. */
const seat = (f: FixtureInstance): FixtureInstance => ({ ...f, localOffset: [0, 0, 0] });
const reflect = (v: Vec3, mirrored: boolean): Vec3 => mirrored ? [-v[0], v[1], v[2]] : v;
const matrixOf = (f: FixtureFrame, fixture: FixtureInstance) => new THREE.Matrix4().fromArray(frameMatrix(fixturePose(f, fixture))).scale(new THREE.Vector3(...fixture.scale));

export class FixtureEditor {
  private gizmo: TransformControls;
  private anchor = new THREE.Object3D();
  private helper: THREE.Object3D;
  private current: { design: CarDesign; fixture: FixtureInstance; frame: FixtureFrame } | null = null;
  private gesture: Gesture | null = null;
  private mode: Transform = 'translate';
  private pending: Promise<void> = Promise.resolve();
  private sequence = 0;
  private frameRequest = 0;
  private pointer: { x: number; y: number; free: boolean } | null = null;
  private releasing = false;
  private refineTimer: ReturnType<typeof setTimeout> | null = null;
  private refineNext: { fixture: FixtureInstance; delta: THREE.Matrix4 } | null = null;
  /** Minimum gap (ms) between blended-shape rebuild requests while dragging. */
  static readonly REFINE_MS = 120;

  constructor(private scene: THREE.Scene, camera: THREE.PerspectiveCamera, el: HTMLElement, private orbit: OrbitControls,
    private dirty: () => void,
    private pickShell: (x: number, y: number) => { point: Vec3 } | null,
    private dragPoint: (x: number, y: number, through: Vec3) => Vec3 | null,
    private preview: (id: string, delta: THREE.Matrix4 | null) => void,
    /** Optional: asked (throttled, never per pointer move) for the blended shape of the dragged fixture. */
    private refine?: (fixture: FixtureInstance, delta: THREE.Matrix4) => void) {
    this.gizmo = new TransformControls(camera, el);
    this.helper = this.gizmo.getHelper();
    this.gizmo.setSpace('local'); this.gizmo.setSize(0.75);
    scene.add(this.anchor, this.helper);
    this.helper.visible = false; this.gizmo.enabled = false;
    this.gizmo.addEventListener('change', dirty);
    this.gizmo.addEventListener('mouseDown', () => {
      const c = this.current;
      if (!c) return;
      if (this.gesture || this.releasing) return;
      this.gesture = { ...c, matrix: matrixOf(c.frame, c.fixture), patch: {}, mirrored: false, kind: 'gizmo' };
      this.orbit.enabled = false;
    });
    this.gizmo.addEventListener('objectChange', () => this.gizmoChange());
    this.gizmo.addEventListener('mouseUp', () => { if (this.gesture?.kind === 'gizmo') void this.finish(); });
  }

  handlesPointer() { return this.gizmo.enabled && (this.gizmo.axis !== null || this.gizmo.dragging); }
  get dragging() { return this.gesture !== null; }
  setState(design: CarDesign, id: string | null, frame: FixtureFrame | undefined, enabled: boolean, mode: Transform) {
    if (this.gesture && (!enabled || this.gesture.design !== design || this.gesture.fixture.id !== id || this.mode !== mode)) this.cancelDrag();
    const fixture = design.fixtures.find((f) => f.id === id);
    this.current = enabled && fixture && frame ? { design, fixture: seat(fixture), frame } : null;
    this.mode = mode;
    if (!this.gesture) this.refresh();
  }
  private refresh() {
    this.gizmo.detach();
    this.gizmo.enabled = !!this.current;
    this.helper.visible = !!this.current;
    if (this.current) {
      const c = this.current;
      matrixOf(c.frame, c.fixture).decompose(this.anchor.position, this.anchor.quaternion, this.anchor.scale);
      this.anchor.updateMatrixWorld(true);
      this.gizmo.setMode(this.mode); this.gizmo.attach(this.anchor);
    }
    this.dirty();
  }
  private show(patch: Partial<FixtureInstance>, frame?: FixtureFrame) {
    const g = this.gesture;
    if (!g) return;
    g.patch = patch; g.targetFrame = frame ?? g.frame;
    const next = { ...g.fixture, ...patch };
    const m = matrixOf(frame ?? g.frame, next);
    const delta = m.clone().multiply(g.matrix.clone().invert());
    this.preview(g.fixture.id, delta);
    this.queueRefine(next, delta);
    if (g.kind === 'surface') { m.decompose(this.anchor.position, this.anchor.quaternion, this.anchor.scale); this.anchor.updateMatrixWorld(true); }
    this.dirty();
  }
  private queueRefine(fixture: FixtureInstance, delta: THREE.Matrix4) {
    if (!this.refine) return;
    this.refineNext = { fixture, delta };
    if (this.refineTimer) return;
    this.refineTimer = setTimeout(() => {
      this.refineTimer = null;
      const n = this.refineNext;
      this.refineNext = null;
      if (n && this.gesture) this.refine?.(n.fixture, n.delta);
    }, FixtureEditor.REFINE_MS);
  }
  private stopRefine() {
    if (this.refineTimer) clearTimeout(this.refineTimer);
    this.refineTimer = null; this.refineNext = null;
  }
  private gizmoChange() {
    const g = this.gesture;
    if (!g || g.kind !== 'gizmo') return;
    const patch: Partial<FixtureInstance> = {};
    if (this.mode === 'translate') patch.localOffset = fixtureLocalOffset(g.frame, this.anchor.position.toArray(), g.fixture.offset);
    if (this.mode === 'scale') patch.scale = this.anchor.scale.toArray().map((s) => Math.min(10, Math.max(0.01, Math.abs(s)))) as Vec3;
    if (this.mode === 'rotate') {
      const base = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().fromArray(frameMatrix({ ...g.frame, origin: [0, 0, 0] })));
      const e = new THREE.Euler().setFromQuaternion(base.invert().multiply(this.anchor.quaternion), 'XYZ');
      patch.rotation3 = [e.x, e.y, e.z].map(THREE.MathUtils.radToDeg) as Vec3;
      patch.rotation = patch.rotation3[2];
    }
    this.show(patch);
  }
  beginSurface(id: string, mirrored: boolean, x: number, y: number) {
    const c = this.current;
    if (!c || c.fixture.id !== id || this.releasing) return false;
    this.cancelDrag();
    const origin = reflect(fixturePose(c.frame, c.fixture).origin, mirrored);
    const startCursor = this.dragPoint(x, y, origin);
    this.gesture = { ...c, matrix: matrixOf(c.frame, c.fixture), patch: {}, mirrored, through: origin, startCursor: startCursor ?? origin, kind: 'surface' };
    this.orbit.enabled = false;
    return true;
  }
  moveSurface(x: number, y: number, free: boolean) {
    if (this.gesture?.kind !== 'surface' || this.releasing) return;
    this.pointer = { x, y, free };
    if (!this.frameRequest) this.frameRequest = requestAnimationFrame(() => { this.frameRequest = 0; this.flushPointer(); });
  }
  private flushPointer() {
    const g = this.gesture, p = this.pointer;
    this.pointer = null;
    if (!g || g.kind !== 'surface' || !p) return;
    const seq = this.sequence + 1;
    // Always stays on the body: raycast the shell under the cursor; on a miss use the nearest surface point to where
    // the cursor is (a view-plane point through the fixture), never a free-floating position.
    const hit = this.pickShell(p.x, p.y);
    const target = hit?.point ?? this.dragPoint(p.x, p.y, g.through!);
    if (!target) return;
    this.sequence = seq;
    this.pending = projectPoint(reflect(target, g.mirrored)).then((sp) => {
      if (!sp?.fixtureFrame || this.gesture !== g || seq !== this.sequence || designStore.design !== g.design) return;
      this.show({ anchor: { u: sp.u, v: sp.v }, localOffset: [0, 0, 0], ...(g.fixture.values.shape === 'bodyOpening' ? { values: { ...g.fixture.values, fitOpening: false } } : {}) }, sp.fixtureFrame);
    }).catch((e) => { if (this.gesture === g) notify(`Fixture placement failed: ${e instanceof Error ? e.message : e}`, 'error'); });
  }
  async endSurface() { if (this.gesture?.kind === 'surface') await this.finish(); }
  private async finish() {
    const g = this.gesture;
    if (!g || this.releasing) return;
    this.releasing = true;
    if (this.frameRequest) { cancelAnimationFrame(this.frameRequest); this.frameRequest = 0; }
    this.flushPointer();
    await this.pending;
    if (this.gesture !== g) { this.releasing = false; return; }
    this.stopRefine();
    if (g.kind === 'gizmo' && g.patch.localOffset) {
      // A dragged offset never stays in mid-air: it becomes the nearest point on the body.
      const origin = fixturePose(g.frame, { ...g.fixture, ...g.patch }).origin;
      const sp = await projectPoint(origin).catch(() => null);
      if (this.gesture !== g) { this.releasing = false; return; }
      if (sp) g.patch = { ...g.patch, anchor: { u: sp.u, v: sp.v }, localOffset: [0, 0, 0] };
      g.targetFrame = sp?.fixtureFrame ?? g.targetFrame;
    }
    this.gesture = null; this.releasing = false; this.stopRefine();
    // Keep the preview until the rebuilt geometry arrives, avoiding a flash back on release.
    const changed = commitFixtureGesture(designStore, g.design, g.fixture.id, g.patch);
    if (!changed) this.preview(g.fixture.id, null);
    if (changed) { const design = designStore.design; this.current = { design, fixture: seat(design.fixtures.find((f) => f.id === g.fixture.id)!), frame: g.targetFrame ?? g.frame }; }
    this.orbit.enabled = true;
    this.refresh();
  }
  cancelDrag() {
    if (this.frameRequest) cancelAnimationFrame(this.frameRequest);
    this.frameRequest = 0; this.pointer = null; this.sequence++;
    const g = this.gesture;
    this.gesture = null; this.releasing = false; this.stopRefine();
    if (g) this.preview(g.fixture.id, null);
    this.gizmo.dragging = false; this.gizmo.axis = null;
    this.orbit.enabled = true; this.refresh();
  }
  dispose() {
    this.cancelDrag(); this.gizmo.dispose(); this.scene.remove(this.anchor, this.helper);
  }
}
