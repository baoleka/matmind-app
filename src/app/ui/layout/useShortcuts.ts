/**
 * The shell's one keyboard listener (phase4 spec §2.4, §1.1): the `g` chord
 * navigates, `/` opens the search, `?` the shortcuts sheet. The decisions are the pure
 * `shortcutDecision` (shortcuts.ts); this hook only screens the event and
 * applies them.
 *
 * A `document` listener in the CAPTURE phase, like GradeRow's. It bails, in
 * order, on:
 * - `e.defaultPrevented` — someone already handled the key;
 * - any held modifier (Ctrl / Alt / Meta: the browser's and the OS's
 *   shortcuts; Shift is allowed, `?` needs it on most layouts);
 * - a typing target (a field, a select, an editing host, a modal dialog's
 *   contents) and any open modal <dialog> (a foreign modal owns the keys);
 * - a keyboard owner (`keyboardOwner`): on the graph route the chord stands
 *   down — its `g` is the recall card's "got it" and the graph's bubble
 *   listener must get it untouched — and while a GradeRow outside the graph
 *   is mounted (Review, a technique self-test) nothing here fires. That is
 *   also what keeps this listener, registered at shell mount and so AHEAD of
 *   GradeRow's own capture listener, from ever taking a grade key: the
 *   collision test (`shortcutCollisions`) proves the bindings never share a
 *   first key with a live owner.
 * It calls `preventDefault()` only for a key it acts on (arm, navigate,
 * help), so the graph's and GradeRow's listeners skip exactly those.
 *
 * `enabled` is `useFinePointer()` at the call site: the chord never arms on a
 * phone (no hardware keyboard to speak of, and no hint chrome either).
 */
import { useEffect, useRef } from 'react';
import {
  isTypingTarget,
  keyboardOwner,
  modalDialogOpen,
  shortcutDecision,
  type ShortcutKey,
} from './shortcuts';

/** The slice of a keydown the listener reads (a plain object in tests). */
export interface ShortcutKeyEvent extends ShortcutKey {
  target: EventTarget | null;
  defaultPrevented: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  preventDefault(): void;
}

export interface UseShortcutsOptions {
  enabled: boolean;
  onNavigate: (to: string) => void;
  onSearch: () => void;
  onHelp: () => void;
}

/**
 * A GradeRow that listens for grades: one outside the graph (every graph
 * consumer passes `keyboard={false}`, and the hidden graph keeps its DOM).
 */
function gradeRowMounted(doc: Document): boolean {
  if (typeof doc.querySelectorAll !== 'function') return false;
  for (const row of Array.from(doc.querySelectorAll('.k-graderow'))) {
    if (row.closest('.g-screen') === null) return true;
  }
  return false;
}

export function useShortcuts({ enabled, onNavigate, onSearch, onHelp }: UseShortcutsOptions): void {
  // Latest callbacks without re-subscribing per render.
  const handlers = useRef({ onNavigate, onSearch, onHelp });
  useEffect(() => {
    handlers.current = { onNavigate, onSearch, onHelp };
  }, [onNavigate, onSearch, onHelp]);

  useEffect(() => {
    if (!enabled || typeof document === 'undefined') return undefined;
    let armedAt: number | null = null;
    const onKey = (e: ShortcutKeyEvent): void => {
      if (e.defaultPrevented) return;
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (isTypingTarget(e.target, e.key) || modalDialogOpen(document)) {
        armedAt = null;
        return;
      }
      const owner = keyboardOwner(window.location.pathname, gradeRowMounted(document));
      const decision = shortcutDecision(e, armedAt, Date.now(), owner);
      // Only a fresh chord survives this key; any other key drops a pending one.
      armedAt = decision.kind === 'arm' ? Date.now() : null;
      switch (decision.kind) {
        case 'pass':
          return;
        case 'arm':
          e.preventDefault();
          return;
        case 'navigate':
          e.preventDefault();
          handlers.current.onNavigate(decision.to);
          return;
        case 'search':
          e.preventDefault();
          handlers.current.onSearch();
          return;
        case 'help':
          e.preventDefault();
          handlers.current.onHelp();
          return;
      }
    };
    document.addEventListener('keydown', onKey, { capture: true });
    return () => document.removeEventListener('keydown', onKey, { capture: true });
  }, [enabled]);
}
