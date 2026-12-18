/**
 * Route-tree error boundary. A rejected lazy-chunk import (first visit on
 * flaky wifi before the SW installed, or a deploy pruning old chunks) or a
 * runtime throw inside a screen would otherwise propagate to the root and
 * unmount the entire tree — a permanent white screen with no tab bar, the
 * worst failure mode for an installed mat-side PWA. React error boundaries
 * have no hook equivalent, so this is deliberately the one class component
 * in the app.
 *
 * `fallback` (follow-up A6) turns it into a SMALL boundary around one
 * non-essential piece of chrome: on a throw it renders the fallback (often
 * `null`) instead of the crash card, so e.g. the tab bar's due badge failing
 * leaves the tab bar — and the app — standing.
 */
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from './Button';

interface ErrorBoundaryProps {
  children: ReactNode;
  /**
   * When this changes while the fallback is showing, the boundary resets and
   * re-renders children (e.g. route pathname — navigating away from a crashed
   * screen must not leave the whole app stuck on the crash card).
   */
  resetKey?: unknown;
  /**
   * Rendered instead of the crash card after a throw (`null` = render
   * nothing). Omitted, the boundary shows the full-screen crash card.
   */
  fallback?: ReactNode;
  /** What crashed, for the console ("screen" by default). */
  label?: string;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** Failed dynamic import — the running shell is older than the deployment. */
function isChunkLoadError(error: Error): boolean {
  return /dynamically imported module|Importing a module script failed|Failed to fetch/i.test(
    error.message,
  );
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`${this.props.label ?? 'screen'} crashed`, error, info.componentStack);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.error !== null && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  render(): ReactNode {
    const { error } = this.state;
    if (error === null) return this.props.children;
    if (this.props.fallback !== undefined) return this.props.fallback;
    const chunkFailure = isChunkLoadError(error);
    return (
      <div className="k-crash" role="alert">
        <h1 className="k-crash__title">
          {chunkFailure ? 'Reload to update' : 'Something went wrong'}
        </h1>
        <p className="k-crash__hint">
          {chunkFailure
            ? 'This part of the app could not load. Reloading fetches the latest version.'
            : 'This screen crashed. Reloading usually fixes it; your data is safe on this device.'}
        </p>
        <Button size="lg" onClick={() => window.location.reload()}>
          Reload
        </Button>
      </div>
    );
  }
}
