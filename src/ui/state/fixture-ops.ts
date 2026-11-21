/** A fixture gesture is a transaction: preview is transient and release creates exactly one undo step. */
import type { CarDesign, FixtureInstance } from '../../core/design';
import { withFixture } from './design-ops';
import type { DesignStore } from './store';

export function commitFixtureGesture(store: DesignStore, base: CarDesign, id: string, patch: Partial<FixtureInstance>): boolean {
  if (store.design !== base || !base.fixtures.some((f) => f.id === id)) return false;
  const before = base.fixtures.find((f) => f.id === id)!;
  if (Object.entries(patch).every(([key, value]) => JSON.stringify(before[key as keyof FixtureInstance]) === JSON.stringify(value))) return false;
  store.endCoalesce();
  store.commit(withFixture(base, id, patch));
  store.endCoalesce();
  return true;
}
