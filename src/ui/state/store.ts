/** Tiny observable store + Preact hook, and the undo/redo design store. No DOM or three.js here (runs in vitest). */
import { useEffect, useRef, useState } from 'preact/hooks';
import type { CarDesign } from '../../core/design';
import { normalizeDesign } from '../../core/pipeline';

export class Store<T> {
  private listeners = new Set<() => void>();
  constructor(private value: T) {}
  get(): T {
    return this.value;
  }
  set(next: T | ((prev: T) => T)): void {
    const v = typeof next === 'function' ? (next as (p: T) => T)(this.value) : next;
    if (v === this.value) return;
    this.value = v;
    for (const l of [...this.listeners]) l();
  }
  patch(p: Partial<T>): void {
    this.set((s) => ({ ...s, ...p }));
  }
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}

export function useStore<T, S = T>(store: Store<T>, select: (t: T) => S = (t) => t as unknown as S): S {
  const [, force] = useState(0);
  const sel = useRef(select);
  sel.current = select;
  const last = useRef<S>(select(store.get()));
  last.current = select(store.get());
  useEffect(() => {
    return store.subscribe(() => {
      const next = sel.current(store.get());
      if (!Object.is(next, last.current)) {
        last.current = next;
        force((n) => n + 1);
      }
    });
  }, [store]);
  return last.current;
}

export interface DesignState {
  design: CarDesign;
  /** Increments on every change (also undo/redo/load); used to match builds to designs. */
  rev: number;
  canUndo: boolean;
  canRedo: boolean;
  dirty: boolean;
}

const HISTORY_LIMIT = 200;
const COALESCE_MS = 1200;

export class DesignStore {
  readonly state: Store<DesignState>;
  private past: CarDesign[] = [];
  private future: CarDesign[] = [];
  private saved: CarDesign;
  private lastKey: string | null = null;
  private lastTime = 0;
  private revCounter = 0;

  constructor(initial: CarDesign, private now: () => number = () => Date.now()) {
    this.saved = initial;
    this.state = new Store<DesignState>({ design: initial, rev: 0, canUndo: false, canRedo: false, dirty: false });
  }

  get design(): CarDesign {
    return this.state.get().design;
  }

  private publish(design: CarDesign): void {
    this.state.set({
      design,
      rev: ++this.revCounter,
      canUndo: this.past.length > 0,
      canRedo: this.future.length > 0,
      dirty: design !== this.saved
    });
  }

  /**
   * Replaces the design. Commits sharing the same `key` within a short window collapse into one undo step
   * (slider drags, sculpt strokes).
   */
  commit(next: CarDesign, key?: string): void {
    const cur = this.design;
    if (next === cur) return;
    const t = this.now();
    const coalesce = key !== undefined && key === this.lastKey && t - this.lastTime < COALESCE_MS && this.past.length > 0;
    if (!coalesce) {
      this.past.push(cur);
      if (this.past.length > HISTORY_LIMIT) this.past.shift();
    }
    this.future = [];
    this.lastKey = key ?? null;
    this.lastTime = t;
    this.publish(next);
  }

  update(fn: (d: CarDesign) => CarDesign, key?: string): void {
    this.commit(fn(this.design), key);
  }

  /** Ends the current coalescing run, so the next change starts a new undo step. */
  endCoalesce(): void {
    this.lastKey = null;
  }

  undo(): void {
    const prev = this.past.pop();
    if (!prev) return;
    this.future.push(this.design);
    this.lastKey = null;
    this.publish(prev);
  }

  redo(): void {
    const next = this.future.pop();
    if (!next) return;
    this.past.push(this.design);
    this.lastKey = null;
    this.publish(next);
  }

  /** Loads a design from untrusted JSON via normalizeDesign (throws, leaving the state untouched, if invalid). */
  load(raw: unknown, opts: { markSaved?: boolean } = {}): void {
    const design = normalizeDesign(raw);
    this.reset(design, opts.markSaved ?? true);
  }

  reset(design: CarDesign, markSaved = true): void {
    this.past = [];
    this.future = [];
    this.lastKey = null;
    if (markSaved) this.saved = design;
    this.publish(design);
  }

  markSaved(): void {
    this.saved = this.design;
    this.publish(this.design);
  }
}
