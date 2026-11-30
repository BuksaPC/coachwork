/**
 * Interfaces between modules. Owned by the integrator; module owners implement them and must not change them
 * without noting it in their handback (additive optional fields are fine).
 */
import type { MeshData, Vec3 } from './mesh';
import type { CarDesign, Values } from './design';

// ---------------------------------------------------------------------------------------------------------------
// Body (src/body)

export interface SurfacePoint {
  position: Vec3;
  normal: Vec3; // unit, pointing out of the body
  u: number;
  v: number;
}

/**
 * Queryable outer skin of the body (after sliders and sculpt, before panel gaps).
 * u: 0 at the front-most point of the body, 1 at the rear-most, along -Y..+Y.
 * v: around the cross-section: 0 = bottom centreline, 0.25 ≈ left (+x) side, 0.5 = roof centreline,
 *    0.75 ≈ right (-x) side, 1 = back to bottom centreline. v and 1-v are mirror images when symmetric.
 */
export interface BodySurface {
  bounds: { min: Vec3; max: Vec3 };
  pointAt(u: number, v: number): SurfacePoint;
  /** Approximate closest surface point. */
  project(p: Vec3): SurfacePoint;
  raycast(origin: Vec3, dir: Vec3): SurfacePoint | null;
  /** Ordered ring (by v) of n points around the body at station y, or null outside the body's length. */
  section(y: number, n: number): Vec3[] | null;
  layout: CarLayout;
  /** Front side window on the +x side (set by the body builder): glass extent and top-edge heights at its two ends. */
  frontSideWindow?: { x: number; yFront: number; yRear: number; zFront: number; zRear: number; yFrontZ: number; yRearZ: number };
}

export interface Box3 {
  min: Vec3;
  max: Vec3;
}

/** Package layout derived from body + wheel values; everything the chassis/skeleton generator needs. */
export interface CarLayout {
  length: number;
  width: number;
  height: number;
  wheelbase: number;
  frontAxleY: number; // negative (front)
  rearAxleY: number; // positive
  trackFront: number; // wheel centre to wheel centre
  trackRear: number;
  wheelRadiusFront: number; // tyre outer radius
  wheelRadiusRear: number;
  wheelWidthFront: number;
  wheelWidthRear: number;
  /** Hub centre height above ground at design ride height. */
  hubZFront: number;
  hubZRear: number;
  /** Underside of the floor pan at design ride height. */
  floorZ: number;
  engineBay: Box3;
  cabin: Box3;
  trunk: Box3;
  /** Longitudinal face of the cabin firewall toward the engine. */
  firewallY?: number;
  /** Open-wheel body with its engine cover removed: skin overhang is advisory, wheel/firewall clashes still count. */
  exposedEngine?: boolean;
  /** Hip point of each seat, driver first (driver on the left, +x, unless the body says RHD). */
  seats: Vec3[];
  /** Eye point for the driver camera. */
  driverEye: Vec3;
  steeringWheel: Vec3;
  enginePlacement: 'front' | 'mid' | 'rear';
}

export interface PanelInfo {
  id: string; // matches MeshData.part
  kind: string;
  side: 'L' | 'R' | 'C';
  hinge: string;
  /** Hinge axis endpoints (for doors/hood/trunk), body coordinates. */
  hingeAxis?: [Vec3, Vec3];
  bounds: Box3;
}

export interface BodyResult {
  /** Body shell split into panels: one or more meshes per part ('body', 'hood', 'door_FL', 'glass', ...). */
  meshes: MeshData[];
  surface: BodySurface;
  panels: PanelInfo[];
  /** Control cage for display and handle dragging: positions xyz, edges as index pairs. */
  cage: { positions: Float32Array; edges: Uint32Array };
  warnings: string[];
  /** Adaptive export only: triangle count of the outer skin the adaptive refinement controls (what the triangle budget caps), before sheet thickness, rolled edges and inner structure are added. */
  skinTriangles?: number;
}

// ---------------------------------------------------------------------------------------------------------------
// Engine (src/engine)

export type EngineFailureMode = 'valveFloat' | 'rodPiston' | 'crankTorsion' | 'headGasket' | 'detonation'
  | 'leanMelt' | 'oilStarvation' | 'overheating' | 'turboOverspeed' | 'turboSpool' | 'beltSlip' | 'bearing' | 'geometry';
export type EngineFailureStatus = 'ok' | 'marginal' | 'willFail' | 'impossible';
export interface EngineFailurePoint {
  rpm: number; boostBar: number; throttle: number;
  /** Normalised capacity reserve: 1 = unloaded, 0 = failure boundary, negative = overloaded. */
  margins: Partial<Record<EngineFailureMode, number>>;
}
export interface EngineFailureFinding {
  mode: EngineFailureMode; label: string; status: EngineFailureStatus; margin: number;
  /** First sampled failure, not an elapsed time to destruction. */
  failureRPM?: number; boostBar?: number; throttle?: number;
  fix: string;
}
export interface EngineFailureAnalysis {
  status: EngineFailureStatus; points: EngineFailurePoint[]; findings: EngineFailureFinding[];
  firstFailure?: EngineFailureFinding;
  /** Mechanical damage speed, independent of the ECU limiter. */
  mechanicalRPM: number;
  /** Intact hardware output for native BeamNG damage to act on; editor curves show a destructive pull. */
  undamagedTorqueCurve?: [number, number][];
  assumptions: string[];
}

export interface EngineSpec {
  /** Additive deterministic WOT failure envelope; absent for EVs and older spec producers. */
  failure?: EngineFailureAnalysis;
  /** Layout mechanics. NVH 0=smooth, 100=rough; raw RMS loads at 3000 rpm before balance shafts.
   * Loads scale with rpm squared. Cost index is relative hardware operations, not currency.
   */
  nvh?: {
    score: number; unbalancedScore: number;
    primaryForceN: number; secondaryForceN: number; primaryCoupleNm: number; secondaryCoupleNm: number;
    firingUnevenness: number; crankLengthM: number; torsionalCriticalRPM: number;
    recommendedInertia: number; hardwareCostIndex: number; warnings: string[];
  };
  /** Steady WOT physical state at the torque-table rpm samples (SI units except bar). */
  debug?: {
    rpm: number; ve: number; boostBar: number; afr: number; sparkRetardDeg: number;
    fmepBar: number; machIndex: number; intakeClosingDeg: number; pcpBar: number;
    airKgS: number; backPressureBar: number; compressorPowerW: number; turbinePowerW: number;
  }[];
  /** Net brake torque in Nm at the crank, BeamNG-style table from 0 rpm to at least maxRPM. */
  torqueCurve: [number, number][];
  /** Derived power curve in kW. */
  powerCurve: [number, number][];
  peakTorque: { rpm: number; nm: number };
  peakPower: { rpm: number; kw: number };
  displacementL: number;
  cylinders: number;
  idleRPM: number;
  maxRPM: number; // rev limiter
  redlineRPM: number;
  /** Rotating inertia of crank+flywheel, kg·m². */
  inertia: number;
  /** BeamNG static friction torque (Nm) and dynamic friction (Nm per rad/s). */
  friction: number;
  dynamicFriction: number;
  engineBrakeTorque: number;
  /** 'gasoline' | 'diesel' | 'e85' | 'methanol' etc. */
  fuel: string;
  /** Brake specific fuel consumption at peak efficiency, g/kWh. */
  bsfcMin: number;
  /** Selected fuel's lower heating value, MJ/kg, so exports convert BSFC to efficiency with the right fuel. */
  fuelLhvMJkg?: number;
  /** Selected block material; the BeamNG export maps iron and CGI to its iron thermal model. */
  blockMaterial?: 'iron' | 'aluminium' | 'cgi' | 'magnesium';
  /** Mass of the removable nitrous system inside massKg (the export carries it on the bottle node, not the engine). */
  nitrousMassKg?: number;
  massKg: number;
  /** Bounding box of the engine assembly in engine-local coordinates (crank along Y, bottom at z=0). */
  size: Vec3;
  /** Forced induction for the BeamNG turbocharger/supercharger devices. */
  turbo?: {
    count: number;
    maxBoostBar: number;
    /** [rpm, boost bar] at full throttle */
    boostCurve: [number, number][];
    /** Available turbo flow envelope with regulation opened, for in-game target tuning. */
    flowBoostCurve?: [number, number][];
    spoolFactor: number; // 0 slow .. 1 instant
    wastegateBar: number;
    bovEnabled: boolean;
    /** Optional so older EngineSpec producers remain compatible. Inertia maps to native JBeam 'inertia'. */
    turboInertia?: number;
    frictionCoef?: number;
    maxExhaustPower?: number;
    controllerEnabled?: boolean;
    targetBoostBar?: number;
    boostCutBar?: number;
    bovType?: 'atmosphere' | 'recirculating';
  };
  supercharger?: { type: 'roots' | 'twinscrew' | 'centrifugal'; maxBoostBar: number; boostCurve: [number, number][] };
  /** Thermal hints for BeamNG's engine thermal model. */
  thermal: { blockMassKg: number; coolantLitres: number; oilLitres: number; radiatorArea: number };
  reliability: number; // 0..100
  /** ECU features that BeamNG can simulate. */
  ecu?: {
    revLimiter: 'hard' | 'soft' | 'time';
    /** Launch control hold rpm, or 0 when off. */
    launchControlRpm: number;
    antiLag: boolean;
    /** Boost / power map multiplier the driver can switch in game (e.g. 'eco', 'sport'), if any. */
    maps?: { name: string; torqueScale: number }[];
    /** Name of the map selected in the editor; the export starts on it. */
    activeMap?: string;
  };
  /** Nitrous oxide system, when fitted. */
  nitrous?: {
    kind: 'dry' | 'wet' | 'direct_port';
    /** Extra power at the crank while active, kW. */
    shotKw: number;
    bottleKg: number;
    /** Activates above this rpm and wide-open throttle. */
    minRpm: number;
    /** Mass of the whole system (hardware plus filled bottle), kg. */
    massKg?: number;
  };
  /** Fuel use estimate at a steady 100 km/h and in a mixed cycle, L/100 km (kg/100 km for CNG). */
  fuelUse?: { cruise100: number; mixed: number };
  /** Electric assist, when the engine variant has a hybrid system. Combined figures include the motor. */
  hybrid?: HybridSpec;
  /** Pure electric variant. massKg includes the floor battery; size describes one motor/reducer/inverter only. */
  electric?: ElectricSpec;
  /**
   * Real-world counterpart this configuration is calibrated against (presets), e.g.
   * { label: 'Comparable to a 2.0 TFSI-class I4', kw: 180, nm: 370 }. The model must land within ±10 %.
   */
  reference?: { label: string; kw: number; nm: number };
  /** Firing order (1-based cylinder numbers) and crank angle offsets for the sound preview. */
  firingOrder: number[];
  firingIntervalsDeg: number[];
  /** Values the model derived for detailed inputs left on 'auto' (param id -> value in stored units), shown greyed in the UI. */
  derived?: Record<string, number>;
  warnings: string[];
}

export interface ElectricSpec {
  motorCount: 1 | 2;
  placement: 'front' | 'rear' | 'both';
  motorType: 'pmsm' | 'induction';
  /** Ratings and curve are per motor; EngineSpec curves and peaks are the combined system. */
  motorKw: number;
  motorNm: number;
  motorMaxRpm: number;
  motorTorqueCurve: [number, number][];
  motorMassKg: number;
  batteryKWh: number;
  batteryVoltage: number;
  chemistry: 'nmc' | 'lfp';
  batteryMassKg: number;
  electricalEfficiency: number;
  regen: number;
  reductionRatio: number;
  /** Pack current at peak power of all motors, A (P / V). */
  peakCurrentA?: number;
}

export interface HybridSpec {
  kind: 'mild' | 'full' | 'plugin';
  /** Where the motor drives: on the crank / gearbox input (P1/P2), or its own axle (e-axle, through-the-road). */
  placement: 'crank' | 'front_axle' | 'rear_axle';
  motorKw: number;
  motorNm: number;
  motorMaxRpm: number;
  batteryKWh: number;
  batteryVoltage: number;
  batteryMassKg: number;
  /** 0..1 share of braking energy recovered. */
  regen: number;
  /** Electric-only range, km (0 for mild hybrids). */
  evRangeKm: number;
  /** Combined system peak power and torque (engine + motor, at the crank for 'crank' placement). */
  systemPeakKw: number;
  systemPeakNm: number;
  /** Motor torque curve [motor rpm, Nm] for the BeamNG electricMotor device. */
  motorTorqueCurve: [number, number][];
  /** Motor torque curve scaled by assistScale: the torque the chart, analysis, economy and export use. */
  assistTorqueCurve?: [number, number][];
  /** Strategy that produced the maps below. */
  strategy?: 'assist' | 'balanced' | 'charge' | 'ev';
  /** 0..1 share of the motor curve the strategy and battery let the system use at full throttle (chart, analysis, export). */
  assistScale?: number;
  /** Share of part-load driving the strategy may do on the battery alone (economy). */
  evShare?: number;
  /** Battery energy the assist and EV driving can draw, kWh. */
  usableKWh?: number;
  /** Mass of the e-axle motor, inverter and reducer, inside the engine mass; exported at its axle. 0 for a crank motor. */
  axleMotorMassKg?: number;
  /** Pack current at peak motor power, A. */
  peakCurrentA?: number;
}

// ---------------------------------------------------------------------------------------------------------------
// Parts (src/parts)

export interface WheelBuild {
  /** One mesh set per corner, parts 'wheel_FL','wheel_FR','wheel_RL','wheel_RR' (tyre + rim + brake), in body coords. */
  meshes: MeshData[];
  front: TireSpec;
  rear: TireSpec;
}

export interface TireSpec {
  radius: number; // outer, m
  rimRadius: number; // m
  width: number; // m
  /** Grip multiplier vs a normal road tyre (1.0). */
  grip: number;
  pressurePsi: number;
  brakeDiscRadius: number;
  /** Compound id, disc surface (plain/drilled/slotted/both) and caliper piston count; analysis and export read them. */
  compound?: string;
  brakeDisc?: string;
  brakePistons?: number;
}

export interface MaterialLook {
  color: [number, number, number]; // linear-ish sRGB 0..1
  metalness: number;
  roughness: number;
  opacity: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  emissive?: [number, number, number];
}

// ---------------------------------------------------------------------------------------------------------------
// BeamNG (src/beamng)

export interface Issue {
  level: 'error' | 'warning';
  where: string;
  message: string;
}

export interface BeamNGVehicle {
  /** Files relative to vehicles/<vehicleId>/ — jbeam parts, .pc configs, info json. Text content. */
  files: Record<string, string>;
  /** Mesh name -> the node group / flexbody it is attached to (for the exporter's sanity checks). */
  flexbodies: Record<string, string>;
  massKg: number;
  issues: Issue[];
  /** Fraction of the static weight on the front axle (0..1), from the generated node masses. */
  frontWeightFraction?: number;
  /** Centre of gravity in body coordinates (m). */
  centerOfGravity?: Vec3;
}

// ---------------------------------------------------------------------------------------------------------------
// Whole car (src/core/pipeline.ts)

export interface BuiltCar {
  design: CarDesign;
  body: BodyResult;
  /** The active engine variant's spec. */
  engine: EngineSpec;
  /**
   * Every engine variant (design.engines order) with its meshes already placed in the engine bay and named
   * `<variantId>_<name>`. The active variant's meshes are also in `meshes`.
   */
  engineVariants: { id: string; spec: EngineSpec; meshes: MeshData[] }[];
  wheels: WheelBuild;
  /** Every visible mesh in body coordinates (body panels, fixtures, wheels, active engine, interior). */
  meshes: MeshData[];
  /** Shared ICE-only visuals, also exported when an electric variant is selected. */
  accessoryMeshes?: MeshData[];
  vehicle: BeamNGVehicle;
  warnings: string[];
}

export type { CarDesign, Values };
