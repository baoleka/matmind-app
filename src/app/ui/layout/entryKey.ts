/**
 * react-router's key for the entry a history state belongs to: its `key`, or
 * 'default' when there is none — a fresh load's first entry, which
 * BrowserRouter only stamps `{ idx: 0 }` (a deep link, a reload), is
 * `location.key === 'default'`.
 *
 * For what is written on an entry in place (a raw `history.replaceState`): the
 * caller first checks that the entry it means is still the current one.
 */
export function entryKeyOf(state: unknown): string {
  const key = typeof state === 'object' && state !== null ? (state as { key?: unknown }).key : null;
  return typeof key === 'string' && key !== '' ? key : 'default';
}

/**
 * Whether the browser is still at the entry `key` (a `location.key`). It moves
 * at once and the screen after, in a transition: a second tap, or a write that
 * ends late, reads here that the page it belongs to has already been left.
 */
export function isAtEntry(key: string): boolean {
  return entryKeyOf(window.history.state) === key;
}
