/** Tiny observable store + Preact hook, and the undo/redo design store. No DOM or three.js here (runs in vitest). */
import { useEffect, useRef, useState } from 'preact/hooks';
import type { CarDesign } from '../../core/design';
import { normalizeDesign } from '../../core/pipeline';
import { foldEdit, resolveTrim } from '../../core/trims';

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
/** Keys of one pointer / focused-field gesture: unique per gesture and ended by endCoalesce on release or blur,
 * so a slow rebuild between two samples (a heavy body, a paused hand) must not split the edit into two undo steps. */
const gestureKey = (key: string | undefined) => key !== undefined && /^(sculpt|cage|pillar):|^bp:(drag|tan|field):/.test(key);

/** True while a mouse button / touch is held anywhere in the page. A slider drag commits under one param key; while the pointer
 * stays down those commits are one gesture even when a heavy rebuild leaves more than COALESCE_MS between two samples. */
let pointerHeld = false;
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => { pointerHeld = true; }, true);
  const release = () => { pointerHeld = false; };
  window.addEventListener('pointerup', release, true);
  window.addEventListener('pointercancel', release, true);
}

/**
 * The design store. `state.design` is the design of the active trim (src/core/trims.ts): for a design without trims or with
 * the base trim active it is the stored design itself. History, saving and `raw` hold the stored design with all trims.
 */
export class DesignStore {
  readonly state: Store<DesignState>;
  private past: CarDesign[] = [];
  private future: CarDesign[] = [];
  private saved: CarDesign;
  private current: CarDesign;
  private lastKey: string | null = null;
  private lastTime = 0;
  private closedKey: string | null = null;
  private revCounter = 0;

  constructor(initial: CarDesign, private now: () => number = () => Date.now()) {
    this.saved = initial;
    this.current = initial;
    this.state = new Store<DesignState>({ design: resolveTrim(initial), rev: 0, canUndo: false, canRedo: false, dirty: false });
  }

  /** The design of the active trim (what the editor shows and edits). */
  get design(): CarDesign {
    return this.state.get().design;
  }

  /** The stored design with every trim: what is saved, autosaved and undone. */
  get raw(): CarDesign {
    return this.current;
  }

  private publish(raw: CarDesign): void {
    this.current = raw;
    this.state.set({
      design: resolveTrim(raw),
      rev: ++this.revCounter,
      canUndo: this.past.length > 0,
      canRedo: this.future.length > 0,
      dirty: raw !== this.saved
    });
  }

  /**
   * Replaces the design with an edited copy of `design`. While a non-base trim is active the change to its overridable
   * sections is stored as that trim's overrides. Commits sharing the same `key` within a short window collapse into one
   * undo step (slider drags, sculpt strokes).
   */
  commit(next: CarDesign, key?: string): void {
    if (next === this.design) return;
    this.commitRaw(foldEdit(this.current, this.design, next), key);
  }

  /** Commits a change to the stored design itself (trim add/rename/delete/switch/reset). One undo step each. */
  commitRaw(next: CarDesign, key?: string): void {
    const cur = this.current;
    if (next === cur) return;
    const t = this.now();
    // the last result of a gesture can land just after its release (endCoalesce): it still belongs to that gesture's step
    const straggler = gestureKey(key) && this.lastKey === null && key === this.closedKey;
    const coalesce = key !== undefined && (straggler || (key === this.lastKey && (gestureKey(key) || pointerHeld || t - this.lastTime < COALESCE_MS))) && this.past.length > 0;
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

  /**
   * Replaces the design with a value derived from it (a solved fit) without an undo step and without clearing redo: the
   * derived data belongs to the step it was computed for. A no-op when `fn` returns the same design.
   */
  amend(fn: (d: CarDesign) => CarDesign): void {
    const next = fn(this.design);
    if (next === this.design) return;
    this.publish(foldEdit(this.current, this.design, next));
    // the history entry this belongs to keeps the amended value (undo restores the previous step's own fit)
  }

  /** Edits the stored design (see commitRaw). */
  updateRaw(fn: (d: CarDesign) => CarDesign, key?: string): void {
    this.commitRaw(fn(this.current), key);
  }

  /** Ends the current coalescing run, so the next change starts a new undo step. */
  endCoalesce(): void {
    if (this.lastKey !== null) this.closedKey = this.lastKey;
    this.lastKey = null;
  }

  undo(): void {
    const prev = this.past.pop();
    if (!prev) return;
    this.future.push(this.current);
    this.lastKey = null; this.closedKey = null;
    this.publish(prev);
  }

  redo(): void {
    const next = this.future.pop();
    if (!next) return;
    this.past.push(this.current);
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
    this.saved = this.current;
    this.publish(this.current);
  }
}
