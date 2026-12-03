import { Component, type ComponentChildren } from 'preact';

type State = { error: string | null; retry: number };

/** Last-resort boundary: panel boundaries recover locally, while shell/viewport faults land here. */
export class AppErrorBoundary extends Component<{ children: ComponentChildren }, State> {
  override state: State = { error: null, retry: 0 };

  static override getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error.message : String(error) };
  }

  override componentDidCatch(error: unknown) {
    console.error('Application crashed', error);
  }

  override render() {
    if (this.state.error) {
      return (
        <main class="app-fault" role="alert" data-testid="app-error">
          <section>
            <span class="brand-mark" aria-hidden="true" />
            <h1>Coachwork hit an unexpected problem</h1>
            <p>Your current design is still kept in autosave. Try reopening the workspace.</p>
            <code>{this.state.error}</code>
            <div class="row-actions">
              <button
                class="btn primary"
                type="button"
                onClick={() => this.setState((s) => ({ error: null, retry: s.retry + 1 }))}
              >
                Reopen workspace
              </button>
              <button class="btn" type="button" onClick={() => window.location.reload()}>Reload app</button>
            </div>
          </section>
        </main>
      );
    }
    // A fresh keyed wrapper remounts the failed subtree when the user retries.
    return <div key={this.state.retry} class="app-boundary">{this.props.children}</div>;
  }
}
