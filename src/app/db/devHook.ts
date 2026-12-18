/**
 * `window.__matmindDb` (Phase 5 spec §2.3, OQ7): the live Dexie database, for
 * the perf harness (`scripts/graph-perf.mjs`) to write its synthetic rows
 * straight into the mirrors — no outbox, no sync traffic — so `useGraphView()`
 * re-emits through Dexie's own liveQuery.
 *
 * Gated like the graph's smoke hook (`smokeHook.ts`): dev, the unit tests, or a
 * `VITE_SMOKE=1` build. The gate is the FIRST statement and folds to `if (true) return` in a
 * plain production build, so the key never reaches that artefact (spec §2.7
 * greps for it; D16). A getter, not a copy: it always reads the current
 * `getDb()` singleton. Removed again on HMR dispose (R12).
 */
import { getDb } from './dexie';

function installDbHook(): () => void {
  // MODE, not DEV: DEV follows NODE_ENV, so a shell or a .env file holding
  // NODE_ENV=development turned a plain `vite build` into a hooked one
  // (adversarial review round 3). A build's MODE is 'production' whatever it;
  // vitest's is 'test'.
  if (!(
    import.meta.env.MODE === 'development' ||
    import.meta.env.MODE === 'test' ||
    import.meta.env.VITE_SMOKE === '1'
  )) {
    return () => undefined;
  }
  if (typeof window === 'undefined') return () => undefined;
  Object.defineProperty(window, '__matmindDb', { configurable: true, get: getDb });
  return () => {
    Reflect.deleteProperty(window, '__matmindDb');
  };
}

const dispose = installDbHook();
import.meta.hot?.dispose(dispose);
