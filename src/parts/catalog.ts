/**
 * The fixture catalogue the user installs from. CONTRACT (lead): the parts module fills in the real variants and
 * placement; the UI builds the install gallery from these exports. New cars start with no fixtures.
 */
import type { BodySurface } from '../core/contracts';
import type { FixtureInstance, Values } from '../core/design';
import type { MeshData } from '../core/mesh';

export interface FixtureCategory {
  id: string; // e.g. 'front_lights'
  label: string; // e.g. 'Front lights'
  /** One installed set per car (headlights, grille, main spoiler, exhaust...): installing replaces the current one. */
  exclusive: boolean;
  description?: string;
}

export interface FixtureVariant {
  id: string; // unique, e.g. 'headlight_projector_twin'
  label: string; // e.g. 'Twin projectors'
  category: string; // FixtureCategory.id
  /** FIXTURE_TYPES id this variant instantiates, with these parameter values. */
  type: string;
  values: Values;
  description?: string;
  /** Default mirrored pair (lights, mirrors, flares...). */
  mirror: boolean;
}

/** Ordered for display. */
export const FIXTURE_CATEGORIES: FixtureCategory[] = [];

export const FIXTURE_VARIANTS: FixtureVariant[] = [];

/**
 * Creates the instance(s) for a variant, placed sensibly on this body (semantic placement on the real surface).
 * Exclusive categories: the caller removes existing fixtures of the same category (see fixtureCategoryOf).
 * Returned ids are unique against `existing`.
 */
export function installFixture(variantId: string, surface: BodySurface, existing: FixtureInstance[]): FixtureInstance[] {
  void variantId;
  void surface;
  void existing;
  return [];
}

/** Category of an installed fixture (by its type and values), or null if unknown. */
export function fixtureCategoryOf(instance: FixtureInstance): string | null {
  void instance;
  return null;
}

/** The variant's meshes in its local fixture frame (origin at the anchor, +Z out of the surface), for thumbnails. */
export function variantPreviewMeshes(variantId: string): MeshData[] {
  void variantId;
  return [];
}
