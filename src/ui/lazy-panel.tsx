import { Component, type ComponentChildren } from 'preact';
import { lazy, Suspense } from 'preact/compat';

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

/** A lazy tab with an in-panel loading state and fault boundary, leaving the app shell and viewport alive. */
export function lazyPanel(load: Loader): () => preact.JSX.Element {
  const Panel = lazy(load);
  return function LazyPanel() {
    return (
      <PanelErrorBoundary>
        <Suspense fallback={<div class="muted" role="status">Loading panel…</div>}>
          <Panel />
        </Suspense>
      </PanelErrorBoundary>
    );
  };
}
