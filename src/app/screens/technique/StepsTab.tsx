/**
 * [F6b] Steps tab (SPEC §7): the notes timeline (DecisionTree's NotesView over
 * shared/notesLayout) + self-test mode — every thing to recall (a step with
 * its details, a branch's answer, a loose note) behind its own kit `Reveal`
 * veil (compact, "Reveal step 2", "Reveal answer: If he posts"), while the
 * cues stay in the clear: the section titles, the step numbers, the branch
 * conditions and the cue hint (owner decision 2026-10-28, "hide answers, keep
 * cues"). Then the kit `GradeRow` ("Rate your recall", with a labelled
 * interval preview per grade) that writes a REAL review through
 * repo.recordReview — the same canAdvanceSrs path as the Review screen; the
 * advances=0 feedback wording is kept (Phase 3 §3.5).
 *
 * A technique whose notes parse to no block has nothing to veil: outside a
 * test the tab says "No notes yet."; inside one (Rehearse's "Grade what you
 * recalled" lands on `?test=1`) the trigger and the cue are the recall
 * prompt and the same GradeRow shows at once — the grade still goes through
 * `grade()` → recordReview, so the rehearse → grade loop never dead-ends and
 * no write path is added (plan-audit round 3, SPEC §7).
 *
 * Haptics: the Reveal veil ticks on each reveal and the GradeRow owns the
 * grade haptic (`confirm` on 3–5, nothing on 0–2), so this tab vibrates
 * nothing itself (phase3 spec D5 / S-1 / S-3).
 *
 * A reference page (shared/reviewCard.ts) is not a review card: the tab
 * gets `gradeable={false}`, which shows the notes with no "Test yourself",
 * never enters the self-test (a `?test=1` is ignored) and never mounts the
 * GradeRow — nothing on the page can write a review for it. A grade that
 * races the switch is refused by `recordReview` (NotAReviewCardError): a
 * neutral notice, and the test ends (nothing to retry).
 *
 * `StepsTabView` is the hook-free presentational seam (phase3 spec D21):
 * the markup tests render it in every self-test state without Dexie.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { parseDecisionTree, type NotesBlock } from '../../../shared/markdown';
import { allRevealed, layoutNotes, type NotesLayout } from '../../../shared/notesLayout';
import { isQuality, previewGrade, type PreviewSrs, type Quality } from '../../../shared/srs';
import { NotAReviewCardError, recordReview } from '../../db/repo';
import { NOT_GRADED_NOTICE } from '../../../shared/reviewCard';
import { useFinePointer } from '../../ui/hooks/useFinePointer';
import { Eye, Icon } from '../../ui/icons';
import { Button } from '../../ui/kit/Button';
import { Cue } from '../../ui/kit/Cue';
import { GradeRow } from '../../ui/kit/GradeRow';
import { Reveal } from '../../ui/kit/Reveal';
import { Situation } from '../../ui/kit/Situation';
import { toast } from '../../ui/kit/Toast';
import type { CategoryTone } from '../../ui/category';
import { NotesView, type NotesVeil, type SubheadLevel } from './DecisionTree';
import { notesVeilLabels } from './notesCopy';
import { reviewFeedback } from './techniqueLogic';

/** Accessible name of the self-test's grade row (S-3). */
export const SELF_TEST_GRADE_LABEL = 'Rate your recall';

/** The prompt of a self-test on a technique with no notes (nothing to veil). */
export const NO_NOTES_SELF_TEST = 'No notes to reveal yet. Recall the technique, then rate it.';

/** A non-blank string (a blank trigger / cue is none). */
function present(value: string | null): value is string {
  return value !== null && value.trim() !== '';
}

export interface StepsTabProps {
  techniqueId: string;
  notesMd: string;
  /** The situation: the recall prompt of a self-test with no notes to veil. */
  trigger: string | null;
  cue: string | null;
  /** The technique's srs_state row (undefined = new) — feeds the interval preview only. */
  srs: PreviewSrs | undefined;
  /**
   * Mount already in the self-test, every block veiled (read at mount) —
   * the route's `?test=1`, Rehearse's "Grade what you recalled" (plan §2 P1).
   * Ignored when the technique is not `gradeable`.
   */
  startTesting?: boolean;
  /**
   * A review card (default). `false` for a reference page: no self-test, no
   * GradeRow, `startTesting` ignored — read on every render, so a page turned
   * into a reference while its test is open ends the test at once (a switch
   * back to a card offers "Test yourself", not the old test).
   */
  gradeable?: boolean;
  /** Notes subheads' heading level (DecisionTree SubheadLevel; default h3). */
  subheadLevel?: SubheadLevel;
  /** The card's category: the colour of its step discs (techniqueLogic `notesTone`). */
  tone?: CategoryTone;
  /**
   * A grade was recorded (never a refused one), even if this tab has unmounted
   * since: the technique route drops its `?test=1` (`stripSelfTestParam`).
   */
  onGraded?: () => void;
}

export function StepsTab({
  techniqueId,
  notesMd,
  trigger,
  cue,
  srs,
  startTesting: startTestingProp = false,
  gradeable = true,
  subheadLevel,
  tone,
  onGraded,
}: StepsTabProps) {
  // A reference page never starts a test, whatever the route asked for.
  const startTesting = startTestingProp && gradeable;
  const blocks = useMemo(() => parseDecisionTree(notesMd).blocks, [notesMd]);
  const [testing, setTesting] = useState(startTesting);
  const [revealed, setRevealed] = useState<ReadonlySet<number>>(new Set());
  const [saving, setSaving] = useState(false);
  // The preview's "now", stamped where the grade row can come into view
  // (render stays pure); recordReview reads its own clock when it writes.
  // A test started at mount is stamped at mount — a technique with no notes
  // shows its grade row at once — and every reveal stamps it again.
  const [previewAt, setPreviewAt] = useState(() => (startTesting ? new Date().toISOString() : ''));
  const finePointer = useFinePointer();

  // A page made a reference while its test is open ENDS the test, veils and
  // reveals included (review round 3): switched back to a card, it offers
  // "Test yourself" again, never the old test with its grade row armed.
  if (!gradeable && (testing || revealed.size > 0)) {
    setTesting(false);
    setRevealed(new Set());
  }

  // Notes that change under an open test (a sync, an edit on the other
  // device) re-number the veils: what was revealed is veiled again, so a
  // reveal never lands on a step the reader has not seen.
  const [notesSeen, setNotesSeen] = useState(notesMd);
  if (notesSeen !== notesMd) {
    setNotesSeen(notesMd);
    if (revealed.size > 0) setRevealed(new Set());
  }

  const startTest = (): void => {
    setRevealed(new Set());
    setPreviewAt(new Date().toISOString());
    setTesting(true);
  };

  const stopTest = (): void => {
    setTesting(false);
    setRevealed(new Set());
  };

  // The grade row goes as the test ends, and took the focus with it: the
  // button that starts the next one takes it, unless it is somewhere else.
  const barRef = useRef<HTMLDivElement>(null);
  const graded = useRef(false);
  useEffect(() => {
    if (testing || !graded.current) return;
    graded.current = false;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    barRef.current?.querySelector('button')?.focus({ preventScroll: true });
  }, [testing]);

  const reveal = (index: number): void => {
    setPreviewAt(new Date().toISOString());
    setRevealed((prev) => {
      if (prev.has(index)) return prev;
      const next = new Set(prev);
      next.add(index);
      return next;
    });
  };

  const grade = async (quality: Quality): Promise<void> => {
    // A page made a reference ends the test above, grade row included, and
    // recordReview refuses a non-card anyway (NotAReviewCardError below).
    // §5 quality boundary: only integers 0–5 ever reach recordReview.
    if (!isQuality(quality)) return;
    setSaving(true);
    try {
      const result = await recordReview(techniqueId, quality);
      toast(reviewFeedback(quality, result.advanced, result.nextReview, result.reviewedAt), {
        kind: result.advanced ? 'success' : 'info',
      });
      graded.current = true;
      stopTest();
      // Reported even when this tab is gone by now (a tab switch): the host
      // decides whether its URL is still the test's (selfTestUrl.ts).
      onGraded?.();
    } catch (error) {
      if (error instanceof NotAReviewCardError) {
        // Refused, nothing written: it stopped being a review card (a reference
        // page, deleted) since the test opened. Nothing to retry: the test ends.
        toast(NOT_GRADED_NOTICE);
        stopTest();
      } else {
        toast('Could not save the review', { kind: 'error' });
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <StepsTabView
      blocks={blocks}
      trigger={trigger}
      cue={cue}
      gradeable={gradeable}
      testing={testing}
      revealed={revealed}
      saving={saving}
      srs={srs}
      nowIso={previewAt}
      autoFocus={finePointer}
      onToggleTest={testing ? stopTest : startTest}
      onReveal={reveal}
      onGrade={(q) => void grade(q)}
      barRef={barRef}
      subheadLevel={subheadLevel}
      tone={tone}
    />
  );
}

export interface StepsTabViewProps {
  blocks: readonly NotesBlock[];
  /** Shown as the recall prompt only when testing with no blocks to veil. */
  trigger: string | null;
  cue: string | null;
  /**
   * A review card (default). `false` (a reference page): the notes in the
   * clear, no "Test yourself", no GradeRow, whatever `testing` says.
   */
  gradeable?: boolean;
  /** Self-test mode: every unit to recall veiled until revealed. */
  testing: boolean;
  /** The veil units (shared/notesLayout) revealed so far. */
  revealed: ReadonlySet<number>;
  /** A grade write is in flight (the row is disabled). */
  saving: boolean;
  srs: PreviewSrs | undefined;
  /** The instant the interval preview is computed for. */
  nowIso: string;
  /** Focus the grade row group once it mounts, never a button (fine pointers; GradeRow G-6). */
  autoFocus: boolean;
  onToggleTest: () => void;
  onReveal: (index: number) => void;
  onGrade: (q: Quality) => void;
  /** Where "Test yourself" stands: focused again once the test is graded. */
  barRef?: Ref<HTMLDivElement>;
  /** Notes subheads' heading level (DecisionTree SubheadLevel; default h3). */
  subheadLevel?: SubheadLevel;
  /** The card's category: the colour of its step discs (see StepsTabProps). */
  tone?: CategoryTone;
}

/** The self-test's veils: one compact kit Reveal per unit, named by `notesVeilLabels`. */
function selfTestVeil(
  layout: NotesLayout,
  revealed: ReadonlySet<number>,
  onReveal: (unit: number) => void,
): NotesVeil {
  const labels = notesVeilLabels(layout);
  return {
    wrap: (unit, content) => (
      <Reveal
        compact
        revealed={revealed.has(unit)}
        onReveal={() => onReveal(unit)}
        label="Reveal"
        ariaLabel={labels[unit]}
        className="t-reveal"
      >
        {content}
      </Reveal>
    ),
    veiled: (unit) => !revealed.has(unit),
  };
}

/**
 * The grades. `toView`: the last reveal has just put them at the end of the
 * notes, most often under the fold, so they come into view — never in the
 * map's sheet below its full height, which does not scroll.
 */
function Rate({ toView, children }: { toView: boolean; children: ReactNode }) {
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!toView || card.current?.closest('.k-sheet__content--locked') !== null) return;
    card.current.scrollIntoView({ block: 'nearest' });
  }, [toView]);
  return (
    <div ref={card} className="t-rate" role="none">
      {children}
    </div>
  );
}

/** The Steps tab's markup in any state — no state of its own. */
export function StepsTabView({
  blocks,
  trigger,
  cue,
  gradeable = true,
  testing: testingProp,
  revealed,
  saving,
  srs,
  nowIso,
  autoFocus,
  onToggleTest,
  onReveal,
  onGrade,
  barRef,
  subheadLevel,
  tone,
}: StepsTabViewProps) {
  const testing = testingProp && gradeable;
  const rate = (toView: boolean) => (
    <Rate toView={toView}>
      <div className="t-rate__label">How well did you know this?</div>
      <GradeRow
        ariaLabel={SELF_TEST_GRADE_LABEL}
        onGrade={onGrade}
        disabled={saving}
        hint={(q) => previewGrade(srs, q, nowIso)}
        autoFocus={autoFocus}
      />
    </Rate>
  );

  if (blocks.length === 0) {
    if (!testing) return <p className="t-no-notes">No notes yet.</p>;
    // Nothing to veil (plan-audit round 3): the situation is the prompt and
    // the grade row shows at once — the same onGrade → recordReview path.
    return (
      <div>
        <p className="t-no-notes">{NO_NOTES_SELF_TEST}</p>
        <div className="t-selftest-hints">
          {present(trigger) && <Situation>{trigger}</Situation>}
          {present(cue) && <Cue>{cue}</Cue>}
        </div>
        {rate(false)}
      </div>
    );
  }

  // One veil per thing to recall (a step, a branch's answer, a loose note);
  // the titles, the step numbers and the conditions are the cues, in the
  // clear (owner decision 2026-10-28: "hide answers, keep cues").
  const layout = layoutNotes(blocks);
  const done = allRevealed(layout, revealed);

  return (
    <div>
      {gradeable && (
        <div className="t-selftest-bar" ref={barRef}>
          <Button variant={testing ? 'primary' : 'secondary'} onClick={onToggleTest}>
            <Icon icon={Eye} size={16} />
            {testing ? 'Stop test' : 'Test yourself'}
          </Button>
        </div>
      )}

      {/* A review card reads as numbered steps; a reference page as dots. The
          recall hints (S-2, §7) are the header's: its When and its cue stay. */}
      <NotesView
        layout={layout}
        tone={tone}
        numbered={gradeable}
        subheadLevel={subheadLevel}
        veil={testing ? selfTestVeil(layout, revealed, onReveal) : undefined}
      />

      {testing && done && rate(true)}
    </div>
  );
}
