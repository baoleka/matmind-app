/**
 * The shell's scroll restorer (phase4 spec §4.2 SR-1): a null component
 * rendered inside <BrowserRouter> as a sibling AHEAD of the routes and
 * outside their <Suspense>, so its effects are never delayed by a lazy
 * screen chunk and its save runs before the routes swap their DOM. All the
 * logic is in useScrollRestore.
 */
import { useScrollRestore } from './useScrollRestore';

export function ScrollRestore(): null {
  useScrollRestore();
  return null;
}
