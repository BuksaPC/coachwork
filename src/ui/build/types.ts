import type { FixtureFace } from '../../parts/face-placement';
import type { FixtureFrame } from '../../parts/fixture-transform';
import type { DetailedDyno } from '../../engine/cycle';
import type { BeamNGVehicle, Box3, CarLayout, EngineSpec, PanelInfo, SurfacePoint, TireSpec } from '../../core/contracts';
import type { BodyHole, CarDesign, FixtureInstance, SculptLayer, Values } from '../../core/design';
import type { MeshData, Vec3 } from '../../core/mesh';
import type { BrushStroke } from '../../body';
import type { SettleResult } from '../../beamng';

/** The cloneable subset of BuiltCar the UI keeps (the BodySurface has functions and stays in the build host). */
export interface BuiltLite {
  design: CarDesign;
  /** Unrotated surface frames for body-relative fixture editing (optional for old build producers). */
  fixtureFrames?: Record<string, FixtureFrame>;
  meshes: MeshData[];
  body: { panels: PanelInfo[]; cage: { positions: Float32Array; edges: Uint32Array }; warnings: string[]; bounds: Box3; layout: CarLayout };
  engine: EngineSpec;
  engineVariants: { id: string; spec: EngineSpec }[];
  wheels: { front: TireSpec; rear: TireSpec };
  vehicle: BeamNGVehicle;
  warnings: string[];
  triangles: number;
}

export type ProjectedPoint = SurfacePoint & { fixtureFrame?: FixtureFrame };

/** Serializable viewport handle returned by the optional body pillar editor. */
export interface PillarHandle {
  id: string;
  label: string;
  position: Vec3;
}

export type Request =
  | { id: number; type: 'detailed-dyno'; values: Values }
  | { id: number; type: 'build'; design: CarDesign; rev: number }
  | { id: number; type: 'brush'; design: CarDesign; rev: number; stroke: BrushStroke; begin: boolean; useBase: boolean }
  | { id: number; type: 'cage'; design: CarDesign; rev: number; indices: number[]; delta: Vec3; symmetric: boolean; radius: number; begin: boolean }
  | { id: number; type: 'pillar-handles'; design: CarDesign; rev: number }
  | { id: number; type: 'pillar'; design: CarDesign; rev: number; handleId: string; delta: Vec3; symmetric: boolean; begin: boolean }
  | { id: number; type: 'hole-outline'; design: CarDesign; rev: number; hole: BodyHole }
  | { id: number; type: 'install'; variantId: string; existing: FixtureInstance[]; anchor?: { u: number; v: number } }
  | { id: number; type: 'fixture-preview'; fixtures: FixtureInstance[] }
  | { id: number; type: 'drop-preview'; variantId: string; existing: FixtureInstance[]; point: Vec3 }
  | { id: number; type: 'project'; p: Vec3; face?: FixtureFace }
  | { id: number; type: 'package'; design: CarDesign; rev: number }
  | { id: number; type: 'settle'; design: CarDesign; rev: number }
  | { id: number; type: 'preview'; design: CarDesign; rev: number };

export type Response = { id: number; ok: true; result: unknown; ms: number } | { id: number; ok: false; error: string };

export interface BuildBackend {
  readonly mode: 'worker' | 'main';
  detailedDyno(values: Values): Promise<DetailedDyno>;
  build(design: CarDesign, rev: number): Promise<{ car: BuiltLite; ms: number }>;
  brush(design: CarDesign, rev: number, stroke: BrushStroke, begin: boolean, useBase: boolean): Promise<SculptLayer>;
  cage(design: CarDesign, rev: number, indices: number[], delta: Vec3, symmetric: boolean, radius: number, begin: boolean): Promise<SculptLayer>;
  pillarHandles(design: CarDesign, rev: number): Promise<PillarHandle[]>;
  pillar(design: CarDesign, rev: number, handleId: string, delta: Vec3, symmetric: boolean, begin: boolean): Promise<Values>;
  holeOutline(design: CarDesign, rev: number, hole: BodyHole): Promise<Vec3[][]>;
  install(variantId: string, existing: FixtureInstance[], anchor?: { u: number; v: number }): Promise<FixtureInstance[]>;
  /** Fixture-only rebuild: places these instances on the last built body and returns just their meshes. */
  fixturePreview(fixtures: FixtureInstance[]): Promise<{ meshes: MeshData[]; ms: number }>;
  /** Where a catalogue variant dropped at `point` would land: its anchor, instances and placed meshes (null if the point is off the body). */
  dropPreview(variantId: string, existing: FixtureInstance[], point: Vec3): Promise<{ anchor: { u: number; v: number }; instances: FixtureInstance[]; meshes: MeshData[]; ms: number } | null>;
  project(p: Vec3, face?: FixtureFace): Promise<ProjectedPoint | null>;
  packageMod(design: CarDesign, rev: number): Promise<Uint8Array>;
  settle(design: CarDesign, rev: number): Promise<SettleResult>;
  preview(design: CarDesign, rev: number): Promise<Uint8Array | null>;
}
