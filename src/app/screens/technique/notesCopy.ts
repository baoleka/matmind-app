/**
 * The notes timeline's words (SPEC §7 Steps): the step count beside a section
 * title and the self-test's veil names. Counts go through shared/plural, so
 * "1 steps" cannot render (tests/copy-lint.test.ts renders each function at 1
 * and at 2).
 */
import { headingText, type NotesItem, type NotesLayout } from '../../../shared/notesLayout';
import { countNoun } from '../../../shared/plural';

export const NOTES_COPY = {
  /** Beside a section title: "5 steps". */
  steps: (n: number): string => countNoun(n, 'step'),
  /** A step's veil: "Reveal step 2" — the number the disc beside it shows. */
  revealStep: (n: number): string => `Reveal step ${n}`,
  /** A branch answer's veil: its condition stays in the clear as the cue. */
  revealAnswer: (condition: string): string => `Reveal answer: ${condition}`,
  /** A loose note's veil: "Reveal note 1", counted in its section. */
  revealNote: (n: number): string => `Reveal note ${n}`,
} as const;

/** An item holds at least one veil unit. */
function holdsUnit(item: NotesItem): boolean {
  return item.kind !== 'fork' || item.branches.some((branch) => branch.unit !== null);
}

/**
 * The self-test's veil names, by unit: each starts with the visible
 * "Reveal" (WCAG 2.5.3) and says what is under it, by the number or the
 * condition the reader sees beside it. When more than one section holds a
 * veil, the section's title follows (", Kneeling Approach"), and a name that
 * still repeats takes " (2)", " (3)" — no two veils share a name.
 */
export function notesVeilLabels(layout: NotesLayout): string[] {
  const labels: string[] = [];
  const several = layout.sections.filter((section) => section.items.some(holdsUnit)).length > 1;
  for (const section of layout.sections) {
    const title = several && section.heading !== null ? headingText(section.heading) : '';
    const suffix = title === '' ? '' : `, ${title}`;
    let notes = 0;
    for (const item of section.items) {
      if (item.kind === 'steps') {
        for (const step of item.steps) labels[step.unit] = NOTES_COPY.revealStep(step.n) + suffix;
      } else if (item.kind === 'fork') {
        for (const branch of item.branches) {
          if (branch.unit !== null) {
            labels[branch.unit] = NOTES_COPY.revealAnswer(branch.condition) + suffix;
          }
        }
      } else {
        notes += 1;
        labels[item.unit] = NOTES_COPY.revealNote(notes) + suffix;
      }
    }
  }
  const seen = new Map<string, number>();
  return labels.map((label) => {
    const times = (seen.get(label) ?? 0) + 1;
    seen.set(label, times);
    return times === 1 ? label : `${label} (${times})`;
  });
}
