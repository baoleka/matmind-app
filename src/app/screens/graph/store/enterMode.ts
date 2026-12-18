/**
 * The mode composability matrix (Phase 2 spec §2.5, DEC-2) in ONE tested
 * place — PURE.
 *
 * Entering a mode clears what it cannot coexist with:
 * - `focus`   → the path preview (a new focus re-targets it) and quick-nav
 *               (B1: the focused neighbourhood, its fit and its card stand
 *               where a phone's lists are — a list row's long-press closed
 *               them, a long-press or `f` on the map left them open);
 * - `recall`  → the quiz;
 * - `quiz`    → focus, preview, tour (and its chain), recall, the sheet,
 *               quick-nav and the menu;
 * - `tour`    → focus, preview, quiz, the recall card (recall mode itself
 *               stays on — the tour masks its own step) and, when the card
 *               was still asking, its selection (a masked technique the URL
 *               would otherwise name as `#<id>` once no card holds it back),
 *               the sheet, quick-nav and the menu;
 * - `arrange` → focus and the preview (called before core `arrange/auto`).
 * The lens coexists with everything and is never cleared here.
 *
 * Returns `s` itself when nothing changes (the reducer's same-reference
 * contract). The caller owns effects (a closed sheet needs `url(false)`).
 */
import type { GraphUi } from '../graphStore';
import { CHAIN_IDLE, RECALL_IDLE } from './helpers';

export type Mode = 'focus' | 'recall' | 'quiz' | 'tour' | 'arrange';

function patch(s: GraphUi, p: Partial<GraphUi>): GraphUi {
  const keys = Object.keys(p) as (keyof GraphUi)[];
  return keys.every((k) => Object.is(s[k], p[k])) ? s : { ...s, ...p };
}

/** Spec §2.5 names a `ctx` argument; no row reads the view, so it is omitted. */
export function enterMode(s: GraphUi, mode: Mode): GraphUi {
  switch (mode) {
    case 'focus':
      return patch(s, { pathPreview: null, quickNav: false });
    case 'recall':
      return patch(s, { quiz: null });
    case 'quiz':
      return patch(s, {
        focus: null,
        pathPreview: null,
        tour: null,
        chain: s.chain.mode === null ? s.chain : CHAIN_IDLE,
        recall: s.recall.on || s.recall.pending !== null ? RECALL_IDLE : s.recall,
        sheet: null,
        quickNav: false,
        menu: null,
      });
    case 'tour': {
      const pending = s.recall.pending;
      const asking = pending !== null && pending.phase === 'ask' && pending.id === s.selected;
      return patch(s, {
        focus: null,
        pathPreview: null,
        quiz: null,
        recall: pending === null ? s.recall : { ...s.recall, pending: null },
        selected: asking ? null : s.selected,
        sheet: null,
        quickNav: false,
        menu: null,
      });
    }
    case 'arrange':
      return patch(s, { focus: null, pathPreview: null });
  }
}
