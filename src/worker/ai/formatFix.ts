/**
 * The AI fix of the notes format (SPEC §6 `POST /api/ai/format`, §7 Library
 * "Check formatting" → Fix with AI, §10): what Claude is told and asked. The
 * system prompt states the house format and THE WORD RULE exactly as the app
 * checks it (shared/notesFix.ts `keepsWords`), with worked examples shaped
 * like the deck; the user message carries one card's notes and the advice to
 * apply; a retry carries the version that failed and why.
 *
 * Pure (no SDK import), so it unit-tests without network; the route in
 * routes/ai.ts calls the model with it.
 */
import type { WordCheck, ShapeProblem } from '../../shared/notesFix';
import {
  DEEP_NESTING,
  LONG_STEP,
  MAX_SECTION_STEPS,
  type AdviceRule,
  type Finding,
} from '../../shared/notesFormat';

/** The fix's token ceiling: adaptive thinking, then the whole notes as JSON (non-streaming). */
export const FORMAT_MAX_TOKENS = 16_000;

/** The fix's output_config schema (additionalProperties false, required everywhere). */
export const FORMAT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    notesMd: {
      type: 'string',
      description: 'The whole notes of the card with the advice applied, in markdown.',
    },
  },
  required: ['notesMd'],
  additionalProperties: false,
};

/** A worked example of the prompt: the advice, the notes, the fix (each keeps the word rule — tested). */
export interface FormatExample {
  advice: string;
  notes: string;
  fixed: string;
}

/** Shaped like the deck's cards (numbered lines with bold labels, a long step of options). */
export const FORMAT_EXAMPLES: readonly FormatExample[] = [
  {
    advice: 'numbered lines, write them as "- " steps',
    notes: [
      '### Passing the Knee Shield',
      '',
      '1. **Low side** — slide the knee under the shin (hips low, head on the far side)',
      '2. **High side** — stack the leg, walk around',
    ].join('\n'),
    fixed: [
      '### Passing the Knee Shield',
      '',
      '- **Low side** — slide the knee under the shin (hips low, head on the far side)',
      '- **High side** — stack the leg, walk around',
    ].join('\n'),
  },
  {
    advice: `a step over ${LONG_STEP} characters, split it`,
    notes:
      '- Grip both pants, push the knees to the mat, jump to the side (hips low) OR switch to the knee cut OR step back into the long step (drop the far hip, free the foot, chest heavy on the hip) OR if he turns in, "matador" step to the other side',
    fixed: [
      '- Grip both pants, push the knees to the mat, jump to the side (hips low)',
      '- **OR:** switch to the knee cut',
      '- **OR:** step back into the long step',
      '  - drop the far hip, free the foot, chest heavy on the hip',
      '- **If he turns in:** "matador" step to the other side',
    ].join('\n'),
  },
  {
    advice: 'several moves in one step, one move per step',
    notes: '- Grip the collar. Step up on the hip. Pull him forward and break posture.',
    fixed: [
      '- Grip the collar.',
      '- Step up on the hip.',
      '- Pull him forward',
      '- Break posture.',
    ].join('\n'),
  },
  {
    advice: `more than ${MAX_SECTION_STEPS} steps in a row, group them under titles`,
    notes: [
      '- Hand on the collar',
      '- Foot on the hip',
      '- Angle out',
      '- Break posture',
      '- Climb the guard',
      '- Isolate the arm',
      '- Pivot',
      '- Leg over the head',
      '- Finish the armbar',
    ].join('\n'),
    fixed: [
      '### Set-up',
      '',
      '- Hand on the collar',
      '- Foot on the hip',
      '- Angle out',
      '- Break posture',
      '',
      '### Finish',
      '',
      '- Climb the guard',
      '- Isolate the arm',
      '- Pivot',
      '- Leg over the head',
      '- Finish the armbar',
    ].join('\n'),
  },
  {
    advice: `nested ${DEEP_NESTING} levels deep, keep to two`,
    notes: [
      '- Guard retention',
      '  - Frames',
      '    - Forearm on the hip',
      '      - elbow to the knee if he stacks',
    ].join('\n'),
    fixed: [
      '- Guard retention',
      '  - Frames',
      '    - Forearm on the hip — elbow to the knee if he stacks',
    ].join('\n'),
  },
];

function examples(): string {
  return FORMAT_EXAMPLES.map(
    (example, i) =>
      `${i + 1}. Advice: ${example.advice}.\nNotes:\n${example.notes}\nFixed:\n${example.fixed}`,
  ).join('\n\n');
}

export function buildFormatSystem(): string {
  return `You are the notes editor of MatMind, a Brazilian Jiu-Jitsu study app. A
card's notes are the owner's own words for one technique; the app shows them
as numbered steps to learn, recall and drill. You receive one card's notes and
the advice the app's format check gave on them. Return the notes with that
advice applied.

How the app reads notes (the house format)
- A step is a line "- " at the left edge. The app numbers the steps itself:
  never write "1." numbers.
- A step's details are "- " lines indented two spaces under it, and a
  detail may have details of its own (four spaces) — never deeper: a line
  indented six spaces is nested ${DEEP_NESTING} levels deep.
- A branch is a step that starts with a bold condition and a colon:
  "- **If he posts:** frame on the hip". A condition starts with If, When,
  Against, Otherwise or OR ("- **OR:** switch to the knee cut"). Branches
  one after another are drawn as a fork.
- A section title is a line "### Title" after a blank line; the steps under
  it are numbered from 1. A bold label line ("**If I sprawl:**") also opens a
  section.
- One move per step: one sentence, at most ${LONG_STEP} characters. At most
  ${MAX_SECTION_STEPS} steps in a row in a section.

The rule above all: every word stays, in its order
The app checks your version word by word against the notes and throws it away
if a word is missing, added, changed or moved. So:
- Keep every word exactly as written, in its order: spelling and typos,
  abbreviations (SLX, DLR, RNC), shorthand, numbers and symbols (> = / ? % →).
  Never fix a typo, paraphrase, shorten, explain, translate or add a cue.
- You may split a line into several steps or details; join a short detail to
  the line above it; indent a line or bring it out a level; turn a numbered
  line ("1. …") into a "- " step; bold a condition that starts its line
  ("- **If he posts:** frame"); and add a new "### " title of a few words above
  a run of steps (never the card's own name, never a title the notes have).
- Where you split a line you may drop the joining word at the split: "and",
  "then" (or an arrow →), or "or" (or a spaced " / ") — "or" only when the line
  after the split is a branch ("- **OR:** …", "- **If he follows:** …"), so
  options never read as a sequence. Nowhere else.
- Every bold word stays bold, every "###" title stays as it is, every "- "
  line stays a "- " line, and lines "---" and "*Added from …*" stay exactly as
  they are, where they are.
- A new title never goes between a bold label line ("**If I sprawl:**") and
  the steps under it: they belong to that label.
- Lines the advice does not name stay as they are.

Worked examples

${examples()}

Answer with the whole notes, every line, fixed — no heading for the card
itself, no comment — as the JSON object {"notesMd": "…"}.`;
}

/** The advice as the model is asked to apply it, with the words of the place it is about. */
export function modelAdviceLine(finding: Finding): string {
  const at =
    finding.excerpt !== undefined && finding.excerpt !== '' ? `: "${finding.excerpt}"` : '';
  switch (finding.rule as AdviceRule) {
    case 'long-step':
      return `A step over ${LONG_STEP} characters: split it into shorter steps or details${at}`;
    case 'crowded-step':
      return `Several moves in one step: one move per step${at}`;
    case 'long-section':
      return `More than ${MAX_SECTION_STEPS} steps in a row${
        at === '' ? ' (in the first section)' : ` in the section${at}`
      }: group them under new "### " titles, at most ${MAX_SECTION_STEPS} steps each`;
    case 'deep-nesting':
      return `Nested ${DEEP_NESTING} levels deep: bring it out to two levels, or join it to the line above${at}`;
    case 'numbered-line':
      return `A numbered line: write it as a "- " step (the app numbers steps)${at}`;
    case 'indent-ambiguous':
      return `Uneven indents (a tab, an odd width or a no-break space)${
        at === '' ? '' : ` near${at.slice(1)}`
      }: indent every "- " line with two spaces a level`;
    case 'heading-ambiguous':
      return 'Titles that are indented or nested too deep: write each one as a "### " line at the left edge';
    default:
      return `Apply the house format${at}`;
  }
}

function adviceBlock(advice: readonly Finding[]): string {
  return advice.map((finding) => `- ${modelAdviceLine(finding)}`).join('\n');
}

/** The user message: the card's name, the advice to apply, the notes (in the house format). */
export function formatRequestText(name: string, notes: string, advice: readonly Finding[]): string {
  return [
    `Card: ${name}`,
    `Advice to apply:\n${adviceBlock(advice)}`,
    `Notes:\n<notes>\n${notes}\n</notes>`,
  ].join('\n\n');
}

const SHAPE_WORDS: Readonly<Record<ShapeProblem, string>> = {
  'title-lost': 'A "###" title of the notes is gone or changed: keep every title as it is.',
  'title-new':
    'A new title is too long, repeats the card\'s name or another title, or has no "- " line under it.',
  'title-in-label':
    'A new title sits inside a section a bold label line opens: the steps under it would leave that label.',
  'bold-lost': 'A bold word lost its bold: keep every bold word bold.',
  'bold-new': 'A word turned bold outside a condition at the start of its line.',
  'step-lost': 'A "- " line became a paragraph: keep every "- " line a "- " line.',
  control: 'It holds a control character (a lone carriage return or a line separator).',
  empty: 'It is empty.',
};

const quoted = (words: readonly string[]): string => `"${words.join(' ')}"`;

/**
 * A retry, as a fresh request (no conversation: nothing to echo back): the
 * notes and advice again, the version that failed, and what failed — where
 * its words part from the notes, its shape, the advice it left.
 */
export function retryRequestText(
  name: string,
  notes: string,
  advice: readonly Finding[],
  attempt: string,
  check: WordCheck,
  left: readonly Finding[],
): string {
  const problems: string[] = [];
  if (!check.ok) {
    if (check.expected.length > 0 || check.found.length > 0) {
      const place = check.after.length > 0 ? `after ${quoted(check.after)}, ` : '';
      problems.push(
        `Its words part from the notes: ${place}the notes say ${
          check.expected.length > 0 ? quoted(check.expected) : 'nothing more'
        } but it says ${check.found.length > 0 ? quoted(check.found) : 'nothing more'}.`,
      );
    }
    for (const problem of check.shape) problems.push(SHAPE_WORDS[problem]);
  }
  if (left.length > 0) problems.push(`It left this advice open:\n${adviceBlock(left)}`);
  return [
    formatRequestText(name, notes, advice),
    `A first version did not pass the app's check:\n${problems.map((p) => `- ${p}`).join('\n')}`,
    `That version:\n<attempt>\n${attempt}\n</attempt>`,
    'Fix the notes again, from the notes above, keeping every word in its order.',
  ].join('\n\n');
}
