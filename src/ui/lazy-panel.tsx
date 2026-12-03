import { Component, type ComponentChildren, type ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';

type Loader = () => Promise<{ default: () => preact.JSX.Element }>;

class PanelErrorBoundary extends Component<{ children: ComponentChildren }, { error: string | null }> {
  override state = { error: null as string | null };

  static override getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error.message : String(error) };
  }

  override componentDidCatch(error: unknown) {
    console.error('Panel crashed', error);
  }

  override render() {
    if (this.state.error) {
      return (
        <div class="panel-fault" role="alert" data-testid="panel-error">
          <strong>This panel stopped unexpectedly.</strong>{' '}
          <span class="mono">{this.state.error}</span>{' '}
          <button class="btn" type="button" onClick={() => this.setState({ error: null })}>Retry panel</button>
        </div>
      );
    }
    return this.props.children;
  }
}

/**
 * Loads a component on first use. Deliberately not preact/compat's lazy/Suspense: importing preact/compat anywhere
 * switches every input's onChange to fire on each input event (React semantics), which ends slider gestures early.
 */
export function useLazy<P>(load: () => Promise<{ default: ComponentType<P> }>): { Comp: ComponentType<P> | null; error: string | null } {
  const [state, setState] = useState<{ Comp: ComponentType<P> | null; error: string | null }>({ Comp: cache.get(load) as ComponentType<P> | undefined ?? null, error: null });
  useEffect(() => {
    if (state.Comp) return;
    let live = true;
    load().then((m) => { cache.set(load, m.default as ComponentType<unknown>); if (live) setState({ Comp: m.default, error: null }); },
      (e) => { if (live) setState({ Comp: null, error: e instanceof Error ? e.message : String(e) }); });
    return () => { live = false; };
  }, [load]);
  return state;
}
const cache = new Map<unknown, ComponentType<unknown>>();

/** A lazy tab with an in-panel loading state and fault boundary, leaving the app shell and viewport alive. */
export function lazyPanel(load: Loader): () => preact.JSX.Element {
  function Loaded() {
    const { Comp, error } = useLazy(load);
    if (error) throw new Error(`Could not load this panel: ${error}`);
    return Comp ? <Comp /> : <div class="muted" role="status">Loading panel…</div>;
  }
  return function LazyPanel() {
    return (
      <PanelErrorBoundary>
        <Loaded />
      </PanelErrorBoundary>
    );
  };
}
