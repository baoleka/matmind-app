/**
 * [F6b] React renderer for the notes (SPEC §7 Steps, §8, §10): the "category
 * timeline". EXPORTED for F5's review card (`import { DecisionTree } from
 * '../technique/DecisionTree'`) and the Library's NotesPreview. Parsing lives
 * in shared/markdown.ts, the reading as sections / numbered steps / forks /
 * notes in shared/notesLayout.ts; this file only turns that layout into JSX:
 *
 * - each section under its title (a `### subhead`, or a `**Label:**` line —
 *   a condition label wears the amber chip) and its step count;
 * - each top-level bullet a numbered disc on a rail (`<ol>`), its details
 *   under it in --text-2; a run that continues after a fork starts at its
 *   number (`start`);
 * - each decision branch a condition chip with its answer under it, forking
 *   off the rail (`<ul class="t-fork">`), "Otherwise" in the neutral chip;
 * - arrows ("→", "->", "=>") as a quiet glyph — display only.
 *
 * The disc colour is the card's category (`tone` → `.t-notes[data-tone]` →
 * --step-ink, technique.css), never an inline style (tests/style-purge.test.ts).
 * The self-test veils the layout's units through `NotesView`'s `veil` (the
 * Steps tab passes the kit Reveal): the cues — discs, titles, conditions —
 * stay in the clear.
 * Unnumbered (`numbered={false}`: position notes, reference pages) the steps
 * are category dots without a rail.
 *
 * A `### subhead` is a real heading one level under the heading its host
 * shows the notes beneath (Phase 5 P5-T4, axe `heading-order`): on a PAGE
 * whose h1 is the technique or position name it is an h2, under a sheet or
 * card title (an h2) an h3 — the default. It is the kit SectionLabel (plan
 * §3.2 "Section titles small/600/--text-2") at that level, `.t-subhead`
 * only tightening its margins, so every level renders the same.
 */
import { Fragment, useMemo, type ReactNode } from 'react';
import {
  parseDecisionTree,
  type DecisionBlock,
  type MarkdownInline,
  type NotesAst,
  type PlainBlock,
} from '../../../shared/markdown';
import {
  arrowParts,
  conditionText,
  hasAnswer,
  headingText,
  isConditionLabel,
  isNeutralCondition,
  layoutNotes,
  type NotesBranch,
  type NotesItem,
  type NotesLayout,
  type NotesSection,
  type NotesStep,
} from '../../../shared/notesLayout';
import type { CategoryTone } from '../../ui/category';
import { SectionLabel } from '../../ui/kit/SectionLabel';
import { NOTES_COPY } from './notesCopy';
import './technique.css';

/**
 * Deepest bullet indent the stylesheet draws: technique.css has one
 * `.t-bullet[data-depth='N']` rule per level, 14 px a level (the legacy
 * inline `depth * 14`), up to this cap. The legacy notes nest at most 3 deep.
 */
export const BULLET_DEPTH_MAX = 6;

/** The heading level of a notes subhead: its host's heading level + 1. */
export type SubheadLevel = 2 | 3 | 4;

/** Under a sheet or card title (an h2): the graph sheets and the review card. */
export const DEFAULT_SUBHEAD_LEVEL: SubheadLevel = 3;

const SUBHEAD_TAGS = { 2: 'h2', 3: 'h3', 4: 'h4' } as const;

/** A text with its arrows drawn as the quiet glyph (`arrowParts`: odd parts are arrows). */
function WithArrows({ text }: { text: string }) {
  const parts = arrowParts(text);
  if (parts.length === 1) return <>{text}</>;
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <span key={i} className="t-arrow">
            →
          </span>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  );
}

function Inlines({ inlines }: { inlines: readonly MarkdownInline[] }) {
  return (
    <>
      {inlines.map((inline, i) => {
        switch (inline.kind) {
          case 'bold':
            return (
              <strong key={i}>
                <WithArrows text={inline.text} />
              </strong>
            );
          case 'italic':
            return (
              <em key={i}>
                <WithArrows text={inline.text} />
              </em>
            );
          case 'code':
            return <code key={i}>{inline.text}</code>;
          default:
            return <WithArrows key={i} text={inline.text} />;
        }
      })}
    </>
  );
}

const clampDepth = (depth: number): number => Math.min(Math.max(depth, 0), BULLET_DEPTH_MAX);

/**
 * A branch's answer: its response, then its children (sub-steps, nested
 * branches). Child bullets indent from the shallowest of them.
 */
function BranchAnswer({ decision }: { decision: DecisionBlock }) {
  const hasResponse = decision.response.some((inline) => inline.text.trim() !== '');
  const base = Math.min(
    ...decision.children.map((child) => (child.kind === 'decision' ? Infinity : child.depth)),
  );
  return (
    <div className="t-branch__answer">
      {hasResponse && (
        <div className="t-branch__response">
          <Inlines inlines={decision.response} />
        </div>
      )}
      {decision.children.length > 0 && (
        <div className="t-branch__children">
          {decision.children.map((child, i) =>
            child.kind === 'decision' ? (
              <div
                key={i}
                className={
                  isNeutralCondition(child.condition)
                    ? 't-branch t-branch--nested t-branch--neutral'
                    : 't-branch t-branch--nested'
                }
              >
                <span className="t-branch__condition">{conditionText(child.condition)}</span>
                {hasAnswer(child) && <BranchAnswer decision={child} />}
              </div>
            ) : (
              <div
                key={i}
                className="t-bullet"
                data-depth={clampDepth(child.depth - (Number.isFinite(base) ? base : 0))}
              >
                <Inlines inlines={child.inlines} />
              </div>
            ),
          )}
        </div>
      )}
    </div>
  );
}

/** A section's title: the kit SectionLabel (or a condition label's chip) and its step count. */
function SectionHeading({
  heading,
  stepCount,
  numbered,
  subheadLevel,
}: {
  heading: PlainBlock;
  stepCount: number;
  numbered: boolean;
  subheadLevel: SubheadLevel;
}) {
  const count = numbered && stepCount > 0 && (
    <span className="t-section__count">
      <span aria-hidden="true"> · </span>
      {NOTES_COPY.steps(stepCount)}
    </span>
  );
  if (heading.kind === 'subhead') {
    return (
      <SectionLabel as={SUBHEAD_TAGS[subheadLevel]} className="t-subhead">
        <Inlines inlines={heading.inlines} />
        {count}
      </SectionLabel>
    );
  }
  if (isConditionLabel(heading)) {
    return (
      <div className="t-tree-label t-tree-label--condition">
        <span className="t-branch__condition">{headingText(heading)}</span>
        {count}
      </div>
    );
  }
  return (
    <SectionLabel className="t-tree-label">
      <Inlines inlines={heading.inlines} />
      {count}
    </SectionLabel>
  );
}

/**
 * The self-test's veils over the layout's units (StepsTab supplies the kit
 * Reveal, so this renderer — shared with the Library and the graph's position
 * sheet — never loads it). Only what is to recall goes under a veil: a step's
 * text and details, a branch's answer, a loose note. The disc, the titles and
 * the conditions stay in the clear as the cues.
 */
export interface NotesVeil {
  /** Wraps a unit's content in its veil. */
  wrap: (unit: number, content: ReactNode) => ReactNode;
  /** Still veiled: its step number is then hidden from assistive tech (the veil names it). */
  veiled: (unit: number) => boolean;
}

/** No veil: the notes in the clear. */
const shown = (_unit: number, content: ReactNode): ReactNode => content;

function StepItem({
  step,
  numbered,
  veil,
}: {
  step: NotesStep;
  numbered: boolean;
  veil: NotesVeil | undefined;
}) {
  const body = (
    <div className="t-step__body">
      <div className="t-step__text">
        <Inlines inlines={step.block.inlines} />
      </div>
      {step.details.length > 0 && (
        <ul className="t-details">
          {step.details.map((detail, i) => (
            <li key={i} className="t-bullet" data-depth={clampDepth(detail.depth - 1)}>
              <Inlines inlines={detail.inlines} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
  return (
    <li className="t-step">
      {numbered ? (
        <span
          className="t-step__num"
          aria-hidden={veil?.veiled(step.unit) === true ? 'true' : undefined}
        >
          {step.n}
        </span>
      ) : (
        <span className="t-step__dot" aria-hidden="true" />
      )}
      {(veil?.wrap ?? shown)(step.unit, body)}
    </li>
  );
}

function BranchItem({ branch, veil }: { branch: NotesBranch; veil: NotesVeil | undefined }) {
  return (
    <li className={branch.neutral ? 't-branch t-branch--neutral' : 't-branch'}>
      <span className="t-branch__condition">{branch.condition}</span>
      {branch.unit !== null &&
        (veil?.wrap ?? shown)(branch.unit, <BranchAnswer decision={branch.decision} />)}
    </li>
  );
}

function Item({
  item,
  numbered,
  veil,
}: {
  item: NotesItem;
  numbered: boolean;
  veil: NotesVeil | undefined;
}): ReactNode {
  switch (item.kind) {
    case 'steps': {
      const steps = item.steps.map((step) => (
        <StepItem key={step.unit} step={step} numbered={numbered} veil={veil} />
      ));
      if (!numbered) return <ul className="t-steps">{steps}</ul>;
      const first = item.steps[0]?.n ?? 1;
      return (
        <ol className="t-steps t-steps--timeline" start={first === 1 ? undefined : first}>
          {steps}
        </ol>
      );
    }
    case 'fork':
      return (
        <ul className="t-fork">
          {item.branches.map((branch, i) => (
            <BranchItem key={i} branch={branch} veil={veil} />
          ))}
        </ul>
      );
    default:
      return (veil?.wrap ?? shown)(
        item.unit,
        item.block.kind === 'bullet' ? (
          <div className="t-bullet" data-depth={clampDepth(item.block.depth)}>
            <Inlines inlines={item.block.inlines} />
          </div>
        ) : (
          <p className="t-para">
            <Inlines inlines={item.block.inlines} />
          </p>
        ),
      );
  }
}

function SectionView({
  section,
  numbered,
  subheadLevel,
  veil,
}: {
  section: NotesSection;
  numbered: boolean;
  subheadLevel: SubheadLevel;
  veil: NotesVeil | undefined;
}) {
  return (
    <div className="t-section">
      {section.heading !== null && (
        <SectionHeading
          heading={section.heading}
          stepCount={section.steps}
          numbered={numbered}
          subheadLevel={subheadLevel}
        />
      )}
      {section.items.length > 0 && (
        <div className="t-section__flow">
          {section.items.map((item, i) => (
            <Item key={i} item={item} numbered={numbered} veil={veil} />
          ))}
        </div>
      )}
    </div>
  );
}

export interface NotesViewProps {
  layout: NotesLayout;
  /** The card's category (techniqueLogic `notesTone`); none = the neutral. */
  tone?: CategoryTone;
  /** Numbered discs on a rail (review cards, default) or category dots (notes to read). */
  numbered?: boolean;
  /** See SubheadLevel (default DEFAULT_SUBHEAD_LEVEL). */
  subheadLevel?: SubheadLevel;
  /** The self-test's veils (StepsTab); none = the notes in the clear. */
  veil?: NotesVeil;
}

/** A laid-out note as the timeline (hook-free: the self-test and the tests render it). */
export function NotesView({
  layout,
  tone,
  numbered = true,
  subheadLevel = DEFAULT_SUBHEAD_LEVEL,
  veil,
}: NotesViewProps) {
  return (
    <div className="t-notes" data-tone={tone}>
      {layout.sections.map((section, i) => (
        <SectionView
          key={i}
          section={section}
          numbered={numbered}
          subheadLevel={subheadLevel}
          veil={veil}
        />
      ))}
    </div>
  );
}

export interface DecisionTreeProps {
  notesMd: string;
  /** Optional pre-parsed AST (skips re-parsing, e.g. live editor previews). */
  ast?: NotesAst;
  /** See SubheadLevel (default DEFAULT_SUBHEAD_LEVEL). */
  subheadLevel?: SubheadLevel;
  /** See NotesViewProps. */
  tone?: CategoryTone;
  /** See NotesViewProps (default numbered). */
  numbered?: boolean;
}

/** Full notes rendering with legacy BRANCH_RE decision detection. */
export function DecisionTree({ notesMd, ast, subheadLevel, tone, numbered }: DecisionTreeProps) {
  const layout = useMemo(
    () => layoutNotes((ast ?? parseDecisionTree(notesMd)).blocks),
    [ast, notesMd],
  );
  if (layout.sections.length === 0) return <p className="t-no-notes">No notes yet.</p>;
  return <NotesView layout={layout} tone={tone} numbered={numbered} subheadLevel={subheadLevel} />;
}
