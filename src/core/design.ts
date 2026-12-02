import type { PartPaint, PaintArtwork } from '../parts/paint-design';
import type { DetailedDyno } from '../engine/cycle/types';
/**
 * The saved design: the single source of truth. Everything visible or exported is rebuilt from this by
 * src/core/pipeline.ts. Plain JSON (no class instances) so it can be saved, shared, undone and sent to workers.
 */
import type { ParamValue } from './params';
import type { Vec3 } from './mesh';

export type Values = Record<string, ParamValue>;

export const DESIGN_FORMAT = 'coachwork-design';
export const DESIGN_VERSION = 1;

export interface CarDesign {
  format: typeof DESIGN_FORMAT;
  version: number;
  meta: {
    name: string; // shown in BeamNG's vehicle selector, e.g. "Aurora GT"
    brand: string; // e.g. "Coachwork"
    /** Folder / jbeam prefix: [a-z][a-z0-9_]{2,31}. */
    vehicleId: string;
    author: string;
    year: number;
    bodyStyle: string; // 'Coupe', 'Sedan', ... (BeamNG info.json "Body Style")
    /** Optional era realism: warn about technology that did not exist in `year` and nudge the safety stat (src/core/era.ts). */
    eraRealism?: boolean;
  };
  body: {
    /** Body-type template the cage topology comes from (src/body BODY_TYPES). */
    template: string;
    values: Values; // src/body bodyParamDefs
    sculpt: SculptLayer;
    /** Topology-bound fine surface selections, independent of body dimensions. */
    selections?: SavedBodySelection[];
    /** Additive local-frame morphs; the sculpt field above remains the base layer. */
    morphs?: BodyMorph[];
    /** Editable surface-anchored feature lines; evaluated after sculpt/morphs. */
    lines?: BodyLine[];
    /** Optional curve-first body: character curves fitted to the control cage (src/body/blueprint.ts). Off/absent = ignored. */
    blueprint?: BodyBlueprint;
    /** Panel cut lines; empty = the template's default panels. */
    cuts: PanelCut[];
    /** Ids of panels (PanelInfo.id / PanelCut.id, e.g. 'hood', 'door_FL') removed completely: no mesh, no BeamNG part. */
    removedPanels: string[];
    /** Openings cut through the body skin (vents, targa roofs, cut-outs). */
    holes: BodyHole[];
  };
  fixtures: FixtureInstance[];
  wheels: Values; // src/parts wheelParamDefs
  chassis: Values; // src/beamng chassisParamDefs (structure, suspension, brakes, steering, tyre physics)
  drivetrain: Values; // src/beamng drivetrainParamDefs
  engines: EngineVariant[]; // every variant is exported as a selectable engine part
  activeEngine: string; // EngineVariant.id used by the default config
  interior: Values; // src/parts interiorParamDefs
  partPaint?: Record<string, PartPaint>;
  artwork?: PaintArtwork;
  exportQuality?: 'standard' | 'high';
  paint: Values; // src/parts paintParamDefs
  /** Tracing images shown in the editor only (src/ui/reference). Never read by the build or exported to BeamNG. */
  references?: ReferenceImage[];
  /** Extra trims (src/core/trims.ts). The fields above are the base trim; absent = a single implicit trim. */
  trims?: Trim[];
  /** Id of the trim being edited/shown: absent or 'base' = the base trim. */
  activeTrim?: string;
  /** Display name of the base trim (default "Base"). */
  baseTrimName?: string;
}

/** Sections a trim may override. Value sections hold only the changed keys; engines/fixtures hold the whole replacement list. */
export interface TrimOverrides {
  engines?: EngineVariant[];
  activeEngine?: string;
  drivetrain?: Values;
  chassis?: Values;
  wheels?: Values;
  interior?: Values;
  fixtures?: FixtureInstance[];
}

export interface Trim {
  id: string; // [a-z0-9_]+, never 'base'
  name: string;
  overrides: TrimOverrides;
}

export type ReferenceView = 'side' | 'front' | 'rear' | 'top';
export interface ReferenceImage {
  id: string;
  name: string;
  view: ReferenceView;
  /** PNG/JPEG data URL. */
  dataUrl: string;
  /** Natural size in pixels. */
  width: number;
  height: number;
  opacity: number; // 0..1
  visible: boolean;
  flipX: boolean;
  flipY: boolean;
  /** Metres per image pixel. */
  scale: number;
  /** Per-axis metres/pixel. Missing axes fall back to legacy scale. Editor only. */
  scaleX?: number;
  scaleY?: number;
  dimensions?: import('./reference-calibration').DimensionObservation[];
  measurementMask?: import('./reference-calibration').ImageMeasurementMask;
  /** World position of the image centre in the view plane, metres: [horizontal, vertical]. */
  offset: [number, number];
  /** Draw over the car (default) or behind it. */
  front: boolean;
}

export interface EngineVariant {
  /** On-demand result, keyed to resolved inputs. Stale results are ignored, never silently exported. */
  detailedDyno?: DetailedDyno;
  useDetailedCurve?: boolean;
  id: string; // [a-z0-9_]+
  name: string; // "3.0 Twin-Turbo I6"
  values: Values; // src/engine engineParamDefs
}

/**
 * Freeform sculpt on top of the sliders. Owned by src/body: offsets are stored in a body-relative frame
 * (surface u/v + normal/tangent displacement scaled by body size) so they follow slider changes.
 * `topology` names the cage/subdivision level the indices refer to; a mismatch drops the layer with a warning.
 */
export interface SculptLayer {
  topology: string;
  /** vertexIndex -> [along normal, along u-tangent, along v-tangent] in metres. */
  offsets: Record<string, [number, number, number]>;
}

export type PanelKind =
  | 'hood'
  | 'trunk' // boot lid / tailgate / hatch
  | 'door'
  | 'bumper_front'
  | 'bumper_rear'
  | 'fender'
  | 'roof'
  | 'custom';

export type HingeKind = 'front' | 'rear' | 'top' | 'bottom' | 'gullwing' | 'scissor' | 'none';

export interface PanelCut {
  id: string;
  kind: PanelKind;
  /** 'L' / 'R' for a single side, 'C' centre, 'LR' mirrored to both sides. */
  side: 'L' | 'R' | 'C' | 'LR';
  /** Closed loop in surface parameter space (u along the car 0 front..1 rear, v around the section). */
  loop: [number, number][];
  hinge: HingeKind;
  /** Panel gap in metres (visual). */
  gap: number;
}

/**
 * An opening cut through the body skin. Placed in surface parameters so it follows slider changes. The body module
 * trims the skin inside the outline and adds a rolled edge `rim` deep, so it reads as cut sheet metal.
 */
export interface BodyHole {
  id: string;
  shape: 'circle' | 'rect' | 'slot' | 'polygon';
  center: { u: number; v: number };
  /** Width (along the surface, across the car's length) and height, metres. Ignored for 'polygon'. */
  size: [number, number];
  /** Rotation about the surface normal, degrees. */
  rotation: number;
  /** Corner rounding 0..1 for 'rect' (0 square, 1 fully round). */
  corner: number;
  /** Outline for 'polygon', in (u, v). */
  loop?: [number, number][];
  /** Also cut the mirror image on the other side (v → 1 − v). */
  mirror: boolean;
  /** Depth of the rolled edge, metres. */
  rim: number;
  /** Omitted = through opening (legacy). Present = closed cosmetic pocket, same editor/anchors. */
  recess?: BodyRecess;
}

export interface BodyRecess {
  /** Primitive outline measured across/up in the anchor's face frame (default: surface U/V). */
  faceLocal?: boolean;
  depth: number;
  /** Floor tilt about the local across axis, degrees. */
  backAngle?: number;
  /** Edge treatment width in metres, and wall draft angle in degrees. */
  edgeRadius?: number;
  edgeStyle?: 'chamfer' | 'round';
  draft?: number;
  material?: 'body' | 'black' | 'chrome';
}

export interface FixtureInstance {
  id: string;
  type: string; // src/parts FIXTURE_TYPES id
  values: Values; // that fixture type's paramDefs
  /** Where it sits on the body, in surface parameters, so it follows slider changes. */
  anchor: { u: number; v: number };
  /** Extra offset along the surface normal, metres. */
  offset: number;
  /** Rotation about the surface normal, degrees. */
  rotation: number;
  /** Optional local XYZ Euler rotation (degrees); overrides legacy normal-only rotation. */
  rotation3?: Vec3;
  /** Optional tangent-X, tangent-Y, normal displacement in metres; follows body slider changes. */
  localOffset?: Vec3;
  scale: Vec3;
  /** Also place a mirrored copy on the other side. */
  mirror: boolean;
  /**
   * How strongly the part wraps around the panel it sits on, 0 (rigid) to 1 (full). Undefined means the fixture
   * type's default (see src/parts/fixture-blend.ts), so designs saved before this field existed load unchanged.
   */
  blend?: number;
  /** Blueprint opening role (blueprint-opening-defs.ts) whose outline sets this fixture's place and size. */
  link?: string;
}

export interface SavedBodySelection {
  id: string;
  name: string;
  topology: string;
  indices: number[];
}

export interface BodyMorph {
  id: string;
  name: string;
  value: number; // -1..1
  layer: SculptLayer;
}

export interface BodyLine {
  /** Omitted on saved legacy lines; crisp keeps a sharper, wider-supported crease. */
  profile?: 'legacy' | 'crisp';
  id: string;
  name: string;
  points: [number, number][];
  type: 'ridge' | 'groove' | 'step' | 'swage';
  /** Signed metres; positive ridge raises, positive groove sinks. */
  depth: number;
  width: number;
  sharpness: number;
  falloff: number;
  mirror: boolean;
  visible: boolean;
}

/** One handle of a blueprint spline, in the view plane (metres): see VIEW_AXES in src/ui/reference. */
export interface BlueprintHandle {
  h: number;
  v: number;
  /** Sharp corner instead of a smooth tangent. */
  corner?: boolean;
  /**
   * Optional tangent override (metres, view plane, along the curve's point order): the Bezier-style handle offset, so the
   * outgoing control point sits at (h + t[0], v + t[1]) and the incoming one at (h - t[0], v - t[1]). Absent = automatic
   * smooth tangent. A tangent wins over `corner`.
   */
  t?: [number, number];
}

export interface BlueprintCurve {
  /** One of the BLUEPRINT_CURVES ids (side profile top, belt, shoulder, rocker, plan, roof plan, sections). */
  id: string;
  view: ReferenceView;
  /** Cage row the curve governs (outline curves). */
  row?: number;
  /** Cage station the curve governs (section curves). */
  station?: number;
  points: BlueprintHandle[];
  visible?: boolean;
}

export interface BlueprintFit {
  /** Solved cage offsets for the half cage: (station * KH + row) * 3 -> dx, dy, dz in metres. Replayed by the build. */
  offsets: number[];
  /** 0..1 share of the solved offsets applied (reduced when the fit would fold the surface). */
  strength: number;
  /** Signature of the curves this fit was solved for (blueprint-ops curveSig): a fit whose curves have since changed is stale. */
  sig?: string;
  /** True when the lines were settled first (contradictions resolved, see blueprint-resolve.ts); a live drag then does the same. */
  resolved?: boolean;
}

export interface BodyBlueprint {
  /** Infer dimensions and body sliders before the local cage fit; false keeps manually chosen sliders. */
  inferGlobals?: boolean;
  /** "Body driven by": false = sliders/sculpt, true = blueprint curves. */
  enabled: boolean;
  curves: BlueprintCurve[];
  fit?: BlueprintFit;
  /** Refit automatically after every curve edit (default on; false = only the Fit button refits). */
  live?: boolean;
  /** Style of newly drawn free lines: straight segments between the clicked points (default) or smooth curves through them. Existing lines keep their own corner flags. */
  lineStyle?: 'straight' | 'smooth';
  /** How the body follows the drawn lines: 'smooth' (default) rounds corners and fairs everything; 'sharp' keeps crisp creases at the corners you drew and flat panels between them. */
  bodyStyle?: 'smooth' | 'sharp';
  /** Sharp body: the user's own values of the sliders the sharp style overrides (flat faces, no crowns), put back when the body goes back to Smooth. */
  sharpSaved?: Record<string, number>;
  /** Sub-cage detail layer (matches small traced detail, can add dents). Off by default: the Blueprint fit gives a clean base body. */
  detail?: boolean;
  /**
   * Panel-line curves (src/body/panel-lines.ts): door / bonnet / boot / bumper seams drawn in the views. Same shape as
   * `curves` but never read by the fit; "Apply panel lines" projects them onto the body into `design.body.cuts`.
   */
  panelLines?: BlueprintCurve[];
}
