/** Installing a catalogue variant onto the car: shared by the Install button and by drag-and-drop from the gallery. */
import type { CarDesign, FixtureInstance } from '../../core/design';
import { FIXTURE_CATEGORIES, FIXTURE_VARIANTS, fixtureCategoryOf } from '../../parts/catalog';
import { removeFixturesWhere } from './design-ops';

const safeCat = (f: FixtureInstance): string | null => {
  try { return fixtureCategoryOf(f); } catch { return null; }
};

/** The variant's category replaces what is installed (one grille, one exhaust...) except the stackable light layers. */
export function replacesCategory(variantId: string): string | null {
  const v = FIXTURE_VARIANTS.find((x) => x.id === variantId);
  const cat = v && FIXTURE_CATEGORIES.find((c) => c.id === v.category);
  return cat?.exclusive && cat.id !== 'front_lights' && cat.id !== 'rear_lights' ? cat.id : null;
}

/** The design with the fixtures this variant would replace already removed (what the placer should see as "existing"). */
export function baseForInstall(design: CarDesign, variantId: string): CarDesign {
  const cat = replacesCategory(variantId);
  return cat ? removeFixturesWhere(design, (f) => safeCat(f) === cat) : design;
}

/** The design after installing `created` (one undo step when committed). */
export function withInstalled(design: CarDesign, variantId: string, created: FixtureInstance[]): CarDesign {
  const base = baseForInstall(design, variantId);
  return { ...base, fixtures: [...base.fixtures, ...created] };
}
