/**
 * [F7] Notes renderer for the Library: position notes (plain markdown) and
 * the LIVE decision-tree preview in the technique editor (SPEC §7). A thin
 * wrapper around F6b's exported DecisionTree renderer — ONE renderer, so the
 * preview matches the technique page exactly (the numbered timeline in the
 * card's colour, amber condition chips, details, whitespace-only-response guard). This file only picks the parse
 * mode and handles the editors' empty-text placeholder.
 */
import { useMemo } from 'react';
import { parseDecisionTree, parseMarkdown } from '../../../shared/markdown';
import type { CategoryTone } from '../../ui/category';
import { DecisionTree, type SubheadLevel } from '../technique/DecisionTree';

export interface NotesPreviewProps {
  notesMd: string;
  /** 'decision' runs the legacy BRANCH_RE tree detection (§10). */
  mode: 'plain' | 'decision';
  /**
   * Shown when the notes are blank (omit to render nothing). Its class lives
   * in library.css, which the Library editors (its only callers with an
   * empty text) load — this module is shared with the graph's position
   * sheet, so it does not pull the Library stylesheet into that chunk.
   */
  emptyText?: string;
  /**
   * Notes subheads' heading level (DecisionTree SubheadLevel, default h3 =
   * under a sheet or card title): h2 under a page's or an editor sheet's h1.
   */
  subheadLevel?: SubheadLevel;
  /** The card's category: its step discs' colour (none = the neutral). */
  tone?: CategoryTone;
  /**
   * Numbered steps on a rail (a review card's preview) or dots (position
   * notes, a reference page). Default: numbered in decision mode only.
   */
  numbered?: boolean;
}

export function NotesPreview({
  notesMd,
  mode,
  emptyText,
  subheadLevel,
  tone,
  numbered = mode === 'decision',
}: NotesPreviewProps) {
  const ast = useMemo(
    () => (mode === 'decision' ? parseDecisionTree(notesMd) : parseMarkdown(notesMd)),
    [notesMd, mode],
  );
  if (notesMd.trim() === '' || ast.blocks.length === 0) {
    if (emptyText === undefined) return null;
    return <p className="lb-notes__empty">{emptyText}</p>;
  }
  return (
    <DecisionTree
      notesMd={notesMd}
      ast={ast}
      subheadLevel={subheadLevel}
      tone={tone}
      numbered={numbered}
    />
  );
}
