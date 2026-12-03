import { referenceScales } from '../../core/reference-calibration';
import { diagnosticMaterial, type SurfaceView } from './surface-diagnostics';
import { LineEditor } from './line-editor';
import { designStore } from '../state/app';
import { rasterPaint } from '../../parts/paint-texture';
import * as THREE from 'three';
import { FixtureEditor } from './fixture-editor';
import { MorphEditor } from './morph-editor';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { MaterialLook } from '../../core/contracts';
import type { MaterialId, MeshData, Vec3 } from '../../core/mesh';
import { instanceOfMesh } from '../../parts/light-meshes';
import { materialLook } from '../../parts';
import type { BuiltLite, PillarHandle } from '../build/types';
import type { ReferenceImage } from '../../core/design';
import { VIEW_AXES, viewOfDirection } from '../reference/reference';
import { PHOTO_DIRS, PhotoStage, captureSize, fitDistance, focalToFov, type PhotoSettings, type PhotoView } from './photo';

export interface ViewOptions {
  wireframe: boolean;
  surfaceView?: SurfaceView;
  cage: boolean;
  xray: boolean;
  wheels: boolean;
  grid: boolean;
  engineView: boolean;
  /** Part ids to highlight (panel selection) and exact fixture instance ids (fixture selection). */
  highlightParts: string[];
  highlightNames: string[];
  /** Cage edit mode: show draggable control points; indices of the selected ones. */
  cageEdit: boolean;
  cageSelection: number[];
  pillarEdit: boolean;
  holesEdit: boolean;
  selectedHole: string | null;
}

export interface Hit {
  point: Vec3;
  normal: Vec3;
  part: string;
  meshName: string;
  distance: number;
  paintTarget?: string;
  paintPoint?: [number, number];
}

const REDUCED = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const SHELL = /^(body|hood|trunk|roof|glass|door_|bumper_|fender_|aero)/;

export class SceneController {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(32, 1, 0.05, 600);
  readonly controls: OrbitControls;
  readonly morph: MorphEditor;
  readonly lines: LineEditor;
  readonly fixtures: FixtureEditor;
  /** Photo mode: hides the editor scene and dresses the backdrop, floor and lights. */
  readonly photo: PhotoStage;
  private photoView: { pos: THREE.Vector3; target: THREE.Vector3; fov: number } | null = null;
  /** Set by the viewport: rebuilds just the dragged fixture on the build worker and calls back with its blended meshes. */
  onRefine: ((fixture: import('../../core/design').FixtureInstance, delta: THREE.Matrix4) => void) | null = null;
  private morphPreview = false;
  private surfaceDiagnostic = diagnosticMaterial();
  private paintTexture: THREE.DataTexture | null = null;
  private root = new THREE.Group();
  private meshes = new Map<string, THREE.Mesh>();
  private mats = new Map<string, THREE.MeshPhysicalMaterial>();
  private xmats = new Map<string, THREE.MeshPhysicalMaterial>();
  private overlay = new THREE.Group();
  /** Shared by every selection overlay; rebuilding selection must not allocate a material per render. */
  private overlayMat = new THREE.MeshBasicMaterial({ color: 0xe9b86a, transparent: true, opacity: 0.42, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide });
  private environment: THREE.Texture | null = null;
  /** Translucent preview of a catalogue part being dragged over the body (never picked, never in history). */
  private ghost = new THREE.Group();
  /** Blended replacement for the rigid preview of the fixture being dragged. */
  private blended = new THREE.Group();
  private blendedFor: { id: string; builtAt: THREE.Matrix4 } | null = null;
  private lastDelta = new THREE.Matrix4();
  private cage = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x7fd6c9, depthTest: false, transparent: true, opacity: 0.8 }));
  private grid: THREE.GridHelper;
  private shadow: THREE.Mesh;
  private ground: THREE.Mesh;
  private ring: THREE.Mesh;
  private sphere: THREE.Mesh;
  private cagePts = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ size: 6, sizeAttenuation: false, color: 0x7fd6c9, depthTest: false, transparent: true, opacity: 0.7 }));
  private cageSelPts = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ size: 12, sizeAttenuation: false, color: 0xe9b86a, depthTest: false, transparent: true }));
  private pillarPts = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ size: 14, sizeAttenuation: false, color: 0xe9b86a, depthTest: false, transparent: true }));
  private pillarHandles: PillarHandle[] = [];
  private holeLines = new THREE.Group();
  private holeCenters = new Map<string, Vec3>();
  private raycaster = new THREE.Raycaster();
  private dirty = true;
  private raf = 0;
  private disposed = false;
  private ro: ResizeObserver;
  private opts: ViewOptions = { wireframe: false, cage: false, xray: false, wheels: true, grid: true, engineView: false, highlightParts: [], highlightNames: [], cageEdit: false, cageSelection: [], pillarEdit: false, holesEdit: false, selectedHole: null };
  private car: BuiltLite | null = null;
  private tween: { t0: number; dur: number; fromPos: THREE.Vector3; toPos: THREE.Vector3; fromT: THREE.Vector3; toT: THREE.Vector3 } | null = null;
  private framed = false;
  /** Blue region tint for the setting being hovered/dragged (shares the body geometry; only uniforms change, no rebuild). */
  private hlGroup = new THREE.Group();
  private hlPairs: { src: THREE.Mesh; tint: THREE.Mesh }[] = [];
  private hlMat = regionTintMaterial();
  private hlTarget = 0;
  private hlLevel = 0;

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.setClearColor(0x000000, 0);
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.classList.add('gl');

    this.camera.up.set(0, 0, 1);
    this.scene.add(this.refGroup);
    this.camera.position.set(5, -6, 2.6);
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.environment;
    pm.dispose();

    const key = new THREE.DirectionalLight(0xfff1e0, 1.6);
    key.position.set(-4, -5, 7);
    const fill = new THREE.DirectionalLight(0xbfd6ff, 0.55);
    fill.position.set(6, 3, 3);
    const rim = new THREE.DirectionalLight(0xffffff, 0.5);
    rim.position.set(0, 7, 4);
    this.hlGroup.renderOrder = 6;
    this.scene.add(key, fill, rim, this.root, this.overlay, this.hlGroup, this.holeLines, this.ghost, this.blended);

    this.grid = new THREE.GridHelper(20, 40, 0x3b4452, 0x262d37);
    this.grid.rotation.x = Math.PI / 2;
    this.grid.position.z = 0.002;
    (this.grid.material as THREE.Material).transparent = true;
    (this.grid.material as THREE.Material).opacity = 0.55;
    this.scene.add(this.grid);

    this.ground = new THREE.Mesh(new THREE.CircleGeometry(14, 64), new THREE.MeshBasicMaterial({ map: radialTexture([[0, 'rgba(60,70,84,0.55)'], [0.6, 'rgba(40,46,56,0.25)'], [1, 'rgba(30,34,40,0)']]), transparent: true, depthWrite: false }));
    this.ground.position.z = -0.002;
    this.scene.add(this.ground);
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: radialTexture([[0, 'rgba(0,0,0,0.75)'], [0.55, 'rgba(0,0,0,0.35)'], [1, 'rgba(0,0,0,0)']]), transparent: true, depthWrite: false }));
    this.shadow.position.z = 0.003;
    this.scene.add(this.shadow);
    this.photo = new PhotoStage(this.scene, this.root, [key, fill, rim], this.shadow);

    this.cage.renderOrder = 10;
    this.cage.visible = false;
    this.cage.frustumCulled = false;
    this.scene.add(this.cage);

    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.94, 1, 64), new THREE.MeshBasicMaterial({ color: 0xe9b86a, transparent: true, opacity: 0.95, depthTest: false, side: THREE.DoubleSide }));
    this.ring.visible = false;
    this.ring.renderOrder = 20;
    this.scene.add(this.ring);

    this.sphere = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.MeshBasicMaterial({ color: 0xe9b86a, transparent: true, opacity: 0.1, depthWrite: false }));
    this.sphere.visible = false;
    this.sphere.renderOrder = 19;
    this.scene.add(this.sphere);
    for (const p of [this.cagePts, this.cageSelPts, this.pillarPts]) {
      p.visible = false;
      p.renderOrder = 30;
      p.frustumCulled = false;
      this.scene.add(p);
    }

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !REDUCED;
    this.controls.dampingFactor = 0.12;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.minDistance = 1.2;
    this.controls.maxDistance = 30;
    this.controls.target.set(0, 0, 0.6);
    this.controls.addEventListener('change', () => (this.invalidate()));
    this.morph = new MorphEditor(this.scene, this.camera, this.renderer.domElement, this.controls, () => { this.invalidate(); }, (active) => {
      this.morphPreview = active;
      this.refreshMaterials();
    });
    this.lines = new LineEditor(this.scene, this.camera, this.renderer.domElement, designStore, () => { this.invalidate(); }, (active) => {
      this.morphPreview = active;
      this.refreshMaterials();
    });

    this.fixtures = new FixtureEditor(this.scene, this.camera, this.renderer.domElement, this.controls, () => { this.invalidate(); },
      (x, y) => this.pickShell(x, y), (x, y, through) => this.dragPoint(x, y, through), (id, delta) => this.previewFixture(id, delta), (fixture, delta) => this.onRefine?.(fixture, delta));

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    this.invalidate();
  }

  /** Schedule one render pass. Active damping/tweens/highlights request their next pass; an idle scene owns no rAF. */
  private invalidate() {
    this.dirty = true;
    if (!this.raf && !this.disposed) this.raf = requestAnimationFrame(this.renderFrame);
  }

  private renderFrame = () => {
    this.raf = 0;
    if (this.disposed) return;
    this.stepTween();
    this.stepHighlight();
    const controlsMoving = this.controls.update();
    if (controlsMoving) this.dirty = true;
    if (this.dirty) {
      this.dirty = false;
      this.syncReferenceVisibility();
      if (this.photo.active) this.photo.suppress();
      // the near-orthographic camera sits far away: a 600 m depth range would z-fight (dark scribbles on the doors),
      // so the planes hug the car (a few metres around the orbit target) there
      const far = this.camera.fov < 5 ? this.camera.position.distanceTo(this.controls.target) : 0;
      const near = far ? Math.max(0.05, far - 8) : 0.05, farPlane = far ? far + 8 : 600;
      if (this.camera.near !== near || this.camera.far !== farPlane) { this.camera.near = near; this.camera.far = farPlane; this.camera.updateProjectionMatrix(); }
      this.renderer.render(this.scene, this.camera);
    }
    if (controlsMoving || this.tween || this.hlLevel !== this.hlTarget || this.hlLevel > 0) this.invalidate();
  };

  private resize() {
    const w = Math.max(1, this.host.clientWidth),
      h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.render(this.scene, this.camera);
    this.invalidate();
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.photo.dispose();
    this.ro.disconnect();
    this.morph.dispose();
    this.lines.dispose();
    this.fixtures.dispose();
    this.surfaceDiagnostic.dispose();
    this.hlMat.dispose();
    this.overlayMat.dispose();
    this.paintTexture?.dispose();
    this.environment?.dispose();
    for (const r of this.refMeshes.values()) this.disposeRef(r.mesh);
    for (const m of [...this.mats.values(), ...this.xmats.values()]) m.dispose();
    // Car/preview geometry is replaced frequently and shared by highlight/overlay meshes;
    // dispose each owning group once, never the sharing views.
    for (const mesh of this.meshes.values()) mesh.geometry.dispose();
    this.disposeGroup(this.ghost);
    this.disposeGroup(this.blended);
    for (const c of [...this.holeLines.children]) {
      (c as THREE.Line).geometry?.dispose();
      ((c as THREE.Line).material as THREE.Material)?.dispose();
    }
    for (const o of [this.ground, this.shadow, this.ring, this.sphere]) {
      o.geometry.dispose();
      const m = o.material as THREE.MeshBasicMaterial;
      m.map?.dispose();
      m.dispose();
    }
    this.grid.geometry.dispose();
    for (const m of (Array.isArray(this.grid.material) ? this.grid.material : [this.grid.material])) m.dispose();
    for (const o of [this.cage, this.cagePts, this.cageSelPts, this.pillarPts]) {
      o.geometry.dispose();
      const ms = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of ms) m.dispose();
    }
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private material(id: string, look: MaterialLook, xray: boolean): THREE.MeshPhysicalMaterial {
    const map = xray ? this.xmats : this.mats;
    let m = map.get(id);
    if (!m) {
      m = new THREE.MeshPhysicalMaterial({ side: THREE.DoubleSide });
      map.set(id, m);
    }
    m.color.setRGB(look.color[0], look.color[1], look.color[2], THREE.SRGBColorSpace);
    m.metalness = look.metalness;
    m.roughness = look.roughness;
    m.clearcoat = look.clearcoat ?? 0;
    m.clearcoatRoughness = look.clearcoatRoughness ?? 0.05;
    if (look.emissive) {
      m.emissive.setRGB(look.emissive[0], look.emissive[1], look.emissive[2], THREE.SRGBColorSpace);
      m.emissiveIntensity = 1;
    } else m.emissive.setRGB(0, 0, 0);
    const glass = look.opacity < 1;
    m.opacity = xray ? Math.min(look.opacity, 0.16) : look.opacity;
    m.transparent = glass || xray;
    m.depthWrite = !m.transparent;
    m.envMapIntensity = glass ? 1.6 : 1;
    m.wireframe = this.opts.wireframe;
    m.needsUpdate = true;
    return m;
  }

  /** Transient paint preview: no geometry rebuild or undo entries during a gesture. */
  previewPaint(design: BuiltLite['design']) {
    if (!this.car) return;
    this.car = {...this.car, design};
    this.updatePaintTexture();
    this.refreshMaterials();
    this.invalidate();
  }

  private updatePaintTexture() {
    this.paintTexture?.dispose();
    this.paintTexture = null;
    if (this.car!.design.artwork?.layers.length) {
      const tex = rasterPaint(this.car!.design, this.car!.meshes, 1024);
      const rgba = new Uint8Array(tex.size * tex.size * 4);
      for (let i=0;i<tex.size*tex.size;i++) { rgba[i*4]=tex.rgb[i*3]; rgba[i*4+1]=tex.rgb[i*3+1]; rgba[i*4+2]=tex.rgb[i*3+2]; rgba[i*4+3]=255; }
      this.paintTexture = new THREE.DataTexture(rgba,tex.size,tex.size,THREE.RGBAFormat);
      this.paintTexture.colorSpace = THREE.SRGBColorSpace;
      this.paintTexture.magFilter = THREE.LinearFilter;
      this.paintTexture.minFilter = THREE.LinearMipmapLinearFilter;
      this.paintTexture.generateMipmaps = true;
      this.paintTexture.anisotropy = Math.min(8,this.renderer.capabilities.getMaxAnisotropy());
      this.paintTexture.needsUpdate = true;
    }
  }

  setCar(car: BuiltLite) {
    const first = !this.car;
    this.car = car;
    this.disposeGroup(this.blended);
    this.blendedFor = null;
    this.lastDelta.identity();
    this.updatePaintTexture();
    const seen = new Set<string>();
    for (const m of car.meshes) {
      seen.add(m.name);
      let mesh = this.meshes.get(m.name);
      const geo = mesh?.geometry;
      const pos = geo?.getAttribute('position') as THREE.BufferAttribute | undefined;
      if (mesh && geo && pos && pos.count === m.positions.length / 3 && geo.index && geo.index.count === m.indices.length) {
        (pos.array as Float32Array).set(m.positions);
        pos.needsUpdate = true;
        const nrm = geo.getAttribute('normal') as THREE.BufferAttribute;
        if (m.normals) {
          (nrm.array as Float32Array).set(m.normals);
          nrm.needsUpdate = true;
        }
        (geo.index.array as Uint32Array).set(m.indices);
        geo.index.needsUpdate = true;
        const uv = geo.getAttribute('uv') as THREE.BufferAttribute | undefined;
        if (uv && m.uvs) { (uv.array as Float32Array).set(m.uvs); uv.needsUpdate = true; }
        geo.computeBoundingSphere();
        geo.computeBoundingBox();
      } else {
        if (mesh) {
          mesh.geometry.dispose();
        } else {
          mesh = new THREE.Mesh();
          this.root.add(mesh);
          this.meshes.set(m.name, mesh);
        }
        mesh.geometry = toGeometry(m);
      }
      mesh.matrixAutoUpdate = true; mesh.position.set(0, 0, 0); mesh.quaternion.identity(); mesh.scale.set(1, 1, 1); mesh.updateMatrix();
      mesh.userData = { part: m.part, material: m.material, paintTarget: m.paintTarget, paintChart: m.paintChart };
      mesh.name = m.name;
    }
    for (const [name, mesh] of [...this.meshes]) {
      if (!seen.has(name)) {
        this.root.remove(mesh);
        mesh.geometry.dispose();
        this.meshes.delete(name);
      }
    }
    this.refreshMaterials();
    this.updateCage();
    this.syncHighlightMeshes();
    const b = car.body.bounds;
    const sx = b.max[0] - b.min[0] || 2,
      sy = b.max[1] - b.min[1] || 4;
    this.shadow.scale.set(sx * 1.5, sy * 1.25, 1);
    this.shadow.position.set((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, 0.003);
    if ((!this.framed || first) && !this.photo.active) {
      this.framed = true;
      this.setView('front34', true);
    }
    this.invalidate();
  }

  private refreshMaterials() {
    if (!this.car) return;
    const paint = this.car.design.paint;
    for (const mesh of this.meshes.values()) {
      const id = mesh.userData.material as MaterialId;
      const part = String(mesh.userData.part);
      const baseLook = materialLook(id, paint, this.car.design.partPaint);
      // a blank body has no floor or interior yet: near-opaque glass keeps the far wheels from showing through the cabin
      const blankGlass = this.blankMode === 'body' && baseLook.opacity < 1;
      const look = blankGlass ? { ...baseLook, opacity: 0.98 } : baseLook;
      const xray = this.opts.xray && SHELL.test(part);
      const material = this.material(mesh.userData.paintChart ? `${id}__atlas` : blankGlass ? `${id}__blank` : id, look, xray);
      material.map = mesh.userData.paintChart ? this.paintTexture : null;
      if (material.map) material.color.setRGB(1,1,1);
      material.needsUpdate = true;
      const diagnostic = this.opts.surfaceView && this.opts.surfaceView !== 'paint' && SHELL.test(part) && (id === 'paint' || id === 'paint2' || id.startsWith('paint_')) && !mesh.name.startsWith('fx_');
      this.surfaceDiagnostic.uniforms.curvatureView.value = this.opts.surfaceView === 'curvature';
      this.surfaceDiagnostic.wireframe = this.opts.wireframe;
      mesh.material = diagnostic ? this.surfaceDiagnostic : material;
      mesh.visible = this.isVisible(part) && this.blankOk(mesh) && !(this.blendedFor && instanceOfMesh(this.car.design.fixtures, mesh.name)?.id === this.blendedFor.id);
    }
    this.updateOverlay();
  }

  private blankMode: 'off' | 'wheels' | 'body' = 'off';
  /**
   * While a blank body is being fitted from a few lines, only its outer skin shows: the inner frames, door shuts, engine-bay
   * liners and underbody sit just under the skin and poke through (dark scribbles, grey wedges) wherever a partial fit is not yet smooth.
   */
  private blankOk(mesh: THREE.Mesh): boolean {
    if (this.blankMode === 'off') return true;
    if (mesh.name.startsWith('fx_')) return false;
    const mat = String(mesh.userData.material);
    return !/^(wheel_|hub_)/.test(String(mesh.userData.part)) ? (mat === 'paint' || mat === 'glass') && !/underbody|inner/.test(mesh.name) : true;
  }
  /** Blank guided build: only the wheels (and the body shell once it can be fitted) show; everything else stays hidden. */
  setBlankBuild(mode: 'off' | 'wheels' | 'body') {
    if (mode === this.blankMode) return;
    this.blankMode = mode;
    this.refreshMaterials();
  }

  private isVisible(part: string): boolean {
    if (this.blankMode !== 'off') return /^(wheel_|hub_)/.test(part) ? this.opts.wheels : this.blankMode === 'body' && SHELL.test(part);
    if (this.morphPreview && /^(body|hood|trunk|roof|glass|door_|bumper_|fender_)/.test(part)) return false;
    if (this.opts.engineView) return part === 'engine';
    if (!this.opts.wheels && /^(wheel_|hub_)/.test(part)) return false;
    return true;
  }

  private updateOverlay() {
    for (const c of [...this.overlay.children]) {
      this.overlay.remove(c);
    }
    for (const mesh of this.meshes.values()) {
      if (!mesh.visible) continue;
      const hit = this.opts.highlightParts.includes(String(mesh.userData.part)) || this.opts.highlightNames.includes(instanceOfMesh(this.car?.design.fixtures ?? [], mesh.name)?.id ?? '');
      if (hit) this.overlay.add(new THREE.Mesh(mesh.geometry, this.overlayMat));
    }
    this.invalidate();
  }

  /** Tints the given body regions blue (null fades it out). Cheap: uniforms only. */
  setRegionHighlight(regions: RegionSet | null) {
    if (regions && regions.length) {
      const m = this.hlMat.uniforms;
      const side = { both: 0, outer: 1, centre: 2 } as const;
      regions.slice(0, 2).forEach((r, i) => {
        (m.uBox.value as THREE.Vector4[])[i].set(r.u[0], r.u[1], r.h[0], r.h[1]);
        (m.uSide.value as number[])[i] = side[r.side ?? 'both'];
      });
      m.uCount.value = Math.min(2, regions.length);
      this.hlTarget = 1;
    } else this.hlTarget = 0;
    this.invalidate();
  }

  private syncHighlightMeshes() {
    for (const p of this.hlPairs) this.hlGroup.remove(p.tint);
    this.hlPairs = [];
    const b = this.car?.body.bounds;
    if (b) {
      const u = this.hlMat.uniforms;
      (u.uMin.value as THREE.Vector3).set(b.min[0], b.min[1], b.min[2]);
      (u.uSize.value as THREE.Vector3).set(Math.max(1e-3, Math.abs(b.max[0]) , Math.abs(b.min[0])), Math.max(1e-3, b.max[1] - b.min[1]), Math.max(1e-3, b.max[2] - b.min[2]));
    }
    for (const mesh of this.meshes.values()) {
      if (!/^(body|hood|trunk|roof|glass|door_|bumper_|fender_)/.test(String(mesh.userData.part))) continue;
      const tint = new THREE.Mesh(mesh.geometry, this.hlMat);
      tint.renderOrder = 6;
      tint.frustumCulled = false;
      tint.visible = false;
      this.hlGroup.add(tint);
      this.hlPairs.push({ src: mesh, tint });
    }
  }

  private stepHighlight() {
    if (this.hlLevel === this.hlTarget && this.hlLevel === 0) return;
    const rate = this.hlTarget > this.hlLevel ? 0.28 : 0.07; // quick in, slow fade out
    this.hlLevel += (this.hlTarget - this.hlLevel) * (REDUCED ? 1 : rate);
    if (Math.abs(this.hlTarget - this.hlLevel) < 0.01) this.hlLevel = this.hlTarget;
    const u = this.hlMat.uniforms;
    u.uLevel.value = this.hlLevel;
    u.uTime.value = performance.now() / 1000;
    for (const p of this.hlPairs) p.tint.visible = this.hlLevel > 0 && p.src.visible;
    this.invalidate();
  }

  private updateCage() {
    const c = this.car?.body.cage;
    if (!c || c.positions.length === 0) {
      this.cage.geometry.dispose();
      this.cage.geometry = new THREE.BufferGeometry();
      return;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(c.positions, 3));
    g.setIndex(new THREE.BufferAttribute(c.edges, 1));
    this.cage.geometry.dispose();
    this.cage.geometry = g;
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(c.positions, 3));
    this.cagePts.geometry.dispose();
    this.cagePts.geometry = pg;
    this.updateCageSelection();
  }

  private updateCageSelection() {
    const c = this.car?.body.cage;
    const sel = this.opts.cageSelection.filter((i) => c && i * 3 < c.positions.length);
    const arr = new Float32Array(sel.length * 3);
    sel.forEach((i, k) => arr.set(c!.positions.subarray(i * 3, i * 3 + 3), k * 3));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    this.cageSelPts.geometry.dispose();
    this.cageSelPts.geometry = g;
  }

  /** Index of the cage point nearest the pointer within `px` screen pixels, or -1. */
  pickCagePoint(clientX: number, clientY: number, px = 11): number {
    const c = this.car?.body.cage;
    if (!c) return -1;
    const r = this.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector3();
    let best = -1,
      bestD = px * px;
    for (let i = 0; i < c.positions.length / 3; i++) {
      v.set(c.positions[i * 3], c.positions[i * 3 + 1], c.positions[i * 3 + 2]).project(this.camera);
      if (v.z < -1 || v.z > 1) continue;
      const dx = ((v.x + 1) / 2) * r.width + r.left - clientX,
        dy = ((1 - v.y) / 2) * r.height + r.top - clientY;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        best = i;
        bestD = d;
      }
    }
    return best;
  }

  cagePoint(i: number): Vec3 | null {
    const c = this.car?.body.cage;
    return c && i * 3 < c.positions.length ? [c.positions[i * 3], c.positions[i * 3 + 1], c.positions[i * 3 + 2]] : null;
  }

  /** Cage points whose projection lies inside the screen rectangle. */
  cagePointsIn(x0: number, y0: number, x1: number, y1: number): number[] {
    const c = this.car?.body.cage;
    if (!c) return [];
    const r = this.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector3();
    const out: number[] = [];
    const [a, b] = [Math.min(x0, x1), Math.max(x0, x1)];
    const [e, f] = [Math.min(y0, y1), Math.max(y0, y1)];
    for (let i = 0; i < c.positions.length / 3; i++) {
      v.set(c.positions[i * 3], c.positions[i * 3 + 1], c.positions[i * 3 + 2]).project(this.camera);
      if (v.z < -1 || v.z > 1) continue;
      const x = ((v.x + 1) / 2) * r.width + r.left,
        y = ((1 - v.y) / 2) * r.height + r.top;
      if (x >= a && x <= b && y >= e && y <= f) out.push(i);
    }
    return out;
  }

  setPillarHandles(handles: PillarHandle[]) {
    this.pillarHandles = handles;
    const a = new Float32Array(handles.length * 3);
    handles.forEach((h, i) => a.set(h.position, i * 3));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(a, 3));
    this.pillarPts.geometry.dispose();
    this.pillarPts.geometry = g;
    this.pillarPts.visible = this.opts.pillarEdit;
    this.invalidate();
  }

  pickPillar(clientX: number, clientY: number, px = 14): PillarHandle | null {
    let best: PillarHandle | null = null, bestD = px * px;
    for (const h of this.pillarHandles) {
      const d = this.screenDistance(h.position, clientX, clientY);
      if (d < bestD) { best = h; bestD = d; }
    }
    return best;
  }

  setHoleOutlines(items: { id: string; paths: Vec3[][] }[]) {
    for (const c of [...this.holeLines.children]) {
      this.holeLines.remove(c);
      (c as THREE.Line).geometry?.dispose();
      ((c as THREE.Line).material as THREE.Material)?.dispose();
    }
    this.holeCenters.clear();
    for (const item of items) {
      const all = item.paths[0] ?? [];
      if (all.length) this.holeCenters.set(item.id, all.reduce<Vec3>((s, p) => [s[0] + p[0] / all.length, s[1] + p[1] / all.length, s[2] + p[2] / all.length], [0, 0, 0]));
      for (const path of item.paths) {
        if (path.length < 2) continue;
        const g = new THREE.BufferGeometry().setFromPoints(path.map((p) => new THREE.Vector3(...p)));
        const selected = this.opts.selectedHole === item.id;
        const line = new THREE.LineLoop(g, new THREE.LineBasicMaterial({ color: selected ? 0xffd48a : 0x7fd6c9, depthTest: false, transparent: true, opacity: selected ? 1 : 0.85 }));
        line.userData.holeId = item.id;
        line.renderOrder = 35;
        this.holeLines.add(line);
      }
    }
    this.holeLines.visible = this.opts.holesEdit;
    this.invalidate();
  }

  pickHole(clientX: number, clientY: number, px = 18): { id: string; point: Vec3 } | null {
    let best: { id: string; point: Vec3 } | null = null, bestD = px * px;
    for (const [id, p] of this.holeCenters) {
      const d = this.screenDistance(p, clientX, clientY);
      if (d < bestD) { best = { id, point: p }; bestD = d; }
    }
    return best;
  }

  private screenDistance(p: Vec3, x: number, y: number): number {
    const r = this.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector3(...p).project(this.camera);
    if (v.z < -1 || v.z > 1) return Infinity;
    const dx = ((v.x + 1) / 2) * r.width + r.left - x;
    const dy = ((1 - v.y) / 2) * r.height + r.top - y;
    return dx * dx + dy * dy;
  }

  setOptions(o: ViewOptions) {
    const prev = this.opts;
    this.opts = o;
    this.grid.visible = o.grid;
    this.cage.visible = (o.cage || o.cageEdit) && !o.engineView;
    this.cagePts.visible = o.cageEdit && !o.engineView;
    this.cageSelPts.visible = this.cagePts.visible;
    this.pillarPts.visible = o.pillarEdit && !o.engineView;
    this.holeLines.visible = o.holesEdit && !o.engineView;
    this.updateCageSelection();
    const matChanged = prev.surfaceView !== o.surfaceView || prev.xray !== o.xray || prev.wireframe !== o.wireframe || prev.wheels !== o.wheels || prev.engineView !== o.engineView;
    if (matChanged) {
      for (const m of [...this.mats.values(), ...this.xmats.values()]) m.wireframe = o.wireframe;
      this.refreshMaterials();
    } else this.updateOverlay();
    this.shadow.visible = !o.engineView;
    // the engine view hides the body: aim at the engine, not the (now invisible) car's centre
    if (prev.engineView !== o.engineView) {
      if (o.engineView) this.frameEngine();
      else this.setView('front34');
    }
    this.photo.suppress();
    this.invalidate();
  }

  /** Preview uses a world-space delta; the opposite half receives its exact reflected transform. */
  private previewFixture(id: string, delta: THREE.Matrix4 | null) {
    const reflection = new THREE.Matrix4().makeScale(-1, 1, 1);
    for (const [name, mesh] of this.meshes) {
      if (instanceOfMesh(this.car?.design.fixtures ?? [], name)?.id !== id) continue;
      mesh.matrixAutoUpdate = false;
      const m = delta ?? new THREE.Matrix4();
      mesh.matrix.copy(name.startsWith(`fx_${id}_m_`) ? reflection.clone().multiply(m).multiply(reflection) : m);
      mesh.matrixWorldNeedsUpdate = true;
    }
    if (delta) this.lastDelta.copy(delta);
    else { this.lastDelta.identity(); this.clearBlended(); }
    this.moveBlended();
    this.invalidate();
  }

  /** True while a fixture drag preview (rigid or blended) is on screen. */
  get hasFixturePreview(): boolean { return !this.lastDelta.equals(new THREE.Matrix4()); }

  private moveBlended() {
    const b = this.blendedFor;
    if (!b) return;
    // The blended meshes were built at `builtAt`; follow the pointer rigidly until the next blended build arrives.
    const rel = this.lastDelta.clone().multiply(b.builtAt.clone().invert());
    const reflection = new THREE.Matrix4().makeScale(-1, 1, 1);
    for (const mesh of this.blended.children) {
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(mesh.name.startsWith(`fx_${b.id}_m_`) ? reflection.clone().multiply(rel).multiply(reflection) : rel);
      mesh.matrixWorldNeedsUpdate = true;
    }
  }

  private clearBlended() {
    this.disposeGroup(this.blended);
    this.blendedFor = null;
    for (const mesh of this.meshes.values()) if (mesh.name.startsWith('fx_')) mesh.visible = this.blankMode === 'off' && this.isVisible(String(mesh.userData.part));
  }

  /** Replaces the rigid drag preview of fixture `id` with its blended shape (built when the preview matrix was `builtAt`). */
  setFixtureBlended(id: string, meshes: MeshData[], builtAt: THREE.Matrix4) {
    if (!this.car) return;
    this.disposeGroup(this.blended);
    this.blendedFor = { id, builtAt: builtAt.clone() };
    this.fillGroup(this.blended, meshes, 1);
    for (const [name, mesh] of this.meshes) if (instanceOfMesh(this.car.design.fixtures, name)?.id === id) mesh.visible = false;
    this.moveBlended();
    this.invalidate();
  }

  /** Translucent ghost of a part (already placed on the body) while it is dragged from the catalogue; null clears it. */
  setGhost(meshes: MeshData[] | null) {
    this.disposeGroup(this.ghost);
    if (meshes?.length) this.fillGroup(this.ghost, meshes, 0.72);
    this.invalidate();
  }

  /** Puts the camera at `eye` looking at `target` (used by close-up diagnostics). */
  focusOn(target: Vec3, eye: Vec3) {
    this.tween = null;
    this.controls.target.set(...target);
    this.camera.position.set(...eye);
    this.controls.update();
    this.invalidate();
  }

  get hasGhost(): boolean { return this.ghost.children.length > 0; }
  get domElement(): HTMLCanvasElement { return this.renderer.domElement; }

  private fillGroup(group: THREE.Group, meshes: MeshData[], opacity: number) {
    const paint = this.car?.design.paint, partPaint = this.car?.design.partPaint;
    for (const m of meshes) {
      const look = materialLook(m.material as MaterialId, paint as never, partPaint);
      const base = this.material(m.material, look, false);
      let material: THREE.Material = base;
      if (opacity < 1) {
        material = base.clone();
        material.transparent = true;
        material.opacity = Math.min(base.opacity, opacity);
        material.depthWrite = false;
      }
      const mesh = new THREE.Mesh(toGeometry(m), material);
      mesh.name = m.name;
      mesh.renderOrder = 5;
      mesh.userData = { part: m.part, ghost: true, clonedMaterial: opacity < 1 };
      group.add(mesh);
    }
  }

  private disposeGroup(group: THREE.Group) {
    for (const mesh of [...group.children] as THREE.Mesh[]) {
      group.remove(mesh);
      mesh.geometry.dispose();
      if (mesh.userData.clonedMaterial) (mesh.material as THREE.Material).dispose();
    }
  }

  /** Re-applies paint colours without waiting for geometry. */
  repaint() {
    this.refreshMaterials();
  }

  private bodyTargets(): THREE.Object3D[] {
    return [...this.meshes.values()].filter((m) => m.visible);
  }

  private pick(clientX: number, clientY: number, filter?: (m: THREE.Object3D) => boolean): Hit | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    let targets = this.bodyTargets();
    if (filter) targets = targets.filter(filter);
    // glass and transparent shells should not block picking of what is behind in x-ray mode
    const hits = this.raycaster.intersectObjects(targets, false);
    const h = hits[0];
    if (!h || !h.face) return null;
    const n = h.face.normal.clone();
    // faces are double-sided: orient the normal toward the camera
    if (n.dot(this.raycaster.ray.direction) > 0) n.negate();
    const chart = h.object.userData.paintChart as [number,number,number,number] | undefined;
    const paintPoint: [number,number] | undefined = chart && h.uv ? [(h.uv.x-chart[0])/chart[2],(h.uv.y-chart[1])/chart[3]] : undefined;
    return { paintTarget: h.object.userData.paintTarget as string | undefined, paintPoint, point: [h.point.x, h.point.y, h.point.z], normal: [n.x, n.y, n.z], part: String(h.object.userData.part), meshName: h.object.name, distance: h.distance };
  }

  pickAny(x: number, y: number) {
    return this.pick(x, y);
  }
  /** Picks only body-shell panels (sculpting / placement targets). */
  pickShell(x: number, y: number) {
    return this.pick(x, y, (m) => SHELL.test(String(m.userData.part)) && !/^glass/.test(String(m.userData.part)) && !m.name.startsWith('fx_') && m.userData.part !== 'aero');
  }

  /** Point where the pointer ray crosses the plane through `through` facing the camera (for grab strokes). */
  dragPoint(clientX: number, clientY: number, through: Vec3): Vec3 | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const n = this.camera.getWorldDirection(new THREE.Vector3());
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, new THREE.Vector3(...through));
    const p = this.raycaster.ray.intersectPlane(plane, new THREE.Vector3());
    return p ? [p.x, p.y, p.z] : null;
  }

  showCursor(point: Vec3 | null, normal: Vec3 | null, radius: number) {
    if (!point || !normal) {
      if (this.ring.visible) {
        this.ring.visible = false;
        this.sphere.visible = false;
        this.invalidate();
      }
      return;
    }
    this.ring.visible = true;
    this.sphere.visible = true;
    this.sphere.position.set(point[0], point[1], point[2]);
    this.sphere.scale.setScalar(radius);
    this.ring.position.set(point[0], point[1], point[2]).addScaledVector(new THREE.Vector3(...normal), 0.004);
    this.ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...normal).normalize());
    this.ring.scale.setScalar(radius);
    this.invalidate();
  }

  setView(preset: string, instant = false) {
    const b = this.car?.body.bounds;
    const min = b?.min ?? [-0.9, -2.2, 0];
    const max = b?.max ?? [0.9, 2.2, 1.4];
    const c = new THREE.Vector3((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
    // bp-setup: a blank build frames the car with room for the faint proportion box around it
    const size = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) * (this.blankMode !== 'off' ? 1.3 : 1);
    const dist = size * 1.75 * (Math.tan(THREE.MathUtils.degToRad(32 / 2)) / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)));
    const dirs: Record<string, [number, number, number]> = {
      front34: [0.72, -0.85, 0.42],
      // exactly axis-aligned views for drawing blueprint lines over the car (blueprint-v2)
      'bp-side': [1, 0, 0],
      'bp-front': [0, -1, 0],
      'bp-rear': [0, 1, 0],
      'bp-top': [0, -0.001, 1],
      side: [1, 0, 0.12],
      front: [0, -1, 0.14],
      rear: [0, 1, 0.14],
      top: [0, -0.02, 1],
      rear34: [-0.72, 0.85, 0.42],
      low: [0.8, -0.72, 0.06]
    };
    const d = new THREE.Vector3(...(dirs[preset] ?? dirs.front34)).normalize();
    // straight-on views: the whole car must fit the viewport's width as well as its height (a long car in a wide-ish panel
    // was cropped at the nose and tail by the size-based distance above)
    const axisView = /^(bp-)?(side|front|rear|top)$/.exec(preset)?.[2];
    let fit = dist;
    if (axisView) {
      const ext = { x: max[0] - min[0], y: max[1] - min[1], z: max[2] - min[2] };
      const [w, h, depth] = axisView === 'side' ? [ext.y, ext.z, ext.x] : axisView === 'top' ? [ext.x, ext.y, ext.z] : [ext.x, ext.z, ext.y];
      const k = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
      fit = Math.max(w * 1.12 / (2 * k * Math.max(0.5, this.camera.aspect)), h * 1.2 / (2 * k)) + depth / 2;
      if (this.blankMode !== 'off') fit *= 1.15;
    }
    // angled views: the distance above frames the car's height; a tall, narrow canvas (tablet/phone, wide settings
    // panel) also needs its width to fit, or the nose and tail are cropped
    if (!axisView) fit = dist * Math.max(1, 1.3 / Math.max(0.2, this.camera.aspect));
    const toPos = c.clone().addScaledVector(d, fit);
    this.startTween(toPos, c, instant);
  }

  // ---- reference (tracing) images -------------------------------------------------------------------------------
  private refGroup = new THREE.Group();
  private refMeshes = new Map<string, { mesh: THREE.Mesh; key: string; view: ReferenceImage['view']; visible: boolean }>();
  private refMatchOnly = true;
  private refTex = new THREE.TextureLoader();

  private disposeRef(m: THREE.Mesh) {
    this.refGroup.remove(m);
    (m.material as THREE.MeshBasicMaterial).map?.dispose();
    (m.material as THREE.Material).dispose();
    m.geometry.dispose();
  }

  /** Shows `refs` as textured planes in the view plane they belong to; the plane is only drawn when matchOnly is off or the camera looks along its axis. */
  setReferences(refs: ReferenceImage[], matchOnly: boolean) {
    this.refMatchOnly = matchOnly;
    const live = new Set(refs.map((r) => r.id));
    for (const [id, r] of this.refMeshes) if (!live.has(id)) { this.disposeRef(r.mesh); this.refMeshes.delete(id); }
    for (const r of refs) {
      const key = `${r.id}:${r.dataUrl.length}:${r.dataUrl.slice(-24)}`;
      let e = this.refMeshes.get(r.id);
      if (e && e.key !== key) { this.disposeRef(e.mesh); this.refMeshes.delete(r.id); e = undefined; }
      if (!e) {
        const mat = new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false, toneMapped: false, opacity: 0 });
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
        mesh.frustumCulled = false;
        mesh.userData.refId = r.id;
        this.refGroup.add(mesh);
        e = { mesh, key, view: r.view, visible: r.visible };
        this.refMeshes.set(r.id, e);
        this.refTex.load(r.dataUrl, (t) => { t.colorSpace = THREE.SRGBColorSpace; mat.map = t; mat.needsUpdate = true; this.invalidate(); });
      }
      const m = e.mesh, ax = VIEW_AXES[r.view];
      const R = new THREE.Vector3(...ax.right), U = new THREE.Vector3(...ax.up), N = new THREE.Vector3().crossVectors(R, U);
      m.matrix.makeBasis(R, U, N).setPosition(R.clone().multiplyScalar(r.offset[0]).addScaledVector(U, r.offset[1]).addScaledVector(N, r.front ? 0 : -6));
      m.matrixAutoUpdate = false;
      m.matrix.multiply(new THREE.Matrix4().makeScale(r.width * referenceScales(r).x * (r.flipX ? -1 : 1), r.height * referenceScales(r).y * (r.flipY ? -1 : 1), 1));
      m.matrixWorldNeedsUpdate = true;
      (m.material as THREE.MeshBasicMaterial).opacity = r.opacity;
      m.renderOrder = r.front ? 50 : -10;
      (m.material as THREE.MeshBasicMaterial).depthTest = !r.front; // behind the car: moved 6 m back along the view axis
      e.view = r.view;
      e.visible = r.visible;
    }
    this.syncReferenceVisibility();
    this.invalidate();
  }

  private cameraView() {
    const d = this.camera.position.clone().sub(this.controls.target);
    return viewOfDirection([d.x, d.y, d.z]);
  }

  private syncReferenceVisibility() {
    if (!this.refMeshes.size) return;
    const cv = this.refMatchOnly ? this.cameraView() : null;
    for (const e of this.refMeshes.values()) e.mesh.visible = e.visible && (!this.refMatchOnly || e.view === cv);
  }

  /** Narrow field of view at a large distance: same framing, parallel projection for tracing. */
  // ---- photo mode -----------------------------------------------------------------------------------------------
  /** Snapshots the camera and hides the editor scene. The orbit view is restored by exitPhoto. */
  enterPhoto() {
    this.tween = null;
    this.photoView = { pos: this.camera.position.clone(), target: this.controls.target.clone(), fov: this.camera.fov };
    this.photo.enter();
    this.photoFrame('front34', true);
    this.setOptions(this.opts);
  }

  exitPhoto() {
    if (!this.photoView) return;
    this.photo.exit();
    this.tween = null;
    this.camera.fov = this.photoView.fov;
    this.camera.updateProjectionMatrix();
    this.camera.position.copy(this.photoView.pos);
    this.controls.target.copy(this.photoView.target);
    this.photoView = null;
    this.controls.update();
    this.setOptions(this.opts);
    this.invalidate();
  }

  /** Bounding sphere of the car, used to fit every photo framing. */
  private photoSphere(): { c: THREE.Vector3; r: number } {
    const b = this.car?.body.bounds;
    const min = b?.min ?? [-0.9, -2.2, 0];
    const max = b?.max ?? [0.9, 2.2, 1.4];
    const c = new THREE.Vector3((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
    const r = 0.5 * Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
    return { c, r };
  }

  /** Places the camera on a photo preset so the whole car fits the frame at the current focal length. */
  photoFrame(view: PhotoView, instant = false) {
    const { c, r } = this.photoSphere();
    const d = new THREE.Vector3(...PHOTO_DIRS[view]).normalize();
    const dist = fitDistance(r, this.camera.fov, this.camera.aspect);
    this.startTween(c.clone().addScaledVector(d, dist), c, instant);
  }

  /** Lighting, backdrop, floor and focal length. A focal change re-fits the camera along its current direction. */
  applyPhoto(s: PhotoSettings) {
    if (!this.photoView) return;
    this.photo.apply(s);
    const fov = focalToFov(s.focalMm);
    if (Math.abs(fov - this.camera.fov) > 1e-6) {
      this.tween = null;
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
      const { c, r } = this.photoSphere();
      const dir = this.camera.position.clone().sub(this.controls.target).normalize();
      this.controls.target.copy(c);
      this.camera.position.copy(c).addScaledVector(dir, fitDistance(r, fov, this.camera.aspect));
      this.controls.update();
    }
    this.invalidate();
  }

  /** Renders the car alone at `scale` times the viewport and resolves with a PNG. The UI is DOM, so it is never captured. */
  async capturePhoto(scale: number, transparent: boolean): Promise<{ blob: Blob; width: number; height: number; scale: number }> {
    const size = captureSize(this.host.clientWidth, this.host.clientHeight, scale, this.renderer.capabilities.maxTextureSize);
    const pixelRatio = this.renderer.getPixelRatio();
    const restoreBackdrop = this.photo.captureOverride(transparent);
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(size.width, size.height, false);
    this.camera.aspect = size.width / size.height;
    this.camera.updateProjectionMatrix();
    this.renderer.render(this.scene, this.camera);
    // toBlob snapshots the drawing buffer synchronously, so the restore below cannot change what is encoded.
    const blob = await new Promise<Blob | null>((resolve) => this.renderer.domElement.toBlob(resolve, 'image/png'));
    restoreBackdrop();
    this.renderer.setPixelRatio(pixelRatio);
    this.resize();
    this.invalidate();
    if (!blob) throw new Error('The browser could not encode the image');
    return { blob, width: size.width, height: size.height, scale: size.scale };
  }

  setOrthographic(on: boolean) {
    const fov = on ? 1.5 : 32;
    if (Math.abs(this.camera.fov - fov) < 1e-6) return;
    const ratio = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) / Math.tan(THREE.MathUtils.degToRad(fov / 2));
    const off = this.camera.position.clone().sub(this.controls.target).multiplyScalar(ratio);
    this.camera.position.copy(this.controls.target).add(off);
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
    this.controls.maxDistance = on ? 30 * ratio : 30;
    this.controls.minDistance = on ? 1.2 * ratio : 1.2;
    this.controls.update();
    this.invalidate();
  }

  /** Plane point (view-plane h, v) under a pointer, for dragging a reference image; null if it misses. */
  referencePoint(refId: string, clientX: number, clientY: number): [number, number] | null {
    const e = this.refMeshes.get(refId);
    if (!e) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const ax = VIEW_AXES[e.view];
    const R = new THREE.Vector3(...ax.right), U = new THREE.Vector3(...ax.up);
    const plane = new THREE.Plane(new THREE.Vector3().crossVectors(R, U), 0);
    const hit = this.raycaster.ray.intersectPlane(plane, new THREE.Vector3());
    return hit ? [hit.dot(R), hit.dot(U)] : null;
  }

  /** Plane point (view-plane h, v) under a pointer for a blueprint view (the plane through the car's centre); null if parallel. */
  viewPlanePoint(view: ReferenceImage['view'], clientX: number, clientY: number): [number, number] | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const ax = VIEW_AXES[view], R = new THREE.Vector3(...ax.right), U = new THREE.Vector3(...ax.up);
    const hit = this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3().crossVectors(R, U), 0), new THREE.Vector3());
    return hit ? [hit.dot(R), hit.dot(U)] : null;
  }

  /** Screen position (pixels inside the canvas) of a blueprint-view plane point, plus a key that changes when the camera moves. */
  projectPlane(view: ReferenceImage['view'], h: number, v: number): { x: number; y: number } {
    const ax = VIEW_AXES[view], p = new THREE.Vector3(...ax.right).multiplyScalar(h).addScaledVector(new THREE.Vector3(...ax.up), v);
    p.project(this.camera);
    const rect = this.renderer.domElement.getBoundingClientRect();
    return { x: (p.x + 1) / 2 * rect.width, y: (1 - p.y) / 2 * rect.height };
  }
  /** Test hook: how many car meshes are currently shown. */
  visibleMeshCount(): number { let n = 0; for (const m of this.meshes.values()) if (m.visible) n++; return n; }

  cameraKey(): string {
    const e = this.camera.matrixWorld.elements, r = this.renderer.domElement;
    return `${e[12].toFixed(4)},${e[13].toFixed(4)},${e[14].toFixed(4)},${e[0].toFixed(5)},${e[5].toFixed(5)},${this.camera.fov.toFixed(3)},${r.clientWidth},${r.clientHeight}`;
  }

  frame() {
    this.setView('front34');
  }

  /** Frames the engine meshes along the current viewing direction (falls back to the whole car if none). */
  private frameEngine() {
    const box = new THREE.Box3();
    for (const mesh of this.meshes.values()) if (mesh.userData.part === 'engine') box.expandByObject(mesh);
    if (box.isEmpty()) return;
    const c = box.getCenter(new THREE.Vector3()), r = Math.max(0.25, box.getSize(new THREE.Vector3()).length() / 2);
    const dir = this.camera.position.clone().sub(this.controls.target);
    if (dir.lengthSq() < 1e-9) dir.set(0.72, -0.85, 0.42);
    const k = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const dist = (r * 1.25) / (k * Math.min(1, this.camera.aspect));
    this.startTween(c.clone().addScaledVector(dir.normalize(), dist), c, false);
  }

  private startTween(toPos: THREE.Vector3, toT: THREE.Vector3, instant: boolean) {
    if (instant || REDUCED) {
      this.camera.position.copy(toPos);
      this.controls.target.copy(toT);
      this.controls.update();
      this.invalidate();
      return;
    }
    this.tween = { t0: performance.now(), dur: 380, fromPos: this.camera.position.clone(), toPos, fromT: this.controls.target.clone(), toT };
    this.invalidate();
  }

  private stepTween() {
    const t = this.tween;
    if (!t) return;
    const k = Math.min(1, (performance.now() - t.t0) / t.dur);
    const e = 1 - Math.pow(1 - k, 3);
    this.camera.position.lerpVectors(t.fromPos, t.toPos, e);
    this.controls.target.lerpVectors(t.fromT, t.toT, e);
    this.invalidate();
    if (k >= 1) this.tween = null;
  }

  /** While sculpting or placing fixtures, orbit also moves to the right mouse button. */
  setSculptNavigation(on: boolean) {
    this.controls.mouseButtons.RIGHT = on ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN;
  }

  /** Test hook. */
  stats() {
    return { meshes: this.meshes.size };
  }
}

function toGeometry(m: MeshData): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(m.positions), 3));
  if (m.normals) g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(m.normals), 3));
  else g.computeVertexNormals();
  if (m.uvs) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(m.uvs), 2));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(m.indices), 1));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

function radialTexture(stops: [number, string][]): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  for (const [o, col] of stops) grad.addColorStop(o, col);
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

type RegionSet = import('./param-region').Region[];

/** Translucent blue tint masked to a box in body-fraction space (u nose 0..tail 1, h floor 0..roof 1, optional side filter). */
function regionTintMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    side: THREE.FrontSide,
    uniforms: {
      uBox: { value: [new THREE.Vector4(), new THREE.Vector4()] },
      uSide: { value: [0, 0] },
      uCount: { value: 0 },
      uMin: { value: new THREE.Vector3() },
      uSize: { value: new THREE.Vector3(1, 1, 1) },
      uLevel: { value: 0 },
      uTime: { value: 0 }
    },
    vertexShader: 'varying vec3 vP; varying vec3 vN; void main(){ vP = position; vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      uniform vec4 uBox[2]; uniform float uSide[2]; uniform int uCount; uniform vec3 uMin; uniform vec3 uSize; uniform float uLevel; uniform float uTime;
      varying vec3 vP; varying vec3 vN;
      float band(float x, float a, float b) { float e = 0.07; return smoothstep(a - e, a + e, x) * (1.0 - smoothstep(b - e, b + e, x)); }
      void main(){
        float u = (vP.y - uMin.y) / uSize.y;
        float h = (vP.z - uMin.z) / uSize.z;
        float lat = abs(vP.x) / uSize.x;
        float m = 0.0;
        for (int i = 0; i < 2; i++) {
          if (i >= uCount) break;
          float s = 1.0;
          if (uSide[i] > 1.5) s = 1.0 - smoothstep(0.0, 0.35, lat);
          else if (uSide[i] > 0.5) s = smoothstep(0.45, 0.8, lat);
          m = max(m, band(u, uBox[i].x, uBox[i].y) * band(h, uBox[i].z, uBox[i].w) * s);
        }
        float pulse = 0.88 + 0.12 * sin(uTime * 5.0);
        float rim = 0.65 + 0.35 * (1.0 - abs(vN.z));
        float a = m * uLevel * 0.55 * pulse * rim;
        if (a < 0.004) discard;
        gl_FragColor = vec4(0.22, 0.55, 1.0, a);
      }`
  });
}
