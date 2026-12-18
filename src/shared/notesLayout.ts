/**
 * Notes layout (SPEC §10): how a parsed note reads as a learning sequence —
 * the one structure the technique screens draw (the "category timeline",
 * SPEC §7 Steps, §8) and the format audit counts (`notesFormat.ts`), so the
 * screen and the audit can never disagree on what a step is.
 *
 * - A `### subhead` or a standalone `**Label:**` line opens a section; the
 *   steps are numbered from 1 in each section.
 * - A top-level bullet is a numbered step; the deeper bullets right after it
 *   are its details (in source order, with their own depth).
 * - Consecutive decision branches (BRANCH_RE, markdown.ts) form a fork; a
 *   branch keeps its indented children (they are its answer).
 * - A paragraph, or a deeper bullet with no step above it, is a note: never
 *   numbered — nothing gets a number its author did not give it a place for.
 * - Numbering runs on across forks and notes inside a section, so a run of
 *   steps after a fork starts where the last one stopped.
 *
 * The self-test's veil units are counted here too, in document order: each
 * step, each branch with an answer to recall, each note (headings, labels and
 * conditions are the cues, never veiled).
 *
 * Pure: no React, no IO. The copy (counts, veil labels) lives with the
 * screens (`app/screens/technique/notesCopy.ts`).
 */
import { BRANCH_RE, type DecisionBlock, type NotesBlock, type PlainBlock } from './markdown';

export interface NotesStep {
  /** Its number in the section, from 1. */
  readonly n: number;
  /** The top-level bullet. */
  readonly block: PlainBlock;
  /** The deeper bullets right after it, in source order. */
  readonly details: readonly PlainBlock[];
  /** Its self-test veil unit. */
  readonly unit: number;
}

export interface NotesBranch {
  readonly decision: DecisionBlock;
  /** The condition as shown: its trailing colon dropped (`conditionText`). */
  readonly condition: string;
  /** "Otherwise" / "OR": the default path (the neutral chip). */
  readonly neutral: boolean;
  /** Its veil unit, or null when it has no answer to recall (`hasAnswer`). */
  readonly unit: number | null;
}

export type NotesItem =
  | { readonly kind: 'steps'; readonly steps: readonly NotesStep[] }
  | { readonly kind: 'fork'; readonly branches: readonly NotesBranch[] }
  | { readonly kind: 'note'; readonly block: PlainBlock; readonly unit: number };

export interface NotesSection {
  /** The `### subhead` or `**Label:**` line that opens it; null for the lead section. */
  readonly heading: PlainBlock | null;
  readonly items: readonly NotesItem[];
  /** How many numbered steps it holds. */
  readonly steps: number;
}

export interface NotesLayout {
  readonly sections: readonly NotesSection[];
  /** Veil units, numbered 0..units-1 in document order. */
  readonly units: number;
}

/** The condition as a chip shows it: trimmed, its trailing colon dropped. */
export function conditionText(condition: string): string {
  return condition.trim().replace(/\s*:$/u, '').trim();
}

/**
 * "Otherwise …" and a bare "OR" are the default path, not a situation to
 * watch for ("Or if he sprawls" is one: it keeps the condition's amber).
 */
export function isNeutralCondition(condition: string): boolean {
  return /^(?:otherwise\b.*|or)$/isu.test(conditionText(condition));
}

/** A branch has something to recall: a response with words, or children. */
export function hasAnswer(decision: DecisionBlock): boolean {
  return (
    decision.response.some((inline) => inline.text.trim() !== '') || decision.children.length > 0
  );
}

/** A heading's words: its inline texts joined, trimmed, a label's colon dropped. */
export function headingText(heading: PlainBlock): string {
  return conditionText(heading.inlines.map((inline) => inline.text).join(''));
}

/**
 * A `**Label:**` that is a condition ("**If I sprawl:**"): read with the
 * legacy branch prefixes (BRANCH_RE, never edited), so a label and a branch
 * that say the same situation look the same — the amber chip.
 */
export function isConditionLabel(heading: PlainBlock): boolean {
  // Read as the branch line it would be ("**If I sprawl:** …"): BRANCH_RE
  // wants a colon, parenthesis or space after the closing bold.
  return heading.kind === 'label' && BRANCH_RE.test(`**${headingText(heading)}:** `);
}

/**
 * A text split around its arrows ("→", "->", "=>", "-->"): odd indexes are
 * the arrows. Display only — the stored notes keep what was typed.
 */
export function arrowParts(text: string): string[] {
  return text.split(/(→|=>|-+>)/u);
}

interface SectionDraft {
  heading: PlainBlock | null;
  items: NotesItem[];
  steps: number;
}

/** Lay a note's blocks out as sections of steps, forks and notes (see the file header). */
export function layoutNotes(blocks: readonly NotesBlock[]): NotesLayout {
  const sections: SectionDraft[] = [];
  let current: SectionDraft = { heading: null, items: [], steps: 0 };
  let units = 0;

  const close = (): void => {
    if (current.heading !== null || current.items.length > 0) sections.push(current);
  };

  for (const block of blocks) {
    const last = current.items.at(-1);
    if (block.kind === 'decision') {
      const answered = hasAnswer(block);
      const branch: NotesBranch = {
        decision: block,
        condition: conditionText(block.condition),
        neutral: isNeutralCondition(block.condition),
        unit: answered ? units : null,
      };
      if (answered) units += 1;
      if (last?.kind === 'fork') {
        current.items[current.items.length - 1] = {
          kind: 'fork',
          branches: [...last.branches, branch],
        };
      } else {
        current.items.push({ kind: 'fork', branches: [branch] });
      }
      continue;
    }
    if (block.kind === 'subhead' || block.kind === 'label') {
      close();
      current = { heading: block, items: [], steps: 0 };
      continue;
    }
    if (block.kind === 'bullet' && block.depth === 0) {
      current.steps += 1;
      const step: NotesStep = { n: current.steps, block, details: [], unit: units };
      units += 1;
      if (last?.kind === 'steps') {
        current.items[current.items.length - 1] = { kind: 'steps', steps: [...last.steps, step] };
      } else {
        current.items.push({ kind: 'steps', steps: [step] });
      }
      continue;
    }
    if (block.kind === 'bullet' && last?.kind === 'steps') {
      const steps = [...last.steps];
      const owner = steps.at(-1);
      if (owner !== undefined) {
        steps[steps.length - 1] = { ...owner, details: [...owner.details, block] };
        current.items[current.items.length - 1] = { kind: 'steps', steps };
        continue;
      }
    }
    // A paragraph, or a deeper bullet with no step above it.
    current.items.push({ kind: 'note', block, unit: units });
    units += 1;
  }
  close();

  return {
    sections: sections.map((section) => ({
      heading: section.heading,
      items: section.items,
      steps: section.steps,
    })),
    units,
  };
}

/** Every veil unit revealed (a layout with none is revealed at once). */
export function allRevealed(layout: NotesLayout, revealed: ReadonlySet<number>): boolean {
  for (let unit = 0; unit < layout.units; unit += 1) if (!revealed.has(unit)) return false;
  return true;
}
