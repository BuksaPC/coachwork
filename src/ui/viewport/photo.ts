import * as THREE from 'three';

// Photo mode: a presentation camera, scene dressing and an offscreen PNG render. The scene keeps its
// own state; this module owns the photo-only objects and restores everything it touches on exit.

export type PhotoView = 'front34' | 'rear34' | 'side' | 'low' | 'top';
export type PhotoBackground = 'studio-dark' | 'studio-light' | 'gradient' | 'colour';
export type PhotoGround = 'reflective' | 'matte' | 'none';
export type PhotoLighting = 'studio' | 'sunset' | 'overcast';
export type PhotoScale = 1 | 2 | 4;

export interface PhotoSettings {
  view: PhotoView;
  focalMm: number;
  background: PhotoBackground;
  colour: string;
  ground: PhotoGround;
  lighting: PhotoLighting;
  scale: PhotoScale;
  transparent: boolean;
}

export const PHOTO_DEFAULTS: PhotoSettings = {
  view: 'front34', focalMm: 42, background: 'studio-dark', colour: '#2b2f38', ground: 'reflective', lighting: 'studio', scale: 2, transparent: false
};

export const PHOTO_VIEWS: [PhotoView, string][] = [['front34', 'Front 3/4'], ['rear34', 'Rear 3/4'], ['side', 'Side'], ['low', 'Low hero'], ['top', 'Top']];
export const PHOTO_BACKGROUNDS: [PhotoBackground, string][] = [['studio-dark', 'Studio dark'], ['studio-light', 'Studio light'], ['gradient', 'Gradient'], ['colour', 'Colour']];
export const PHOTO_GROUNDS: [PhotoGround, string][] = [['reflective', 'Reflective'], ['matte', 'Matte'], ['none', 'None']];
export const PHOTO_LIGHTING: [PhotoLighting, string][] = [['studio', 'Studio softbox'], ['sunset', 'Sunset warm'], ['overcast', 'Overcast']];
export const PHOTO_SCALES: PhotoScale[] = [1, 2, 4];

export const FOCAL_MIN = 15;
export const FOCAL_MAX = 90;
/** Vertical size of a full-frame (36 x 24 mm) sensor: the basis for "mm equivalent". */
const SENSOR_HEIGHT_MM = 24;

export function clampFocal(mm: number): number {
  return Math.min(FOCAL_MAX, Math.max(FOCAL_MIN, mm));
}

/** Vertical field of view in degrees for a full-frame focal length. */
export function focalToFov(mm: number): number {
  return (2 * Math.atan(SENSOR_HEIGHT_MM / 2 / clampFocal(mm)) * 180) / Math.PI;
}

/** Inverse of focalToFov: the full-frame focal length that gives a vertical field of view. */
export function fovToFocal(deg: number): number {
  return SENSOR_HEIGHT_MM / 2 / Math.tan((deg * Math.PI) / 360);
}

/** Output pixel size for a render at `scale` times the viewport, shrunk if the longer side would exceed `maxSide`. */
export function captureSize(width: number, height: number, scale: number, maxSide: number): { width: number; height: number; scale: number } {
  const w = Math.max(1, Math.round(width)), h = Math.max(1, Math.round(height));
  const k = Math.min(scale, maxSide / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)), scale: k };
}

/** Camera directions from the target, shared by the photo presets (z up, the car runs along y). */
export const PHOTO_DIRS: Record<PhotoView, [number, number, number]> = {
  front34: [0.72, -0.85, 0.42],
  rear34: [-0.72, 0.85, 0.42],
  side: [1, 0, 0.12],
  low: [0.8, -0.72, 0.06],
  top: [0, -0.02, 1]
};

/**
 * Distance at which a sphere of `radius` fills the frame with `margin` to spare, in both the vertical and
 * horizontal directions (the narrower of the two sets the distance). Keeps the car inside the frame for any
 * preset, focal length or aspect ratio.
 */
export function fitDistance(radius: number, vfovDeg: number, aspect: number, margin = 1.08): number {
  const v = (vfovDeg * Math.PI) / 360;
  const h = Math.atan(Math.tan(v) * aspect);
  return (radius * margin) / Math.sin(Math.min(v, h));
}

type Vec3 = [number, number, number];
interface Lamp { color: number; intensity: number; pos: Vec3 }
interface Rig { key: Lamp; fill: Lamp; rim: Lamp; env: number }

/** The studio rig is the scene's default lighting, so leaving photo mode restores it exactly. */
export const RIGS: Record<PhotoLighting, Rig> = {
  studio: {
    key: { color: 0xfff1e0, intensity: 1.6, pos: [-4, -5, 7] },
    fill: { color: 0xbfd6ff, intensity: 0.55, pos: [6, 3, 3] },
    rim: { color: 0xffffff, intensity: 0.5, pos: [0, 7, 4] },
    env: 1
  },
  sunset: {
    key: { color: 0xffa05c, intensity: 2.4, pos: [-7, -2.5, 2.2] },
    fill: { color: 0x7c8fd0, intensity: 0.35, pos: [6, 3, 2] },
    rim: { color: 0xffc78a, intensity: 1.2, pos: [0, 7, 3] },
    env: 0.5
  },
  overcast: {
    key: { color: 0xe4ebf3, intensity: 0.9, pos: [-2, -3, 9] },
    fill: { color: 0xeef3f9, intensity: 0.9, pos: [5, -2, 5] },
    rim: { color: 0xffffff, intensity: 0.25, pos: [0, 6, 6] },
    env: 0.9
  }
};

/** Solid colour for the backdrop; the gradient uses its own canvas texture. */
export function backdropColour(s: PhotoSettings): number {
  switch (s.background) {
    case 'studio-light': return 0xe6e9ee;
    case 'colour': return new THREE.Color(s.colour).getHex();
    case 'gradient': return 0x222732;
    default: return 0x1a1d23;
  }
}

/** Radial alpha: opaque under the car, fading to nothing well inside the floor plane's edge. */
function floorFadeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  if (g) {
    const grd = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    grd.addColorStop(0, '#ffffff');
    grd.addColorStop(0.14, '#ffffff');
    grd.addColorStop(0.3, '#000000');
    grd.addColorStop(1, '#000000');
    g.fillStyle = grd;
    g.fillRect(0, 0, 256, 256);
  }
  return new THREE.CanvasTexture(c);
}

function gradientTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 512;
  const g = c.getContext('2d');
  if (g) {
    const grd = g.createLinearGradient(0, 0, 0, c.height);
    grd.addColorStop(0, '#3d4655');
    grd.addColorStop(1, '#0c0e12');
    g.fillStyle = grd;
    g.fillRect(0, 0, c.width, c.height);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

interface Saved {
  background: THREE.Scene['background'];
  env: number;
  lamps: { color: THREE.Color; intensity: number; pos: THREE.Vector3 }[];
  visible: Map<THREE.Object3D, boolean>;
}

/** Owns the photo-only scene objects (floor, backdrop, lights) and restores the scene on exit. */
export class PhotoStage {
  active = false;
  private settings: PhotoSettings = PHOTO_DEFAULTS;
  private floor: THREE.Mesh;
  private gradient: THREE.CanvasTexture | null = null;
  private fade: THREE.CanvasTexture;
  private saved: Saved | null = null;

  constructor(private scene: THREE.Scene, private root: THREE.Object3D, private lights: THREE.DirectionalLight[], private shadow: THREE.Object3D) {
    // Large floor whose edge fades to transparent, so no plane edge or horizon line shows against the backdrop.
    this.fade = floorFadeTexture();
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), new THREE.MeshStandardMaterial({ roughness: 1, alphaMap: this.fade, transparent: true, depthWrite: false }));
    this.floor.name = 'photo-floor';
    this.floor.position.z = -0.001;
    this.floor.visible = false;
    this.scene.add(this.floor);
  }

  private exempt(o: THREE.Object3D): boolean {
    return o === this.root || o === this.floor || o === this.shadow || o instanceof THREE.Light;
  }

  enter() {
    if (this.active) return;
    this.saved = {
      background: this.scene.background,
      env: this.scene.environmentIntensity,
      lamps: this.lights.map((l) => ({ color: l.color.clone(), intensity: l.intensity, pos: l.position.clone() })),
      visible: new Map(this.scene.children.map((c) => [c, c.visible]))
    };
    this.active = true;
    this.suppress();
  }

  /** Hides every scene object that is not the car, the lights or the photo floor. Called again after each scene option change. */
  suppress() {
    if (!this.active) return;
    for (const c of this.scene.children) if (!this.exempt(c)) c.visible = false;
    this.shadow.visible = this.settings.ground !== 'none';
    this.floor.visible = this.settings.ground !== 'none';
  }

  apply(s: PhotoSettings) {
    this.settings = s;
    this.gradient?.dispose();
    this.gradient = null;
    if (s.background === 'gradient') {
      this.gradient = gradientTexture();
      this.scene.background = this.gradient;
    } else this.scene.background = new THREE.Color(backdropColour(s));

    // Dark glossy studio floor: a dim albedo and a damped environment term keep the softbox reflection a soft
    // highlight rather than a clipped white blob.
    const m = this.floor.material as THREE.MeshStandardMaterial;
    const solid = new THREE.Color(backdropColour(s));
    if (s.ground === 'reflective') {
      m.color.copy(solid).multiplyScalar(0.35);
      m.metalness = 0.3;
      m.roughness = 0.5;
      m.envMapIntensity = 0.1;
    } else {
      m.color.copy(solid);
      m.metalness = 0;
      m.roughness = 1;
      m.envMapIntensity = 1;
    }

    const rig = RIGS[s.lighting];
    const [key, fill, rim] = this.lights;
    for (const [l, lamp] of [[key, rig.key], [fill, rig.fill], [rim, rig.rim]] as const) {
      l.color.setHex(lamp.color);
      l.intensity = lamp.intensity;
      l.position.set(...lamp.pos);
    }
    this.scene.environmentIntensity = rig.env;
    this.suppress();
  }

  /** Transparent captures drop the backdrop and floor; the contact shadow stays. Returns the restore step. */
  captureOverride(transparent: boolean): () => void {
    if (!transparent) return () => undefined;
    const bg = this.scene.background, floor = this.floor.visible;
    this.scene.background = null;
    this.floor.visible = false;
    return () => {
      this.scene.background = bg;
      this.floor.visible = floor;
    };
  }

  exit() {
    const saved = this.saved;
    if (!saved) return;
    this.active = false;
    this.saved = null;
    this.scene.background = saved.background;
    this.scene.environmentIntensity = saved.env;
    this.lights.forEach((l, i) => {
      const s = saved.lamps[i];
      l.color.copy(s.color);
      l.intensity = s.intensity;
      l.position.copy(s.pos);
    });
    for (const [o, v] of saved.visible) o.visible = v;
    this.floor.visible = false;
    this.gradient?.dispose();
    this.gradient = null;
  }

  dispose() {
    this.gradient?.dispose();
    this.fade.dispose();
    this.floor.geometry.dispose();
    (this.floor.material as THREE.Material).dispose();
    this.scene.remove(this.floor);
  }
}
