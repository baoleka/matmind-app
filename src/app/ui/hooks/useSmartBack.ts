/**
 * useSmartBack — the one back mechanism for nested screens (phase4 spec §2.5,
 * §4.5 B-1): go back through history when this entry was pushed by the app,
 * otherwise replace it with a fallback route. It is TechniqueScreen's
 * direct-entry guard, extracted, so a deep-linked `/settings` or
 * `/library/:id` never dead-ends on `navigate(-1)` (which would leave the
 * app, or do nothing, on the first entry of a fresh load).
 *
 * react-router keeps `{ idx, key, usr }` in `window.history.state`: `idx` is
 * the entry's position in the app's own stack, 0 for the first entry of the
 * session. That is why every history writer must spread the existing state
 * (plan §12 item 2, SR-6) — a `null` write resets `idx` and every back here
 * falls to its fallback.
 *
 * The fallback navigation is Transition-marked (`startTransition`), so a
 * route `<ViewTransition>` can cross-fade it (VT-4); a history back is a
 * popstate, which never animates under BrowserRouter (VT-8).
 */
import { startTransition, useCallback } from 'react';
import { useNavigate } from 'react-router';

export type BackTarget = { kind: 'history' } | { kind: 'to'; to: string };

/** `state.idx` when it is a finite number, else 0 (absent, null state, NaN). */
export function historyIndex(state: unknown): number {
  if (typeof state !== 'object' || state === null) return 0;
  const idx = (state as { idx?: unknown }).idx;
  return typeof idx === 'number' && Number.isFinite(idx) ? idx : 0;
}

/** idx > 0 → back through history; else → the fallback route. */
export function smartBackTarget(idx: number, fallback: string): BackTarget {
  return idx > 0 ? { kind: 'history' } : { kind: 'to', to: fallback };
}

export function useSmartBack(fallback: string): () => void {
  const navigate = useNavigate();
  return useCallback(() => {
    const state = typeof window === 'undefined' ? null : window.history.state;
    const target = smartBackTarget(historyIndex(state), fallback);
    if (target.kind === 'history') {
      void navigate(-1);
      return;
    }
    startTransition(() => {
      void navigate(target.to, { replace: true });
    });
  }, [navigate, fallback]);
}
